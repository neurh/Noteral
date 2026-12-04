import { useCallback, useMemo } from "react";
import { useAppStore } from "../../store";
import type { DatabaseRow, DatabaseSchema, RowValues } from "../../lib/database";
import { withFormulas } from "../../lib/databaseFormulas";
import { pagePropertySchema, pagePropertyValues, withPageSchema, withPageValues } from "../../lib/pageProperties";
import type { DatabaseApi } from "./useDatabase";
import { useRelationRows } from "./relationData";
import { pageFromState } from "../../lib/pageSelectors";

function latestData(pageId: string): string | undefined {
  return pageFromState(useAppStore.getState(), pageId)?.data;
}

/**
 * A plain page's own properties, behind the same API a database gives its
 * views, so the property editors (cells, property menu, type list) work on it
 * unchanged. The page is the one and only row.
 */
export function usePageProperties(pageId: string): DatabaseApi {
  const meta = useAppStore((state) => pageFromState(state, pageId));
  const setPageData = useAppStore((state) => state.setPageData);
  const renamePage = useAppStore((state) => state.renamePage);
  const selectPage = useAppStore((state) => state.selectPage);

  const base = useMemo(() => {
    const schema = pagePropertySchema(meta?.data);
    const rows: DatabaseRow[] = meta ? [{ id: meta.id, meta, values: pagePropertyValues(meta.data) }] : [];
    return { rows, schema };
  }, [meta]);
  // A page's own relations are one-way; rollups over them work as in a database.
  const related = useRelationRows(base.rows, base.schema);
  const computed = useMemo(() => withFormulas(related.rows, related.schema), [related]);

  const updateSchema = useCallback(
    (change: (schema: DatabaseSchema) => DatabaseSchema | void) => {
      const raw = latestData(pageId);
      const draft = structuredClone(pagePropertySchema(raw));
      const next = change(draft) ?? draft;
      void setPageData(pageId, withPageSchema(raw, next));
    },
    [pageId, setPageData],
  );

  const setValues = useCallback(
    (_rowId: string, change: (values: RowValues) => RowValues) => {
      const raw = latestData(pageId);
      void setPageData(pageId, withPageValues(raw, change({ ...pagePropertyValues(raw) })));
    },
    [pageId, setPageData],
  );

  return {
    meta,
    schema: computed.schema,
    rows: computed.rows,
    templates: [],
    formulaIssues: computed.issues,
    rowErrors: computed.rowErrors,
    locked: !!computed.schema.locked,
    updateSchema,
    setValue: (rowId, propertyId, value) => setValues(rowId, (values) => ({ ...values, [propertyId]: value })),
    setValues,
    renameRow: (_rowId, title) => void renamePage(pageId, title),
    addRow: async () => null,
    deleteRows: async () => {},
    duplicateRow: async () => {},
    moveRow: async () => {},
    openRow: () => void selectPage(pageId),
  };
}
