import { create } from "zustand";
import { api, errorMessage, list } from "./lib/api";
import type { AppSettings, BackupPageRestore, Bootstrap, Info, PageDocument, PageMeta, Workspace, WorkspaceSnapshot } from "./lib/api";
import { editorBridge, type OutlineItem } from "./lib/editorBridge";
import { conflictRevision, isConflictError, readableSaveError, retryDelay } from "./lib/saveErrors";
import { sameOutline } from "./lib/docStats";
import { popReopenable, pushClosed, type ClosedTab } from "./lib/closedTabs";
import { appendBlocksToDoc } from "./lib/blockActions";
import { captureBlocks } from "./lib/quickCapture";
import { setTaskDuesInDoc } from "./lib/taskDue";
import { completeRecurringInDoc, nextDueMessage, taskOptionsFor } from "./lib/taskRecurrence";
import { GRAPH_TAB_ID, isGraphTab } from "./lib/graphTab";
import { closeTerminalSession, createTerminalTabId, isTerminalTab } from "./lib/terminalTab";
import { isCollectionTab, collectionTabId, type Collection } from "./lib/collectionTab";
import { applyTheme, resolveTheme, type ResolvedTheme } from "./lib/theme";
import { DEFAULT_HOME_BACKGROUND, HOME_TEMPLATES, backgroundForView, defaultCustomLayout, defaultTabSettings, homeViewKey, makeCustomView, normalizeHomeBackground, normalizeHomePrefs, type HomeBackgroundSettings, type HomePrefs, type HomeTemplate, normalizeCustomLayout, normalizeCustomView, normalizeCustomViews, normalizeHomeTabSettings, nextViewName, type HomeCustomLayout, type HomeCustomView, type HomeTabSettings } from "./lib/home";
import { TEMPLATES_FOLDER_TITLE, dailyNoteTemplate, fillTemplateDoc, findTemplatesFolder, isBlankDocument, isTemplate, templatePageTitle, templateValues } from "./lib/templates";
import { isPageReadOnly, withPageReadOnly } from "./lib/pageProperties";
import { hasTitleMentions, keepTitleMentions, retitleMentions, withTitleMentions } from "./lib/titleMentions";
import { pageFromState, trashedFromState } from "./lib/pageSelectors";
import { sameOrder, siblingsInOrder, sortedSiblingIds, type PageSortBy } from "./lib/pageSort";
import { JOURNAL_FOLDER_TITLE, addDays, adjacentDailyNote, dailyNoteInsertBefore, dailyNoteTitle, findDailyNote, findJournalFolder, isDailyNote } from "./lib/dailyNotes";
import {
  addTab as addTabToPane,
  applySplitDelta,
  createPane,
  findPane,
  firstPane,
  flatTabs,
  layoutFromTabs,
  moveTab as moveTabInLayout,
  paneList,
  paneOfTab,
  removeTab as removeTabFromLayout,
  removePane as removePaneFromLayout,
  resetSplit as resetSplitLayout,
  restoreLayout as restoreLayoutFromRaw,
  serializeLayout,
  splitPaneWith,
  splitWithTab,
  updatePane,
  type LayoutNode,
  type PaneDropZone,
  type SplitSide,
} from "./lib/panes";
import { dialogs } from "./lib/dialogs";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
export type Overlay = "palette" | "library" | "plugins" | "settings" | "workspaces" | "import" | "templates" | "tasks" | "tags" | "calendar" | "backup-pages" | "replace" | "capture" | null;
/** A left sidebar tab key: the page tabs ("tree", "collections", "favorites", "recent", "calendar", "trash") or any tab moved there. */
export type LeftTab = string;
/** A built-in sidebar tab ("outline", "blocks", "backlinks", "graph", "info", "assistant") or a contribution key. */
export type RightTab = string;

/** "custom" nodes get their look and behaviour from a node type (plugin or layer). */
export type ItemKind = "page" | "folder" | "database" | "custom" | "canvas";

export function kindOf(page: { kind?: string } | undefined | null): ItemKind {
  return page?.kind === "folder" || page?.kind === "database" || page?.kind === "custom" || page?.kind === "canvas" ? page.kind : "page";
}

// Structured-data writes are serialized per page so a slow early write can
// never land after a later one.
const dataQueues = new Map<string, Promise<unknown>>();
const dataVersions = new Map<string, number>();

export interface BackupPagesFocus {
  backupId: string;
  workspaceId: string;
  /** Closing returns to Settings → Data. */
  fromSettings?: boolean;
}

export interface LoadedDocument {
  id: string;
  kind: ItemKind;
  workspaceId: string;
  parentId: string;
  title: string;
  icon: string;
  cover: string;
  docJson: string;
  loadVersion: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
  saveState: SaveState;
  error?: string;
  /** Set when a save hit ERR_CONFLICT: the page changed elsewhere. Autosave stops until it is resolved. */
  conflict?: { seenRevision: number };
  wordCount: number;
  blockCount: number;
}

export interface Toast {
  id: number;
  message: string;
  kind: "info" | "success" | "error";
  /** One optional button, such as "Undo". */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  run: () => void;
  /** Reverses what the toast reports, so Ctrl+Z outside the editor runs it too. */
  undo?: boolean;
}

export const defaultSettings: AppSettings = {
  theme: "system",
  leftWidth: 272,
  rightWidth: 296,
  leftOpen: true,
  rightOpen: true,
  railOpen: true,
  editorFont: "serif",
  fontSize: 17,
  lineHeight: 1.68,
  pageWidth: 780,
  fullWidth: false,
  autosaveDelay: 700,
  spellcheck: true,
  reduceMotion: false,
  showStats: true,
  shortcuts: {},
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const merged = { ...defaultSettings, ...(input ?? {}) };
  return {
    ...merged,
    editorFont: merged.editorFont === "sans" ? "sans" : "serif",
    fontSize: Math.round(clamp(merged.fontSize, 15, 20, 17)),
    lineHeight: Math.round(clamp(merged.lineHeight, 1.45, 1.9, 1.68) * 100) / 100,
    pageWidth: Math.round(clamp(merged.pageWidth, 640, 900, 780)),
    autosaveDelay: Math.round(clamp(merged.autosaveDelay, 300, 2000, 700)),
  };
}

interface AppState {
  status: "loading" | "ready" | "error";
  bootError: string;
  bootstrap: Bootstrap | null;
  workspaces: Workspace[];
  workspace: Workspace | null;
  pages: PageMeta[];
  favorites: string[];
  recent: PageMeta[];
  tabs: string[];
  homeTabs: Record<string, HomeTabSettings>;
  /** Saved custom Home views, shared by every Home tab in the workspace. */
  homeViews: HomeCustomView[];
  /** Default view for new Home tabs and each view's background. */
  homePrefs: HomePrefs;
  layout: LayoutNode;
  focusedPaneId: string;
  maximizedPaneId: string;
  /** Distraction-free writing: only the focused pane's page shows. Never saved, so a restart brings the chrome back. */
  focusMode: boolean;
  trash: PageMeta[];
  activeTabId: string;
  activePageId: string;
  history: string[];
  historyIndex: number;
  documents: Record<string, LoadedDocument>;
  settings: AppSettings;
  resolvedTheme: ResolvedTheme;
  outline: OutlineItem[];
  /** The heading being read in the active page (followed by the outline). Ignore it when `pageId` is not the active page. */
  /**
   * `pinned` is set when the outline was clicked: the page is scrolling to that
   * heading, so scroll-spy leaves it alone until the reader scrolls themselves.
   */
  activeHeading: { pageId: string; id: string; pinned?: boolean } | null;
  backlinks: PageMeta[];
  liveWordCount: number;
  liveBlockCount: number;
  leftTab: LeftTab;
  /** Bumps on every setLeftTab, so asking for the same tab again (e.g. a hidden one) still lands. */
  leftTabSeq: number;
  rightTab: RightTab;
  /** Bumps on every setRightTab, so asking for the same tab again (e.g. a hidden one) still lands. */
  rightTabSeq: number;
  overlay: Overlay;
  plugins: Info[];
  pluginRevision: number;
  toasts: Toast[];
  busy: boolean;

