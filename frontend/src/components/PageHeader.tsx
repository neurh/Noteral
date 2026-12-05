import { ContributedMenuItems } from "./ContributedMenuItems";
import { parseNodeData } from "./CustomNodeView";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, AtSign, Check, ChevronRight, ClipboardCopy, Copy, CornerLeftUp, Download, FolderInput, Link2, FilePlus2, History, LayoutTemplate, Lock, Maximize2, MoreHorizontal, Palette, PanelTopClose, PanelTopOpen, Pencil, Presentation, Printer, Star, Trash2, Upload, Wallpaper } from "lucide-react";
import { canvasHost, type CanvasCommand } from "./canvas/canvasBridge";
import { isPageReadOnly, pageAliases, withPageAliases } from "../lib/pageProperties";
import { dialogs } from "../lib/dialogs";
import { isTemplate } from "../lib/templates";
import { PageBackgroundDialog } from "./PageBackgroundDialog";
import { PageHistoryDialog } from "./PageHistoryDialog";
import { api, errorMessage } from "../lib/api";
import { editorBridge } from "../lib/editorBridge";
import { exportPageAsHtml } from "../lib/pageExport";
import { printPage } from "../lib/pagePrint";
import { kindOf, useAppStore } from "../store";
import { pageFromState, selectPageStructure } from "../lib/pageSelectors";
import { pageTrail } from "../lib/pagePath";
import { pageHref } from "../lib/pageHref";
import { canHostMove, movePagesTo } from "../lib/pageMove";
import { popups } from "../lib/popups";
import type { PageMeta } from "../lib/api";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import { PagePickerDialog } from "./PagePickerDialog";

/** Ancestors shown before the trail folds its middle into "…". */
const CRUMBS_BEFORE_FOLD = 3;

/** Which ancestors to draw: all of a short trail; the first, "…" and the last two of a long one. */
export function foldTrail<T>(trail: readonly T[]): { head: T[]; hidden: T[]; tail: T[] } {
  if (trail.length <= CRUMBS_BEFORE_FOLD) return { head: [], hidden: [], tail: [...trail] };
  return { head: trail.slice(0, 1), hidden: trail.slice(1, -2), tail: trail.slice(-2) };
}

function crumbTitle(page: PageMeta) {
  return page.title.trim() || "Untitled";
}

function Crumb({ page, isParent, onOpen }: { page: PageMeta; isParent: boolean; onOpen: (id: string) => void }) {
  return (
    <li className={`page-crumb-item ${isParent ? "is-parent" : ""}`}>
      <ChevronRight size={12} className="page-crumb-sep" aria-hidden="true" />
      <button type="button" className="page-crumb" title={`Open ${crumbTitle(page)}`} onClick={() => onOpen(page.id)}>
        <PageIcon value={page.icon} size={13} fallback={<KindIcon page={page} size={13} />} />
        <span className="page-crumb-text">{crumbTitle(page)}</span>
      </button>
    </li>
  );
}

