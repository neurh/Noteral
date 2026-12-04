import type { Node as PMNode } from "prosemirror-model";
import { Clipboard } from "@wailsio/runtime";

/**
 * The pieces behind the page editor's right-click menu that don't need React:
 * the link under the pointer, row and column edits on a table, and the
 * clipboard (desktop clipboard first, the browser's in the server build).
 */

/* ───────────────────────── Links ───────────────────────── */

export interface LinkRange {
  from: number;
  to: number;
  href: string;
}

/**
 * The run of text around `pos` that carries one link (same href), or null
 * when `pos` isn't on a link. Positions are document positions.
 */
export function linkRangeAt(doc: PMNode, pos: number): LinkRange | null {
  if (pos < 0 || pos > doc.content.size) return null;
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.inlineContent) return null;
  const start = $pos.start();
  // Runs of neighbouring text that carry the same link.
  const runs: LinkRange[] = [];
  parent.forEach((child, offset) => {
    const from = start + offset;
    const to = from + child.nodeSize;
    const href = child.marks.find((mark) => mark.type.name === "link")?.attrs.href as string | undefined;
    const last = runs[runs.length - 1];
    if (!href) return;
    if (last && last.href === href && last.to === from) last.to = to;
    else runs.push({ from, to, href });
  });
  // Strictly inside a run first; on a boundary, the run that starts or ends there.
  return runs.find((run) => pos > run.from && pos < run.to) ?? runs.find((run) => pos >= run.from && pos <= run.to) ?? null;
}

/* ───────────────────────── Tables ───────────────────────── */

type Cell = unknown;
export interface TableData {
  type: "tableContent";
  columnWidths: (number | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: Cell[] }[];
}

export type TableEdit = "rowAbove" | "rowBelow" | "columnLeft" | "columnRight" | "deleteRow" | "deleteColumn";

function span(cell: Cell, key: "colspan" | "rowspan"): number {
  if (!cell || typeof cell !== "object" || Array.isArray(cell)) return 1;
  const props = (cell as { props?: Record<string, unknown> }).props;
  return Number(props?.[key] ?? 1) || 1;
}

/** True when no cell spans rows or columns, so a row/column index is a plain index. */
export function isSimpleTable(table: TableData): boolean {
  return table.rows.every((row) => row.cells.every((cell) => span(cell, "colspan") === 1 && span(cell, "rowspan") === 1));
}

function emptyCell(like: Cell): Cell {
  // Tables hold either cell objects or bare inline-content arrays.
  return like && typeof like === "object" && !Array.isArray(like) ? { type: "tableCell", content: [] } : [];
}

/**
 * The table after inserting or deleting the row or column at (row, col).
 * Null when the edit can't be made: a merged cell, an index outside the
 * table, or deleting the last row or column (delete the block instead).
 */
export function editTable(table: TableData, edit: TableEdit, row: number, col: number): TableData | null {
  if (!isSimpleTable(table)) return null;
  const rowCount = table.rows.length;
  const colCount = table.rows[0]?.cells.length ?? 0;
  if (row < 0 || row >= rowCount || col < 0 || col >= colCount) return null;
  const rows = table.rows.map((entry) => ({ ...entry, cells: [...entry.cells] }));
  const widths = [...table.columnWidths];
  const headerRows = table.headerRows ?? 0;
  const headerCols = table.headerCols ?? 0;
  switch (edit) {
    case "rowAbove":
    case "rowBelow": {
      const at = edit === "rowAbove" ? row : row + 1;
      rows.splice(at, 0, { cells: rows[row].cells.map(emptyCell) });
      // A row added inside the header rows becomes a header row too.
      const nextHeader = headerRows && at < headerRows ? headerRows + 1 : headerRows;
      return { ...table, rows, ...(table.headerRows !== undefined ? { headerRows: nextHeader } : {}) };
    }
    case "columnLeft":
    case "columnRight": {
      const at = edit === "columnLeft" ? col : col + 1;
      for (const entry of rows) entry.cells.splice(at, 0, emptyCell(entry.cells[col]));
      while (widths.length < colCount) widths.push(undefined);
      widths.splice(at, 0, undefined);
      const nextHeader = headerCols && at < headerCols ? headerCols + 1 : headerCols;
      return { ...table, rows, columnWidths: widths, ...(table.headerCols !== undefined ? { headerCols: nextHeader } : {}) };
    }
    case "deleteRow": {
      if (rowCount <= 1) return null;
      rows.splice(row, 1);
      const nextHeader = row < headerRows ? headerRows - 1 : headerRows;
      return { ...table, rows, ...(table.headerRows !== undefined ? { headerRows: nextHeader } : {}) };
    }
    case "deleteColumn": {
      if (colCount <= 1) return null;
      for (const entry of rows) entry.cells.splice(col, 1);
      if (col < widths.length) widths.splice(col, 1);
      const nextHeader = col < headerCols ? headerCols - 1 : headerCols;
      return { ...table, rows, columnWidths: widths, ...(table.headerCols !== undefined ? { headerCols: nextHeader } : {}) };
    }
  }
}

/** Row and column of a table cell element (`td`/`th`), counted in the DOM. */
export function cellIndexOf(cell: Element): { row: number; col: number } | null {
  const row = cell.parentElement;
  const body = row?.parentElement;
  if (!row || !body || row.tagName !== "TR") return null;
  const rows = [...body.children].filter((element) => element.tagName === "TR");
  const cells = [...row.children].filter((element) => element.tagName === "TD" || element.tagName === "TH");
  const r = rows.indexOf(row);
  const c = cells.indexOf(cell);
  return r < 0 || c < 0 ? null : { row: r, col: c };
}

/* ───────────────────────── Clipboard ───────────────────────── */

/**
 * The clipboard's text: the desktop clipboard, or the browser's when that has
 * nothing (the server build's desktop clipboard is the server's, not the
 * viewer's). Empty when unreadable.
 */
export async function readClipboardText(): Promise<string> {
  let text = "";
  try {
    text = (await Clipboard.Text()) ?? "";
  } catch {
    text = "";
  }
  if (text) return text;
  try {
    return (await navigator.clipboard?.readText()) ?? "";
  } catch {
    return "";
  }
}

/**
 * Puts text on the clipboard: the browser's first (it is the viewer's in every
 * build, and the desktop webview shares the system clipboard), then the
 * desktop one. False when neither took it.
 */
export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the desktop clipboard.
  }
  try {
    await Clipboard.SetText(text);
    return true;
  } catch {
    return false;
  }
}

const IMAGE_EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

/**
 * What a paste from the menu would carry, as the DataTransfer a real paste
 * gets: HTML, text and images where the browser lets us read them, else the
 * desktop clipboard's text. Null when the clipboard is empty or unreadable.
 */
export async function readClipboardTransfer(): Promise<DataTransfer | null> {
  if (typeof DataTransfer === "undefined") return null;
  const data = new DataTransfer();
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type.startsWith("image/")) {
          data.items.add(new File([blob], `Pasted image.${IMAGE_EXTENSIONS[type] ?? "png"}`, { type }));
        } else if (type === "text/html" || type === "text/plain") {
          data.setData(type, await blob.text());
        }
      }
    }
  } catch {
    // No async clipboard (or no permission): fall back to plain text.
  }
  if (!data.getData("text/plain") && !data.files.length) {
    const text = await readClipboardText();
    if (text) data.setData("text/plain", text);
  }
  return data.types.length ? data : null;
}
