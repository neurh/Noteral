export interface OutlineItem {
  id: string;
  text: string;
  level: number;
  /** A toggle heading (its children fold away). */
  toggle?: boolean;
}

export interface EditorStats {
  wordCount: number;
  blockCount: number;
  text: string;
  outline: OutlineItem[];
}

/** A block as seen by plugins and the assistant: stable id, type, plain text. */
export interface BlockSummary {
  id: string;
  type: string;
  text: string;
  props?: Record<string, unknown>;
  children?: BlockSummary[];
}

export type InsertPosition = "cursor" | "start" | "end" | "before" | "after";

export interface EditorSelection {
  text: string;
  blockIds: string[];
  cursorBlockId: string;
}

/** Inline styles plugins can apply with editor.formatText. */
export interface TextStyles {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  textColor?: string;
  backgroundColor?: string;
}

export interface TextFormat {
  styles?: TextStyles;
  /** "toggle" (default) flips on/off styles; "add" and "remove" set them. */
  mode?: "toggle" | "add" | "remove";
  /** Turn the selection into a link to this URL ("" removes nothing; use the link toolbar). */
  link?: string;
  /** Format these whole blocks instead of the current selection. */
  blockIds?: string[];
}

export interface EditorHandle {
  getJSON: () => string;
  /** Whole document (or the given blocks) as Markdown. Lossy for custom blocks. */
  getMarkdown?: (blockIds?: string[]) => string;
  /** Whole document as HTML for a standalone export (BlockNote's external HTML). Pages only. */
  getHTML?: () => string;
  getBlocks?: () => BlockSummary[];
  getSelection?: () => EditorSelection;
  /** One block, with its children, parent and neighbours. */
  getBlock?: (blockId: string) => (BlockSummary & { parentId: string; prevId: string; nextId: string }) | undefined;
  /** Move blocks one step up/down, or before/after another block. Ids are kept. */
  moveBlocks?: (blockIds: string[], move: { direction?: "up" | "down"; targetBlockId?: string; placement?: "before" | "after" }) => Promise<void>;
  /** Type plain text at the cursor, replacing the selection. */
  insertText?: (text: string) => Promise<void>;
  /** Bold/italic/colour/link the selection (or whole blocks). */
  formatText?: (format: TextFormat) => Promise<void>;
  /** Put the cursor at the start/end of a block, or select a run of blocks. */
  select?: (blockId: string, options: { endBlockId?: string; placement?: "start" | "end" }) => void;
  /** Insert Markdown relative to the cursor, the document edges, or a block. Returns new block ids. */
  insertMarkdown?: (markdown: string, position: InsertPosition, blockId?: string) => Promise<string[]>;
  /** Replace blocks with blocks parsed from Markdown. Returns new block ids. */
  replaceBlocks?: (blockIds: string[], markdown: string) => Promise<string[]>;
  updateBlock?: (blockId: string, patch: { type?: string; text?: string; props?: Record<string, unknown> }) => Promise<void>;
  removeBlocks?: (blockIds: string[]) => Promise<void>;
  /** Insert a custom (plugin/layer) block at the cursor or after a block. Returns its id. */
  insertCustomBlock?: (kind: string, data: unknown, afterBlockId?: string) => Promise<string>;
  getCustomBlock?: (blockId: string) => { kind: string; data: unknown } | undefined;
  setCustomBlockData?: (blockId: string, data: unknown) => Promise<void>;
  /** Replace the whole document with Markdown. */
  setMarkdown?: (markdown: string) => Promise<void>;
  /**
   * Replace the whole document with saved BlockNote blocks (a page's docJson), as
   * one undoable edit. False when the JSON is unreadable or the editor is not ready.
   */
  replaceDocument?: (blocksJson: string) => boolean;
  undo?: () => boolean;
  redo?: () => boolean;
  getStats: () => EditorStats;
  insertBlocks: (blocks: unknown[]) => Promise<void>;
  insertPageLink: (pageId: string) => Promise<void>;
  openPagePicker: () => void;
  /** Scrolls to and flashes a block. Returns false when the page has no such block. */
  scrollToBlock: (blockId: string) => boolean | void;
  focus: () => void;
  focusTitle: () => void;
  /** Open the page's find bar (with the Replace row when `replace` is set). */
  openFind?: (replace?: boolean) => void;
  /** The blocks the slash menu offers, for the Blocks sidebar tab. */
  blockMenu?: () => BlockMenuEntry[];
  /** Insert a block-menu entry at the cursor, or next to `target` (a drop). */
  insertMenuBlock?: (key: string, target?: { blockId: string; placement: "before" | "after" }) => void;
  /** Insert one paragraph with a link chip per page, next to `target` (a drop) or the cursor. */
  /** Opens the full-size image viewer at blockId's image (else the first). False when the page has none. */
  openImageViewer?: (blockId?: string) => boolean;
  insertPageLinks?: (pageIds: string[], target?: { blockId: string; placement: "before" | "after" }) => void;
}

