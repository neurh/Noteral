/**
 * The app side of relations: which pages a database's relations and rollups
 * need, the related databases computed for rollups, and two-way sync.
 */
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import type { PageMeta } from "../../lib/api";
import {
  parseRowValues,
  parseSchema,
  relationIds,
  rowsOf,
  serializeRowValues,
  serializeSchema,
  setRelatedPageLookup,
  templateIdsOf,
  type DatabaseRow,
  type DatabaseSchema,
  type Property,
  type RowValues,
} from "../../lib/database";
import { withFormulas } from "../../lib/databaseFormulas";
import { hasRelations, relatedDatabaseIds, withRelations, type RelatedDatabase, type RelationContext } from "../../lib/databaseRelations";

// Relation titles and icons come from the live page list. The map is rebuilt
// only when the list changes.
let indexedPages: PageMeta[] | null = null;
let pageIndex = new Map<string, PageMeta>();
export function livePage(id: string): PageMeta | undefined {
  const pages = useAppStore.getState().pages;
  if (pages !== indexedPages) {
    indexedPages = pages;
    pageIndex = new Map();
    for (const page of pages) if (!page.deletedAt) pageIndex.set(page.id, page);
  }
  return pageIndex.get(id);
}
setRelatedPageLookup((id) => livePage(id));

/** A link counts while the page exists and is still a row of the related database. */
function linkable(pageId: string, databaseId: string): boolean {
  return livePage(pageId)?.parentId === databaseId && !templateIdsOf(livePage(databaseId)).has(pageId);
}

const schemaCache = new WeakMap<PageMeta, DatabaseSchema>();
function schemaOf(meta: PageMeta): DatabaseSchema {
  let schema = schemaCache.get(meta);
  if (!schema) {
    schema = parseSchema(meta.data);
    schemaCache.set(meta, schema);
  }
  return schema;
}

/** Relations and rollups read related databases up to this many hops away (a rollup of a rollup). */
const MAX_DEPTH = 2;

const NONE: PageMeta[] = [];

/** The pages a schema's relations need: the related databases and their rows, one hop further for nested rollups. */
function pagesFor(pages: PageMeta[], roots: string[]): PageMeta[] {
  if (!roots.length) return NONE;
  const wanted = new Set(roots);
  let frontier = roots;
  for (let depth = 1; depth < MAX_DEPTH && frontier.length; depth += 1) {
    const next: string[] = [];
    for (const page of pages) {
      if (!frontier.includes(page.id) || page.kind !== "database") continue;
      for (const id of relatedDatabaseIds(schemaOf(page))) if (!wanted.has(id)) {
        wanted.add(id);
        next.push(id);
      }
    }
    frontier = next;
  }
  return pages.filter((page) => !page.deletedAt && (wanted.has(page.id) || wanted.has(page.parentId)));
}

/** Rows with relations checked and rollups filled in, read from the live store (outside React). */
export function relatedRowsNow(rows: DatabaseRow[], schema: DatabaseSchema): { rows: DatabaseRow[]; schema: DatabaseSchema } {
  return hasRelations(schema) ? withRelations(rows, schema, relationContext([]), linkable) : { rows, schema };
}

/** A relation context over a fixed page list (related databases computed with their own relations and formulas). */
export function relationContext(pages: PageMeta[], depth = 1): RelationContext {
  const cache = new Map<string, RelatedDatabase | undefined>();
  const byId = new Map(pages.map((page) => [page.id, page]));
  const ctx: RelationContext = {
    database: (id) => {
      if (cache.has(id)) return cache.get(id);
      cache.set(id, undefined); // A loop back to a database being computed reads it without rollups.
      const meta = byId.get(id) ?? livePage(id);
      if (!meta || meta.kind !== "database") return undefined;
      const schema = schemaOf(meta);
      const rows = rowsOf(pages.length ? pages : useAppStore.getState().pages, id);
      const related = depth < MAX_DEPTH ? withRelations(rows, schema, relationContext(pages, depth + 1), linkable) : { rows, schema };
      const computed = withFormulas(related.rows, related.schema);
      const result = { schema: computed.schema, rows: computed.rows };
      cache.set(id, result);
      return result;
    },
  };
  return ctx;
}

/**
 * Rows with relation links cleaned up and rollups filled in, re-computed when
 * the related databases change (and only then).
 */