export function PageHeader({ pageId }: { pageId?: string }) {
  const activeId = useAppStore((state) => state.activePageId);
  // A pane can show a page that is not the globally active one; the header
  // always describes the page its own pane shows.
  const headerId = pageId ?? activeId;
  const page = useAppStore((state) => pageFromState(state, headerId) ?? null);
  const favorite = useAppStore((state) => state.favorites.includes(headerId));
  const history = useAppStore((state) => state.history);
  const historyIndex = useAppStore((state) => state.historyIndex);
  const workspace = useAppStore((state) => state.workspace);
  const goBack = useAppStore((state) => state.goBack);
  const goForward = useAppStore((state) => state.goForward);
  const toggleFavorite = useAppStore((state) => state.toggleFavorite);
  const createPage = useAppStore((state) => state.createPage);
  const duplicatePage = useAppStore((state) => state.duplicatePage);
  const saveAsTemplate = useAppStore((state) => state.saveAsTemplate);
  const createFromTemplate = useAppStore((state) => state.createFromTemplate);
  const template = useAppStore((state) => !!page && isTemplate(state.pages, pageFromState(state, page.id)));
  const trashPage = useAppStore((state) => state.trashPage);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const fullWidth = useAppStore((state) => state.settings.fullWidth);
  const notify = useAppStore((state) => state.notify);
  const selectPage = useAppStore((state) => state.selectPage);
  // Read the tree through the structure selector so autosaves don't redraw the trail.
  const structure = useAppStore(selectPageStructure);
  const structureIndex = useMemo(() => new Map(structure.map((item) => [item.id, item])), [structure]);
  const trail = useMemo(() => (headerId ? pageTrail(structureIndex, headerId) : []), [headerId, structureIndex]);
  const [moveOpen, setMoveOpen] = useState(false);
  const setPageReadOnly = useAppStore((state) => state.setPageReadOnly);
  const setPageData = useAppStore((state) => state.setPageData);
  const locked = !!page && page.kind === "page" && isPageReadOnly(page.data);
  const isCanvas = page?.kind === "canvas";
  const [menuOpen, setMenuOpen] = useState(false);
  // Read when the menu opens (the menu re-renders then).
  const uiHidden = isCanvas && menuOpen ? !!canvasHost(page.id)?.uiHidden?.() : false;
  const aliases = page ? pageAliases(page.data) : [];
  const aliasesLabel = aliases.length ? aliases.join(", ") : "Other names that find and link this page";

  async function editAliases() {
    if (!page) return;
    const id = page.id;
    const value = await dialogs.prompt({
      title: "Aliases",
      message: "Other names for this page, separated by commas. Search, [[ and @ find the page by them, and Links lists where they're written.",
      placeholder: "JS, ECMAScript",
      value: aliases.join(", "),
      confirmLabel: "Save",
    });
    if (value == null) return;
    const current = pageFromState(useAppStore.getState(), id);
    if (!current) return;
    const next = withPageAliases(current.data, value.split(/[,\n]/));
    if (next !== (current.data ?? "")) await setPageData(id, next);
  }
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const menuAnchor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMenuOpen(false);
    setBackgroundOpen(false);
    setMoveOpen(false);
  }, [headerId]);

  async function copyLink() {
    setMenuOpen(false);
    if (!headerId) return;
    try {
      await navigator.clipboard.writeText(pageHref(headerId));
      notify("Link copied.", "success");
    } catch (error) {
      notify(`Couldn't copy the link: ${errorMessage(error)}`, "error");
    }
  }

  function openHidden(button: HTMLElement, hidden: PageMeta[]) {
    void popups.menuAt(
      button,
      hidden.map((item) => ({ id: item.id, label: crumbTitle(item), icon: item.icon || (kindOf(item) === "folder" ? "folder" : "file-text"), run: () => void selectPage(item.id) })),
      { placement: "bottom-start" },
    );
  }

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: MouseEvent) => {
      if (menuAnchor.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("mousedown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  function focusTitle() {
    setMenuOpen(false);
    if (!headerId) return;
    editorBridge.get(headerId)?.focusTitle();
  }

  /** Runs a canvas's own command; panels it opens sit under this menu's button. */
  function canvasCommand(name: CanvasCommand) {
    setMenuOpen(false);
    const box = menuAnchor.current?.getBoundingClientRect();
    canvasHost(page?.id)?.command?.(name, box ? { x: box.right - 268, y: box.bottom + 4 } : undefined);
  }

  async function exportPage(kind: "json" | "markdown" | "html") {
    setMenuOpen(false);
    if (!workspace || !headerId) return;
    if (kind === "html") {
      await exportPageAsHtml(workspace.id, headerId, notify);
      return;
    }
    try {
      const result = kind === "json" ? await api.exportJson(workspace.id, headerId) : await api.exportMarkdown(workspace.id, headerId);
      if (result) notify(`Exported to ${result.path}`, "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  const canBack = historyIndex > 0;
  const canForward = historyIndex < history.length - 1;
  const title = page?.title || "Untitled";

  return (
    <header className="page-header" aria-label="Page navigation">
      <div className="page-header-left">
        <button
          type="button"
          className="icon-button"
          aria-label="Go back"
          title="Go back (Alt+← or ⌘[)"
          disabled={!canBack}
          onClick={goBack}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Go forward"
          title="Go forward (Alt+→ or ⌘])"
          disabled={!canForward}
          onClick={goForward}
        >
          <ArrowRight size={16} />
        </button>
      </div>

      {page ? (
        <div className="page-header-center">
          <nav aria-label="Breadcrumb" className="page-crumbs-nav">
            <ol className="page-crumbs">
              {(() => {
                const { head, hidden, tail } = foldTrail(trail);
                const parentId = trail.length ? trail[trail.length - 1].id : "";
                return (
                  <>
                    {head.map((item) => <Crumb key={item.id} page={item} isParent={item.id === parentId} onOpen={(id) => void selectPage(id)} />)}
                    {hidden.length ? (
                      <li className="page-crumb-item is-fold">
                        <ChevronRight size={12} className="page-crumb-sep" aria-hidden="true" />
                        <button
                          type="button"
                          className="page-crumb page-crumb-fold"
                          aria-label={`Show ${hidden.length} more ${hidden.length === 1 ? "page" : "pages"} in the path`}
                          aria-haspopup="menu"
                          title={hidden.map(crumbTitle).join(" / ")}
                          onClick={(event) => openHidden(event.currentTarget, hidden)}
                        >
                          …
                        </button>
                      </li>
                    ) : null}
                    {tail.map((item) => <Crumb key={item.id} page={item} isParent={item.id === parentId} onOpen={(id) => void selectPage(id)} />)}
                    <li className={`page-crumb-item is-current ${trail.length ? "" : "is-only"}`}>
                      {trail.length ? <ChevronRight size={12} className="page-crumb-sep" aria-hidden="true" /> : null}
                      <button
                        type="button"
                        className="page-header-title"
                        aria-current="page"
                        title={locked ? `${title} — locked` : `${title} — click to rename`}
                        onClick={focusTitle}
                      >
                        <span className="page-header-title-text">{title}</span>
                      </button>
                    </li>
                  </>
                );
              })()}
            </ol>
          </nav>
        </div>
      ) : (
        <span className="page-header-title is-empty">No page open</span>
      )}

      <div className="page-header-right">
        {page ? (
          <>
            {locked ? (
              <button
                type="button"
                className="page-header-locked"
                title="Locked against accidental edits. Click to unlock."
                aria-label="Page is locked. Unlock it"
                onClick={() => void setPageReadOnly(page.id, false)}
              >
                <Lock size={12} aria-hidden="true" /><span className="page-header-locked-label">Locked</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`icon-button page-header-favorite ${favorite ? "on" : ""}`}
              aria-label={favorite ? `Remove ${title} from favorites` : `Add ${title} to favorites`}
              aria-pressed={favorite}
              title={favorite ? "Remove favorite" : "Add favorite"}
              onClick={() => void toggleFavorite(page.id)}
            >
              <Star size={16} fill={favorite ? "currentColor" : "none"} />
            </button>
            <div className="page-header-menu-anchor" ref={menuAnchor}>
              <button
                type="button"
                className="icon-button"
                aria-label="Page actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title="Page actions"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <MoreHorizontal size={17} />
              </button>
              {menuOpen ? (
                <div className="menu page-header-menu" role="menu" aria-label={`Actions for ${title}`}>
                  <button type="button" role="menuitem" onClick={focusTitle} disabled={locked} title={locked ? "Unlock the page to rename it" : undefined}><Pencil size={14} /> Rename</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void toggleFavorite(page.id); }}>
                    <Star size={14} /> {favorite ? "Remove favorite" : "Add favorite"}
                  </button>
                  {!isCanvas ? (
                    <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void createPage(page.id); }}>
                      <FilePlus2 size={14} /> New child page
                    </button>
                  ) : null}
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void duplicatePage(page.id); }}>
                    <Copy size={14} /> Duplicate
                  </button>
                  {page.kind === "page" ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMenuOpen(false); void (template ? createFromTemplate(page.id) : saveAsTemplate(page.id)); }}
                    >
                      <LayoutTemplate size={14} /> {template ? "New page from this template" : "Save as template"}
                    </button>
                  ) : null}
                  <div className="menu-separator" />
                  {isCanvas ? (
                    <>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("style")}><Palette size={14} /> Canvas style…</button>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("template")}><LayoutTemplate size={14} /> Insert template…</button>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("present")}><Presentation size={14} /> Present</button>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("toggle-ui")}>
                        {uiHidden ? <PanelTopOpen size={14} /> : <PanelTopClose size={14} />} {uiHidden ? "Show toolbars" : "Hide toolbars"}
                        <span className="menu-check menu-keys">Ctrl+.</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={fullWidth}
                      onClick={() => updateSettings({ fullWidth: !fullWidth })}
                    >
                      <Maximize2 size={14} /> Full width
                      <span className="menu-check" aria-hidden="true">{fullWidth ? <Check size={13} /> : null}</span>
                    </button>
                  )}
                  {page.kind === "page" ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={locked}
                      title={locked ? "Unlock the page to change its aliases" : undefined}
                      onClick={() => {
                        setMenuOpen(false);
                        void editAliases();
                      }}
                    >
                      <AtSign size={14} />
                      <span className="menu-label-stack">
                        <span>Aliases…</span>
                        <small>{aliasesLabel}</small>
                      </span>
                    </button>
                  ) : null}
                  {page.kind === "page" ? (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={locked}
                      onClick={() => { setMenuOpen(false); void setPageReadOnly(page.id, !locked); }}
                    >
                      <Lock size={14} />
                      <span className="menu-label-stack">
                        <span>Lock page</span>
                        <small>Prevents accidental edits here</small>
                      </span>
                      <span className="menu-check" aria-hidden="true">{locked ? <Check size={13} /> : null}</span>
                    </button>
                  ) : null}
                  {page.kind !== "custom" && !isCanvas ? (
                    <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setBackgroundOpen(true); }}>
                      <Wallpaper size={14} /> Background…
                    </button>
                  ) : null}
                  {kindOf(page) === "page" ? (
                    <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setHistoryOpen(true); }}>
                      <History size={14} /> Page history…
                    </button>
                  ) : null}
                  <div className="menu-separator" />
                  {isCanvas ? (
                    <>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("copy-markdown")}><ClipboardCopy size={14} /> Copy as Markdown</button>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("export")}><Download size={14} /> Export as JSON Canvas…</button>
                      <button type="button" role="menuitem" onClick={() => canvasCommand("import")}><Upload size={14} /> Import JSON Canvas…</button>
                    </>
                  ) : (
                    <>
                      <button type="button" role="menuitem" onClick={() => void exportPage("markdown")}><Download size={14} /> Export Markdown</button>
                      <button type="button" role="menuitem" onClick={() => void exportPage("json")}><Download size={14} /> Export JSON</button>
                    </>
                  )}
                  {kindOf(page) === "page" ? (
                    <>
                      <button type="button" role="menuitem" onClick={() => void exportPage("html")}><Download size={14} /> Export HTML</button>
                      <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void printPage(page.id, notify); }}><Printer size={14} /> Print / Save as PDF…</button>
                    </>
                  ) : null}
                  <button type="button" role="menuitem" onClick={() => void copyLink()}><Link2 size={14} /> Copy link</button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={locked}
                    title={locked ? "Unlock the page to move it" : undefined}
                    onClick={() => { setMenuOpen(false); setMoveOpen(true); }}
                  >
                    <FolderInput size={14} /> Move to…
                  </button>
                  <ContributedMenuItems context={{ menu: "page", pageId: page.id, kind: kindOf(page), nodeType: page.kind === "custom" ? parseNodeData(page.data).type : undefined }} onDone={() => setMenuOpen(false)} />
                  <div className="menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    onClick={() => {
                      setMenuOpen(false);
                      void trashPage(page.id);
                    }}
                  >
                    <Trash2 size={14} /> Move to trash
                  </button>
                </div>
              ) : null}
            </div>
            {backgroundOpen ? <PageBackgroundDialog open onClose={() => setBackgroundOpen(false)} pageId={page.id} /> : null}
            {historyOpen ? <PageHistoryDialog open onClose={() => setHistoryOpen(false)} pageId={page.id} /> : null}
            {moveOpen ? (
              <PagePickerDialog
                open
                onClose={() => setMoveOpen(false)}
                title="Move to…"
                subtitle={`“${title}” goes to the end of the page you pick.`}
                placeholder="Search for a page or folder…"
                filter={(candidate) => candidate.id !== page.parentId && canHostMove(candidate, [page.id], structureIndex)}
                create={page.parentId ? { label: "Top level", hint: "Move out of any folder", icon: <CornerLeftUp size={14} />, onCreate: () => void movePagesTo([page.id], "") } : undefined}
                onPick={(target) => void movePagesTo([page.id], target)}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </header>
  );
}
