import { createContext, useContext, useState, type Dispatch, type SetStateAction } from "react";

/**
 * Rows picked in a database view: the table's checkboxes, a marquee drawn over
 * rows or cards, or a right-click. One selection per database view, shared by
 * its layouts (DatabaseView owns it), so the selection bar, the row menu and
 * the marquee all act on the same rows.
 */
export interface RowSelectionApi {
  selected: ReadonlySet<string>;
  setSelected: Dispatch<SetStateAction<ReadonlySet<string>>>;
}

export const RowSelectionContext = createContext<RowSelectionApi | null>(null);

/** The view's shared selection, or a local one when the layout is used on its own (tests). */
export function useRowSelection(): RowSelectionApi {
  const shared = useContext(RowSelectionContext);
  const [selected, setSelected] = useState<ReadonlySet<string>>(EMPTY);
  return shared ?? { selected, setSelected };
}

export const EMPTY: ReadonlySet<string> = new Set();

/** Marks an element as one selectable row (a table row, a card, a list row). */
export const SELECTABLE_ROW_ATTR = "data-select-row";
const SELECTABLE_ROW = `[${SELECTABLE_ROW_ATTR}]`;

/**
 * Sent to a database's root element by the page marquee when its box covers
 * only that database: `detail` is the row ids the box touches (in client
 * coordinates, see `rowsInBox`).
 */
export const SELECT_ROWS_EVENT = "noteral:db-select-rows";

export type ClientBox = { left: number; top: number; right: number; bottom: number };

function touches(a: ClientBox, b: DOMRect): boolean {
  return b.width > 0 && b.height > 0 && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
}

/** The selectable rows of a database (not of a database nested in it) that `box` touches, in order. */
export function rowsInBox(root: Element, box: ClientBox): string[] {
  const ids: string[] = [];
  root.querySelectorAll<HTMLElement>(SELECTABLE_ROW).forEach((element) => {
    if (element.closest(".db") !== root) return;
    const id = element.getAttribute(SELECTABLE_ROW_ATTR);
    if (id && !ids.includes(id) && touches(box, element.getBoundingClientRect())) ids.push(id);
  });
  return ids;
}

/** Whether a database shows rows the marquee can pick (custom, chart, calendar and graph views don't). */
export function hasSelectableRows(root: Element): boolean {
  return root.querySelector(SELECTABLE_ROW) !== null;
}

export function sameRows(a: ReadonlySet<string>, b: readonly string[]): boolean {
  return a.size === b.length && b.every((id) => a.has(id));
}

/**
 * The rows a right-click acts on: the whole selection when it lands on a
 * selected row, otherwise just that row (which then becomes the selection).
 */
export function rowsForContextMenu(selected: ReadonlySet<string>, rowId: string, order: readonly string[]): string[] {
  if (!selected.has(rowId) || selected.size < 2) return [rowId];
  const ids = order.filter((id) => selected.has(id));
  for (const id of selected) if (!ids.includes(id)) ids.push(id);
  return ids;
}
