import { KindIcon } from "./KindIcon";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronDown, ChevronRight, Copy, CornerLeftUp, FileText, Folder, FolderInput, FolderOpen, LayoutTemplate, MoreHorizontal, Plus, Star, Table2, Trash2, Pencil, Download, ArrowUpRight, ArrowDownUp, ChevronLeft } from "lucide-react";
import { isTemplate } from "../lib/templates";
import { findJournalFolder } from "../lib/dailyNotes";
import { PAGE_SORT_LABELS, type PageSortBy } from "../lib/pageSort";
import type { PageMeta } from "../lib/api";
import { api, errorMessage } from "../lib/api";
import { PAGE_MIME, PAGES_MIME } from "../lib/editorBridge";
import { pageHref } from "../lib/pageHref";
import { kindOf, useAppStore } from "../store";
import { NewItemMenu } from "./NewItemMenu";
import { ContributedMenuItems } from "./ContributedMenuItems";
import { parseNodeData } from "./CustomNodeView";
import { PageIcon } from "./PageIcon";
import { Popover, type Anchor } from "./database/Popover";
import { PagePickerDialog } from "./PagePickerDialog";
import { canHostMove, movePagesTo } from "../lib/pageMove";
import { loadExpanded, pruneExpanded, rangeBetween, storeExpanded, topLevelOnly, treeKeyTarget, visibleOrder, withAncestorsExpanded } from "./treeSelection";
import { selectPageStructure } from "../lib/pageSelectors";

type DropZone = "before" | "after" | "inside";

interface DropTarget {
  id: string;
  zone: DropZone | "root";
}

function buildChildren(pages: PageMeta[]): Map<string, PageMeta[]> {
  const map = new Map<string, PageMeta[]>();
  const known = new Set(pages.map((page) => page.id));
  // Database rows live inside their database view, not in the sidebar.
  const databases = new Set(pages.filter((page) => kindOf(page) === "database").map((page) => page.id));
  for (const page of pages) {
    if (databases.has(page.parentId)) continue;
    const parent = page.parentId && known.has(page.parentId) ? page.parentId : "";
    const bucket = map.get(parent) ?? [];
    bucket.push(page);
    map.set(parent, bucket);
  }
  for (const bucket of map.values()) bucket.sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  return map;
}