  bootstrapApp: () => Promise<void>;
  openWorkspace: (id: string) => Promise<void>;
  /** parent: a folder to create the workspace in (inside a new subfolder); omitted = the app data folder. */
  createWorkspace: (name: string, parent?: string) => Promise<void>;
  renameWorkspace: (id: string, name: string) => Promise<void>;
  /** Moves a workspace other than the open one to Deleted workspaces. */
  deleteWorkspace: (id: string) => Promise<boolean>;
  refreshWorkspaces: () => Promise<void>;
  /** Opens a page in a tab. `replace` swaps it into the current tab instead of adding one. */
  selectPage: (pageId: string, options?: { recordHistory?: boolean; replace?: boolean }) => Promise<void>;
  selectTab: (tabId: string) => void;
  openHomeTab: (settings?: Partial<HomeTabSettings>, paneId?: string) => void;
  /** Open an empty browser tab and return its id (the browser store fills it in). */
  openWebTab: (paneId?: string) => string;
  /** Focus the graph tab, opening it in the focused pane (or `paneId`) when it is not open anywhere. */
  openGraphTab: (paneId?: string) => void;
  /** Open a new terminal tab (a new shell, in the home folder) and return its id. */
  openTerminalTab: (paneId?: string) => string;
  /** Opens (or focuses) the tab for one collection. */
  openCollectionTab: (collection: Collection, paneId?: string) => void;
  updateHomeTab: (tabId: string, patch: Partial<HomeTabSettings>) => void;
  /** Adds a custom view (a copy of `layout`, or the default) and returns its id. */
  createHomeView: (layout?: HomeCustomLayout, name?: string) => string;
  updateHomeView: (viewId: string, patch: Partial<HomeCustomView>) => void;
  duplicateHomeView: (viewId: string) => string | undefined;
  /** Deletes a view; Home tabs that showed it fall back to the Desk view. */
  removeHomeView: (viewId: string) => void;
  /** Change the background of a view (template id or custom view id). */
  setHomeBackground: (viewKey: string, patch: Partial<HomeBackgroundSettings>) => void;
  /** Pick the view new Home tabs open with; undefined resets to Desk. */
  setDefaultHomeView: (viewKey: string | undefined) => void;
  focusPane: (paneId: string) => void;
  moveTab: (tabId: string, targetPaneId: string, beforeTabId: string | null) => void;
  dropTabInPane: (tabId: string, targetPaneId: string, zone: PaneDropZone) => void;
  splitPane: (paneId: string, side: SplitSide) => void;
  toggleMaximize: (paneId: string) => void;
  toggleFocusMode: (on?: boolean) => void;
  closePane: (paneId: string) => void;
  resizeSplit: (splitId: string, index: number, delta: number) => void;
  resetSplit: (splitId: string) => void;
  goBack: () => void;
  goForward: () => void;
  ensurePageLoaded: (pageId: string) => Promise<LoadedDocument | null>;
  reloadPage: (pageId: string) => Promise<void>;
  createPage: (parentId?: string) => Promise<void>;
  /** Open the daily note `offsetDays` from today, creating it (and the Journal folder) if needed. */
  openDailyNote: (offsetDays?: number) => Promise<void>;
  /** Open (creating if needed) the daily note for a calendar day. */
  openDailyNoteFor: (day: Date) => Promise<void>;
  /**
   * The daily note for `day`, creating it (and the Journal folder) if needed. Opens it when
   * `open` is true. Null when there is no workspace or creation failed (notified).
   */
  ensureDailyNote: (day: Date, open: boolean) => Promise<PageMeta | null>;
  /**
   * Appends `text` to the end of today's daily note without opening it (each line a paragraph,
   * or a checklist item for `[ ]` lines or when `asTask`). False on failure (notified).
   */
  captureToDailyNote: (text: string, asTask: boolean) => Promise<boolean>;
  /** From the daily note in front, open the nearest earlier (-1) or later (+1) existing one. */
  stepDailyNote: (direction: -1 | 1) => Promise<void>;
  /**
   * New page with a copy of a template's blocks (placeholders filled in). `day` is the date
   * {{date}} names (defaults to today). Opens it unless `open` is false. `data` is the new
   * page's structured data (a database row's values, when making a row from a database template).
   */
  createFromTemplate: (
    templateId: string,
    options?: { parentId?: string; title?: string; day?: Date; open?: boolean; data?: string },
  ) => Promise<PageMeta | null>;
  /**
   * Fill an open, empty page with a template's blocks (placeholders filled in, {{title}} is the
   * page's own title) as one undoable edit. An untitled page takes the template's title, and a
   * page without an icon or cover takes the template's. False when nothing changed (notified).
   */
  applyTemplate: (templateId: string, pageId: string) => Promise<boolean>;
  /** Copy a page (and its sub-pages) into the Templates folder, creating the folder if needed. */
  saveAsTemplate: (pageId: string) => Promise<void>;
  /**
   * New sub-page of `sourcePageId` holding `blocksJson` (a BlockNote block array), not opened.
   * The caller removes the blocks from the source page once this resolves. Null on failure (notified).
   */
  extractBlocksToPage: (sourcePageId: string, blocksJson: string, title: string) => Promise<PageMeta | null>;
  /**
   * Adds `blocksJson` (a BlockNote block array) to the end of an existing page, saving its
   * open editor first and reloading it after. The caller removes the blocks from their
   * source once this resolves. Null on failure (notified), with the target unchanged.
   */
  appendBlocksToPage: (targetPageId: string, blocksJson: string) => Promise<PageMeta | null>;
  /**
   * Sets (YYYY-MM-DD) or clears (null) the due date written in checklist items of one page,
   * in one save. An open editor is saved first and reloaded after. False when nothing was
   * saved (problems and errors are notified).
   */
  setTaskDue: (pageId: string, edits: { blockId: string; due: string | null }[]) => Promise<boolean>;
  /** Ticks a recurring task on a page that is not open, adding its next copy below it. */
  completeRecurringTask: (pageId: string, blockId: string) => Promise<boolean>;
  /** Creates a page, folder or database. Pages and databases open in a tab unless `open` is false. */
  createItem: (
    kind: ItemKind,
    parentId?: string,
    options?: { open?: boolean; title?: string; data?: string },
  ) => Promise<PageMeta | null>;
  /** Creates many items of one kind in one backend call (bulk database rows). Throws on failure. */
  createItems: (kind: ItemKind, parentId: string, items: { title?: string; data?: string }[]) => Promise<PageMeta[]>;
  /** Replaces a page's structured data (database schema or row values). Optimistic. */
  setPageData: (pageId: string, data: string) => Promise<void>;
  /** Locks a page against editing in the app (or unlocks it). Unsaved edits are saved first. */
  setPageReadOnly: (pageId: string, readOnly: boolean) => Promise<void>;
  closeTab: (pageId: string) => Promise<void>;
  /** Recently closed page tabs, newest last (memory only, this workspace). */
  closedTabs: ClosedTab[];
  /** Reopens the most recently closed page tab that still exists (Ctrl/⌘+Shift+T). */
  reopenClosedTab: () => Promise<void>;
  /** Resolves false when the rename could not be saved. */
  renamePage: (pageId: string, title: string) => Promise<boolean>;
  setPageAppearance: (pageId: string, icon: string, cover: string) => Promise<void>;
  /** Moves a page to the trash. Resolves false when it could not be moved. Unless quiet, the toast offers Undo. */
  trashPage: (pageId: string, options?: { quiet?: boolean }) => Promise<boolean>;
  /** Brings a page back from the trash. By default it opens and a toast confirms it. */
  /** Lists the trash again (after trash retention emptied some of it, say). */
  refreshTrash: () => Promise<void>;
  restorePage: (pageId: string, options?: { activate?: boolean; quiet?: boolean }) => Promise<boolean>;
  /** Restores several pages one after another without opening them, with one toast at the end. */
  restorePages: (pageIds: string[]) => Promise<number>;
  deletePagePermanently: (pageId: string) => Promise<void>;
  emptyTrash: () => Promise<void>;
  /** Copies a page and its subpages. Resolves the copy's id, or null when it failed. */
  duplicatePage: (pageId: string, options?: { open?: boolean }) => Promise<string | null>;
  movePage: (pageId: string, newParentId: string, beforeId: string) => Promise<void>;
  /** Sorts a parent's children ("" = top level) once; drag-and-drop still works after. */
  sortChildren: (parentId: string, by: PageSortBy) => Promise<void>;
  /** Puts back the order from before the last sort. */
  undoSortChildren: () => Promise<void>;
  /** The order before the last sort, for undo. */
  lastSort: { workspaceId: string; parentId: string; previousIds: string[] } | null;
  toggleFavorite: (pageId: string) => Promise<void>;
  /** Records an edit. Cheap on purpose: it runs on every keystroke. */
  markDirty: (pageId: string) => void;
  saveNow: (pageId: string) => Promise<boolean>;
  saveDocument: (pageId: string) => Promise<boolean>;
  saveAll: () => Promise<boolean>;
  /**
   * Settles an edit conflict on an open page. Keeping mine writes the editor's
   * content over the other version; otherwise the page reloads with the other
   * version. Either way the version not kept stays in page history.
   */
  resolveConflict: (pageId: string, keepMine: boolean) => Promise<boolean>;
  /** Set when the window close was held back because some pages could not be saved. */
  closeBlocked: boolean;
  setCloseBlocked: (blocked: boolean) => void;
  persistTabsNow: () => Promise<void>;
  persistSettingsNow: () => Promise<void>;
  refreshBacklinks: () => Promise<void>;
  setOutline: (pageId: string, outline: OutlineItem[]) => void;
  /** Only the active page's editor is listened to. */
  setActiveHeading: (pageId: string, id: string, pinned?: boolean) => void;
  setLiveStats: (pageId: string, wordCount: number, blockCount: number) => void;
  updateSettings: (patch: Partial<AppSettings>, persist?: boolean) => void;
  setTheme: (theme: string) => void;
  setLeftTab: (tab: LeftTab) => void;
  setRightTab: (tab: RightTab) => void;
  setOverlay: (overlay: Overlay) => void;
  /** The tag the Tags view opens on (set by openTags). */
  tagFocus: string;
  /** Opens the Tags view, on one tag when given. */
  openTags: (tag?: string) => void;
  /** The backup (and workspace inside it) the backup pages view opens on. */
  backupPagesFocus: BackupPagesFocus | null;
  /** Opens "Restore pages from a backup", on one backup workspace when given. */
  openBackupPages: (focus?: BackupPagesFocus) => void;
  /** Copies a page out of a backup into the open workspace; returns what was restored. */
  restoreBackupPage: (backupId: string, sourceWorkspaceId: string, pageId: string) => Promise<BackupPageRestore | null>;
  loadPlugins: () => Promise<void>;
  bumpPlugins: () => void;
  notify: (message: string, kind?: Toast["kind"], action?: ToastAction) => void;
  dismissToast: (id: number) => void;
  /** Holds a toast while the pointer or keyboard focus is on it. Calls nest. */
  pauseToast: (id: number) => void;
  /** Releases one pause; the toast then gets the time it had left. */
  resumeToast: (id: number) => void;
}

let tabTimer: ReturnType<typeof setTimeout> | null = null;
let settingsTimer: ReturnType<typeof setTimeout> | null = null;
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Pending automatic retries of a failed save, and how many failures in a row each page has had. */
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const retryAttempts = new Map<string, number>();
/** The last JSON written for each page, so unchanged documents are not re-saved. */
const savedJson = new Map<string, { loadVersion: number; json: string }>();
const saveChains = new Map<string, Promise<boolean>>();
const editVersions = new Map<string, number>();
const savedVersions = new Map<string, number>();
const pageLoads = new Map<string, Promise<LoadedDocument | null>>();
let toastSequence = 0;

/** How long a toast stays: errors and toasts with a button stay longer, so there is time to read or press them. */
export function toastDuration(kind: Toast["kind"], hasAction: boolean): number {
  if (hasAction) return 9000;
  return kind === "error" ? 8000 : 4600;
}

const TOAST_RESUME_MIN_MS = 1500;

interface ToastTimer {
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Milliseconds left while paused or when the timer was last started. */
  remaining: number;
  startedAt: number;
  pauses: number;
}

const toastTimers = new Map<number, ToastTimer>();

function startToastTimer(id: number, dismiss: () => void) {
  const entry = toastTimers.get(id);
  if (!entry) return;
  if (entry.timer !== undefined) clearTimeout(entry.timer);
  entry.startedAt = Date.now();
  entry.timer = setTimeout(dismiss, entry.remaining);
}

function clearToastTimer(id: number) {
  const entry = toastTimers.get(id);
  if (entry?.timer !== undefined) clearTimeout(entry.timer);
  toastTimers.delete(id);
}

/** The server's tree, keeping structured-data writes still in flight (they win over the server's copy). */
function mergeTree(server: PageMeta[], local: readonly PageMeta[]): PageMeta[] {
  const byId = new Map(local.map((page) => [page.id, page]));
  return server.map((page) => (dataQueues.has(page.id) ? { ...page, data: byId.get(page.id)?.data ?? page.data } : page));
}
/** One find-or-create per daily note title, so a double press (or a capture racing an open) never creates the day twice. */
const dailyNoteInFlight = new Map<string, Promise<PageMeta | null>>();
const HOME_TAB_PREFIX = "home:";
let homeTabSequence = 0;

export function isHomeTab(tabId: string): boolean {
  return tabId.startsWith(HOME_TAB_PREFIX);
}

export const WEB_TAB_PREFIX = "web:";
let webTabSequence = 0;

/** A browser tab (see src/browser). */
export function isWebTab(tabId: string): boolean {
  return tabId.startsWith(WEB_TAB_PREFIX);
}

export { GRAPH_TAB_ID, isGraphTab, isCollectionTab, isTerminalTab };

/** A tab that shows something other than a page: Home, the browser, the graph, a collection or a terminal. */
export function isVirtualTab(tabId: string): boolean {
  return isHomeTab(tabId) || isWebTab(tabId) || isGraphTab(tabId) || isCollectionTab(tabId) || isTerminalTab(tabId);
}

export function createWebTabId(): string {
  webTabSequence += 1;
  return `${WEB_TAB_PREFIX}${Date.now().toString(36)}-${webTabSequence.toString(36)}`;
}

function createHomeTabId(): string {
  homeTabSequence += 1;
  return `${HOME_TAB_PREFIX}${Date.now().toString(36)}-${homeTabSequence.toString(36)}`;
}

function pageIdForTab(tabId: string): string {
  return tabId && !isVirtualTab(tabId) ? tabId : "";
}

function pageTabs(tabs: string[]): string[] {
  return tabs.filter((tabId) => !isVirtualTab(tabId));
}

function withoutHomeTab(settings: Record<string, HomeTabSettings>, tabId: string): Record<string, HomeTabSettings> {
  if (!isHomeTab(tabId) || !(tabId in settings)) return settings;
  const next = { ...settings };
  delete next[tabId];
  return next;
}

/** Insert or reveal `pageId` in the pane the user is working in. */
function openTabInLayout(
  state: AppState,
  pageId: string,
  replaceActive = false,
): { layout: LayoutNode; focusedPaneId: string; replacedHomeTab: string } {
  const existing = paneOfTab(state.layout, pageId);
  if (existing) {
    return {
      layout: updatePane(state.layout, existing.id, (pane) => ({ ...pane, activeTabId: pageId })),
      focusedPaneId: existing.id,
      replacedHomeTab: "",
    };
  }
  const focused = findPane(state.layout, state.focusedPaneId) ?? firstPane(state.layout);
  if (focused && (replaceActive || isHomeTab(focused.activeTabId)) && focused.tabs.includes(focused.activeTabId)) {
    const replacedHomeTab = isHomeTab(focused.activeTabId) ? focused.activeTabId : "";
    const replaced = focused.activeTabId;
    return {
      layout: updatePane(state.layout, focused.id, (pane) => ({
        ...pane,
        tabs: pane.tabs.map((tabId) => (tabId === replaced ? pageId : tabId)),
        activeTabId: pageId,
      })),
      focusedPaneId: focused.id,
      replacedHomeTab,
    };
  }
  const layout = addTabToPane(state.layout, focused?.id ?? "", pageId);
  const pane = paneOfTab(layout, pageId);
  return { layout, focusedPaneId: pane?.id ?? "", replacedHomeTab: "" };
}

/** Derive the flat tab list, focused pane and active tab from a layout. */
function layoutPatch(
  state: AppState,
  layout: LayoutNode,
  focusedPaneId?: string,
  maximizedPaneId?: string,
): Partial<AppState> {
  const panes = paneList(layout);
  if (panes.length === 0) return {};
  const requestedMax = maximizedPaneId ?? state.maximizedPaneId;
  const focused =
    panes.find((pane) => pane.id === focusedPaneId) ??
    panes.find((pane) => pane.id === state.focusedPaneId) ??
    panes[0];
  const tabs = flatTabs(layout);
  const activeTabId = focused.activeTabId && tabs.includes(focused.activeTabId) ? focused.activeTabId : tabs[0] ?? "";
  const activePageId = pageIdForTab(activeTabId);
  const patch: Partial<AppState> = {
    layout,
    tabs,
    focusedPaneId: focused.id,
    maximizedPaneId: panes.length > 1 && panes.some((pane) => pane.id === requestedMax) ? requestedMax : "",
    activeTabId,
    activePageId,
  };
  if (activePageId !== state.activePageId) {
    patch.outline = [];
    patch.backlinks = [];
    patch.liveWordCount = 0;
    patch.liveBlockCount = 0;
  }
  return patch;
}

/** Settings a fresh Home tab starts with: the workspace's default view. */
function newHomeTabSettings(state: Pick<AppState, "homePrefs" | "homeViews">): HomeTabSettings {
  return defaultTabSettings(state.homePrefs, state.homeViews.map((view) => view.id));
}

