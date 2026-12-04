import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { groupRows, type BoardGroup, type DatabaseRow, type Property, type RowValues } from "../../lib/database";

/**
 * While a card's property editor is open, the view keeps its layout: the rows
 * it showed, in that order, with the edited row in the group it was in. Values
 * still update live on the card; sorting, filtering and grouping catch up when
 * the editor closes (a card never slides out from under its own editor).
 */
export interface RowHold {
  rowId: string;
  /** Row ids the view showed when the editor opened, in order. */
  ids: string[];
  /** The edited row's values when the editor opened (what grouping uses). */
  values: RowValues;
}

export interface RowHoldApi {
  held: RowHold | null;
  begin: (rowId: string) => void;
  end: (rowId: string) => void;
}

const NOOP: RowHoldApi = { held: null, begin: () => {}, end: () => {} };
export const RowHoldContext = createContext<RowHoldApi>(NOOP);

export function useRowHoldApi(): RowHoldApi {
  return useContext(RowHoldContext);
}

/** The rows a view shows: the live result, or the held layout with live row data. */
export function heldRows(live: DatabaseRow[], all: DatabaseRow[], hold: RowHold | null): DatabaseRow[] {
  if (!hold) return live;
  const byId = new Map(all.map((row) => [row.id, row]));
  const out: DatabaseRow[] = [];
  for (const id of hold.ids) {
    const row = byId.get(id);
    if (row) out.push(row); // Deleted meanwhile: gone.
  }
  // Pages added meanwhile (another view, a sync) show at the end until the layout catches up.
  const kept = new Set(hold.ids);
  for (const row of live) if (!kept.has(row.id)) out.push(row);
  return out;
}

/** `groupRows`, with the held row placed by the values it had when its editor opened. */
export function groupRowsHeld(rows: DatabaseRow[], property: Property | undefined, hold: RowHold | null): BoardGroup[] {
  if (!hold || !property || !rows.some((row) => row.id === hold.rowId)) return groupRows(rows, property);
  const layout = rows.map((row) => (row.id === hold.rowId ? { ...row, values: hold.values } : row));
  const live = new Map(rows.map((row) => [row.id, row]));
  return groupRows(layout, property).map((group) => ({ ...group, rows: group.rows.map((row) => live.get(row.id) ?? row) }));
}

/** Owns the hold for one database view: the rows to render and the API cards use. */
export function useRowHold(live: DatabaseRow[], all: DatabaseRow[]): { rows: DatabaseRow[]; api: RowHoldApi } {
  const [held, setHeld] = useState<RowHold | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const begin = useCallback((rowId: string) => {
    const shown = liveRef.current;
    const row = shown.find((item) => item.id === rowId);
    if (!row) return;
    setHeld((current) => current ?? { rowId, ids: shown.map((item) => item.id), values: { ...row.values } });
  }, []);
  const end = useCallback((rowId: string) => {
    setHeld((current) => (current?.rowId === rowId ? null : current));
  }, []);
  const rows = useMemo(() => heldRows(live, all, held), [live, all, held]);
  const api = useMemo(() => ({ held, begin, end }), [held, begin, end]);
  return { rows, api };
}