export function useRelationRows(rows: DatabaseRow[], schema: DatabaseSchema): { rows: DatabaseRow[]; schema: DatabaseSchema } {
  const roots = useMemo(() => relatedDatabaseIds(schema), [schema]);
  const related = useAppStore(useShallow((state) => pagesFor(state.pages, roots)));
  return useMemo(() => {
    if (!schema.properties.some((p) => p.type === "relation" || p.type === "rollup")) return { rows, schema };
    return withRelations(rows, schema, relationContext(related), linkable);
  }, [rows, schema, related]);
}

/** A relation-shaped write to one page's values (no further syncing). */
function editLinks(pageId: string, propertyId: string, edit: (ids: string[]) => string[]) {
  const page = livePage(pageId);
  if (!page) return;
  const values = parseRowValues(page.data);
  const before = relationIds(values[propertyId]);
  const after = edit(before);
  if (after.length === before.length && after.every((id, i) => id === before[i])) return;
  void useAppStore.getState().setPageData(pageId, serializeRowValues({ ...values, [propertyId]: after }));
}

function syncedOf(databaseId: string, property: Property): Property | undefined {
  const config = property.relation;
  if (!config?.databaseId || !config.syncedPropertyId) return undefined;
  const target = livePage(config.databaseId);
  if (!target || target.kind !== "database") return undefined;
  const synced = schemaOf(target).properties.find((p) => p.id === config.syncedPropertyId);
  // Only a property that points back here is a partner.
  return synced?.type === "relation" && synced.relation?.databaseId === databaseId && synced.relation.syncedPropertyId === property.id ? synced : undefined;
}

/**
 * Mirrors a row's relation changes onto the other side of its two-way
 * relations: pages linked here link back, pages unlinked here unlink.
 */
export function syncRelations(databaseId: string, schema: DatabaseSchema, rowId: string, before: RowValues, after: RowValues) {
  for (const property of schema.properties) {
    if (property.type !== "relation") continue;
    const synced = syncedOf(databaseId, property);
    if (!synced) continue;
    const old = relationIds(before[property.id]);
    const now = relationIds(after[property.id]);
    const added = now.filter((id) => !old.includes(id) && id !== rowId);
    const removed = old.filter((id) => !now.includes(id) && id !== rowId);
    for (const id of added) {
      if (synced.relation?.limit === "one") {
        // The other side holds one link: whatever it pointed at loses this page.
        const previous = relationIds(parseRowValues(livePage(id)?.data)[synced.id]).filter((other) => other !== rowId);
        for (const other of previous) editLinks(other, property.id, (ids) => ids.filter((x) => x !== id));
        editLinks(id, synced.id, () => [rowId]);
      } else {
        editLinks(id, synced.id, (ids) => (ids.includes(rowId) ? ids : [...ids, rowId]));
      }
    }
    for (const id of removed) editLinks(id, synced.id, (ids) => ids.filter((x) => x !== rowId));
  }
}

/**
 * The relation values a copied row may keep. A two-way relation whose other
 * side holds a single link cannot point at both the original and the copy, so
 * the copy starts without those links instead of taking them from the original.
 */
export function relationValuesForCopy(databaseId: string, schema: DatabaseSchema, values: RowValues): RowValues {
  let kept: RowValues | null = null;
  for (const property of schema.properties) {
    if (property.type !== "relation" || !relationIds(values[property.id]).length) continue;
    if (syncedOf(databaseId, property)?.relation?.limit !== "one") continue;
    kept ??= { ...values };
    delete kept[property.id];
  }
  return kept ?? values;
}

/** Display name of a database for relation menus. */
export function databaseTitle(id: string): string {
  const page = livePage(id);
  return page ? page.title.trim() || "Untitled" : "Missing database";
}

/** Every database in the workspace (for "Related to" pickers). */
export function allDatabases(): PageMeta[] {
  return useAppStore
    .getState()
    .pages.filter((page) => page.kind === "database" && !page.deletedAt)
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

/** The schema of another database (latest stored). */
export function storedSchemaOf(databaseId: string): DatabaseSchema | undefined {
  const page = livePage(databaseId);
  return page && page.kind === "database" ? schemaOf(page) : undefined;
}

/** Applies a change to another database's stored schema. */
export function updateStoredSchema(databaseId: string, change: (schema: DatabaseSchema) => void) {
  const page = livePage(databaseId);
  if (!page || page.kind !== "database") return;
  const draft = structuredClone(parseSchema(page.data));
  change(draft);
  void useAppStore.getState().setPageData(databaseId, serializeSchema(draft));
}

/** Rows of a database for the relation picker (stored rows, page order). */
export function databaseRows(databaseId: string): DatabaseRow[] {
  return rowsOf(useAppStore.getState().pages.filter((page) => !page.deletedAt), databaseId);
}
