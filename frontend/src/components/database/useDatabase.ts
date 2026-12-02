import { useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import type { PageMeta } from "../../lib/api";
import {
  parseRowValues,
  parseSchema,
  rowsOf,
  serializeRowValues,
  serializeSchema,
  type DatabaseRow,
  type DatabaseSchema,
  type RowValues,
} from "../../lib/database";
import { withFormulas, type FormulaIssue } from "../../lib/databaseFormulas";
import { syncRelations, useRelationRows } from "./relationData";

export interface DatabaseApi {
  meta: PageMeta | undefined;
  schema: DatabaseSchema;
  rows: DatabaseRow[];
  /** Formula compile errors and cycles, per property. */
  formulaIssues: FormulaIssue[];
  /** Formula runtime errors: row id → property id → message. */
  rowErrors: Map<string, Record<string, string>>;
  /** Applies a change to the latest stored schema (never a stale render copy). */
  updateSchema: (change: (schema: DatabaseSchema) => DatabaseSchema | void) => void;
  /**
   * True when the database is locked: its properties can't be added, moved,
   * resized or have their formulas edited. Rows and cell values stay editable.
   */
  locked: boolean;
  setValue: (rowId: string, propertyId: string, value: unknown) => void;
  /** `force` is kept for callers that rewrite values as part of a schema change; locking never blocks cell writes. */
  setValues: (rowId: string, change: (values: RowValues) => RowValues, options?: { force?: boolean }) => void;
  renameRow: (rowId: string, title: string) => void;
  addRow: (values?: RowValues, title?: string) => Promise<PageMeta | null>;
  deleteRows: (rowIds: string[]) => Promise<void>;
  duplicateRow: (rowId: string) => Promise<void>;
  moveRow: (rowId: string, beforeId: string) => Promise<void>;
  openRow: (rowId: string) => void;
}


function latestSchema(databaseId: string): DatabaseSchema {
  const meta = useAppStore.getState().pages.find((page) => page.id === databaseId);
  return parseSchema(meta?.data);
}

/** Applies a change to a database's latest stored schema (no hook needed). */
export function updateSchemaOf(databaseId: string, change: (schema: DatabaseSchema) => DatabaseSchema | void) {
  const draft = structuredClone(latestSchema(databaseId));
  const next = change(draft) ?? draft;
  void useAppStore.getState().setPageData(databaseId, serializeSchema(next));
}

export function useDatabase(databaseId: string): DatabaseApi {
  const meta = useAppStore((state) => state.pages.find((page) => page.id === databaseId));
  // Only this database's rows: saving an unrelated page must not re-render it.
  const children = useAppStore(useShallow((state) => state.pages.filter((page) => page.parentId === databaseId)));
  const setPageData = useAppStore((state) => state.setPageData);
  const createItem = useAppStore((state) => state.createItem);
  const renamePage = useAppStore((state) => state.renamePage);
  const trashPage = useAppStore((state) => state.trashPage);
  const duplicatePage = useAppStore((state) => state.duplicatePage);
  const movePage = useAppStore((state) => state.movePage);
  const selectPage = useAppStore((state) => state.selectPage);

  const stored = useMemo(() => parseSchema(meta?.data), [meta?.data]);
  const storedRows = useMemo(() => rowsOf(children, databaseId), [children, databaseId]);
  // Formula results are computed here, so every view sees them as values.
  // Relations and rollups first, so formulas can read them.
  const related = useRelationRows(storedRows, stored);
  const computed = useMemo(() => withFormulas(related.rows, related.schema), [related]);
  const { schema, rows } = computed;

  const updateSchema = useCallback(
    (change: (schema: DatabaseSchema) => DatabaseSchema | void) => {
      const draft = structuredClone(latestSchema(databaseId));
      const next = change(draft) ?? draft;
      void setPageData(databaseId, serializeSchema(next));
    },
    [databaseId, setPageData],
  );

  const setValues = useCallback(
    (rowId: string, change: (values: RowValues) => RowValues, _options?: { force?: boolean }) => {
      const row = useAppStore.getState().pages.find((page) => page.id === rowId);
      if (!row) return;
      const before = parseRowValues(row.data);
      const next = change({ ...before });
      void setPageData(rowId, serializeRowValues(next));
      syncRelations(databaseId, latestSchema(databaseId), rowId, before, next);
    },
    [databaseId, setPageData],
  );

  const setValue = useCallback(
    (rowId: string, propertyId: string, value: unknown) => setValues(rowId, (values) => ({ ...values, [propertyId]: value })),
    [setValues],
  );

  return {
    meta,
    schema,
    rows,
    formulaIssues: computed.issues,
    rowErrors: computed.rowErrors,
    locked: !!stored.locked,
    updateSchema,
    setValue,
    setValues,
    renameRow: (rowId, title) => {
      void renamePage(rowId, title);
    },
    addRow: async (values = {}, title = "") => {
      const page = await createItem("page", databaseId, { open: false, title, data: serializeRowValues(values) });
      if (page) syncRelations(databaseId, latestSchema(databaseId), page.id, {}, values);
      return page;
    },
    deleteRows: async (rowIds) => {
      for (const id of rowIds) await trashPage(id, { quiet: true });
      if (rowIds.length) useAppStore.getState().notify(rowIds.length === 1 ? "Row moved to trash." : `${rowIds.length} rows moved to trash.`, "info");
    },
    duplicateRow: async (rowId) => {
      await duplicatePage(rowId, { open: false });
    },
    moveRow: async (rowId, beforeId) => {
      await movePage(rowId, databaseId, beforeId);
    },
    openRow: (rowId) => void selectPage(rowId),
  };
}