export interface BlockMenuEntry {
  key: string;
  title: string;
  subtext?: string;
  group: string;
  aliases?: string[];
  icon?: import("react").ReactNode;
}

/** dataTransfer type for a block dragged from the Blocks tab; the value is the entry key. */
export const BLOCK_MENU_MIME = "application/x-noteral-block";
/** dataTransfer type for a page dragged from the page tree; the value is the page id. */
/** Dispatched (bubbling) from inside a page body to open its image viewer; detail: { blockId }. */
export const VIEW_IMAGE_EVENT = "noteral:view-image";

export const PAGE_MIME = "application/x-noteral-page";
/** dataTransfer type for a page tree drag; the value is a JSON array of every dragged page id, in tree order. */
export const PAGES_MIME = "application/x-noteral-pages";

/**
 * Editors showing a page, oldest first: a pane's editor and a row peek can
 * show the same page, and a remounted editor overlaps the one it replaces.
 * `loadVersion` is the load of the page each editor was built from.
 */
const handles = new Map<string, Array<{ handle: EditorHandle; loadVersion?: number }>>();
/**
 * The last text of a page whose last editor went away (split, maximise, a tab
 * moved or closed) before its edits were saved, per load of the page.
 */
const detached = new Map<string, { loadVersion: number; json: string }>();
const selectionListeners = new Set<(pageId: string) => void>();
const handleListeners = new Set<(pageId: string) => void>();

function readJSON(handle: EditorHandle): string | undefined {
  try {
    return handle.getJSON();
  } catch {
    return undefined;
  }
}

export const editorBridge = {
  register(pageId: string, handle: EditorHandle, options?: { loadVersion?: number }): () => void {
    const entry = { handle, loadVersion: options?.loadVersion };
    handles.set(pageId, [...(handles.get(pageId) ?? []), entry]);
    detached.delete(pageId);
    for (const listener of handleListeners) listener(pageId);
    return () => {
      const list = handles.get(pageId) ?? [];
      if (!list.includes(entry)) return;
      const rest = list.filter((item) => item !== entry);
      if (rest.length) {
        handles.set(pageId, rest);
      } else {
        handles.delete(pageId);
        // Keep what the editor showed, so a save still in the autosave delay
        // and the editor that replaces this one both see it.
        const json = entry.loadVersion === undefined ? undefined : readJSON(handle);
        if (json !== undefined && entry.loadVersion !== undefined) detached.set(pageId, { loadVersion: entry.loadVersion, json });
      }
      for (const listener of handleListeners) listener(pageId);
    };
  },
  /** Called when an editor for some page appears or goes away. */
  onHandlesChange(listener: (pageId: string) => void): () => void {
    handleListeners.add(listener);
    return () => handleListeners.delete(listener);
  },
  /** The newest editor showing the page. */
  get(pageId: string): EditorHandle | undefined {
    const list = handles.get(pageId);
    return list?.[list.length - 1]?.handle;
  },
  /** The load of the page the newest editor was built from (undefined when unknown). */
  loadVersionOf(pageId: string): number | undefined {
    const list = handles.get(pageId);
    return list?.[list.length - 1]?.loadVersion;
  },
  /**
   * The page's newest text for an editor about to be built from load
   * `loadVersion`: a live editor of that load, else what the last one showed
   * when it went away. Undefined when only the loaded document knows.
   */
  latestJSON(pageId: string, loadVersion: number): string | undefined {
    const list = handles.get(pageId) ?? [];
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (list[index].loadVersion !== loadVersion) continue;
      const json = readJSON(list[index].handle);
      if (json !== undefined) return json;
    }
    const kept = detached.get(pageId);
    return kept && kept.loadVersion === loadVersion ? kept.json : undefined;
  },
  /** What the page's last editor showed when it went away, if not yet saved. */
  detachedJSON(pageId: string, loadVersion: number): string | undefined {
    const kept = detached.get(pageId);
    return kept && kept.loadVersion === loadVersion ? kept.json : undefined;
  },
  /** Drops a detached editor's text: it was saved, or the page was reloaded. */
  forget(pageId: string, json?: string) {
    if (json === undefined || detached.get(pageId)?.json === json) detached.delete(pageId);
  },
  /** Drops every detached editor's text: the workspace changed, and page ids belong to one workspace. */
  forgetAll() {
    detached.clear();
  },
  has(pageId: string): boolean {
    return handles.has(pageId);
  },
  /** Called by the editor when its cursor or selection moved. */
  selectionChanged(pageId: string) {
    for (const listener of selectionListeners) listener(pageId);
  },
  onSelectionChange(listener: (pageId: string) => void): () => void {
    selectionListeners.add(listener);
    return () => selectionListeners.delete(listener);
  },
};
