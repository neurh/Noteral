/**
 * Database templates: pages under a database (like rows) that its schema lists in
 * `templates`. They are never rows: `rowsOf` and every row listing leave them out.
 * A new row made from one gets a copy of its property values, body, icon and cover.
 * Pure helpers; the store and components/database/templateActions.ts do the writing.
 */
import type { PageMeta } from "./api";
import { isComputed, propertyById, templateIdsOf, TITLE_ID, type DatabaseSchema, type DatabaseView, type RowValues } from "./database";
import { fillTemplateText, type TemplateValues } from "./templates";

const workspaceCache = new WeakMap<readonly PageMeta[], ReadonlySet<string>>();

/** Every database template page id in a page list (cached per list). */
export function templatePageIds(pages: readonly PageMeta[]): ReadonlySet<string> {
  let ids = workspaceCache.get(pages);
  if (!ids) {
    const all = new Set<string>();
    for (const page of pages) {
      if (page.kind !== "database") continue;
      for (const id of templateIdsOf(page)) all.add(id);
    }
    ids = all;
    workspaceCache.set(pages, ids);
  }
  return ids;
}

/** True when `page` is one of its database's templates. `parent` is the page's parent meta. */
export function isDatabaseTemplate(page: PageMeta | undefined, parent: PageMeta | undefined): boolean {
  return !!page && !!parent && page.parentId === parent.id && templateIdsOf(parent).has(page.id);
}

/** Pages without database templates (rows, pages, databases… everything else). */
export function withoutTemplates<T extends PageMeta>(pages: readonly T[]): T[] {
  const ids = templatePageIds(pages);
  return ids.size ? pages.filter((page) => !ids.has(page.id)) : pages.slice();
}

/** A database's live template pages, in the schema's order. */
export function templatesOf(pages: readonly PageMeta[], databaseId: string, schema: Pick<DatabaseSchema, "templates">): PageMeta[] {
  const ids = schema.templates ?? [];
  if (!ids.length) return [];
  const byId = new Map<string, PageMeta>();
  for (const page of pages) if (page.parentId === databaseId && !page.deletedAt) byId.set(page.id, page);
  return ids.map((id) => byId.get(id)).filter((page): page is PageMeta => !!page);
}

/** "" (empty page) or a template id; `undefined` means the view follows the database. */
export function viewDefaultTemplate(view: Pick<DatabaseView, "defaultTemplate"> | undefined): string | undefined {
  return typeof view?.defaultTemplate === "string" ? view.defaultTemplate : undefined;
}

/**
 * The template "New" uses in a view: the view's own choice, else the database default.
 * A default that no longer exists (deleted, trashed) falls back to an empty page ("").
 */
export function defaultTemplateId(schema: Pick<DatabaseSchema, "templates" | "defaultTemplate">, view: Pick<DatabaseView, "defaultTemplate"> | undefined, live: readonly { id: string }[]): string {
  const chosen = viewDefaultTemplate(view) ?? schema.defaultTemplate ?? "";
  if (!chosen) return "";
  return live.some((page) => page.id === chosen) && (schema.templates ?? []).includes(chosen) ? chosen : "";
}

/** Adds a template id to a schema (at the end, or after `afterId`). Mutates and returns it. */
export function addTemplateId(schema: DatabaseSchema, id: string, afterId?: string): DatabaseSchema {
  const list = (schema.templates ?? []).filter((item) => item !== id);
  const at = afterId ? list.indexOf(afterId) : -1;
  if (at >= 0) list.splice(at + 1, 0, id);
  else list.push(id);
  schema.templates = list;
  return schema;
}

/** Removes a template from a schema, clearing any default that pointed at it. Mutates and returns it. */
export function removeTemplateId(schema: DatabaseSchema, id: string): DatabaseSchema {
  const list = (schema.templates ?? []).filter((item) => item !== id);
  if (list.length) schema.templates = list;
  else delete schema.templates;
  if (schema.defaultTemplate === id) delete schema.defaultTemplate;
  for (const view of schema.views) if (view.defaultTemplate === id) delete view.defaultTemplate;
  return schema;
}

/**
 * Sets the default template ("" = empty page). With `viewId` it is that view's own default
 * (`null` clears it so the view follows the database again); without, it is the default for
 * every view. Mutates and returns it.
 */
export function setDefaultTemplate(schema: DatabaseSchema, id: string | null, viewId?: string): DatabaseSchema {
  if (viewId) {
    const view = schema.views.find((item) => item.id === viewId);
    if (!view) return schema;
    if (id === null) delete view.defaultTemplate;
    else view.defaultTemplate = id;
    return schema;
  }
  if (id) schema.defaultTemplate = id;
  else delete schema.defaultTemplate;
  // "For all views" means every view: per-view choices give way to it.
  for (const view of schema.views) delete view.defaultTemplate;
  return schema;
}

/** Moves a template within the list (drag or keyboard reorder in the menu). Mutates and returns it. */
export function moveTemplateId(schema: DatabaseSchema, id: string, delta: number): DatabaseSchema {
  const list = [...(schema.templates ?? [])];
  const from = list.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return schema;
  list.splice(from, 1);
  list.splice(to, 0, id);
  schema.templates = list;
  return schema;
}

/**
 * The title a row made from a template starts with. Templates are named by their title,
 * so a plain name ("Bug report") is not copied; a title with placeholders
 * ("Meeting {{date}}") is filled in and used.
 */
export function rowTitleFromTemplate(templateTitle: string, values: TemplateValues): string {
  if (!/\{\{\s*[a-zA-Z]+\s*\}\}/.test(templateTitle)) return "";
  return fillTemplateText(templateTitle, values).trim();
}

/**
 * Values for a row made from a template: the template's own values, then the view's
 * seed values on top (so the row lands in the view), then any extra (a board column, a
 * calendar day). Computed properties are never copied.
 */
export function rowValuesFromTemplate(schema: DatabaseSchema, templateValues: RowValues, seed: RowValues, extra: RowValues = {}): RowValues {
  const values: RowValues = {};
  for (const [key, value] of Object.entries(templateValues)) {
    if (key === TITLE_ID) continue;
    const property = propertyById(schema, key);
    if (!property || isComputed(property.type)) continue;
    values[key] = structuredClone(value);
  }
  return { ...values, ...seed, ...extra };
}

/**
 * Finds a database template by id or name (case-insensitive); "default" means the
 * database's default template. Undefined when there is no such template.
 */
export function findTemplate(pages: readonly PageMeta[], databaseId: string, schema: Pick<DatabaseSchema, "templates" | "defaultTemplate">, ref: string): PageMeta | undefined {
  const live = templatesOf(pages, databaseId, schema);
  const wanted = ref.trim();
  if (!wanted) return undefined;
  if (wanted.toLowerCase() === "default") {
    const id = defaultTemplateId(schema, undefined, live);
    return live.find((page) => page.id === id);
  }
  return live.find((page) => page.id === wanted) ?? live.find((page) => (page.title.trim() || "Untitled").toLowerCase() === wanted.toLowerCase());
}
