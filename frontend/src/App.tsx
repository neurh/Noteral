import { undoFromKeyboard } from "./lib/toastUndo";
import { EDIT_KEY_EVENT, handleNativeEditKey, watchEditKeys } from "./lib/nativeEditKeys";
import { useEffect } from "react";
import { Events } from "@wailsio/runtime";
import { AlertTriangle, LoaderCircle, RotateCcw } from "lucide-react";
import { api, errorMessage } from "./lib/api";
import { exportPageAsHtml } from "./lib/pageExport";
import { printPage } from "./lib/pagePrint";
import { commandRegistry, type AppCommand } from "./lib/commands";
import { PAGE_SORT_LABELS, type PageSortBy } from "./lib/pageSort";
import { isPageReadOnly } from "./lib/pageProperties";
import { applyTheme, resolveTheme } from "./lib/theme";
import { confirmDiscard, isWebTab, shouldHoldUnload, useAppStore } from "./store";
import { useAppStore as store } from "./store";
import { PluginHost } from "./plugins/PluginHost";
import { TopBar } from "./components/TopBar";
import { Panes } from "./components/Panes";
import { Rail } from "./components/Rail";
import { LeftSidebar } from "./components/LeftSidebar";
import { RightSidebar } from "./components/RightSidebar";
import { StatusBar } from "./components/StatusBar";
import { Toasts } from "./components/Toasts";
import { CommandPalette } from "./components/CommandPalette";
import { WorkspaceDialog } from "./components/WorkspaceDialog";
import { LibraryDialog } from "./components/LibraryDialog";
import { ImportDialog } from "./components/ImportDialog";
import { TasksDialog } from "./components/TasksDialog";
import { CalendarDialog } from "./components/CalendarDialog";
import { BackupPagesDialog } from "./components/BackupPagesDialog";
import { TagsDialog } from "./components/TagsDialog";
import { ReplaceDialog } from "./components/ReplaceDialog";
import { QuickCaptureDialog } from "./components/QuickCaptureDialog";
import { TemplatePickerDialog } from "./components/TemplatePickerDialog";
import { openGraph } from "./components/graph/graphState";
import { PluginManager } from "./components/PluginManager";
import { CloseBlockedDialog } from "./components/CloseBlockedDialog";
import { HostDialogs } from "./components/HostDialogs";
import { OverlayLayer } from "./components/OverlayLayer";
import { HostPopups } from "./components/HostPopups";
import { TooltipLayer } from "./components/TooltipLayer";
import { PluginConfigureDialog } from "./components/PluginConfigureDialog";
import { RowPeekHost } from "./components/database/RowPeek";
import { SettingsDialog, openSettings } from "./components/SettingsDialog";
import { updateNotice, updates, useUpdates, watchUpdates } from "./lib/updates";
import { editorBridge } from "./lib/editorBridge";
import { toggleAssistant } from "./assistant/open";
import { startBrowser, useBrowserStore } from "./browser/store";
import { newBrowserTab, routeWindowOpen, showBrowser } from "./browser/open";
import { newTerminal, showTerminal } from "./terminal/open";
import { isNativeWebview, resetZoom, startZoom, zoomIn, zoomOut } from "./lib/zoom";
import { startContextMenuGuard } from "./lib/contextMenuGuard";
import { AppMark } from "./components/AppMark";

/** Open things that Escape should close before it leaves focus mode. */
const FOCUS_ESCAPE_BLOCKERS = '[role="dialog"], [role="menu"], [role="listbox"], .bn-suggestion-menu, .find-bar';

