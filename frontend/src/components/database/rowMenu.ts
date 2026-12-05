import type { OpenMode } from "../../lib/database";
import { writeClipboardText } from "../../lib/editorMenuActions";
import { pageHref } from "../../lib/pageHref";
import { popups, type PopupMenuItem } from "../../lib/popups";
import { openRowIn } from "../../lib/rowPeek";
import { useAppStore } from "../../store";
import { EMPTY, SELECTABLE_ROW_ATTR, rowsForContextMenu, type RowSelectionApi } from "./rowSelection";
import type { DatabaseApi } from "./useDatabase";

export interface RowMenuOptions {
  db: DatabaseApi;
  /** The rows the menu acts on (one, or the selection the right-click landed in). */
  rowIds: string[];
  /** The view's "Open pages in" mode. */
  openIn: OpenMode;
  /** The rows of the view, in order (side and center peek page through them). */
  siblings: string[];
  /** Starts renaming the row in place (single row, layouts that can). */
  onRename?: () => void;
  /** Called after the rows are deleted (the selection lets go of them). */
  onDeleted?: () => void;
}

const OPEN_ELSEWHERE: { mode: OpenMode; label: string; icon: string }[] = [
  { mode: "tab", label: "Open in new tab", icon: "app-window" },
  { mode: "side", label: "Open in side peek", icon: "panel-right" },
  { mode: "modal", label: "Open in center peek", icon: "picture-in-picture-2" },
];

async function copyLinks(ids: string[]) {
  const notify = useAppStore.getState().notify;
  if (await writeClipboardText(ids.map((id) => pageHref(id)).join("\n"))) notify(ids.length === 1 ? "Link copied" : `${ids.length} links copied`);
  else notify("Couldn't reach the clipboard.", "error");
}

/** What a right-click on a row or card offers: one row's actions, or the selection's. */
export function rowMenuItems({ db, rowIds, openIn, siblings, onRename, onDeleted }: RowMenuOptions): PopupMenuItem[] {
  const count = rowIds.length;
  const remove: PopupMenuItem = {
    id: "row-delete",
    label: count === 1 ? "Delete" : `Delete ${count} pages`,
    icon: "trash-2",
    danger: true,
    run: () => {
      onDeleted?.();
      void db.deleteRows(rowIds);
    },
  };
  if (count > 1) {
    return [
      { type: "header", label: `${count} pages selected` },
      { id: "row-duplicate", label: `Duplicate ${count} pages`, icon: "copy", run: () => void Promise.all(rowIds.map((id) => db.duplicateRow(id))) },
      { id: "row-copy-link", label: "Copy links", icon: "link", run: () => void copyLinks(rowIds) },
      { type: "separator" },
      remove,
    ];
  }
  const [id] = rowIds;
  return [
    { id: "row-open", label: "Open", icon: "arrow-up-right", run: () => db.openRow(id) },
    ...OPEN_ELSEWHERE.filter((item) => item.mode !== openIn).slice(0, 2).map(
      (item): PopupMenuItem => ({ id: `row-open-${item.mode}`, label: item.label, icon: item.icon, run: () => void openRowIn(item.mode, id, siblings) }),
    ),
    { type: "separator" },
    ...(onRename ? [{ id: "row-rename", label: "Rename", icon: "pencil", run: onRename } as PopupMenuItem] : []),
    { id: "row-duplicate", label: "Duplicate", icon: "copy", run: () => void db.duplicateRow(id) },
    { id: "row-copy-link", label: "Copy link", icon: "link", run: () => void copyLinks([id]) },
    { type: "separator" },
    remove,
  ];
}

/** The selectable rows of the database `element` sits in, in document order. */
function viewOrder(element: Element): string[] {
  const root = element.closest(".db");
  if (!root) return [];
  const ids: string[] = [];
  root.querySelectorAll(`[${SELECTABLE_ROW_ATTR}]`).forEach((row) => {
    const id = row.getAttribute(SELECTABLE_ROW_ATTR);
    if (id && row.closest(".db") === root && !ids.includes(id)) ids.push(id);
  });
  return ids;
}

interface RowContextMenuOptions {
  db: DatabaseApi;
  rowId: string;
  /** The view's rows, in order: the selection is acted on in this order, peeks page through it. Read from the view's DOM when left out. */
  order?: string[];
  selection: RowSelectionApi;
  openIn: OpenMode;
  onRename?: () => void;
}

type ContextEvent = Pick<MouseEvent, "clientX" | "clientY" | "preventDefault" | "stopPropagation" | "target"> & { currentTarget: EventTarget | null };

/**
 * A right-click on a row or card: the menu for the selection when the row is
 * part of it, otherwise for that row alone (selected while the menu is open).
 * Fields being edited and popovers rendered from the row keep their own menu.
 */
export function openRowContextMenu(event: ContextEvent, { db, rowId, order, selection, openIn, onRename }: RowContextMenuOptions): void {
  const target = event.target instanceof Element ? event.target : null;
  const host = event.currentTarget instanceof Element ? event.currentTarget : null;
  // React bubbles events out of portals (cell editors, menus): only the row's own DOM counts.
  if (!target || !host?.contains(target)) return;
  if (target.closest("input, textarea, select, [contenteditable='true']")) return;
  event.preventDefault();
  event.stopPropagation();
  const { selected, setSelected } = selection;
  order ??= viewOrder(host);
  const rowIds = rowsForContextMenu(selected, rowId, order);
  const fresh = !selected.has(rowId);
  if (fresh) setSelected(new Set([rowId]));
  const items = rowMenuItems({ db, rowIds, openIn, siblings: order, onRename: rowIds.length === 1 ? onRename : undefined, onDeleted: () => setSelected(EMPTY) });
  void popups.contextMenu(event, items, { width: 220 }).then(() => {
    if (fresh) setSelected((current) => (current.size === 1 && current.has(rowId) ? EMPTY : current));
  });
}
