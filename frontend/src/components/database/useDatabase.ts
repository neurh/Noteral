import { useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import type { PageMeta } from "../../lib/api";
import {
  parseRowValues,
  parseSchema,
  rowsOf,
  templateIdsOf,
  serializeRowValues,
  serializeSchema,
  type DatabaseRow,
  type DatabaseSchema,
  type RowValues,
} from "../../lib/database";
import { withFormulas, type FormulaIssue } from "../../lib/databaseFormulas";
import { relationValuesForCopy, syncRelations, useRelationRows } from "./relationData";
import { pageFromState } from "../../lib/pageSelectors";

export interface DatabaseApi {
  meta: PageMeta | undefined;
  schema: DatabaseSchema;
  rows: DatabaseRow[];
  /** The database's templates as rows (values computed like rows), in menu order. Never part of `rows`. */
  templates: DatabaseRow[];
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
  const meta = pageFromState(useAppStore.getState(), databaseId);
  return parseSchema(meta?.data);
}

/**
 * Copies a row and keeps its two-way relations in step: the pages the copy
 * links to link back to it, as they do to the original. Resolves the copy's id.
 */
export async function duplicateDatabaseRow(databaseId: string, rowId: string): Promise<string | null> {
  const app = useAppStore.getState();
  const copyId = await app.duplicatePage(rowId, { open: false });
  if (!copyId) return null;
  const copy = pageFromState(useAppStore.getState(), copyId);
  if (!copy) return copyId;
  const schema = latestSchema(databaseId);
  const values = parseRowValues(copy.data);
  const kept = relationValuesForCopy(databaseId, schema, values);
  if (kept !== values) await useAppStore.getState().setPageData(copyId, serializeRowValues(kept));
  syncRelations(databaseId, schema, copyId, {}, kept);
  return copyId;
}

/** Applies a change to a database's latest stored schema (no hook needed). */
export function updateSchemaOf(databaseId: string, change: (schema: DatabaseSchema) => DatabaseSchema | void) {
  const draft = structuredClone(latestSchema(databaseId));
  const next = change(draft) ?? draft;
  void useAppStore.getState().setPageData(databaseId, serializeSchema(next));
}

export function useDatabase(databaseId: string): DatabaseApi {
  const meta = useAppStore((state) => pageFromState(state, databaseId));
  // Only this database's rows: saving an unrelated page must not re-render it.
  const children = useAppStore(useShallow((state) => state.pages.filter((page) => page.parentId === databaseId)));
  const setPageData = useAppStore((state) => state.setPageData);
  const createItem = useAppStore((state) => state.createItem);
  const renamePage = useAppStore((state) => state.renamePage);
  const trashPage = useAppStore((state) => state.trashPage);
  const movePage = useAppStore((state) => state.movePage);
  const selectPage = useAppStore((state) => state.selectPage);

  const stored = useMemo(() => parseSchema(meta?.data), [meta?.data]);
  const templateIds = templateIdsOf(meta);
  const storedRows = useMemo(() => rowsOf(children, databaseId, templateIds), [children, databaseId, templateIds]);
  const storedTemplates = useMemo(() => {
    const ids = stored.templates ?? [];
    if (!ids.length) return [];
    // rowsOf with no exclusions gives every child; keep the templates, in menu order.
    const all = new Map(rowsOf(children, databaseId, new Set()).map((row) => [row.id, row]));
    return ids.map((id) => all.get(id)).filter((row): row is DatabaseRow => !!row && !row.meta.deletedAt);
  }, [children, databaseId, stored.templates]);
  const allStored = useMemo(() => (storedTemplates.length ? [...storedRows, ...storedTemplates] : storedRows), [storedRows, storedTemplates]);
  // Formula results are computed here, so every view sees them as values.
  // Relations and rollups first, so formulas can read them. Templates are computed
  // alongside (so their property panel shows values) and split off afterwards.
  const related = useRelationRows(allStored, stored);
  const computed = useMemo(() => withFormulas(related.rows, related.schema), [related]);
  const { schema } = computed;
  const { rows, templates } = useMemo(() => {
    if (!storedTemplates.length) return { rows: computed.rows, templates: [] as DatabaseRow[] };
    const out: DatabaseRow[] = [];
    const byId = new Map<string, DatabaseRow>();
    for (const row of computed.rows) {
      if (templateIds.has(row.id)) byId.set(row.id, row);
      else out.push(row);
    }
    return { rows: out, templates: storedTemplates.map((row) => byId.get(row.id) ?? row) };
  }, [computed.rows, storedTemplates, templateIds]);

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
      const row = pageFromState(useAppStore.getState(), rowId);
      if (!row) return;
      const before = parseRowValues(row.data);
      const next = change({ ...before });
      void setPageData(rowId, serializeRowValues(next));
      // A template's relations are copied to the rows made from it; the pages it
      // points to don't link back to the template itself.
      if (templateIdsOf(pageFromState(useAppStore.getState(), databaseId)).has(rowId)) return;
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
    templates,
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
      const trashed: string[] = [];
      for (const id of rowIds) if (await trashPage(id, { quiet: true })) trashed.push(id);
      if (trashed.length) {
        useAppStore.getState().notify(trashed.length === 1 ? "Row moved to trash." : `${trashed.length} rows moved to trash.`, "info", {
          label: "Undo",
          undo: true,
          run: () => void useAppStore.getState().restorePages(trashed),
        });
      }
    },
    duplicateRow: async (rowId) => {
      await duplicateDatabaseRow(databaseId, rowId);
    },
    moveRow: async (rowId, beforeId) => {
      await movePage(rowId, databaseId, beforeId);
    },
    openRow: (rowId) => void selectPage(rowId),
  };
}