function normalizeSnapshot(snapshot: WorkspaceSnapshot): { pages: PageMeta[]; tabs: string[]; homeTabs: Record<string, HomeTabSettings>; homeViews: HomeCustomView[]; homePrefs: HomePrefs; activeTabId: string; active: string; favorites: string[]; recent: PageMeta[]; trash: PageMeta[]; layout: LayoutNode; focusedPaneId: string; maximizedPaneId: string } {
  const pages = list(snapshot.pages);
  const known = new Set(pages.map((page) => page.id));
  const seen = new Set<string>();
  let tabs = list(snapshot.tabs).filter((id) => {
    if (seen.has(id)) return false;
    if (!isVirtualTab(id) && !known.has(id)) return false;
    seen.add(id);
    return true;
  });
  let activeTabId = snapshot.activeTabId || snapshot.activePageId;
  if (!tabs.includes(activeTabId)) {
    activeTabId = tabs.includes(snapshot.activePageId) ? snapshot.activePageId : tabs[0] ?? "";
  }
  if (!activeTabId) {
    activeTabId = createHomeTabId();
    tabs = [activeTabId];
  }
  const homeTabs: Record<string, HomeTabSettings> = {};
  const homeViews = normalizeCustomViews(snapshot.homeViews);
  const homePrefs = normalizeHomePrefs(snapshot.homePrefs);
  const hadPrefs = Boolean(snapshot.homePrefs);
  for (const tabId of tabs) {
    if (!isHomeTab(tabId)) continue;
    const settings = normalizeHomeTabSettings(snapshot.homeTabs?.[tabId]);
    // Before views were shared, each tab kept its own layout: turn it into a view.
    if (settings.custom && !homeViews.some((view) => view.id === settings.view) && homeViews.length < 16) {
      const migrated = makeCustomView(nextViewName(homeViews), settings.custom);
      homeViews.push(migrated);
      if (settings.template === "custom") settings.view = migrated.id;
    }
    delete settings.custom;
    if (settings.template === "custom" && !homeViews.some((view) => view.id === settings.view)) {
      if (!homeViews.length) homeViews.push(makeCustomView(nextViewName(homeViews)));
      settings.view = homeViews[0].id;
    }
    // Backgrounds used to belong to tabs; the first tab showing a view hands its background to that view.
    const key = homeViewKey(settings);
    if (!hadPrefs && !homePrefs.backgrounds[key] && settings.background !== DEFAULT_HOME_BACKGROUND.background) {
      homePrefs.backgrounds[key] = normalizeHomeBackground(settings);
    }
    homeTabs[tabId] = { template: settings.template, background: DEFAULT_HOME_BACKGROUND.background, ...(settings.view ? { view: settings.view } : {}) };
  }
  for (const key of Object.keys(homePrefs.backgrounds)) {
    if (!HOME_TEMPLATES.includes(key as HomeTemplate) && !homeViews.some((view) => view.id === key)) delete homePrefs.backgrounds[key];
  }
  const restored = restoreLayoutFromRaw(snapshot.layout, tabs, activeTabId);
  return {
    pages,
    tabs,
    homeTabs,
    homeViews,
    homePrefs,
    activeTabId: restored.activeTabId,
    active: pageIdForTab(restored.activeTabId),
    layout: restored.layout,
    focusedPaneId: restored.focusedPaneId,
    maximizedPaneId: restored.maximizedPaneId,
    favorites: list(snapshot.favorites).filter((id) => known.has(id)),
    recent: list(snapshot.recent),
    trash: list(snapshot.trash),
  };
}

function snapshotPatch(snapshot: WorkspaceSnapshot, state: AppState): Partial<AppState> {
  const normalized = normalizeSnapshot(snapshot);
  const live = new Set(normalized.pages.map((page) => page.id));
  const documents: Record<string, LoadedDocument> = {};
  for (const [id, doc] of Object.entries(state.documents)) {
    if (live.has(id)) {
      documents[id] = doc;
      continue;
    }
    clearTimersFor(id);
    pageLoads.delete(id);
    editVersions.delete(id);
    savedVersions.delete(id);
  }
  const aligned = alignHistory(
    state.history.filter((id) => live.has(id)),
    normalized.active,
  );
  const patch: Partial<AppState> = {
    pages: normalized.pages,
    favorites: normalized.favorites,
    recent: normalized.recent,
    tabs: normalized.tabs,
    homeTabs: normalized.homeTabs,
    homeViews: normalized.homeViews,
    homePrefs: normalized.homePrefs,
    layout: normalized.layout,
    focusedPaneId: normalized.focusedPaneId,
    maximizedPaneId: normalized.maximizedPaneId,
    activeTabId: normalized.activeTabId,
    activePageId: normalized.active,
    history: aligned.history,
    historyIndex: aligned.historyIndex,
    trash: normalized.trash,
    documents,
  };
  if (normalized.active !== state.activePageId) {
    patch.outline = [];
    patch.backlinks = [];
    patch.liveWordCount = 0;
    patch.liveBlockCount = 0;
  }
  return patch;
}

function activatePagePatch(state: AppState, pageId: string): Partial<AppState> {
  const page = state.pages.find((item) => item.id === pageId);
  if (!page) return {};
  const pushed = pushHistory(state.history, state.historyIndex, pageId);
  const opened = openTabInLayout(state, pageId);
  return {
    ...layoutPatch(state, opened.layout, opened.focusedPaneId),
    homeTabs: opened.replacedHomeTab ? withoutHomeTab(state.homeTabs, opened.replacedHomeTab) : state.homeTabs,
    history: pushed.history,
    historyIndex: pushed.historyIndex,
    recent: [page, ...state.recent.filter((item) => item.id !== pageId)].slice(0, 12),
  };
}

function parseDocument(doc: PageDocument, workspaceId: string): LoadedDocument {
  return {
    id: doc.id,
    kind: kindOf(doc),
    workspaceId,
    parentId: doc.parentId ?? "",
    title: doc.title,
    icon: doc.icon ?? "",
    cover: doc.cover ?? "",
    docJson: doc.docJson,
    loadVersion: 0,
    revision: doc.revision ?? 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    saveState: "saved",
    wordCount: 0,
    blockCount: 0,
  };
}

function pushHistory(history: string[], index: number, pageId: string): { history: string[]; historyIndex: number } {
  if (history[index] === pageId) return { history, historyIndex: index };
  const next = [...history.slice(0, index + 1), pageId];
  return { history: next, historyIndex: next.length - 1 };
}

function alignHistory(history: string[], active: string): { history: string[]; historyIndex: number } {
  const index = history.lastIndexOf(active);
  if (index >= 0) return { history, historyIndex: index };
  if (!active) return { history, historyIndex: history.length - 1 };
  return { history: [...history, active], historyIndex: history.length };
}

function scheduleTabs(get: () => AppState) {
  if (tabTimer) clearTimeout(tabTimer);
  tabTimer = setTimeout(() => {
    tabTimer = null;
    void get().persistTabsNow();
  }, 450);
}

function scheduleSettings(get: () => AppState) {
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    settingsTimer = null;
    void get().persistSettingsNow();
  }, 500);
}

function scheduleSave(get: () => AppState, pageId: string, delay = 700) {
  const existing = saveTimers.get(pageId);
  if (existing) clearTimeout(existing);
  saveTimers.set(
    pageId,
    setTimeout(() => {
      saveTimers.delete(pageId);
      void get().saveNow(pageId);
    }, delay),
  );
}

function clearTimersFor(pageId: string) {
  const timer = saveTimers.get(pageId);
  if (timer) clearTimeout(timer);
  saveTimers.delete(pageId);
  const retry = retryTimers.get(pageId);
  if (retry) clearTimeout(retry);
  retryTimers.delete(pageId);
  retryAttempts.delete(pageId);
}

function clearRetry(pageId: string) {
  const retry = retryTimers.get(pageId);
  if (retry) clearTimeout(retry);
  retryTimers.delete(pageId);
  retryAttempts.delete(pageId);
}

/**
 * True when some open page has edits that are not on disk yet: typed since the
 * last save, waiting for the debounce, mid-save, or stuck after a failed save.
 */
/**
 * Page titles typed but not yet saved. A title lives in its field until blur
 * or Enter, so each open title field registers a flush here while its text
 * differs from the saved title. Close, quit and tab close run these first.
 */
const titleDrafts = new Map<string, Set<() => Promise<boolean>>>();
/** Renames sent to the backend and not yet answered, by page. */
const renamesInFlight = new Map<string, Promise<boolean>>();
/** Pages being retitled because a page their title mentions was renamed: that goes one level only. */
const followingRenames = new Set<string>();

/**
 * A title that mentions a page is written with that page's title
 * (lib/titleMentions), so a rename rewrites the titles that mention it.
 * Locked pages keep their saved title (their chip still shows the new name).
 */
async function retitleMentioning(get: () => AppState, renamedId: string, newTitle: string) {
  if (followingRenames.has(renamedId)) return;
  const pages = get().pages.filter((page) => page.id !== renamedId && !page.deletedAt && hasTitleMentions(page.data) && !isPageReadOnly(page.data));
  for (const page of pages) {
    const next = retitleMentions(page.title, page.data, renamedId, newTitle);
    if (!next) continue;
    followingRenames.add(page.id);
    try {
      const data = withTitleMentions(page.data, next.mentions);
      await Promise.all([data !== page.data ? get().setPageData(page.id, data) : undefined, get().renamePage(page.id, next.text)]);
    } finally {
      followingRenames.delete(page.id);
    }
  }
}

/** Registers a typed-but-unsaved title for a page. Returns the unregister function. */
export function registerTitleDraft(pageId: string, flush: () => Promise<boolean>): () => void {
  let set = titleDrafts.get(pageId);
  if (!set) {
    set = new Set();
    titleDrafts.set(pageId, set);
  }
  set.add(flush);
  return () => {
    const current = titleDrafts.get(pageId);
    if (!current) return;
    current.delete(flush);
    if (current.size === 0) titleDrafts.delete(pageId);
  };
}

/** Whether a page has a typed title, or a rename in flight, that is not saved yet. */
export function pendingTitleDraft(pageId: string): boolean {
  return (titleDrafts.get(pageId)?.size ?? 0) > 0 || renamesInFlight.has(pageId);
}

/** Saves any typed title for the page, and waits for renames already sent. */
export async function flushTitleDrafts(pageId?: string): Promise<boolean> {
  const ids = pageId === undefined ? [...new Set([...titleDrafts.keys(), ...renamesInFlight.keys()])] : [pageId];
  const results = await Promise.all(
    ids.flatMap((id) => [...(titleDrafts.get(id) ?? [])].map((flush) => flush().catch(() => false))),
  );
  const inFlight = await Promise.all(ids.map((id) => renamesInFlight.get(id) ?? true));
  return results.every(Boolean) && inFlight.every(Boolean);
}

export function hasUnsavedChanges(state: Pick<AppState, "documents"> = useAppStore.getState()): boolean {
  if (titleDrafts.size > 0 || renamesInFlight.size > 0) return true;
  return Object.entries(state.documents).some(([pageId, doc]) => {
    if (doc.saveState === "dirty" || doc.saveState === "saving" || doc.saveState === "error") return true;
    return (editVersions.get(pageId) ?? 0) > (savedVersions.get(pageId) ?? 0);
  });
}

let leavingWithoutSaving = false;

/** The user chose to close and lose unsaved edits: stop holding the page open. */
export function leaveWithoutSaving(): void {
  leavingWithoutSaving = true;
}

/** Whether a closing page should be held because edits are unsaved. */
export function shouldHoldUnload(state: Pick<AppState, "documents"> = useAppStore.getState()): boolean {
  return !leavingWithoutSaving && hasUnsavedChanges(state);
}

/** True when the page has edits that were never confirmed as saved. */
export function pageHasUnsavedChanges(pageId: string, state: Pick<AppState, "documents"> = useAppStore.getState()): boolean {
  if (pendingTitleDraft(pageId)) return true;
  const doc = state.documents[pageId];
  if (!doc) return false;
  if (doc.saveState === "dirty" || doc.saveState === "saving" || doc.saveState === "error") return true;
  return (editVersions.get(pageId) ?? 0) > (savedVersions.get(pageId) ?? 0);
}

/**
 * Asks before throwing away a page's unsaved edits. Pages with nothing
 * unsaved go ahead without a question.
 */
const DISCARD_MESSAGE = "This page has changes that aren't saved. Reloading it from disk loses them.";

/** Asks in the app's own dialog before a reload throws away unsaved edits. */
function askDiscard(message: string): Promise<boolean> {
  return dialogs.confirm({ title: "Discard unsaved changes?", message, confirmLabel: "Reload and discard", danger: true });
}

export async function confirmDiscard(pageId: string, ask: (message: string) => Promise<boolean> = askDiscard): Promise<boolean> {
  if (!pageHasUnsavedChanges(pageId)) return true;
  return ask(DISCARD_MESSAGE);
}