export function PageTree() {
  // Structure only: saves that just bump updatedAt don't re-render this.
  const pages = useAppStore(selectPageStructure);
  const activePageId = useAppStore((state) => state.activePageId);
  const favorites = useAppStore((state) => state.favorites);
  const workspace = useAppStore((state) => state.workspace);
  const selectPage = useAppStore((state) => state.selectPage);
  const createItem = useAppStore((state) => state.createItem);
  const renamePage = useAppStore((state) => state.renamePage);
  const duplicatePage = useAppStore((state) => state.duplicatePage);
  const saveAsTemplate = useAppStore((state) => state.saveAsTemplate);
  const createFromTemplate = useAppStore((state) => state.createFromTemplate);
  const trashPage = useAppStore((state) => state.trashPage);
  const movePage = useAppStore((state) => state.movePage);
  const sortChildren = useAppStore((state) => state.sortChildren);
  const toggleFavorite = useAppStore((state) => state.toggleFavorite);
  const notify = useAppStore((state) => state.notify);

  const children = useMemo(() => buildChildren(pages), [pages]);
  const workspaceId = workspace?.id ?? "";
  // Open folders and pages are remembered per workspace across restarts.
  const [expanded, setExpanded] = useState<Set<string>>(() => loadExpanded(workspaceId));
  const [expandedFor, setExpandedFor] = useState(workspaceId);
  if (expandedFor !== workspaceId) {
    setExpandedFor(workspaceId);
    setExpanded(loadExpanded(workspaceId));
  }
  // The one row Tab lands on; arrow keys move it.
  const [focusId, setFocusId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // The actions menu: anchored to a row's "..." button, or to the pointer on right-click.
  const [menu, setMenu] = useState<{ pageId: string; anchor: Anchor } | null>(null);
  // The row menu's "Sort pages inside…" step.
  const [sortStep, setSortStep] = useState(false);
  const menuFor = menu?.pageId ?? null;
  const [newMenu, setNewMenu] = useState<{ anchor: HTMLElement; parentId: string } | null>(null);
  const [dragging, setDragging] = useState<string[] | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  // Rows picked with Ctrl/Cmd+click or Shift+click. Empty means "just the clicked row".
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectionAnchor = useRef<string | null>(null);
  // The folder last clicked: it stays highlighted, with the pages inside it,
  // until another page opens or another row is clicked.
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [folderFor, setFolderFor] = useState(activePageId);
  if (folderFor !== activePageId) {
    setFolderFor(activePageId);
    if (currentFolder) setCurrentFolder(null);
  }
  const [moveIds, setMoveIds] = useState<string[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const byId = useMemo(() => new Map(pages.map((page) => [page.id, page])), [pages]);
  const visible = useMemo(() => visibleOrder(children, expanded), [children, expanded]);
  // How many pages each folder holds, all levels down.
  const insideCount = useMemo(() => {
    const counts = new Map<string, number>();
    const count = (id: string, seen: Set<string>): number => {
      const cached = counts.get(id);
      if (cached !== undefined) return cached;
      if (seen.has(id)) return 0;
      seen.add(id);
      let total = 0;
      for (const child of children.get(id) ?? []) total += 1 + count(child.id, seen);
      counts.set(id, total);
      return total;
    };
    for (const page of pages) if (kindOf(page) === "folder") count(page.id, new Set());
    return counts;
  }, [children, pages]);
  const focusedFolder = currentFolder && byId.has(currentFolder) ? currentFolder : null;
  // Rows under the clicked folder or under a selected row share its highlight.
  const scoped = useMemo(() => {
    const roots = selected.size ? [...selected] : focusedFolder ? [focusedFolder] : [];
    const result = new Set<string>();
    const walk = (parent: string) => {
      for (const child of children.get(parent) ?? []) {
        if (result.has(child.id)) continue;
        result.add(child.id);
        walk(child.id);
      }
    };
    for (const id of roots) walk(id);
    return result;
  }, [selected, focusedFolder, children]);
  const tabbableId = focusId && visible.includes(focusId) ? focusId : activePageId && visible.includes(activePageId) ? activePageId : visible[0] ?? "";
  const closeMenu = () => {
    setMenu(null);
    setSortStep(false);
  };

  useEffect(() => {
    if (!activePageId) return;
    const ancestors: string[] = [];
    const byId = new Map(pages.map((page) => [page.id, page]));
    let cursor = byId.get(activePageId);
    const seen = new Set<string>();
    while (cursor?.parentId && !seen.has(cursor.parentId)) {
      seen.add(cursor.parentId);
      ancestors.push(cursor.parentId);
      cursor = byId.get(cursor.parentId);
    }
    if (ancestors.length) {
      setExpanded((current) => withAncestorsExpanded(current, ancestors));
    }
  }, [activePageId, pages]);

  // Pages that were deleted for good no longer need to be remembered as open.
  useEffect(() => {
    if (!pages.length) return;
    setExpanded((current) => {
      const kept = pruneExpanded(current, new Set(pages.map((page) => page.id)));
      return kept.size === current.size ? current : kept;
    });
  }, [pages]);

  useEffect(() => {
    if (expandedFor === workspaceId && workspaceId) storeExpanded(workspaceId, expanded);
  }, [expanded, expandedFor, workspaceId]);

  useEffect(() => {
    if (editing) {
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [editing]);

  // Rows that were collapsed away, trashed or moved out drop out of the selection.
  useEffect(() => {
    setSelected((current) => {
      if (!current.size) return current;
      const shown = new Set(visible);
      const next = new Set([...current].filter((id) => shown.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  // A menu whose page is gone has nothing to act on.
  useEffect(() => {
    if (menu && !byId.has(menu.pageId)) setMenu(null);
  }, [menu, byId]);

  useEffect(() => {
    if (!selected.size) return;
    const onKey = (event: KeyboardEvent) => {
      // Open popovers and dialogs claim Escape first (and prevent it).
      if (event.key === "Escape" && !event.defaultPrevented) setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  useEffect(() => {
    if (!focusedFolder || selected.size) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setCurrentFolder(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedFolder, selected]);

  function clearSelection() {
    setSelected((current) => (current.size ? new Set() : current));
  }

  /** Ctrl/Cmd+click: add or remove one row, starting from the open page. */
  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.size && activePageId && activePageId !== id && visible.includes(activePageId)) next.add(activePageId);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    selectionAnchor.current = id;
  }

  /** Shift+click: every visible row between the last clicked row and this one. */
  function selectRange(id: string) {
    const anchor = selectionAnchor.current && visible.includes(selectionAnchor.current) ? selectionAnchor.current : activePageId;
    setSelected(new Set(rangeBetween(visible, anchor, id)));
  }

  /** The pages a menu or drag on `id` acts on: the whole selection when `id` is part of it. */
  function targetsFor(id: string): string[] {
    if (selected.size > 1 && selected.has(id)) return topLevelOnly(selected, (pageId) => byId.get(pageId)?.parentId, visible);
    return [id];
  }

  function openMenu(pageId: string, anchor: Anchor) {
    // Acting on a row outside the selection means acting on that row alone.
    if (!selected.has(pageId)) clearSelection();
    setSortStep(false);
    setMenu({ pageId, anchor });
  }

  function plural(count: number) {
    return count === 1 ? "1 page" : `${count} pages`;
  }

  async function trashMany(ids: string[]) {
    closeMenu();
    if (ids.length === 1) return void trashPage(ids[0]);
    const trashed: string[] = [];
    for (const id of ids) if (await trashPage(id, { quiet: true })) trashed.push(id);
    clearSelection();
    if (!trashed.length) return;
    notify(`${plural(trashed.length)} moved to trash.`, "info", {
      label: "Undo",
      undo: true,
      run: () => void useAppStore.getState().restorePages(trashed),
    });
  }

  async function duplicateMany(ids: string[]) {
    closeMenu();
    if (ids.length === 1) return void duplicatePage(ids[0]);
    for (const id of ids) await duplicatePage(id, { open: false });
    notify(`${plural(ids.length)} duplicated.`, "success");
  }

  async function favoriteMany(ids: string[]) {
    closeMenu();
    const allFavorite = ids.every((id) => favorites.includes(id));
    // Toggling is per page: only flip the ones not already in the wanted state.
    for (const id of ids) if (favorites.includes(id) === allFavorite) await toggleFavorite(id);
  }

  async function moveMany(ids: string[], parentId: string, beforeId: string) {
    for (const id of ids) await movePage(id, parentId, beforeId);
  }

  async function moveTo(ids: string[], parentId: string) {
    await movePagesTo(ids, parentId);
    if (parentId) setExpanded((current) => new Set(current).add(parentId));
  }

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Moves keyboard focus to a row's title, once React has drawn it. */
  function focusRow(id: string) {
    setFocusId(id);
    requestAnimationFrame(() => rowTitle(id)?.focus());
  }

  function rowTitle(id: string): HTMLElement | null {
    const row = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[data-tree-id]") ?? []).find((item) => item.dataset.treeId === id);
    return row?.querySelector<HTMLElement>(".tree-page") ?? null;
  }

  function onRowKey(event: ReactKeyboardEvent<HTMLButtonElement>, page: PageMeta) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const action = treeKeyTarget(event.key, page.id, visible, children, (id) => byId.get(id)?.parentId, expanded, event.shiftKey);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    switch (action.type) {
      case "focus":
        // Shift+↑/↓ grows the selection the way Shift+click does.
        if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          if (!selectionAnchor.current || !visible.includes(selectionAnchor.current)) selectionAnchor.current = page.id;
          selectRange(action.id);
        }
        focusRow(action.id);
        break;
      case "expand":
        setExpanded((current) => new Set(current).add(action.id));
        break;
      case "collapse":
        setExpanded((current) => {
          const next = new Set(current);
          next.delete(action.id);
          return next;
        });
        break;
      case "open":
        clearSelection();
        selectionAnchor.current = page.id;
        if (kindOf(page) === "folder") {
          setCurrentFolder(page.id);
          toggle(page.id);
        }
        else void selectPage(page.id);
        break;
      case "rename":
        beginRename(page);
        break;
      case "trash": {
        const targets = targetsFor(page.id);
        const gone = new Set(targets.flatMap((id) => [id, ...descendantsOf(id)]));
        const index = visible.indexOf(page.id);
        const neighbour = visible.slice(index + 1).find((id) => !gone.has(id)) ?? visible.slice(0, index).reverse().find((id) => !gone.has(id));
        void trashMany(targets).then(() => {
          if (neighbour) focusRow(neighbour);
        });
        break;
      }
      case "menu":
        openMenu(page.id, event.currentTarget);
        break;
    }
  }

  function beginRename(page: PageMeta) {
    setEditing(page.id);
    setDraft(page.title);
    closeMenu();
  }

  function commitRename(page: PageMeta) {
    if (editing !== page.id) return;
    const title = draft.trim() || "Untitled";
    setEditing(null);
    if (title !== page.title) void renamePage(page.id, title);
  }

  function descendantsOf(id: string): Set<string> {
    const result = new Set<string>();
    const walk = (parent: string) => {
      for (const child of children.get(parent) ?? []) {
        result.add(child.id);
        walk(child.id);
      }
    };
    walk(id);
    return result;
  }

  function dropOn(target: DropTarget) {
    if (!dragging) return;
    const moving = dragging.filter((id) => byId.has(id));
    if (!moving.length) return;
    const movingSet = new Set(moving);
    if (moving.some((id) => id === target.id || descendantsOf(id).has(target.id))) {
      setDropTarget(null);
      return;
    }
    if (target.zone === "root") {
      void moveMany(moving, "", "");
    } else {
      const targetPage = byId.get(target.id);
      if (!targetPage) return;
      if (target.zone === "inside") {
        void moveMany(moving, targetPage.id, "");
        setExpanded((current) => new Set(current).add(targetPage.id));
      } else {
        const siblings = children.get(targetPage.parentId) ?? [];
        const index = siblings.findIndex((page) => page.id === targetPage.id);
        // Land after the target: before the next sibling that is not itself moving.
        const beforeId = target.zone === "before" ? targetPage.id : siblings.slice(index + 1).find((page) => !movingSet.has(page.id))?.id ?? "";
        void moveMany(moving, targetPage.parentId, beforeId);
      }
    }
    setDropTarget(null);
    setDragging(null);
  }

  async function exportPage(page: PageMeta, kind: "json" | "markdown") {
    closeMenu();
    if (!workspace) return;
    try {
      const result = kind === "json" ? await api.exportJson(workspace.id, page.id) : await api.exportMarkdown(workspace.id, page.id);
      if (result) notify(`Exported to ${result.path}`, "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  function renderRow(page: PageMeta, depth: number) {
    const kids = children.get(page.id) ?? [];
    const kind = kindOf(page);
    const isOpen = expanded.has(page.id);
    const icon =
      kind === "folder" ? (
        isOpen && kids.length ? <FolderOpen size={14} /> : <Folder size={14} />
      ) : kind === "database" ? (
        <Table2 size={14} />
      ) : kind === "custom" || kind === "canvas" ? (
        <KindIcon page={page} />
      ) : (
        <FileText size={14} />
      );
    const active = page.id === activePageId;
    const favorite = favorites.includes(page.id);
    const drop = dropTarget?.id === page.id ? dropTarget.zone : null;
    const isSelected = selected.has(page.id);
    const isCurrent = !selected.size && focusedFolder === page.id;
    const inScope = scoped.has(page.id);
    const inside = kind === "folder" ? insideCount.get(page.id) ?? 0 : 0;
    const tabbable = page.id === tabbableId;
    return (
      <div key={page.id} className="tree-branch" role="none">
        <div
          data-tree-id={page.id}
          className={`tree-row kind-${kind} ${active ? "active" : ""} ${isSelected ? "selected" : ""} ${isCurrent ? "current" : ""} ${inScope ? "in-scope" : ""} ${menuFor === page.id ? "menu-open" : ""} ${drop ? `drop-${drop}` : ""} ${dragging?.includes(page.id) ? "dragging" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable={editing !== page.id}
          role="none"
          onContextMenu={(event) => {
            if (editing === page.id) return;
            event.preventDefault();
            openMenu(page.id, { x: event.clientX, y: event.clientY });
          }}
          onDragStart={(event) => {
            closeMenu();
            // Dragging a selected row carries the whole selection along.
            const ids = targetsFor(page.id);
            if (ids.length === 1) clearSelection();
            // "link" too: dropping into a page (or the assistant) links the pages.
            event.dataTransfer.effectAllowed = "linkMove";
            event.dataTransfer.setData(PAGE_MIME, page.id);
            event.dataTransfer.setData(PAGES_MIME, JSON.stringify(ids));
            // Somewhere else (a text field, another app) the drop is a usable link, not an opaque id.
            event.dataTransfer.setData("text/plain", pageHref(page.id));
            setDragging(ids);
          }}
          onDragEnd={() => {
            setDragging(null);
            setDropTarget(null);
          }}
          onDragOver={(event) => {
            if (!dragging || dragging.includes(page.id)) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            const rect = event.currentTarget.getBoundingClientRect();
            const y = event.clientY - rect.top;
            const zone: DropZone = y < rect.height * 0.26 ? "before" : y > rect.height * 0.74 ? "after" : "inside";
            setDropTarget({ id: page.id, zone });
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropTarget(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            dropOn({ id: page.id, zone: dropTarget?.id === page.id ? (dropTarget.zone as DropZone) : "inside" });
          }}
        >
          <button
            type="button"
            className={`tree-caret ${kids.length === 0 ? "empty" : ""}`}
            aria-label={isOpen ? `Collapse ${page.title}` : `Expand ${page.title}`}
            title={isOpen ? "Collapse" : "Expand"}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              if (kids.length) toggle(page.id);
            }}
          >
            {kids.length ? isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
          </button>
          {editing === page.id ? (
            <input
              ref={inputRef}
              className="tree-rename"
              value={draft}
              aria-label="Page title"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => commitRename(page)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitRename(page);
                  focusRow(page.id);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setEditing(null);
                  focusRow(page.id);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="tree-page"
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={kids.length ? isOpen : undefined}
              aria-selected={selected.size ? isSelected : active}
              aria-current={active ? "page" : undefined}
              tabIndex={tabbable ? 0 : -1}
              onFocus={() => setFocusId(page.id)}
              onKeyDown={(event) => onRowKey(event, page)}
              onMouseDown={(event) => {
                // Shift+click would otherwise select the text between rows.
                if (event.shiftKey) event.preventDefault();
              }}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey) {
                  toggleSelected(page.id);
                  return;
                }
                if (event.shiftKey) {
                  selectRange(page.id);
                  return;
                }
                clearSelection();
                selectionAnchor.current = page.id;
                // Folders are containers: a click opens or closes them in place
                // and highlights them with everything inside.
                if (kind === "folder") {
                  setCurrentFolder(page.id);
                  toggle(page.id);
                } else {
                  setCurrentFolder(null);
                  void selectPage(page.id);
                }
              }}
              onDoubleClick={() => beginRename(page)}
              title={inside ? `${page.title}\n${kind === "database" ? (inside === 1 ? "1 row" : `${inside} rows`) : plural(inside)} inside` : page.title}
            >
              <span className="tree-icon" aria-hidden="true"><PageIcon value={page.icon} size={14} fallback={icon} /></span>
              <span className="tree-title">{page.title}</span>
              {favorite ? <Star size={11} className="tree-star" aria-label="Favorite" /> : null}
              {inside ? <span className="tree-count" aria-label={plural(inside)}>{inside > 999 ? "999+" : inside}</span> : null}
            </button>
          )}
          <div className="tree-actions">
            <button
              type="button"
              className="icon-button tiny"
              tabIndex={-1}
              aria-label={kind === "database" ? `Add a page to ${page.title}` : `Add inside ${page.title}`}
              title={kind === "database" ? "New page in database" : "Add a page, folder or database inside"}
              onClick={(event) => {
                event.stopPropagation();
                if (kind === "database") void createItem("page", page.id);
                else setNewMenu({ anchor: event.currentTarget, parentId: page.id });
              }}
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              className="icon-button tiny"
              tabIndex={-1}
              aria-label={`Actions for ${page.title}`}
              aria-expanded={menuFor === page.id}
              title="Page actions"
              aria-haspopup="menu"
              onClick={(event) => {
                event.stopPropagation();
                if (menu?.pageId === page.id && menu.anchor === event.currentTarget) closeMenu();
                else openMenu(page.id, event.currentTarget);
              }}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>
        {isOpen && kids.length ? <div className={`tree-children ${isSelected || isCurrent ? "scoped" : ""}`} role="group" style={{ "--tree-guide": `${8 + depth * 14 + 9}px` } as CSSProperties}>{kids.map((child) => renderRow(child, depth + 1))}</div> : null}
      </div>
    );
  }

  /** The actions for one page, or — when it is part of a multi-selection — for all of them. */
  function renderMenu(page: PageMeta) {
    const ids = targetsFor(page.id);
    if (ids.length > 1) {
      const allFavorite = ids.every((id) => favorites.includes(id));
      return (
        <div className="menu tree-menu" role="menu" aria-label={`${plural(ids.length)} selected`}>
          <div className="tree-menu-label">
            {plural(ids.length)} selected
            {(() => {
              const within = ids.reduce((sum, id) => sum + (kindOf(byId.get(id)) === "database" ? 0 : insideCount.get(id) ?? 0), 0);
              return within ? <span className="tree-menu-sub"> · {plural(within)} inside</span> : null;
            })()}
          </div>
          <button type="button" role="menuitem" onClick={() => void favoriteMany(ids)}>
            <Star size={14} /> {allFavorite ? "Remove from favorites" : "Add to favorites"}
          </button>
          <button type="button" role="menuitem" onClick={() => void duplicateMany(ids)}><Copy size={14} /> Duplicate</button>
          <button type="button" role="menuitem" onClick={() => { closeMenu(); setMoveIds(ids); }}><FolderInput size={14} /> Move to…</button>
          <div className="menu-separator" />
          <ContributedMenuItems context={{ menu: "treeSelection", pageIds: ids }} onDone={closeMenu} />
          <button type="button" role="menuitem" onClick={() => { closeMenu(); clearSelection(); }}>Clear selection</button>
          <div className="menu-separator" />
          <button type="button" role="menuitem" className="danger" onClick={() => void trashMany(ids)}>
            <Trash2 size={14} /> Move {plural(ids.length)} to trash
          </button>
        </div>
      );
    }
    const kind = kindOf(page);
    const favorite = favorites.includes(page.id);
    const inDatabase = kindOf(byId.get(page.parentId) ?? page) === "database" && !!page.parentId;
    // Databases sort their rows in their own views.
    const canSort = kind !== "database" && !inDatabase && (children.get(page.id)?.length ?? 0) >= 2;
    if (canSort && sortStep) {
      // The Journal stays newest first, which is where new daily notes are put.
      const journal = findJournalFolder(pages)?.id === page.id;
      const options: PageSortBy[] = journal ? ["name-desc"] : ["name-asc", "name-desc", "created-desc", "edited-desc"];
      return (
        <div className="menu tree-menu" role="menu" aria-label={`Sort pages inside ${page.title || "Untitled"}`}>
          <button type="button" role="menuitem" className="tree-menu-back" onClick={() => setSortStep(false)}>
            <ChevronLeft size={14} /> Sort pages inside
          </button>
          <div className="menu-separator" />
          {options.map((by) => (
            <button key={by} type="button" role="menuitem" onClick={() => { closeMenu(); void sortChildren(page.id, by); }}>
              {journal ? "Newest date first" : PAGE_SORT_LABELS[by]}
            </button>
          ))}
          <p className="tree-menu-note">
            {journal ? "The Journal keeps its newest note at the top, where new daily notes go." : "Sorts once. You can still drag pages afterwards."}
          </p>
        </div>
      );
    }
    return (
      <div className="menu tree-menu" role="menu" aria-label={`Actions for ${page.title}`}>
        <button type="button" role="menuitem" onClick={() => beginRename(page)}><Pencil size={14} /> Rename</button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            const anchor = rowTitle(page.id);
            closeMenu();
            if (kindOf(page) === "database") void createItem("page", page.id);
            else if (anchor) setNewMenu({ anchor, parentId: page.id });
          }}
        >
          <Plus size={14} /> {kindOf(page) === "database" ? "New page in database" : "Add inside…"}
        </button>
        <button type="button" role="menuitem" onClick={() => { closeMenu(); void toggleFavorite(page.id); }}>
          <Star size={14} /> {favorite ? "Remove favorite" : "Add favorite"}
        </button>
        {kind === "folder" ? (
          <button type="button" role="menuitem" onClick={() => { closeMenu(); void selectPage(page.id); }}><ArrowUpRight size={14} /> Open folder</button>
        ) : null}
        <button type="button" role="menuitem" onClick={() => { closeMenu(); void duplicatePage(page.id); }}><Copy size={14} /> Duplicate</button>
        {kind === "page" ? (
          isTemplate(pages, page) ? (
            <button type="button" role="menuitem" onClick={() => { closeMenu(); void createFromTemplate(page.id); }}><LayoutTemplate size={14} /> New page from this template</button>
          ) : (
            <button type="button" role="menuitem" onClick={() => { closeMenu(); void saveAsTemplate(page.id); }}><LayoutTemplate size={14} /> Save as template</button>
          )
        ) : null}
        {inDatabase ? null : (
          <button type="button" role="menuitem" onClick={() => { closeMenu(); setMoveIds([page.id]); }}><FolderInput size={14} /> Move to…</button>
        )}
        {canSort ? (
          <button type="button" role="menuitem" aria-haspopup="menu" onClick={() => setSortStep(true)}>
            <ArrowDownUp size={14} /> Sort pages inside… <ChevronRight size={14} className="tree-menu-more" />
          </button>
        ) : null}
        <div className="menu-separator" />
        <button type="button" role="menuitem" onClick={() => void exportPage(page, "markdown")}><Download size={14} /> Export Markdown</button>
        <button type="button" role="menuitem" onClick={() => void exportPage(page, "json")}><Download size={14} /> Export JSON</button>
        <ContributedMenuItems context={{ menu: "tree", pageId: page.id, kind, nodeType: page.kind === "custom" ? parseNodeData(page.data).type : undefined }} onDone={closeMenu} />
        <div className="menu-separator" />
        <button type="button" role="menuitem" className="danger" onClick={() => void trashMany([page.id])}>
          <Trash2 size={14} /> Move to trash
        </button>
      </div>
    );
  }

  const menuPage = menu ? byId.get(menu.pageId) : undefined;
  const roots = children.get("") ?? [];
  return (
    <div
      className="page-tree"
      onClick={(event) => {
        // A click on empty space (not a row or a control) clears the selection.
        const target = event.target as HTMLElement;
        if (!target.closest(".tree-row, button, input")) clearSelection();
      }}
    >
      <div
        className={`tree-root-drop ${dropTarget?.zone === "root" ? "is-over" : ""}`}
        onDragOver={(event) => {
          if (!dragging) return;
          event.preventDefault();
          setDropTarget({ id: "", zone: "root" });
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(event) => {
          event.preventDefault();
          dropOn({ id: "", zone: "root" });
        }}
      >
        <div className="sidebar-section-heading">
          <span>Pages</span>
          <button
            type="button"
            className="icon-button tiny"
            aria-label="New page, folder or collection"
            aria-haspopup="menu"
            aria-expanded={newMenu?.parentId === ""}
            title="New page, folder or collection"
            onClick={(event) => setNewMenu({ anchor: event.currentTarget, parentId: "" })}
          >
            <Plus size={14} />
          </button>
        </div>
        {roots.length === 0 ? (
          <div className="empty-hint">
            <FileText size={18} />
            <p>No pages yet.</p>
            <button type="button" className="text-button" onClick={(event) => setNewMenu({ anchor: event.currentTarget, parentId: "" })}>Create a page</button>
          </div>
        ) : (
          <div ref={scrollRef} className="tree-scroll" role="tree" aria-label="Pages" aria-multiselectable="true">
            {roots.map((page) => renderRow(page, 0))}
          </div>
        )}
      </div>
      {newMenu ? (
        <NewItemMenu
          anchor={newMenu.anchor}
          parentId={newMenu.parentId}
          onClose={() => setNewMenu(null)}
          onCreated={(id, kind) => {
            const parent = newMenu.parentId;
            if (parent) setExpanded((current) => new Set(current).add(parent));
            // Folders do not open a tab, so name them right where they appear.
            if (kind === "folder") {
              setEditing(id);
              setDraft("New folder");
            }
          }}
        />
      ) : null}
      {menu && menuPage ? (
        <Popover
          anchor={menu.anchor}
          placement={menu.anchor instanceof HTMLElement ? "bottom-end" : "bottom-start"}
          className="tree-menu-popover"
          label={`Actions for ${menuPage.title}`}
          onClose={closeMenu}
        >
          {renderMenu(menuPage)}
        </Popover>
      ) : null}
      <PagePickerDialog
        open={!!moveIds}
        onClose={() => setMoveIds(null)}
        title={moveIds && moveIds.length > 1 ? `Move ${plural(moveIds.length)} to…` : "Move to…"}
        placeholder="Search for a page or folder…"
        filter={(page) => canHostMove(page, moveIds ?? [], byId)}
        create={{ label: "Top level", hint: "Move out of any folder", icon: <CornerLeftUp size={14} />, onCreate: () => void moveTo(moveIds ?? [], "") }}
        onPick={(pageId) => void moveTo(moveIds ?? [], pageId)}
      />
    </div>
  );
}
