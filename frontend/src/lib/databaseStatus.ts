import { create } from "zustand";
import type { ViewType } from "./database";

/** What the open database page is showing, for the status bar. */
export interface DatabaseStatus {
  /** Rows the current view shows after its filters and search. */
  shown: number;
  /** Every row in the database. */
  total: number;
  properties: number;
  viewName: string;
  viewType: ViewType;
}

interface DatabaseStatusStore {
  byId: Record<string, DatabaseStatus>;
  set: (databaseId: string, status: DatabaseStatus | null) => void;
}

const same = (a: DatabaseStatus | undefined, b: DatabaseStatus) =>
  !!a && a.shown === b.shown && a.total === b.total && a.properties === b.properties && a.viewName === b.viewName && a.viewType === b.viewType;

/** Live stats published by full-page database views (not inline blocks). */
export const useDatabaseStatus = create<DatabaseStatusStore>((setState, get) => ({
  byId: {},
  set: (databaseId, status) => {
    const current = get().byId[databaseId];
    if (status ? same(current, status) : !current) return;
    const byId = { ...get().byId };
    if (status) byId[databaseId] = status;
    else delete byId[databaseId];
    setState({ byId });
  },
}));

/** "12 rows", or "4 of 12 rows" while filters or search narrow the view. */
export function databaseStatusText(status: DatabaseStatus): string {
  const noun = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
  return status.shown !== status.total ? `${status.shown.toLocaleString()} of ${noun(status.total, "row", "rows")}` : noun(status.total, "row", "rows");
}