export const useAppStore = create<AppState>((set, get) => ({
  status: "loading",
  bootError: "",
  bootstrap: null,
  workspaces: [],
  workspace: null,
  pages: [],
  favorites: [],
  recent: [],
  tabs: [],
  homeTabs: {},
  homeViews: [],
  homePrefs: { backgrounds: {} },
  layout: createPane(),
  focusedPaneId: "",
  maximizedPaneId: "",
  focusMode: false,
  trash: [],
  activeTabId: "",
  activePageId: "",
  history: [],
  historyIndex: -1,
  documents: {},
  settings: defaultSettings,
  resolvedTheme: "light",
  outline: [],
  activeHeading: null,
  backlinks: [],
  closedTabs: [],
  liveWordCount: 0,
  liveBlockCount: 0,
  leftTab: "tree",
  leftTabSeq: 0,
  rightTab: "outline",
  rightTabSeq: 0,
  overlay: null,
  tagFocus: "",
  backupPagesFocus: null,
  plugins: [],
  pluginRevision: 0,
  toasts: [],
  lastSort: null,
  busy: false,

  bootstrapApp: async () => {
    try {
      applyTheme("light");
      const boot = await api.bootstrap();
      const settings = normalizeSettings(boot.settings);
      const resolved = resolveTheme(settings.theme);
      applyTheme(resolved);
      const workspaces = list(boot.workspaces);
      set({ bootstrap: boot, settings, resolvedTheme: resolved, workspaces });
      let target = workspaces.find((item) => item.id === boot.lastWorkspaceId) ?? workspaces[0];
      if (!target) {
        const snapshot = await api.createWorkspace("Default Workspace");
        target = snapshot.workspace;
        set({ workspaces: [target] });
        await get().openWorkspace(target.id);
      } else {
        await get().openWorkspace(target.id);
      }
      set({ status: "ready", busy: false });
      void get().loadPlugins();
    } catch (error) {
      set({ status: "error", bootError: errorMessage(error), busy: false });
      console.error("Noteral failed to start", error);
    }
  },

  openWorkspace: async (id) => {
    if (get().busy) return;
    const current = get().workspace;
    if (current?.id === id && get().status === "ready" && get().pages.length > 0) return;
    set({ busy: true });
    try {
      const saved = await get().saveAll();
      if (!saved && get().workspace) {
        get().notify("Could not save the current note; workspace switch cancelled.", "error");
        set({ busy: false });
        return;
      }
      if (tabTimer) {
        clearTimeout(tabTimer);
        tabTimer = null;
      }
      const snapshot = await api.openWorkspace(id);
      const workspaces = list(await api.listWorkspaces());
      const normalized = normalizeSnapshot(snapshot);
      pageLoads.clear();
      saveChains.clear();
      editVersions.clear();
      savedVersions.clear();
      savedJson.clear();
      editorBridge.forgetAll();
      set({
        workspace: snapshot.workspace,
        workspaces,
        closedTabs: [],
        pages: normalized.pages,
        favorites: normalized.favorites,
        recent: normalized.recent,
        tabs: normalized.tabs,
        homeTabs: normalized.homeTabs,
        homeViews: normalized.homeViews,
        homePrefs: normalized.homePrefs,
        layout: normalized.layout,
        focusedPaneId: normalized.focusedPaneId,
        maximizedPaneId: normalized.maximizedPaneId,
        focusMode: false,
        trash: normalized.trash,
        activeTabId: normalized.activeTabId,
        activePageId: normalized.active,
        history: normalized.active ? [normalized.active] : [],
        historyIndex: normalized.active ? 0 : -1,
        documents: {},
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      });
      const restored = pageTabs(normalized.tabs);
      const loaded = await Promise.all(restored.map((pageId) => get().ensurePageLoaded(pageId)));
      if (normalized.active) {
        await get().ensurePageLoaded(normalized.active);
        void get().refreshBacklinks();
      }
      if (loaded.some((item) => !item) && restored.length > 0) {
        get().notify("Some tabs could not be restored.", "error");
      }
      scheduleTabs(get);
      set({ busy: false });
    } catch (error) {
      set({ busy: false });
      get().notify(errorMessage(error), "error");
    }
  },

  createWorkspace: async (name, parent) => {
    try {
      const saved = await get().saveAll();
      if (!saved && get().workspace) {
        get().notify("Could not save the current note; workspace creation cancelled.", "error");
        return;
      }
      if (tabTimer) {
        clearTimeout(tabTimer);
        tabTimer = null;
      }
      const snapshot = parent ? await api.createWorkspaceIn(name, parent) : await api.createWorkspace(name);
      const workspaces = list(await api.listWorkspaces());
      set({ workspaces, workspace: snapshot.workspace });
      for (const timer of saveTimers.values()) clearTimeout(timer);
      saveTimers.clear();
      saveChains.clear();
      pageLoads.clear();
      editVersions.clear();
      savedVersions.clear();
      savedJson.clear();
      editorBridge.forgetAll();
      const normalized = normalizeSnapshot(snapshot);
      set({
        closedTabs: [],
        pages: normalized.pages,
        favorites: normalized.favorites,
        recent: normalized.recent,
        tabs: normalized.tabs,
        homeTabs: normalized.homeTabs,
        homeViews: normalized.homeViews,
        homePrefs: normalized.homePrefs,
        layout: normalized.layout,
        focusedPaneId: normalized.focusedPaneId,
        maximizedPaneId: normalized.maximizedPaneId,
        trash: normalized.trash,
        activeTabId: normalized.activeTabId,
        activePageId: normalized.active,
        history: normalized.active ? [normalized.active] : [],
        historyIndex: normalized.active ? 0 : -1,
        documents: {},
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      });
      await Promise.all(pageTabs(normalized.tabs).map((pageId) => get().ensurePageLoaded(pageId)));
      if (normalized.active) void get().refreshBacklinks();
      scheduleTabs(get);
      get().notify(`Created ${snapshot.workspace.name}`, "success");
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  renameWorkspace: async (id, name) => {
    try {
      const workspace = await api.renameWorkspace(id, name);
      set({
        workspaces: get().workspaces.map((item) => (item.id === workspace.id ? workspace : item)),
        workspace: get().workspace?.id === workspace.id ? workspace : get().workspace,
      });
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  deleteWorkspace: async (id) => {
    if (get().workspace?.id === id) {
      get().notify("Switch to another workspace before deleting this one.", "error");
      return false;
    }
    try {
      const deleted = await api.deleteWorkspace(id);
      set({ workspaces: get().workspaces.filter((item) => item.id !== id) });
      get().notify(`Moved “${deleted.name}” to Deleted workspaces.`, "success");
      return true;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
  },

  ensurePageLoaded: async (pageId) => {
    const existing = get().documents[pageId];
    if (existing) return existing;
    const pending = pageLoads.get(pageId);
    if (pending) return pending;
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return null;
    const promise = (async () => {
      try {
        const doc = await api.openPage(workspaceId, pageId);
        if (get().workspace?.id !== workspaceId) return null;
        const loaded = parseDocument(doc, workspaceId);
        editVersions.set(pageId, 0);
        savedVersions.set(pageId, 0);
        savedJson.delete(pageId);
        set((state) => ({ documents: { ...state.documents, [pageId]: loaded } }));
        return loaded;
      } catch (error) {
        get().notify(errorMessage(error), "error");
        return null;
      } finally {
        pageLoads.delete(pageId);
      }
    })();
    pageLoads.set(pageId, promise);
    return promise;
  },

  reloadPage: async (pageId) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    clearTimersFor(pageId);
    const doc = await api.openPage(workspaceId, pageId);
    if (get().workspace?.id !== workspaceId) return;
    const loaded = parseDocument(doc, workspaceId);
    loaded.loadVersion = (get().documents[pageId]?.loadVersion ?? 0) + 1;
    // An editor that went away before the reload never comes back with its text.
    editorBridge.forget(pageId);
    savedJson.delete(pageId);
    editVersions.set(pageId, 0);
    savedVersions.set(pageId, 0);
    set((state) => ({ documents: { ...state.documents, [pageId]: loaded }, outline: [] }));
  },

  selectPage: async (pageId, options) => {
    const page = get().pages.find((item) => item.id === pageId);
    if (!page) return;
    const previous = get().activePageId;
    if (options?.replace && previous && previous !== pageId && get().documents[previous]) void get().saveNow(previous);
    const opened = openTabInLayout(get(), pageId, options?.replace);
    // Re-selecting the page already in front (a self-link, its sidebar row)
    // must keep its outline and counts: the editor will not publish them again.
    const switching = get().activePageId !== pageId;
    set((state) => {
      const next: Partial<AppState> = {
        ...layoutPatch(state, opened.layout, opened.focusedPaneId),
        ...(switching ? { outline: [], backlinks: [], liveWordCount: 0, liveBlockCount: 0 } : {}),
        recent: [page, ...state.recent.filter((item) => item.id !== pageId)].slice(0, 12),
      };
      if (opened.replacedHomeTab) next.homeTabs = withoutHomeTab(state.homeTabs, opened.replacedHomeTab);
      if (options?.recordHistory !== false) {
        const pushed = pushHistory(state.history, state.historyIndex, pageId);
        next.history = pushed.history;
        next.historyIndex = pushed.historyIndex;
      }
      return next;
    });
    await get().ensurePageLoaded(pageId);
    void get().refreshBacklinks();
    scheduleTabs(get);
  },

  selectTab: (tabId) => {
    const state = get();
    const pane = paneOfTab(state.layout, tabId);
    if (!pane) return;
    if (!isVirtualTab(tabId)) {
      void get().selectPage(tabId);
      return;
    }
    set((current) => ({
      ...layoutPatch(current, updatePane(current.layout, pane.id, (item) => ({ ...item, activeTabId: tabId })), pane.id),
      outline: [],
      backlinks: [],
      liveWordCount: 0,
      liveBlockCount: 0,
    }));
    scheduleTabs(get);
  },

  openHomeTab: (settings, paneId) => {
    const tabId = createHomeTabId();
    const homeSettings = normalizeHomeTabSettings(settings ?? newHomeTabSettings(get()));
    set((state) => {
      const layout = addTabToPane(state.layout, paneId ?? state.focusedPaneId, tabId);
      const pane = paneOfTab(layout, tabId);
      return {
        ...layoutPatch(state, layout, pane?.id),
        homeTabs: { ...state.homeTabs, [tabId]: homeSettings },
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      };
    });
    scheduleTabs(get);
  },

  openWebTab: (paneId) => {
    const tabId = createWebTabId();
    set((state) => {
      const layout = addTabToPane(state.layout, paneId ?? state.focusedPaneId, tabId);
      const pane = paneOfTab(layout, tabId);
      return {
        ...layoutPatch(state, layout, pane?.id),
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      };
    });
    scheduleTabs(get);
    return tabId;
  },

  openTerminalTab: (paneId) => {
    const tabId = createTerminalTabId();
    set((state) => {
      const layout = addTabToPane(state.layout, paneId ?? state.focusedPaneId, tabId);
      const pane = paneOfTab(layout, tabId);
      return {
        ...layoutPatch(state, layout, pane?.id),
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      };
    });
    scheduleTabs(get);
    return tabId;
  },

  openGraphTab: (paneId) => {
    if (paneOfTab(get().layout, GRAPH_TAB_ID)) {
      get().selectTab(GRAPH_TAB_ID);
      return;
    }
    set((state) => {
      const layout = addTabToPane(state.layout, paneId ?? state.focusedPaneId, GRAPH_TAB_ID);
      const pane = paneOfTab(layout, GRAPH_TAB_ID);
      return {
        ...layoutPatch(state, layout, pane?.id),
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      };
    });
    scheduleTabs(get);
  },

  openCollectionTab: (collection, paneId) => {
    const tabId = collectionTabId(collection);
    if (paneOfTab(get().layout, tabId)) {
      get().selectTab(tabId);
      return;
    }
    set((state) => {
      // A Library tab in front is reused: picking another kind swaps what it
      // shows instead of piling up tabs.
      const target = findPane(state.layout, paneId ?? state.focusedPaneId) ?? firstPane(state.layout);
      const reuse = target && isCollectionTab(target.activeTabId) && target.tabs.includes(target.activeTabId) ? target.activeTabId : "";
      const layout = target && reuse
        ? updatePane(state.layout, target.id, (pane) => ({ ...pane, tabs: pane.tabs.map((id) => (id === reuse ? tabId : id)), activeTabId: tabId }))
        : addTabToPane(state.layout, paneId ?? state.focusedPaneId, tabId);
      const pane = paneOfTab(layout, tabId);
      return {
        ...layoutPatch(state, layout, pane?.id),
        outline: [],
        backlinks: [],
        liveWordCount: 0,
        liveBlockCount: 0,
      };
    });
    scheduleTabs(get);
  },

  updateHomeTab: (tabId, patch) => {
    if (!isHomeTab(tabId) || !paneOfTab(get().layout, tabId)) return;
    set((state) => {
      const settings = normalizeHomeTabSettings({ ...state.homeTabs[tabId], ...patch });
      let homeViews = state.homeViews;
      if (settings.template === "custom" && !homeViews.some((view) => view.id === settings.view)) {
        if (!homeViews.length) homeViews = [makeCustomView(nextViewName(homeViews))];
        settings.view = homeViews[0].id;
      }
      return { homeTabs: { ...state.homeTabs, [tabId]: settings }, homeViews };
    });
    scheduleTabs(get);
  },
  createHomeView: (layout, name) => {
    const views = get().homeViews;
    const source = layout ? (normalizeCustomLayout(layout) ?? defaultCustomLayout()) : defaultCustomLayout();
    const view = makeCustomView((name ?? "").trim() || nextViewName(views), source);
    set({ homeViews: [...views, view].slice(-16) });
    scheduleTabs(get);
    return view.id;
  },
  updateHomeView: (viewId, patch) => {
    let changed = false;
    set((state) => ({
      homeViews: state.homeViews.map((view) => {
        if (view.id !== viewId) return view;
        const next = normalizeCustomView({ ...view, ...patch, id: view.id });
        if (!next) return view;
        changed = true;
        return next;
      }),
    }));
    if (changed) scheduleTabs(get);
  },
  duplicateHomeView: (viewId) => {
    const views = get().homeViews;
    const source = views.find((view) => view.id === viewId);
    if (!source || views.length >= 16) return undefined;
    const copy = makeCustomView(nextViewName(views, `${source.name} copy`.slice(0, 34)), source);
    set((state) => {
      const background = state.homePrefs.backgrounds[viewId];
      return {
        homeViews: [...views, copy],
        homePrefs: background ? { ...state.homePrefs, backgrounds: { ...state.homePrefs.backgrounds, [copy.id]: structuredClone(background) } } : state.homePrefs,
      };
    });
    scheduleTabs(get);
    return copy.id;
  },
  removeHomeView: (viewId) => {
    set((state) => {
      const homeTabs: Record<string, HomeTabSettings> = {};
      for (const [tabId, settings] of Object.entries(state.homeTabs)) {
        homeTabs[tabId] = settings.view === viewId ? normalizeHomeTabSettings({ ...settings, template: "desk", view: undefined }) : settings;
      }
      const backgrounds = { ...state.homePrefs.backgrounds };
      delete backgrounds[viewId];
      const homePrefs: HomePrefs = { ...state.homePrefs, backgrounds };
      if (homePrefs.defaultView === viewId) delete homePrefs.defaultView;
      return { homeViews: state.homeViews.filter((view) => view.id !== viewId), homeTabs, homePrefs };
    });
    scheduleTabs(get);
  },
  setHomeBackground: (viewKey, patch) => {
    set((state) => {
      const current = backgroundForView(state.homePrefs, viewKey);
      const next = normalizeHomeBackground({ ...current, ...patch });
      const backgrounds = { ...state.homePrefs.backgrounds };
      if (next.background === DEFAULT_HOME_BACKGROUND.background && !next.color && !next.gradient && !next.ascii) delete backgrounds[viewKey];
      else backgrounds[viewKey] = next;
      return { homePrefs: { ...state.homePrefs, backgrounds } };
    });
    scheduleTabs(get);
  },
  setDefaultHomeView: (viewKey) => {
    set((state) => {
      const homePrefs: HomePrefs = { ...state.homePrefs };
      if (viewKey && viewKey !== "desk") homePrefs.defaultView = viewKey;
      else delete homePrefs.defaultView;
      return { homePrefs };
    });
    scheduleTabs(get);
  },

  goBack: () => {
    const { history, historyIndex, pages } = get();
    let index = historyIndex - 1;
    while (index >= 0 && !pages.some((page) => page.id === history[index])) index -= 1;
    if (index < 0) return;
    set({ historyIndex: index });
    void get().selectPage(history[index], { recordHistory: false });
  },

  goForward: () => {
    const { history, historyIndex, pages } = get();
    let index = historyIndex + 1;
    while (index < history.length && !pages.some((page) => page.id === history[index])) index += 1;
    if (index >= history.length) return;
    set({ historyIndex: index });
    void get().selectPage(history[index], { recordHistory: false });
  },

  createPage: async (parentId = "") => {
    await get().createItem("page", parentId);
  },

  openDailyNote: (offsetDays = 0) => get().openDailyNoteFor(addDays(new Date(), offsetDays)),

  openDailyNoteFor: async (day) => {
    await get().ensureDailyNote(day, true);
  },

  ensureDailyNote: async (day, open) => {
    const title = dailyNoteTitle(day);
    const pending = dailyNoteInFlight.get(title);
    if (pending) {
      const page = await pending;
      if (page && open) await get().selectPage(page.id);
      return page;
    }
    const run = async (): Promise<PageMeta | null> => {
      if (!get().workspace) return null;
      let folder = findJournalFolder(get().pages);
      if (folder) {
        const existing = findDailyNote(get().pages, folder.id, title);
        if (existing) {
          if (open) await get().selectPage(existing.id);
          return existing;
        }
      } else {
        folder = (await get().createItem("folder", "", { title: JOURNAL_FOLDER_TITLE, open: false })) ?? undefined;
        if (!folder) return null;
      }
      const before = dailyNoteInsertBefore(get().pages, folder.id, title);
      const template = dailyNoteTemplate(get().pages);
      const created = template
        ? await get().createFromTemplate(template.id, { parentId: folder.id, title, day, open })
        : await get().createItem("page", folder.id, { title, open });
      if (created && before) await get().movePage(created.id, folder.id, before);
      return created ? (get().pages.find((page) => page.id === created.id) ?? created) : null;
    };
    const promise = run().finally(() => {
      dailyNoteInFlight.delete(title);
    });
    dailyNoteInFlight.set(title, promise);
    return promise;
  },

  captureToDailyNote: async (text, asTask) => {
    if (!get().workspace) return false;
    const blocks = captureBlocks(text, asTask);
    if (blocks.length === 0) return false;
    // The day is taken at submit time, so a capture typed across midnight lands in the new day.
    const note = await get().ensureDailyNote(new Date(), false);
    if (!note) return false;
    const current = get().pages.find((page) => page.id === note.id) ?? note;
    if (isPageReadOnly(current.data)) {
      get().notify(`“${current.title}” is locked. Unlock it to add to it.`, "error");
      return false;
    }
    const updated = await get().appendBlocksToPage(note.id, JSON.stringify(blocks));
    if (!updated) return false;
    get().notify(`Added to ${current.title}`, "success");
    return true;
  },

  createFromTemplate: async (templateId, options = {}) => {
    const workspaceId = get().workspace?.id;
    const template = get().pages.find((page) => page.id === templateId);
    if (!workspaceId || !template) return null;
    try {
      // The template may be open with edits still in the save debounce.
      await get().saveNow(templateId);
      const source = await api.openPage(workspaceId, templateId);
      if (get().workspace?.id !== workspaceId) return null;
      const values = templateValues(new Date(), options.day);
      const title = options.title ?? templatePageTitle(template, values);
      const docJson = fillTemplateDoc(source.docJson, { ...values, title });
      const created = await get().createItem("page", options.parentId ?? "", { title, open: false, data: options.data });
      if (!created) return null;
      if (docJson && docJson !== "[]") {
        const revision = get().documents[created.id]?.revision ?? 1;
        const result = await api.savePage(workspaceId, created.id, docJson, revision);
        set((state) => {
          const doc = state.documents[created.id];
          if (!doc) return {};
          const next = { ...doc, docJson, revision: result.revision, updatedAt: result.updatedAt, wordCount: result.wordCount, blockCount: result.blockCount };
          return { documents: { ...state.documents, [created.id]: next } };
        });
      }
      if (template.icon || template.cover) await get().setPageAppearance(created.id, template.icon, template.cover);
      if (options.open !== false) await get().selectPage(created.id);
      return get().pages.find((page) => page.id === created.id) ?? created;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return null;
    }
  },

  applyTemplate: async (templateId, pageId) => {
    const workspaceId = get().workspace?.id;
    const template = pageFromState(get(), templateId);
    if (!workspaceId || !template || !pageFromState(get(), pageId)) return false;
    try {
      await flushTitleDrafts(pageId);
      const page = pageFromState(get(), pageId);
      if (!page) return false;
      if (isPageReadOnly(page.data)) {
        get().notify("This page is locked. Unlock it to use a template.", "error");
        return false;
      }
      // The template may be open with edits still in the save debounce.
      await get().saveNow(templateId);
      const source = await api.openPage(workspaceId, templateId);
      if (get().workspace?.id !== workspaceId) return false;
      const values = templateValues(new Date());
      const ownTitle = page.title.trim();
      const title = ownTitle || templatePageTitle(template, values);
      const docJson = fillTemplateDoc(source.docJson, { ...values, title });
      if (!docJson) {
        get().notify(`“${template.title || "Untitled"}” could not be read as a template.`, "error");
        return false;
      }
      const handle = editorBridge.get(pageId);
      if (handle && !isBlankDocument(handle.getJSON())) {
        get().notify("This page already has content, so the template was not added.", "error");
        return false;
      }
      if (!handle?.replaceDocument?.(docJson)) {
        get().notify("The page isn't ready yet. Try again in a moment.", "error");
        return false;
      }
      if (!ownTitle && title) await get().renamePage(pageId, title);
      if (!page.icon && !page.cover && (template.icon || template.cover)) await get().setPageAppearance(pageId, template.icon, template.cover);
      return true;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
  },

  extractBlocksToPage: async (sourcePageId, blocksJson, title) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId || !get().pages.some((page) => page.id === sourcePageId)) return null;
    try {
      const created = await get().createItem("page", sourcePageId, { title, open: false });
      if (!created) return null;
      if (blocksJson && blocksJson !== "[]") {
        const revision = get().documents[created.id]?.revision ?? 1;
        const result = await api.savePage(workspaceId, created.id, blocksJson, revision).catch(async (error) => {
          // Don't leave an empty page behind when its blocks could not be written.
          await get().trashPage(created.id, { quiet: true }).catch(() => undefined);
          throw error;
        });
        set((state) => {
          const doc = state.documents[created.id];
          if (!doc) return {};
          const next = { ...doc, docJson: blocksJson, revision: result.revision, updatedAt: result.updatedAt, wordCount: result.wordCount, blockCount: result.blockCount };
          return { documents: { ...state.documents, [created.id]: next } };
        });
      }
      return get().pages.find((page) => page.id === created.id) ?? created;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return null;
    }
  },

  appendBlocksToPage: async (targetPageId, blocksJson) => {
    const workspaceId = get().workspace?.id;
    const target = get().pages.find((page) => page.id === targetPageId);
    if (!workspaceId || !target || target.kind !== "page" || target.deletedAt) {
      get().notify("That page can't take blocks.", "error");
      return null;
    }
    if (isPageReadOnly(target.data)) {
      get().notify(`“${target.title || "Untitled"}” is locked. Unlock it to add to it.`, "error");
      return null;
    }
    try {
      if (get().documents[targetPageId] && !(await get().saveNow(targetPageId))) return null;
      const doc = await api.openPage(workspaceId, targetPageId);
      const result = await api.savePage(workspaceId, targetPageId, appendBlocksToDoc(doc.docJson, blocksJson), doc.revision);
      if (get().workspace?.id !== workspaceId) return null;
      set((state) => ({ pages: state.pages.map((page) => (page.id === targetPageId ? { ...page, updatedAt: result.updatedAt } : page)) }));
      if (get().documents[targetPageId]) await get().reloadPage(targetPageId);
      return get().pages.find((page) => page.id === targetPageId) ?? target;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return null;
    }
  },

  setTaskDue: async (pageId, edits) => {
    const workspaceId = get().workspace?.id;
    const page = get().pages.find((item) => item.id === pageId);
    if (!workspaceId || !page || page.deletedAt || edits.length === 0) return false;
    if (isPageReadOnly(page.data)) {
      get().notify(`“${page.title || "Untitled"}” is locked. Unlock it to change its tasks.`, "error");
      return false;
    }
    try {
      if (get().documents[pageId] && !(await get().saveNow(pageId))) return false;
      const doc = await api.openPage(workspaceId, pageId);
      const pages = get().pages;
      const titles = new Map(pages.filter((item) => !item.deletedAt).map((item) => [item.id, item.title]));
      const journal = findJournalFolder(pages);
      const result = setTaskDuesInDoc(doc.docJson, edits, {
        titleOf: (id) => titles.get(id),
        dailyNoteFor: (iso) => (journal ? findDailyNote(pages, journal.id, iso)?.id : undefined),
      });
      if (result.problem) get().notify(result.problem, "error");
      if (!result.changed) return false;
      const saved = await api.savePage(workspaceId, pageId, result.docJson, doc.revision);
      if (get().workspace?.id !== workspaceId) return false;
      set((state) => ({ pages: state.pages.map((item) => (item.id === pageId ? { ...item, updatedAt: saved.updatedAt } : item)) }));
      if (get().documents[pageId]) await get().reloadPage(pageId);
      return true;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
  },

  completeRecurringTask: async (pageId, blockId) => {
    const workspaceId = get().workspace?.id;
    const page = get().pages.find((item) => item.id === pageId);
    if (!workspaceId || !page || page.deletedAt) return false;
    if (isPageReadOnly(page.data)) {
      get().notify(`“${page.title || "Untitled"}” is locked. Unlock it to change its tasks.`, "error");
      return false;
    }
    try {
      if (get().documents[pageId] && !(await get().saveNow(pageId))) return false;
      const doc = await api.openPage(workspaceId, pageId);
      const result = completeRecurringInDoc(doc.docJson, blockId, taskOptionsFor(get().pages));
      if (result.problem) get().notify(result.problem, "error");
      if (!result.changed) return false;
      const saved = await api.savePage(workspaceId, pageId, result.docJson, doc.revision);
      if (get().workspace?.id !== workspaceId) return false;
      set((state) => ({ pages: state.pages.map((item) => (item.id === pageId ? { ...item, updatedAt: saved.updatedAt } : item)) }));
      if (get().documents[pageId]) await get().reloadPage(pageId);
      if (result.nextDue) get().notify(nextDueMessage(result.nextDue), "success");
      return true;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
  },

  saveAsTemplate: async (pageId) => {
    const workspaceId = get().workspace?.id;
    const page = get().pages.find((item) => item.id === pageId);
    if (!workspaceId || !page || page.kind !== "page") return;
    if (isTemplate(get().pages, page)) {
      get().notify("This page is already a template.");
      return;
    }
    try {
      let folder = findTemplatesFolder(get().pages);
      if (!folder) {
        folder = (await get().createItem("folder", "", { title: TEMPLATES_FOLDER_TITLE, open: false })) ?? undefined;
        if (!folder) return;
      }
      await get().saveNow(pageId);
      const result = await api.duplicatePage(workspaceId, pageId);
      if (get().workspace?.id !== workspaceId) return;
      set(snapshotPatch(result.snapshot, get()));
      await get().movePage(result.pageId, folder.id, "");
      await get().renamePage(result.pageId, page.title);
      get().notify(`Saved "${page.title || "Untitled"}" as a template. Use "New page from template" to start a page from it.`, "success");
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  stepDailyNote: async (direction) => {
    const { pages, activePageId } = get();
    const current = pages.find((page) => page.id === activePageId);
    const folder = findJournalFolder(pages);
    if (!folder || !current || !isDailyNote(pages, current)) {
      get().notify("Open a daily note first, then step to the previous or next one.");
      return;
    }
    const next = adjacentDailyNote(pages, folder.id, current.title.trim(), direction);
    if (!next) {
      get().notify(direction < 0 ? "This is your first daily note." : "There's no later daily note.");
      return;
    }
    await get().selectPage(next.id);
  },

  createItem: async (kind, parentId = "", options = {}) => {
    const open = options.open ?? kind !== "folder";
    try {
      const active = get().activePageId;
      if (open && active) await get().saveNow(active);
      const workspaceId = get().workspace?.id;
      if (!workspaceId) return null;
      const doc = await api.createItem(workspaceId, parentId, kind, options.title ?? "", options.data ?? "");
      if (get().workspace?.id !== workspaceId) return null;
      const loaded = parseDocument(doc, workspaceId);
      editVersions.set(loaded.id, 0);
      savedVersions.set(loaded.id, 0);
      const meta: PageMeta = {
        id: loaded.id,
        parentId: loaded.parentId,
        title: loaded.title,
        icon: loaded.icon,
        cover: loaded.cover,
        position: doc.position,
        updatedAt: loaded.updatedAt,
        createdAt: loaded.createdAt,
        kind: doc.kind,
        data: doc.data,
      };
      if (!open) {
        set((state) => ({
          pages: [...state.pages, meta],
          documents: { ...state.documents, [loaded.id]: loaded },
        }));
        return meta;
      }
      set((state) => {
        const pushed = pushHistory(state.history, state.historyIndex, loaded.id);
        const opened = openTabInLayout(state, loaded.id);
        return {
          pages: [...state.pages, meta],
          documents: { ...state.documents, [loaded.id]: loaded },
          ...layoutPatch(state, opened.layout, opened.focusedPaneId),
          ...(opened.replacedHomeTab ? { homeTabs: withoutHomeTab(state.homeTabs, opened.replacedHomeTab) } : {}),
          history: pushed.history,
          historyIndex: pushed.historyIndex,
          outline: [],
          backlinks: [],
          recent: [meta, ...state.recent.filter((item) => item.id !== loaded.id)].slice(0, 12),
        };
      });
      scheduleTabs(get);
      return meta;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return null;
    }
  },

  createItems: async (kind, parentId, items) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) throw new Error("No workspace is open.");
    if (!items.length) return [];
    const created = await api.createItems(workspaceId, parentId, kind, items.map((item) => ({ title: item.title ?? "", data: item.data ?? "" })));
    if (get().workspace?.id !== workspaceId) return [];
    const metas: PageMeta[] = (created ?? []).map((doc) => ({
      id: doc.id,
      parentId: doc.parentId,
      title: doc.title,
      icon: doc.icon,
      cover: doc.cover,
      position: doc.position,
      updatedAt: doc.updatedAt,
      createdAt: doc.createdAt,
      kind: doc.kind,
      data: doc.data,
    }));
    set((state) => ({ pages: [...state.pages, ...metas] }));
    return metas;
  },

  setPageData: async (pageId, rawData) => {
    const workspaceId = get().workspace?.id;
    const previous = get().pages.find((item) => item.id === pageId);
    // Writers that rebuild the data from their own part keep the title's mentions.
    const data = previous ? keepTitleMentions(previous.data, rawData) : rawData;
    if (!workspaceId || !previous || previous.data === data) return;
    const version = (dataVersions.get(pageId) ?? 0) + 1;
    dataVersions.set(pageId, version);
    const apply = (value: string, updatedAt?: string) => {
      set((state) => ({
        pages: state.pages.map((item) =>
          item.id === pageId ? { ...item, data: value, ...(updatedAt ? { updatedAt } : {}) } : item,
        ),
      }));
    };
    apply(data, new Date().toISOString());
    const run = async () => {
      try {
        const meta = await api.setPageData(workspaceId, pageId, data);
        if (get().workspace?.id !== workspaceId) return;
        // Only the newest write may settle the timestamp.
        if (dataVersions.get(pageId) === version) apply(meta.data, meta.updatedAt);
      } catch (error) {
        if (dataVersions.get(pageId) === version) apply(previous.data, previous.updatedAt);
        get().notify(errorMessage(error), "error");
      }
    };
    const queued = (dataQueues.get(pageId) ?? Promise.resolve()).then(run, run);
    dataQueues.set(pageId, queued);
    await queued;
    if (dataQueues.get(pageId) === queued) dataQueues.delete(pageId);
  },

  setPageReadOnly: async (pageId, readOnly) => {
    const page = get().pages.find((item) => item.id === pageId);
    if (!page || page.kind !== "page" || isPageReadOnly(page.data) === readOnly) return;
    // What is typed before the lock is kept, not lost when the editor stops taking edits.
    if (readOnly && get().documents[pageId]) await get().saveNow(pageId);
    const current = get().pages.find((item) => item.id === pageId);
    if (!current) return;
    await get().setPageData(pageId, withPageReadOnly(current.data, readOnly));
  },

  closeTab: async (tabId) => {
    const initialPane = paneOfTab(get().layout, tabId);
    if (!initialPane) return;
    const closingHome = isHomeTab(tabId);
    if (!isVirtualTab(tabId)) {
      if (!(await flushTitleDrafts(tabId))) return;
      clearTimersFor(tabId);
      const ok = await get().saveNow(tabId);
      if (!ok) return;
    }
    // Layout can change while a page save is in flight.
    const state = get();
    const pane = paneOfTab(state.layout, tabId);
    if (!pane) return;
    closeTerminalSession(tabId);
    if (!isVirtualTab(tabId) && state.pages.some((page) => page.id === tabId)) {
      set((current) => ({ closedTabs: pushClosed(current.closedTabs, { pageId: tabId, paneId: pane.id }) }));
    }
    const panes = paneList(state.layout);
    const paneIndex = panes.findIndex((item) => item.id === pane.id);
    const isLastPane = panes.length === 1;
    const isLastTabOfPane = pane.tabs.length === 1;
    const wasActive = state.activeTabId === tabId;

    if (isLastPane && isLastTabOfPane) {
      // Closing the final page leaves a fresh Home tab. A lone Home tab is the
      // resting state, so it stays put.
      if (closingHome) return;
      const home = createHomeTabId();
      set((current) => {
        const aligned = alignHistory(current.history.filter((id) => id !== tabId), "");
        return {
          ...layoutPatch(current, layoutFromTabs([home], home), "", ""),
          homeTabs: { ...withoutHomeTab(current.homeTabs, tabId), [home]: newHomeTabSettings(current) },
          history: aligned.history,
          historyIndex: aligned.historyIndex,
          outline: [],
          backlinks: [],
          liveWordCount: 0,
          liveBlockCount: 0,
        };
      });
      scheduleTabs(get);
      return;
    }

    const next = removeTabFromLayout(state.layout, tabId);
    if (!next) return;
    const nextPanes = paneList(next);
    const nextPane =
      nextPanes.find((item) => item.id === pane.id) ??
      nextPanes[Math.max(0, Math.min(nextPanes.length - 1, paneIndex - 1))] ??
      nextPanes[0];
    const nextTab = nextPane.activeTabId;
    const nextPage = pageIdForTab(nextTab);
    const activeChanged = wasActive && nextTab !== state.activeTabId;
    set((current) => {
      const aligned = alignHistory(current.history.filter((id) => id !== tabId), nextPage);
      return {
        ...layoutPatch(current, next, nextPane.id),
        homeTabs: withoutHomeTab(current.homeTabs, tabId),
        history: aligned.history,
        historyIndex: aligned.historyIndex,
        ...(nextTab !== current.activeTabId ? { outline: [], backlinks: [], liveWordCount: 0, liveBlockCount: 0 } : {}),
      };
    });
    if (activeChanged && nextPage) {
      await get().ensurePageLoaded(nextPage);
      void get().refreshBacklinks();
    }
    scheduleTabs(get);
  },

  reopenClosedTab: async () => {
    const state = get();
    const open = new Set(paneList(state.layout).flatMap((pane) => pane.tabs));
    const { entry, rest } = popReopenable(state.closedTabs, state.pages, open);
    set({ closedTabs: rest });
    if (!entry) {
      state.notify("No closed tabs to reopen.", "info");
      return;
    }
    if (entry.paneId !== state.focusedPaneId && findPane(state.layout, entry.paneId)) get().focusPane(entry.paneId);
    await get().selectPage(entry.pageId);
  },

  renamePage: async (pageId, title) => {
    const clean = title.trim().slice(0, 300) || "Untitled";
    const earlier = renamesInFlight.get(pageId);
    if (earlier) await earlier;
    const current = get().pages.find((item) => item.id === pageId);
    if (current && current.title === clean) return true;
    const previousTitle = current?.title;
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return false;
    set((state) => ({
      pages: state.pages.map((item) => (item.id === pageId ? { ...item, title: clean } : item)),
      documents: state.documents[pageId]
        ? { ...state.documents, [pageId]: { ...state.documents[pageId], title: clean } }
        : state.documents,
    }));
    const request = (async () => {
      try {
        const meta = await api.renamePage(workspaceId, pageId, clean);
        if (get().workspace?.id !== workspaceId) return true;
        set((state) => ({
          // A rename does not change the data; ours may be newer (a write still on its way).
          pages: state.pages.map((item) => (item.id === pageId ? { ...meta, data: item.data } : item)),
          documents: state.documents[pageId]
            ? { ...state.documents, [pageId]: { ...state.documents[pageId], title: meta.title } }
            : state.documents,
          recent: state.recent.map((item) => (item.id === pageId ? { ...item, title: meta.title } : item)),
        }));
        if (get().activePageId === pageId) void get().refreshBacklinks();
        void retitleMentioning(get, pageId, meta.title);
        return true;
      } catch (error) {
        // Put the saved title back so the typed one still reads as unsaved
        // and the next save or close tries it again.
        if (previousTitle !== undefined && get().workspace?.id === workspaceId) {
          set((state) => ({
            pages: state.pages.map((item) => (item.id === pageId && item.title === clean ? { ...item, title: previousTitle } : item)),
            documents:
              state.documents[pageId]?.title === clean
                ? { ...state.documents, [pageId]: { ...state.documents[pageId], title: previousTitle } }
                : state.documents,
          }));
        }
        get().notify(errorMessage(error), "error");
        return false;
      }
    })();
    renamesInFlight.set(pageId, request);
    try {
      return await request;
    } finally {
      if (renamesInFlight.get(pageId) === request) renamesInFlight.delete(pageId);
    }
  },

  setPageAppearance: async (pageId, icon, cover) => {
    const workspaceId = get().workspace?.id;
    const previous = get().pages.find((item) => item.id === pageId);
    if (!workspaceId || !previous) return;
    if (previous.icon === icon && previous.cover === cover) return;
    const apply = (meta: PageMeta) => {
      set((state) => ({
        pages: state.pages.map((item) =>
          item.id === pageId ? { ...item, icon: meta.icon, cover: meta.cover, updatedAt: meta.updatedAt } : item,
        ),
        recent: state.recent.map((item) =>
          item.id === pageId ? { ...item, icon: meta.icon, cover: meta.cover, updatedAt: meta.updatedAt } : item,
        ),
        trash: state.trash.map((item) => (item.id === pageId ? { ...item, icon: meta.icon, cover: meta.cover } : item)),
        documents: state.documents[pageId]
          ? {
              ...state.documents,
              [pageId]: {
                ...state.documents[pageId],
                icon: meta.icon,
                cover: meta.cover,
                updatedAt: meta.updatedAt,
              },
            }
          : state.documents,
      }));
    };
    // The picker should feel immediate; the local database write is quick and
    // the previous value is restored if it fails.
    apply({ ...previous, icon, cover });
    try {
      const meta = await api.setPageAppearance(workspaceId, pageId, icon, cover);
      if (get().workspace?.id !== workspaceId) return;
      apply(meta);
    } catch (error) {
      apply(previous);
      get().notify(errorMessage(error), "error");
    }
  },

  trashPage: async (pageId, options) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return false;
    const title = get().pages.find((page) => page.id === pageId)?.title || "Untitled";
    const wasActive = get().activePageId === pageId;
    try {
      await get().saveNow(pageId);
      const snapshot = await api.trashPage(workspaceId, pageId);
      if (get().workspace?.id !== workspaceId) return false;
      set(snapshotPatch(snapshot, get()));
      if (get().activePageId) {
        await get().ensurePageLoaded(get().activePageId);
        void get().refreshBacklinks();
      }
      scheduleTabs(get);
      if (!options?.quiet) {
        get().notify(`“${title}” moved to trash.`, "info", {
          label: "Undo",
          undo: true,
          run: () => void get().restorePage(pageId, { activate: wasActive, quiet: true }),
        });
      }
      return true;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
  },

  restorePage: async (pageId, options) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return false;
    const activate = options?.activate !== false;
    try {
      const snapshot = await api.restorePage(workspaceId, pageId);
      if (get().workspace?.id !== workspaceId) return false;
      set(snapshotPatch(snapshot, get()));
      if (activate) {
        set(activatePagePatch(get(), pageId));
        await get().ensurePageLoaded(pageId);
        void get().refreshBacklinks();
      }
      scheduleTabs(get);
      if (!options?.quiet) get().notify("Page restored.", "success");
      return true;
    } catch (error) {
      // Trash retention may have emptied it since the list was drawn: show the trash as it is now.
      await get().refreshTrash();
      const gone = get().workspace?.id === workspaceId && !trashedFromState(get(), pageId) && !pageFromState(get(), pageId);
      get().notify(gone ? "That page was already deleted from the trash." : errorMessage(error), "error");
      return false;
    }
  },

  refreshTrash: async () => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      const trash = list(await api.listTrash(workspaceId));
      if (get().workspace?.id === workspaceId) set({ trash });
    } catch (error) {
      console.warn("Could not list the trash", error);
    }
  },

  restorePages: async (pageIds) => {
    let restored = 0;
    for (const pageId of pageIds) {
      if (await get().restorePage(pageId, { activate: false, quiet: true })) restored += 1;
    }
    if (restored) get().notify(restored === 1 ? "Page restored." : `${restored} pages restored.`, "success");
    return restored;
  },

  deletePagePermanently: async (pageId) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      const snapshot = await api.deletePagePermanently(workspaceId, pageId);
      if (get().workspace?.id !== workspaceId) return;
      set(snapshotPatch(snapshot, get()));
      if (get().activePageId) await get().ensurePageLoaded(get().activePageId);
      scheduleTabs(get);
      get().notify("Page deleted permanently.", "info");
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  emptyTrash: async () => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      const snapshot = await api.emptyTrash(workspaceId);
      if (get().workspace?.id !== workspaceId) return;
      set(snapshotPatch(snapshot, get()));
      scheduleTabs(get);
      get().notify("Trash emptied.", "info");
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  duplicatePage: async (pageId, options) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return null;
    try {
      await get().saveNow(pageId);
      const result = await api.duplicatePage(workspaceId, pageId);
      if (get().workspace?.id !== workspaceId) return null;
      set(snapshotPatch(result.snapshot, get()));
      if (options?.open === false) return result.pageId;
      set(activatePagePatch(get(), result.pageId));
      await get().ensurePageLoaded(result.pageId);
      void get().refreshBacklinks();
      scheduleTabs(get);
      get().notify("Page duplicated.", "success");
      return result.pageId;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return null;
    }
  },

  movePage: async (pageId, newParentId, beforeId) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      const pages = await api.movePage(workspaceId, pageId, newParentId, beforeId);
      if (get().workspace?.id !== workspaceId) return;
      set((state) => ({ pages: mergeTree(list(pages), state.pages) }));
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  sortChildren: async (parentId, by) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    const before = siblingsInOrder(get().pages, parentId).map((page) => page.id);
    const ordered = sortedSiblingIds(get().pages, parentId, by);
    if (ordered.length < 2) return;
    if (sameOrder(before, ordered)) {
      get().notify("Already in that order.");
      return;
    }
    try {
      const pages = await api.reorderChildren(workspaceId, parentId, ordered);
      if (get().workspace?.id !== workspaceId) return;
      set((state) => ({ pages: mergeTree(list(pages), state.pages), lastSort: { workspaceId, parentId, previousIds: before } }));
      get().notify(`Sorted ${ordered.length} pages.`, "success", { label: "Undo", undo: true, run: () => void get().undoSortChildren() });
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  undoSortChildren: async () => {
    const last = get().lastSort;
    const workspaceId = get().workspace?.id;
    if (!last || last.workspaceId !== workspaceId) {
      get().notify("There is no page sort to undo.");
      return;
    }
    try {
      const pages = await api.reorderChildren(workspaceId, last.parentId, last.previousIds);
      if (get().workspace?.id !== workspaceId) return;
      set((state) => ({ pages: mergeTree(list(pages), state.pages), lastSort: null }));
      get().notify("Put the pages back in their earlier order.");
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  toggleFavorite: async (pageId) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      const favorite = await api.toggleFavorite(workspaceId, pageId);
      set((state) => ({
        favorites: favorite ? [...state.favorites, pageId] : state.favorites.filter((id) => id !== pageId),
      }));
    } catch (error) {
      get().notify(errorMessage(error), "error");
    }
  },

  focusPane: (paneId) => {
    if (get().focusedPaneId === paneId || !findPane(get().layout, paneId)) return;
    set((state) => layoutPatch(state, state.layout, paneId));
    scheduleTabs(get);
  },

  moveTab: (tabId, targetPaneId, beforeTabId) => {
    const state = get();
    if (!paneOfTab(state.layout, tabId)) return;
    const next = moveTabInLayout(state.layout, tabId, targetPaneId, beforeTabId);
    if (next === state.layout) return;
    set((current) => layoutPatch(current, next, targetPaneId));
    scheduleTabs(get);
  },

  dropTabInPane: (tabId, targetPaneId, zone) => {
    if (zone === "center") {
      get().moveTab(tabId, targetPaneId, null);
      return;
    }
    const state = get();
    if (!paneOfTab(state.layout, tabId)) return;
    const next = splitWithTab(state.layout, tabId, targetPaneId, zone);
    if (next === state.layout) return;
    // Splitting while maximized would put the new pane out of sight.
    set((current) => layoutPatch(current, next, paneOfTab(next, tabId)?.id, ""));
    scheduleTabs(get);
  },

  splitPane: (paneId, side) => {
    const state = get();
    if (!findPane(state.layout, paneId)) return;
    const tabId = createHomeTabId();
    const homeSettings = newHomeTabSettings(get());
    const next = splitPaneWith(state.layout, paneId, side, createPane([tabId], tabId));
    if (next === state.layout) return;
    set((current) => ({
      ...layoutPatch(current, next, paneOfTab(next, tabId)?.id, ""),
      homeTabs: { ...current.homeTabs, [tabId]: homeSettings },
      outline: [],
      backlinks: [],
      liveWordCount: 0,
      liveBlockCount: 0,
    }));
    scheduleTabs(get);
  },

  toggleMaximize: (paneId) => {
    const state = get();
    if (paneList(state.layout).length < 2 || !findPane(state.layout, paneId)) return;
    set((current) => ({
      ...layoutPatch(current, current.layout, paneId),
      maximizedPaneId: current.maximizedPaneId === paneId ? "" : paneId,
    }));
    scheduleTabs(get);
  },

  toggleFocusMode: (on) => {
    set((current) => ({ focusMode: on ?? !current.focusMode }));
  },

  closePane: (paneId) => {
    const state = get();
    const panes = paneList(state.layout);
    const pane = panes.find((item) => item.id === paneId);
    if (!pane) return;
    const paneIndex = panes.findIndex((item) => item.id === paneId);
    const closedHomeTabs = pane.tabs.filter((tabId) => isHomeTab(tabId));
    const closedPageTabs = pane.tabs.filter((tabId) => !isHomeTab(tabId));
    const stripHomeTabs = (settings: Record<string, HomeTabSettings>) =>
      closedHomeTabs.reduce((current, tabId) => withoutHomeTab(current, tabId), settings);

    if (panes.length === 1) {
      // The last pane cannot disappear; it resets to the resting Home tab.
      if (pane.tabs.length === 1 && isHomeTab(pane.tabs[0])) return;
      const home = createHomeTabId();
      const fresh = layoutFromTabs([home], home);
      set((current) => {
        const aligned = alignHistory(current.history.filter((id) => !closedPageTabs.includes(id)), "");
        return {
          ...layoutPatch(current, fresh, firstPane(fresh)?.id, ""),
          homeTabs: { ...stripHomeTabs(current.homeTabs), [home]: newHomeTabSettings(current) },
          history: aligned.history,
          historyIndex: aligned.historyIndex,
          outline: [],
          backlinks: [],
          liveWordCount: 0,
          liveBlockCount: 0,
        };
      });
      scheduleTabs(get);
      return;
    }

    const next = removePaneFromLayout(state.layout, paneId);
    if (!next) return;
    const nextPanes = paneList(next);
    const fallback = nextPanes[Math.max(0, Math.min(nextPanes.length - 1, paneIndex - 1))] ?? nextPanes[0];
    const focused = state.focusedPaneId === paneId ? fallback.id : state.focusedPaneId;
    const maximized = state.maximizedPaneId === paneId ? "" : state.maximizedPaneId;
    const focusedPane = nextPanes.find((item) => item.id === focused) ?? nextPanes[0];
    const nextPage = pageIdForTab(focusedPane.activeTabId);
    const activeChanged = state.activePageId !== nextPage;
    set((current) => {
      const aligned = alignHistory(current.history.filter((id) => !closedPageTabs.includes(id)), nextPage);
      return {
        ...layoutPatch(current, next, focused, maximized),
        homeTabs: stripHomeTabs(current.homeTabs),
        history: aligned.history,
        historyIndex: aligned.historyIndex,
      };
    });
    if (activeChanged && nextPage) {
      void get().ensurePageLoaded(nextPage);
      void get().refreshBacklinks();
    }
    scheduleTabs(get);
  },

  resizeSplit: (splitId, index, delta) => {
    if (!delta) return;
    set((current) => ({ layout: applySplitDelta(current.layout, splitId, index, delta) }));
    scheduleTabs(get);
  },

  resetSplit: (splitId) => {
    set((current) => ({ layout: resetSplitLayout(current.layout, splitId) }));
    scheduleTabs(get);
  },

  markDirty: (pageId) => {
    const doc = get().documents[pageId];
    if (!doc) return;
    editVersions.set(pageId, (editVersions.get(pageId) ?? 0) + 1);
    if (doc.conflict) {
      // Saving would overwrite the other version; wait for the person to choose.
      if (doc.saveState !== "error") {
        set((state) => ({ documents: { ...state.documents, [pageId]: { ...doc, saveState: "error" } } }));
      }
      return;
    }
    if (doc.error) {
      // A failed save keeps its message up until a save goes through. A retry
      // already waiting will carry these edits; otherwise autosave as usual.
      if (!retryTimers.has(pageId)) scheduleSave(get, pageId, get().settings.autosaveDelay);
      return;
    }
    // Only the first keystroke after a save changes the document record, so
    // typing does not re-render everything that reads `documents`.
    if (doc.saveState !== "dirty") {
      set((state) => ({
        documents: { ...state.documents, [pageId]: { ...state.documents[pageId], saveState: "dirty" } },
      }));
    }
    scheduleSave(get, pageId, get().settings.autosaveDelay);
  },

  saveNow: (pageId) => {
    // Saving now covers whatever the pending autosave would have written.
    const pendingAutosave = saveTimers.get(pageId);
    if (pendingAutosave) {
      clearTimeout(pendingAutosave);
      saveTimers.delete(pageId);
    }
    const previous = saveChains.get(pageId) ?? Promise.resolve(true);
    const next = previous.catch(() => false).then(() => get().saveDocument(pageId));
    saveChains.set(pageId, next);
    void next.finally(() => {
      if (saveChains.get(pageId) === next) saveChains.delete(pageId);
    });
    return next;
  },

  saveDocument: async (pageId) => {
    const state = get();
    const doc = state.documents[pageId];
    if (!doc) return true;
    const workspaceId = state.workspace?.id;
    if (!workspaceId || doc.workspaceId !== workspaceId) return true;
    // A conflict is settled by resolveConflict, never by saving over it.
    if (doc.conflict) return false;
    // The page's editor, or the text its last editor showed when it went away
    // (split, maximise, a moved or closed tab) with edits not yet saved.
    // An editor built from an older load never saves over a reload.
    const handle = editorBridge.get(pageId);
    const liveEditor = handle && (editorBridge.loadVersionOf(pageId) ?? doc.loadVersion) === doc.loadVersion ? handle : undefined;
    const detachedJson = liveEditor ? undefined : editorBridge.detachedJSON(pageId, doc.loadVersion);
    if (!liveEditor && detachedJson === undefined) return true;
    const version = editVersions.get(pageId) ?? 0;
    if (version <= (savedVersions.get(pageId) ?? -1) && doc.saveState !== "dirty" && doc.saveState !== "error") return true;
    let json: string;
    try {
      json = liveEditor ? liveEditor.getJSON() : (detachedJson as string);
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
    const saved = savedJson.get(pageId);
    const baseline = saved && saved.loadVersion === doc.loadVersion ? saved.json : doc.docJson;
    if (json === baseline) {
      // Undo back to the saved text, or an edit that changed nothing: no write.
      savedVersions.set(pageId, version);
      editorBridge.forget(pageId, json);
      if ((doc.saveState === "dirty" || doc.saveState === "error") && (editVersions.get(pageId) ?? 0) === version) {
        clearRetry(pageId);
        set((current) => {
          const live = current.documents[pageId];
          return live ? { documents: { ...current.documents, [pageId]: { ...live, saveState: "saved", error: undefined } } } : current;
        });
      }
      return true;
    }
    set((current) => ({
      documents: {
        ...current.documents,
        [pageId]: { ...current.documents[pageId], saveState: "saving", error: undefined },
      },
    }));
    try {
      const result = await api.savePage(workspaceId, pageId, json, doc.revision);
      if (get().workspace?.id !== workspaceId) return true;
      savedVersions.set(pageId, version);
      savedJson.set(pageId, { loadVersion: doc.loadVersion, json });
      editorBridge.forget(pageId, json);
      const recovered = retryAttempts.has(pageId);
      clearRetry(pageId);
      if (recovered) get().notify(`“${doc.title || "Untitled"}” is saved again.`, "success");
      const hasNewerEdits = (editVersions.get(pageId) ?? 0) > version;
      set((current) => {
        const live = current.documents[pageId];
        if (!live) return current;
        return {
          documents: {
            ...current.documents,
            [pageId]: {
              ...live,
              // What a reopened tab or a split pane's new editor is built from.
              docJson: live.loadVersion === doc.loadVersion ? json : live.docJson,
              revision: result.revision,
              updatedAt: result.updatedAt,
              // A fast typist may have edited while the request was in flight.
              saveState: hasNewerEdits ? "dirty" : "saved",
              error: undefined,
              wordCount: hasNewerEdits ? live.wordCount : result.wordCount,
              blockCount: hasNewerEdits ? live.blockCount : result.blockCount,
            },
          },
          pages: current.pages.map((page) =>
            page.id === pageId ? { ...page, updatedAt: result.updatedAt, title: live.title } : page,
          ),
        };
      });
      if (!hasNewerEdits && get().activePageId === pageId) {
        set({ liveWordCount: result.wordCount, liveBlockCount: result.blockCount });
        void get().refreshBacklinks();
      }
      if (hasNewerEdits) scheduleSave(get, pageId);
      return true;
    } catch (error) {
      const message = errorMessage(error);
      if (get().workspace?.id !== workspaceId) return false;
      if (isConflictError(message)) {
        clearRetry(pageId);
        const seenRevision = conflictRevision(message) ?? doc.revision;
        const already = !!get().documents[pageId]?.conflict;
        set((current) => {
          const live = current.documents[pageId];
          if (!live) return current;
          return {
            documents: { ...current.documents, [pageId]: { ...live, saveState: "error", error: message, conflict: { seenRevision } } },
          };
        });
        if (!already) get().notify(`“${doc.title || "Untitled"}” changed somewhere else. Choose which version to keep.`, "error");
        return false;
      }
      const attempt = (retryAttempts.get(pageId) ?? 0) + 1;
      retryAttempts.set(pageId, attempt);
      const pending = retryTimers.get(pageId);
      if (pending) clearTimeout(pending);
      retryTimers.set(
        pageId,
        setTimeout(() => {
          retryTimers.delete(pageId);
          if (get().documents[pageId]) void get().saveNow(pageId);
        }, retryDelay(attempt)),
      );
      set((current) => {
        const live = current.documents[pageId];
        if (!live) return current;
        return {
          documents: { ...current.documents, [pageId]: { ...live, saveState: "error", error: message } },
        };
      });
      // One toast per run of failures; the banner and status bar carry the rest.
      if (attempt === 1) get().notify(`Save failed: ${readableSaveError(message)}. Trying again…`, "error");
      return false;
    }
  },

  resolveConflict: async (pageId, keepMine) => {
    const state = get();
    const doc = state.documents[pageId];
    const workspaceId = state.workspace?.id;
    if (!doc?.conflict || !workspaceId || doc.workspaceId !== workspaceId) return false;
    const handle = editorBridge.get(pageId);
    let json: string;
    try {
      json = handle ? handle.getJSON() : doc.docJson;
    } catch (error) {
      get().notify(errorMessage(error), "error");
      return false;
    }
    const version = editVersions.get(pageId) ?? 0;
    try {
      const result = await api.resolveConflict(workspaceId, pageId, json, doc.conflict.seenRevision, keepMine);
      if (get().workspace?.id !== workspaceId) return false;
      if (!keepMine) {
        await get().reloadPage(pageId);
        get().notify("Switched to the other version. Your edits are in Page history.", "success");
        return true;
      }
      savedVersions.set(pageId, version);
      savedJson.set(pageId, { loadVersion: doc.loadVersion, json });
      editorBridge.forget(pageId, json);
      clearRetry(pageId);
      const hasNewerEdits = (editVersions.get(pageId) ?? 0) > version;
      set((current) => {
        const live = current.documents[pageId];
        if (!live) return current;
        return {
          documents: {
            ...current.documents,
            [pageId]: {
              ...live,
              revision: result.revision,
              updatedAt: result.updatedAt,
              saveState: hasNewerEdits ? "dirty" : "saved",
              error: undefined,
              conflict: undefined,
              wordCount: hasNewerEdits ? live.wordCount : result.wordCount,
              blockCount: hasNewerEdits ? live.blockCount : result.blockCount,
            },
          },
          pages: current.pages.map((page) => (page.id === pageId ? { ...page, updatedAt: result.updatedAt } : page)),
        };
      });
      if (hasNewerEdits) scheduleSave(get, pageId);
      get().notify("Kept your version. The other one is in Page history.", "success");
      return true;
    } catch (error) {
      const message = errorMessage(error);
      if (isConflictError(message)) {
        // Changed again while deciding: ask again against the newest version.
        const seenRevision = conflictRevision(message) ?? doc.conflict.seenRevision;
        set((current) => {
          const live = current.documents[pageId];
          if (!live) return current;
          return { documents: { ...current.documents, [pageId]: { ...live, error: message, conflict: { seenRevision } } } };
        });
        get().notify("The page changed again while you were choosing. Choose once more.", "error");
        return false;
      }
      get().notify(`Couldn't resolve the conflict: ${readableSaveError(message)}`, "error");
      return false;
    }
  },

  closeBlocked: false,
  setCloseBlocked: (blocked) => set({ closeBlocked: blocked }),

  saveAll: async () => {
    const titlesSaved = await flushTitleDrafts();
    const state = get();
    const dirty = Object.keys(state.documents).filter((pageId) => {
      const version = editVersions.get(pageId) ?? 0;
      const saved = savedVersions.get(pageId) ?? -1;
      return version > saved || state.documents[pageId].saveState === "saving" || state.documents[pageId].saveState === "dirty";
    });
    const results = await Promise.all(dirty.map((pageId) => get().saveNow(pageId)));
    await get().persistTabsNow();
    await get().persistSettingsNow();
    return titlesSaved && results.every(Boolean);
  },

  persistTabsNow: async () => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return;
    try {
      await api.saveTabs(
        workspaceId,
        get().tabs,
        get().activeTabId,
        get().homeTabs,
        serializeLayout(get().layout, get().focusedPaneId, get().maximizedPaneId),
        get().homeViews,
        get().homePrefs,
      );
    } catch (error) {
      console.warn("Could not save tabs", error);
    }
  },

  persistSettingsNow: async () => {
    try {
      await api.saveSettings(get().settings);
    } catch (error) {
      console.warn("Could not save settings", error);
    }
  },

  refreshWorkspaces: async () => {
    try {
      set({ workspaces: list(await api.listWorkspaces()) });
    } catch (error) {
      console.warn("Could not refresh workspaces", error);
    }
  },

  refreshBacklinks: async () => {
    const workspaceId = get().workspace?.id;
    const pageId = get().activePageId;
    if (!workspaceId || !pageId) {
      set({ backlinks: [] });
      return;
    }
    try {
      const backlinks = list(await api.getBacklinks(workspaceId, pageId));
      if (get().workspace?.id === workspaceId && get().activePageId === pageId) set({ backlinks });
    } catch (error) {
      console.warn("Could not load backlinks", error);
    }
  },

  setOutline: (pageId, outline) => {
    const state = get();
    if (state.activePageId === pageId && !sameOutline(state.outline, outline)) set({ outline });
  },

  setActiveHeading: (pageId, id, pinned = false) => {
    const state = get();
    if (state.activePageId !== pageId) return;
    const current = state.activeHeading;
    // A click pins anew even on the same heading: the page scrolls to it again.
    if (!pinned && current?.pageId === pageId && current.id === id && !current.pinned) return;
    set({ activeHeading: id ? { pageId, id, ...(pinned ? { pinned } : {}) } : null });
  },

  setLiveStats: (pageId, wordCount, blockCount) => {
    const state = get();
    if (state.activePageId !== pageId) return;
    if (state.liveWordCount === wordCount && state.liveBlockCount === blockCount) return;
    set({ liveWordCount: wordCount, liveBlockCount: blockCount });
  },

  updateSettings: (patch, persist = true) => {
    const settings = normalizeSettings({ ...get().settings, ...patch });
    const resolved = resolveTheme(settings.theme);
    set({ settings, resolvedTheme: resolved });
    applyTheme(resolved);
    if (persist) scheduleSettings(get);
  },

  setTheme: (theme) => {
    get().updateSettings({ theme });
  },

  setLeftTab: (leftTab) => set((state) => ({ leftTab, leftTabSeq: state.leftTabSeq + 1 })),
  setRightTab: (rightTab) => set((state) => ({ rightTab, rightTabSeq: state.rightTabSeq + 1 })),
  setOverlay: (overlay) => set({ overlay }),
  openTags: (tag) => set({ overlay: "tags", tagFocus: tag ?? "" }),
  openBackupPages: (focus) => set({ overlay: "backup-pages", backupPagesFocus: focus ?? null }),
  restoreBackupPage: async (backupId, sourceWorkspaceId, pageId) => {
    const workspaceId = get().workspace?.id;
    if (!workspaceId) return null;
    const result = await api.restoreBackupPage(backupId, sourceWorkspaceId, pageId, workspaceId);
    if (get().workspace?.id === workspaceId) {
      set(snapshotPatch(result.snapshot, get()));
      void get().refreshBacklinks();
    }
    return result.restore;
  },

  loadPlugins: async () => {
    try {
      const plugins = list(await api.listPlugins());
      set({ plugins, pluginRevision: get().pluginRevision + 1 });
    } catch (error) {
      console.warn("Could not load plugins", error);
    }
  },

  bumpPlugins: () => set({ pluginRevision: get().pluginRevision + 1 }),

  notify: (message, kind = "info", action) => {
    const id = ++toastSequence;
    const kept = [...get().toasts, { id, message, kind, ...(action ? { action } : {}) }].slice(-4);
    const keptIds = new Set(kept.map((toast) => toast.id));
    // Toasts pushed out of the stack take their timers with them.
    for (const old of toastTimers.keys()) if (!keptIds.has(old)) clearToastTimer(old);
    set({ toasts: kept });
    toastTimers.set(id, { timer: undefined, remaining: toastDuration(kind, Boolean(action)), startedAt: 0, pauses: 0 });
    startToastTimer(id, () => get().dismissToast(id));
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  pauseToast: (id) => {
    const entry = toastTimers.get(id);
    if (!entry) return;
    entry.pauses += 1;
    if (entry.pauses > 1 || entry.timer === undefined) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
  },

  resumeToast: (id) => {
    const entry = toastTimers.get(id);
    if (!entry || entry.pauses === 0) return;
    entry.pauses -= 1;
    if (entry.pauses > 0) return;
    // A short grace after the pointer leaves, so the toast never vanishes the
    // instant it is let go.
    entry.remaining = Math.max(entry.remaining, TOAST_RESUME_MIN_MS);
    startToastTimer(id, () => get().dismissToast(id));
  },
}));

export function activeDocument(state: AppState): LoadedDocument | null {
  return state.activePageId ? state.documents[state.activePageId] ?? null : null;
}

export function activePage(state: AppState): PageMeta | null {
  return state.activePageId ? state.pages.find((page) => page.id === state.activePageId) ?? null : null;
}