/** A short "Zoom 110%" note after the zoom changes. */
function showZoom(zoom: number) {
  const state = useAppStore.getState();
  // One note at a time, however fast the keys are pressed.
  for (const toast of state.toasts) if (/^Zoom \d+%$/.test(toast.message)) state.dismissToast(toast.id);
  state.notify(`Zoom ${Math.round(zoom * 100)}%`, "info");
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

export function makeCommands(): AppCommand[] {
  return [
    {
      id: "app.palette",
      title: "Command palette",
      category: "Navigation",
      description: "Find a page or run any command",
      keywords: "search find quick open",
      shortcut: "Ctrl/⌘ K",
      run: () => store.getState().setOverlay("palette"),
    },
    {
      id: "app.go-back",
      title: "Go back",
      category: "Navigation",
      description: "Return to the previously visited page",
      keywords: "history previous",
      shortcut: "Alt+←",
      run: () => store.getState().goBack(),
    },
    {
      id: "app.go-forward",
      title: "Go forward",
      category: "Navigation",
      description: "Return to the page you navigated away from",
      keywords: "history next",
      shortcut: "Alt+→",
      run: () => store.getState().goForward(),
    },
    {
      id: "app.new-page",
      title: "New page",
      category: "Pages",
      description: "Create a page at the top level",
      keywords: "create note add",
      shortcut: "Ctrl/⌘ N",
      run: () => void store.getState().createPage(),
    },
    {
      id: "app.new-child-page",
      title: "New child page",
      category: "Pages",
      description: "Create a page inside the current page",
      keywords: "create nested",
      run: () => {
        const state = store.getState();
        void state.createPage(state.activePageId);
      },
    },
    {
      id: "app.new-from-template",
      title: "New page from template…",
      category: "Pages",
      description: "Start a page from one in your Templates folder",
      keywords: "template create copy reuse boilerplate",
      run: () => store.getState().setOverlay("templates"),
    },
    {
      id: "app.save-as-template",
      title: "Save page as template",
      category: "Pages",
      description: "Copy the current page into the Templates folder",
      keywords: "template reuse boilerplate",
      run: () => {
        const state = store.getState();
        if (state.activePageId) void state.saveAsTemplate(state.activePageId);
        else state.notify("Open a page first, then save it as a template.");
      },
    },
    {
      id: "app.daily-note",
      title: "Open today's note",
      category: "Pages",
      description: "Open today's daily note in the Journal folder, creating it if needed",
      keywords: "daily journal today diary date",
      shortcut: "Ctrl/⌘ Shift D",
      run: () => void store.getState().openDailyNote(0),
    },
    {
      id: "app.quick-capture",
      title: "Quick capture to today's note…",
      category: "Pages",
      description: "Add a line or a task to the end of today's daily note without leaving this page",
      keywords: "inbox jot capture quick note journal daily task",
      shortcut: "Ctrl/⌘ Shift A",
      run: () => {
        if (store.getState().workspace) store.getState().setOverlay("capture");
      },
    },
    {
      id: "app.calendar",
      title: "Open calendar",
      category: "Navigation",
      description: "A month of days: daily notes, tasks due and pages started on each day",
      keywords: "calendar month journal daily notes dates due agenda",
      run: () => store.getState().setOverlay("calendar"),
    },
    {
      id: "app.replace-all",
      title: "Find and replace in all pages…",
      category: "Pages",
      description: "Replace a word or phrase on every page and database row, page by page, with each old text kept in history",
      keywords: "find replace search rename text everywhere all pages bulk",
      shortcut: "Ctrl/⌘ Shift F",
      run: () => store.getState().setOverlay("replace"),
    },
    {
      id: "app.backup-pages",
      title: "Restore a page from a backup",
      category: "Noteral",
      description: "Bring back a deleted page, or an older copy of one, from a daily backup",
      keywords: "backup restore recover deleted page undo lost snapshot",
      run: () => store.getState().openBackupPages(),
    },
    {
      id: "app.daily-note-yesterday",
      title: "Open yesterday's note",
      category: "Pages",
      description: "Open yesterday's daily note, creating it if needed",
      keywords: "daily journal yesterday diary date",
      run: () => void store.getState().openDailyNote(-1),
    },
    {
      id: "app.daily-note-tomorrow",
      title: "Open tomorrow's note",
      category: "Pages",
      description: "Open tomorrow's daily note, creating it if needed",
      keywords: "daily journal tomorrow plan diary date",
      run: () => void store.getState().openDailyNote(1),
    },
    {
      id: "app.daily-note-previous",
      title: "Previous daily note",
      category: "Pages",
      description: "From a daily note, open the closest earlier one",
      keywords: "daily journal back older",
      run: () => void store.getState().stepDailyNote(-1),
    },
    {
      id: "app.daily-note-next",
      title: "Next daily note",
      category: "Pages",
      description: "From a daily note, open the closest later one",
      keywords: "daily journal forward newer",
      run: () => void store.getState().stepDailyNote(1),
    },
    {
      id: "app.new-tab",
      title: "New tab",
      category: "Tabs",
      description: "Open a new Home tab",
      keywords: "create home",
      shortcut: "Ctrl/⌘ T",
      run: () => store.getState().openHomeTab(),
    },
    {
      id: "app.browser",
      title: "Open browser",
      category: "Browser",
      description: "Show the in-app browser, or open it if no browser tab is open",
      keywords: "web internet site url globe",
      run: () => showBrowser(),
    },
    {
      id: "app.browser-new-tab",
      title: "New browser tab",
      category: "Browser",
      description: "Search the web or open a site in a new tab",
      keywords: "web internet site url globe",
      shortcut: "Ctrl/⌘ ⇧ O",
      run: () => void newBrowserTab(),
    },
    {
      id: "app.terminal",
      title: "Open terminal",
      category: "Terminal",
      description: "Show the terminal, or open one in your home folder",
      keywords: "shell console command line bash zsh powershell cli",
      shortcut: "Ctrl/⌘ `",
      run: () => showTerminal(),
    },
    {
      id: "app.terminal-new",
      title: "New terminal",
      category: "Terminal",
      description: "Open another terminal tab in your home folder",
      keywords: "shell console command line bash zsh powershell cli",
      shortcut: "Ctrl/⌘ ⇧ `",
      run: () => void newTerminal(),
    },
    {
      id: "app.close-tab",
      title: "Close tab",
      category: "Tabs",
      description: "Save and close the active tab",
      keywords: "dismiss",
      shortcut: "Ctrl/⌘ W",
      run: () => {
        const state = store.getState();
        if (state.activeTabId) void state.closeTab(state.activeTabId);
      },
    },
    {
      id: "app.reopen-tab",
      title: "Reopen closed tab",
      category: "Tabs",
      description: "Bring back the page tab closed most recently",
      keywords: "undo close restore",
      shortcut: "Ctrl/⌘ ⇧ T",
      run: () => void store.getState().reopenClosedTab(),
    },
    ...(Object.keys(PAGE_SORT_LABELS) as PageSortBy[]).map((by) => ({
      id: by === "name-asc" ? "app.sort-root" : `app.sort-root.${by}`,
      title: `Sort top-level pages: ${PAGE_SORT_LABELS[by]}`,
      category: "Pages",
      description: "Reorder the pages and folders at the top of the sidebar once. Undo puts them back.",
      keywords: "sort order arrange alphabetical name date created edited sidebar root",
      run: () => {
        if (store.getState().workspace) void store.getState().sortChildren("", by);
      },
    })),
    {
      id: "app.undo-sort",
      title: "Undo page sort",
      category: "Pages",
      description: "Put the pages back in the order they had before the last sort",
      keywords: "sort order revert restore arrange",
      run: () => void store.getState().undoSortChildren(),
    },
    {
      id: "app.split-right",
      title: "Split right",
      category: "View",
      description: "Open a new pane to the right of the focused pane",
      keywords: "pane vertical columns",
      shortcut: "Ctrl/⌘ \\",
      run: () => {
        const state = store.getState();
        state.splitPane(state.focusedPaneId, "right");
      },
    },
    {
      id: "app.split-down",
      title: "Split down",
      category: "View",
      description: "Open a new pane below the focused pane",
      keywords: "pane horizontal rows",
      shortcut: "Ctrl/⌘ ⇧ \\",
      run: () => {
        const state = store.getState();
        state.splitPane(state.focusedPaneId, "bottom");
      },
    },
    {
      id: "app.maximize-pane",
      title: "Toggle maximized pane",
      category: "View",
      description: "Show the focused pane alone without closing other panes",
      keywords: "zoom focus full",
      run: () => {
        const state = store.getState();
        state.toggleMaximize(state.focusedPaneId);
      },
    },
    {
      id: "app.focus-mode",
      title: "Toggle focus mode",
      category: "View",
      description: "Hide everything but the page you're writing",
      keywords: "zen distraction free writing hide sidebar chrome",
      shortcut: "Ctrl/⌘ .",
      run: () => store.getState().toggleFocusMode(),
    },
    ...(isNativeWebview()
      ? [
          { id: "app.zoom-in", title: "Zoom in", category: "View", description: "Make the whole interface larger", keywords: "bigger scale larger text size", shortcut: "Ctrl/⌘ +", run: () => showZoom(zoomIn()) },
          { id: "app.zoom-out", title: "Zoom out", category: "View", description: "Make the whole interface smaller", keywords: "smaller scale text size", shortcut: "Ctrl/⌘ −", run: () => showZoom(zoomOut()) },
          { id: "app.zoom-reset", title: "Reset zoom", category: "View", description: "Back to 100%", keywords: "actual size 100 scale", shortcut: "Ctrl/⌘ 0", run: () => showZoom(resetZoom()) },
        ]
      : []),
    {
      id: "app.save",
      title: "Save now",
      category: "Pages",
      description: "Flush pending changes to the local database",
      keywords: "flush persist",
      shortcut: "Ctrl/⌘ S",
      run: () => {
        const state = store.getState();
        if (state.activePageId) void state.saveNow(state.activePageId);
      },
    },
    {
      id: "app.toggle-left",
      title: "Toggle sidebar",
      category: "View",
      description: "Show or hide the page sidebar",
      shortcut: "Ctrl/⌘ B",
      run: () => {
        const state = store.getState();
        state.updateSettings({ leftOpen: !state.settings.leftOpen });
      },
    },
    {
      id: "app.toggle-right",
      title: "Toggle inspector",
      category: "View",
      description: "Show or hide outline, backlinks, and page info",
      shortcut: "Ctrl/⌘ ⇧ B",
      run: () => {
        const state = store.getState();
        state.updateSettings({ rightOpen: !state.settings.rightOpen });
      },
    },
    {
      id: "app.assistant",
      title: "Open assistant",
      category: "View",
      description: "Chat with an AI model about your notes, edit pages, or customize the app",
      keywords: "ai chat llm agent ask edit creator",
      shortcut: "Ctrl/⌘ J",
      run: () => toggleAssistant(),
    },
    {
      id: "app.tasks",
      title: "Open tasks",
      category: "Navigation",
      description: "Every checklist item in this workspace, by page",
      keywords: "todo to-do checklist checkbox tasks done",
      run: () => store.getState().setOverlay("tasks"),
    },
    {
      id: "app.tags",
      title: "Open tags",
      category: "Navigation",
      description: "Every #tag in this workspace and the pages that carry it",
      keywords: "tags hashtag # labels topics",
      run: () => store.getState().openTags(),
    },
    {
      id: "app.library",
      title: "Search library",
      category: "Navigation",
      description: "Full-text search across this workspace",
      keywords: "find full text",
      run: () => store.getState().setOverlay("library"),
    },
    {
      id: "app.workspaces",
      title: "Switch workspace",
      category: "Workspaces",
      description: "Open, create, or rename a workspace",
      keywords: "library switch",
      run: () => store.getState().setOverlay("workspaces"),
    },
    {
      id: "app.graph",
      title: "Open graph view",
      category: "Navigation",
      description: "See how your pages link to each other",
      keywords: "graph network links map connections",
      run: () => openGraph(),
    },
    {
      id: "app.graph.local",
      title: "Show current page in graph",
      category: "Navigation",
      description: "Open the graph focused on this page",
      keywords: "graph local links connections",
      run: () => openGraph(store.getState().activePageId || undefined),
    },
    {
      id: "app.plugins",
      title: "Manage plugins",
      category: "Plugins",
      description: "Install, enable, or remove sandboxed extensions",
      run: () => store.getState().setOverlay("plugins"),
    },
    {
      id: "app.import-markdown",
      title: "Import Markdown or Obsidian vault…",
      category: "Noteral",
      description: "Bring in a folder of .md notes with links, images and front matter",
      run: () => store.getState().setOverlay("import"),
    },
    {
      id: "app.import-csv",
      title: "Import CSV as database…",
      category: "Noteral",
      description: "Turn a spreadsheet export into a new database with typed columns",
      keywords: "spreadsheet excel table rows",
      run: () => store.getState().setOverlay("import"),
    },
    {
      id: "app.export-workspace-markdown",
      title: "Export workspace as Markdown…",
      category: "Noteral",
      description: "Write every page as .md files with folders, links and attachments",
      keywords: "obsidian backup download folder md",
      run: () => {
        openSettings("data");
        store.getState().setOverlay("settings");
      },
    },
    {
      id: "app.settings",
      title: "Settings",
      category: "Noteral",
      description: "Appearance, storage, and keyboard shortcuts",
      run: () => store.getState().setOverlay("settings"),
    },
    {
      id: "app.toggle-favorite",
      title: "Toggle favorite",
      category: "Pages",
      description: "Pin or unpin the active page",
      keywords: "star bookmark",
      run: () => {
        const state = store.getState();
        if (state.activePageId) void state.toggleFavorite(state.activePageId);
      },
    },
    {
      id: "app.export-markdown",
      title: "Export page as Markdown",
      category: "Pages",
      description: "Save a readable Markdown copy with its attachments",
      keywords: "save download",
      run: async () => {
        const state = store.getState();
        if (!state.workspace || !state.activePageId) return;
        try {
          const result = await api.exportMarkdown(state.workspace.id, state.activePageId);
          if (result) state.notify(`Exported to ${result.path}`, "success");
        } catch (error) {
          state.notify(errorMessage(error), "error");
        }
      },
    },
    {
      id: "app.export-html",
      title: "Export page as HTML",
      category: "Pages",
      description: "Save one self-contained web page with its images, ready to share or print",
      keywords: "save download web share",
      run: async () => {
        const state = store.getState();
        if (!state.workspace || !state.activePageId) return;
        await exportPageAsHtml(state.workspace.id, state.activePageId, state.notify);
      },
    },
    {
      // No default key: Ctrl/⌘ P is the quick switcher. Users can bind one
      // under Settings → Shortcuts → Command shortcuts.
      id: "app.print",
      title: "Print or save as PDF",
      category: "Pages",
      description: "Print the open page, or save it as a PDF from the print dialog",
      keywords: "print pdf paper save",
      run: async () => {
        const state = store.getState();
        if (!state.activePageId) return;
        await printPage(state.activePageId, state.notify);
      },
    },
    {
      id: "app.undo",
      title: "Undo",
      category: "Pages",
      description: "Undo the last change on the page",
      keywords: "revert back edit history",
      shortcut: "Ctrl/⌘ Z",
      run: () => {
        const state = store.getState();
        const handle = state.activePageId ? editorBridge.get(state.activePageId) : undefined;
        if (!handle?.undo) {
          state.notify("Open a page to undo its changes.");
          return;
        }
        handle.undo();
      },
    },
    {
      id: "app.redo",
      title: "Redo",
      category: "Pages",
      description: "Redo the change you undid on the page",
      keywords: "again forward edit history",
      shortcut: "Ctrl/⌘ Shift Z",
      run: () => {
        const state = store.getState();
        const handle = state.activePageId ? editorBridge.get(state.activePageId) : undefined;
        if (!handle?.redo) {
          state.notify("Open a page to redo its changes.");
          return;
        }
        handle.redo();
      },
    },
    {
      id: "app.view-images",
      title: "View images full size",
      category: "Pages",
      description: "Open the page's images in the full-size viewer",
      keywords: "image picture photo lightbox zoom gallery viewer",
      run: () => {
        const state = store.getState();
        const handle = state.activePageId ? editorBridge.get(state.activePageId) : undefined;
        if (!handle?.openImageViewer) {
          state.notify("Open a page to view its images.");
          return;
        }
        handle.openImageViewer();
      },
    },
    {
      id: "app.export-json",
      title: "Export page as JSON",
      category: "Pages",
      description: "Save the lossless BlockNote document and metadata",
      keywords: "backup save download",
      run: async () => {
        const state = store.getState();
        if (!state.workspace || !state.activePageId) return;
        try {
          const result = await api.exportJson(state.workspace.id, state.activePageId);
          if (result) state.notify(`Exported to ${result.path}`, "success");
        } catch (error) {
          state.notify(errorMessage(error), "error");
        }
      },
    },
    {
      id: "app.reload-page",
      title: "Reload page from disk",
      category: "Pages",
      description: "Discard local editor state and load the saved document",
      keywords: "refresh conflict",
      run: () => {
        const state = store.getState();
        if (state.activePageId) {
          const pageId = state.activePageId;
          void (async () => {
            if (await confirmDiscard(pageId)) void useAppStore.getState().reloadPage(pageId);
          })();
        }
      },
    },
    {
      id: "app.reveal-data",
      title: "Open data folder",
      category: "Noteral",
      description: "Show the Noteral library folder",
      run: () => void api.revealDataDir().catch((error) => store.getState().notify(errorMessage(error), "error")),
    },
  ];
}

export default function App() {
  const status = useAppStore((state) => state.status);
  const bootError = useAppStore((state) => state.bootError);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const activeTitle = useAppStore((state) => state.documents[state.activePageId]?.title ?? "Noteral");
  const focusMode = useAppStore((state) => state.focusMode);
  const settings = useAppStore((state) => state.settings);
  const bootstrapApp = useAppStore((state) => state.bootstrapApp);

  useEffect(() => {
    void bootstrapApp();
  }, [bootstrapApp]);

  useEffect(() => {
    const dispose = commandRegistry.registerMany(makeCommands());
    return dispose;
  }, []);

  // "Lock page" / "Unlock page" for the page in front, named for what it will do.
  const activeLock = useAppStore((state) => {
    const page = state.pages.find((item) => item.id === state.activePageId);
    return !page || page.kind !== "page" ? "none" : isPageReadOnly(page.data) ? "locked" : "unlocked";
  });
  useEffect(() => {
    const locked = activeLock === "locked";
    return commandRegistry.register({
      id: "app.toggle-lock",
      title: locked ? "Unlock page" : "Lock page",
      category: "Pages",
      description: locked ? "Let the current page be edited again" : "Prevent accidental edits to the current page; it can still be read, searched and copied",
      keywords: "lock unlock read only readonly protect freeze edit",
      run: () => {
        const state = store.getState();
        const page = state.pages.find((item) => item.id === state.activePageId);
        if (!page || page.kind !== "page") {
          state.notify("Only pages can be locked.", "info");
          return;
        }
        void state.setPageReadOnly(page.id, !isPageReadOnly(page.data));
      },
    });
  }, [activeLock]);

  // Keys the user bound to commands in Settings → Shortcuts.
  useEffect(() => {
    commandRegistry.setUserBindings(settings.shortcuts);
  }, [settings.shortcuts]);

  useEffect(() => {
    startBrowser();
    routeWindowOpen();
    const stopZoom = startZoom(showZoom);
    const stopGuard = startContextMenuGuard(import.meta.env.DEV);
    return () => {
      stopZoom();
      stopGuard();
    };
  }, []);

  useEffect(() => {
    document.title = activeTitle && activeTitle !== "Noteral" ? `${activeTitle} — Noteral` : "Noteral";
  }, [activeTitle]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const state = store.getState();
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        // Option+Arrow moves by word on macOS; keep that while writing.
        if (isEditable(event.target)) return;
        event.preventDefault();
        if (isWebTab(state.activeTabId)) {
          const browser = useBrowserStore.getState();
          if (event.key === "ArrowLeft") browser.back(state.activeTabId);
          else browser.forward(state.activeTabId);
        } else if (event.key === "ArrowLeft") state.goBack();
        else state.goForward();
        return;
      }
      if (event.key === "Escape" && state.focusMode && !mod && !event.altKey && !event.shiftKey) {
        // Escape leaves focus mode only when nothing else wanted it: no
        // overlay, no open menu, popup or dialog, no editor menu.
        if (event.defaultPrevented || state.overlay || document.querySelector(FOCUS_ESCAPE_BLOCKERS)) return;
        event.preventDefault();
        state.toggleFocusMode(false);
        return;
      }
      if (!mod) return;
      if (undoFromKeyboard(event)) return;
      if (key === "." && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        state.toggleFocusMode();
        return;
      }
      if (key === "k" && event.defaultPrevented) {
        // The editor already used Ctrl/Cmd+K to add a link to the selection.
        return;
      }
      if ((key === "f" || key === "h") && !event.shiftKey && !event.altKey) {
        const handle = state.activePageId ? editorBridge.get(state.activePageId) : undefined;
        if (handle?.openFind) {
          event.preventDefault();
          handle.openFind(key === "h");
        }
        return;
      }
      if (key === "f" && event.shiftKey && !event.altKey) {
        event.preventDefault();
        state.setOverlay("replace");
        return;
      }
      if (key === "k" || key === "p") {
        event.preventDefault();
        state.setOverlay("palette");
        return;
      }
      if (key === "s") {
        event.preventDefault();
        if (state.activePageId) void state.saveNow(state.activePageId);
        return;
      }
      if (key === "n") {
        event.preventDefault();
        void state.createPage();
      } else if (key === "d" && event.shiftKey && !event.altKey) {
        event.preventDefault();
        void state.openDailyNote(0);
      } else if (key === "a" && event.shiftKey && !event.altKey) {
        event.preventDefault();
        if (state.workspace) state.setOverlay("capture");
      } else if (key === "t" && event.shiftKey && !event.altKey) {
        event.preventDefault();
        void state.reopenClosedTab();
      } else if (key === "t") {
        event.preventDefault();
        state.openHomeTab();
      } else if (key === "w") {
        event.preventDefault();
        if (state.activeTabId) void state.closeTab(state.activeTabId);
      } else if (key === "j" && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        // The assistant lives in the right panel, which focus mode hides.
        if (state.focusMode) state.toggleFocusMode(false);
        toggleAssistant();
      } else if (key === "b") {
        // Ctrl/Cmd+B is bold while writing; only toggle outside editable fields.
        if (isEditable(event.target) && !event.shiftKey) return;
        event.preventDefault();
        if (state.focusMode) {
          // The panels are hidden in focus mode: leave it and show the one asked for.
          state.toggleFocusMode(false);
          state.updateSettings(event.shiftKey ? { rightOpen: true } : { leftOpen: true });
          return;
        }
        state.updateSettings(event.shiftKey ? { rightOpen: !state.settings.rightOpen } : { leftOpen: !state.settings.leftOpen });
      } else if (key === "o" && event.shiftKey && !event.altKey) {
        event.preventDefault();
        newBrowserTab();
      } else if (event.code === "Backquote" && !event.altKey) {
        event.preventDefault();
        if (event.shiftKey) newTerminal();
        else showTerminal();
      } else if (key === "[" || key === "]") {
        event.preventDefault();
        if (isWebTab(state.activeTabId)) {
          const browser = useBrowserStore.getState();
          if (key === "[") browser.back(state.activeTabId);
          else browser.forward(state.activeTabId);
        } else if (key === "[") state.goBack();
        else state.goForward();
      } else if (key === "\\" || key === "|") {
        event.preventDefault();
        state.splitPane(state.focusedPaneId, event.shiftKey || key === "|" ? "bottom" : "right");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--page-width", settings.fullWidth ? "100%" : `${settings.pageWidth}px`);
    root.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
    root.style.setProperty("--editor-line-height", String(settings.lineHeight));
    root.dataset.editorFont = settings.editorFont;
    root.dataset.reduceMotion = settings.reduceMotion ? "true" : "false";
  }, [settings.editorFont, settings.fontSize, settings.fullWidth, settings.lineHeight, settings.pageWidth, settings.reduceMotion]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const state = store.getState();
      if (state.settings.theme === "system") {
        const resolved = resolveTheme("system");
        applyTheme(resolved);
        store.setState({ resolvedTheme: resolved });
      }
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onResize = () => {
      const state = store.getState();
      if (window.innerWidth <= 1180 && state.settings.rightOpen && state.rightTab !== "assistant") state.updateSettings({ rightOpen: false }, false);
      if (window.innerWidth <= 900 && state.settings.leftOpen) state.updateSettings({ leftOpen: false }, false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    try {
      dispose = Events.On("noteral:before-close", () => {
        void (async () => {
          let saved = false;
          try {
            saved = await store.getState().saveAll();
          } catch (error) {
            console.warn("Saving before close failed", error);
          }
          // The window stays open until the user decides what to do with
          // pages that could not be saved.
          if (!saved) store.getState().setCloseBlocked(true);
          try {
            await api.flushDone(saved);
          } catch (error) {
            console.warn("Could not answer the close request", error);
          }
        })();
      });
    } catch (error) {
      console.warn("Could not subscribe to close event", error);
    }
    return () => dispose?.();
  }, []);

  useEffect(() => {
    // Before quitting to install an update: save every page. A page that
    // cannot be saved stops the restart (the backend reports why) instead of
    // offering to close anyway.
    let dispose: (() => void) | undefined;
    try {
      dispose = Events.On("noteral:before-restart", () => {
        void (async () => {
          let saved = false;
          try {
            saved = await store.getState().saveAll();
          } catch (error) {
            console.warn("Saving before the update restart failed", error);
          }
          try {
            await api.flushDone(saved);
          } catch (error) {
            console.warn("Could not answer the restart request", error);
          }
        })();
      });
    } catch (error) {
      console.warn("Could not subscribe to restart event", error);
    }
    return () => dispose?.();
  }, []);

  useEffect(() => {
    // New versions: a toast when one is found or finishes downloading. The
    // Settings › About pane shows the rest, so no toast while it is open.
    const announced = new Set<string>();
    return watchUpdates((status, previous) => {
      const notice = updateNotice(status, previous, announced);
      if (!notice || store.getState().overlay === "settings") return;
      store.getState().notify(notice.message, notice.kind, notice.action === "restart"
        ? {
            label: "Restart",
            run: () => {
              void updates.restart().then(() => {
                const { actionError } = useUpdates.getState();
                if (actionError) store.getState().notify(actionError, "error", { label: "Details", run: () => openSettings("about") });
              });
            },
          }
        : { label: "Details", run: () => openSettings("about") });
    });
  }, []);

  useEffect(() => {
    // Trash retention runs in the background (daily); when it empties pages
    // from the open workspace's trash, show the trash as it is now.
    let dispose: (() => void) | undefined;
    try {
      dispose = Events.On("noteral:trash-purged", (event: { data?: unknown }) => {
        const workspaceId = typeof event?.data === "string" ? event.data : Array.isArray(event?.data) ? String(event.data[0] ?? "") : "";
        if (workspaceId && workspaceId === store.getState().workspace?.id) void store.getState().refreshTrash();
      });
    } catch (error) {
      console.warn("Could not subscribe to trash events", error);
    }
    return () => dispose?.();
  }, []);

  useEffect(() => {
    // Linux desktop: the window takes Ctrl+Z / Ctrl+Shift+Z before the page
    // sees them and sends them here instead (internal/desktop/edit_keys_linux.go).
    const stopWatching = watchEditKeys();
    let dispose: (() => void) | undefined;
    try {
      dispose = Events.On(EDIT_KEY_EVENT, (event: { data?: unknown }) => {
        handleNativeEditKey(Array.isArray(event?.data) ? event.data[0] : event?.data);
      });
    } catch (error) {
      console.warn("Could not subscribe to edit keys", error);
    }
    return () => {
      stopWatching();
      dispose?.();
    };
  }, []);

  useEffect(() => {
    // The browser build and a reloading webview have no close hook: ask the
    // browser to hold the page while edits are unsaved, and save on the way out.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!shouldHoldUnload()) return;
      event.preventDefault();
      event.returnValue = "";
      void store.getState().saveAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void store.getState().saveAll();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  if (status === "loading") {
    return (
      <div className="splash" role="status" aria-live="polite">
        <AppMark size={56} className="splash-brand" />
        <h1>Noteral</h1>
        <p><LoaderCircle size={15} className="spin" /> Preparing your local library…</p>
      </div>
    );
  }

  if (status === "error" || !bootstrap) {
    return (
      <div className="fatal-screen" role="alert">
        <AlertTriangle size={28} />
        <h1>Noteral could not open its library.</h1>
        <p>{bootError || "The data folder is unavailable."}</p>
        <p className="fatal-hint">Check that the folder is writable, or start Noteral with <code>--data-dir &lt;path&gt;</code>.</p>
        <button type="button" className="primary-button" onClick={() => {
          useAppStore.setState({ status: "loading", bootError: "" });
          void bootstrapApp();
        }}>
          <RotateCcw size={15} /> Try again
        </button>
      </div>
    );
  }

  return (
    <div className="app-shell" data-platform={bootstrap.platform} data-focus={focusMode ? "true" : undefined}>
      <TopBar />
      <div className="app-body">
        <div className="left-panel">
          <Rail />
          <LeftSidebar />
        </div>
        <div className="center-column">
          <Panes />
        </div>
        <RightSidebar />
      </div>
      <StatusBar />
      <PluginHost />
      <Toasts />
      <CommandPalette />
      <WorkspaceDialog />
      <LibraryDialog />
      <ImportDialog />
      <TemplatePickerDialog />
      <TasksDialog />
      <CalendarDialog />
      <BackupPagesDialog />
      <TagsDialog />
      <ReplaceDialog />
      <QuickCaptureDialog />
      <PluginManager />
      <HostDialogs />
      <CloseBlockedDialog />
      <OverlayLayer />
      <HostPopups />
      <PluginConfigureDialog />
      <RowPeekHost />
      <SettingsDialog />
      <TooltipLayer />
    </div>
  );
}
