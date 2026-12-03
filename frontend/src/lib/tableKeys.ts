// Pure keyboard movement for database table cells.

export interface CellPosition {
  rowId: string;
  propertyId: string;
}

/**
 * The cell a key moves to from `from`, or null when the key does not move or
 * would leave the table. Arrows step one cell, Home/End go to the row's ends,
 * and with Ctrl (or Cmd) Home/End go to the table's first and last cells and
 * the arrows jump to the edge in that direction. A `from` that is no longer in
 * the table starts again at the first cell.
 */
export function moveCell(rowIds: string[], columnIds: string[], from: CellPosition | null, key: string, ctrl = false): CellPosition | null {
  if (!rowIds.length || !columnIds.length) return null;
  const row = from ? rowIds.indexOf(from.rowId) : -1;
  const column = from ? columnIds.indexOf(from.propertyId) : -1;
  const lastRow = rowIds.length - 1;
  const lastColumn = columnIds.length - 1;
  if (row < 0 || column < 0) {
    return MOVE_KEYS.has(key) ? { rowId: rowIds[0], propertyId: columnIds[0] } : null;
  }
  let nextRow = row;
  let nextColumn = column;
  switch (key) {
    case "ArrowUp":
      nextRow = ctrl ? 0 : row - 1;
      break;
    case "ArrowDown":
      nextRow = ctrl ? lastRow : row + 1;
      break;
    case "ArrowLeft":
      nextColumn = ctrl ? 0 : column - 1;
      break;
    case "ArrowRight":
      nextColumn = ctrl ? lastColumn : column + 1;
      break;
    case "Home":
      nextColumn = 0;
      if (ctrl) nextRow = 0;
      break;
    case "End":
      nextColumn = lastColumn;
      if (ctrl) nextRow = lastRow;
      break;
    case "PageUp":
      nextRow = Math.max(0, row - 10);
      break;
    case "PageDown":
      nextRow = Math.min(lastRow, row + 10);
      break;
    default:
      return null;
  }
  if (nextRow < 0 || nextRow > lastRow || nextColumn < 0 || nextColumn > lastColumn) return null;
  if (nextRow === row && nextColumn === column) return null;
  return { rowId: rowIds[nextRow], propertyId: columnIds[nextColumn] };
}

const MOVE_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/** Whether a key is one moveCell handles, even when it cannot move further. */
export function isMoveKey(key: string): boolean {
  return MOVE_KEYS.has(key);
}
