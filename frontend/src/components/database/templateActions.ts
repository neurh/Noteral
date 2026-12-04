/**
 * Writes for database templates (see lib/databaseTemplates.ts for the model): make,
 * copy, delete and use them. Shared by the "New" split button and the plugin SDK.
 */
import { useAppStore } from "../../store";
import type { PageMeta } from "../../lib/api";
import { parseRowValues, parseSchema, serializeRowValues, type RowValues } from "../../lib/database";
import { addTemplateId, removeTemplateId, rowTitleFromTemplate, rowValuesFromTemplate, templatesOf } from "../../lib/databaseTemplates";
import { templateValues } from "../../lib/templates";
import { pageFromState } from "../../lib/pageSelectors";
import { relationValuesForCopy, syncRelations } from "./relationData";
import { updateSchemaOf } from "./useDatabase";

function databaseMeta(databaseId: string): PageMeta | undefined {
  const meta = pageFromState(useAppStore.getState(), databaseId);
  return meta?.kind === "database" ? meta : undefined;
}

/** A database's live templates, in menu order. */
export function databaseTemplates(databaseId: string): PageMeta[] {
  const meta = databaseMeta(databaseId);
  if (!meta) return [];
  return templatesOf(useAppStore.getState().pages, databaseId, parseSchema(meta.data));
}

/** Makes a new (empty) template in a database. Resolves its page, or null. */
export async function createDatabaseTemplate(databaseId: string, options: { title?: string; values?: RowValues } = {}): Promise<PageMeta | null> {
  if (!databaseMeta(databaseId)) return null;
  const app = useAppStore.getState();
  const page = await app.createItem("page", databaseId, { open: false, title: options.title ?? "", data: serializeRowValues(options.values ?? {}) });
  if (!page) return null;
  updateSchemaOf(databaseId, (schema) => addTemplateId(schema, page.id));
  return page;
}

/** Copies a template (body, values, icon) right after it. Resolves the copy's id. */
export async function duplicateDatabaseTemplate(databaseId: string, templateId: string): Promise<string | null> {
  const copyId = await useAppStore.getState().duplicatePage(templateId, { open: false });
  if (!copyId) return null;
  updateSchemaOf(databaseId, (schema) => addTemplateId(schema, copyId, templateId));
  return copyId;
}

/**
 * Moves a template to the trash. Its id stays in the schema, so restoring the page (the
 * toast's Undo, or the trash) brings it back as a template. Defaults that named it fall
 * back to an empty page while it is gone.
 */
export async function deleteDatabaseTemplate(databaseId: string, templateId: string, options: { quiet?: boolean } = {}): Promise<boolean> {
  const app = useAppStore.getState();
  const page = pageFromState(app, templateId);
  if (!page || page.parentId !== databaseId) return false;
  if (!(await app.trashPage(templateId, { quiet: true }))) return false;
  if (!options.quiet) {
    const name = page.title.trim() || "Untitled";
    useAppStore.getState().notify(`Template "${name}" moved to trash.`, "info", {
      label: "Undo",
      undo: true,
      run: () => void useAppStore.getState().restorePage(templateId, { activate: false, quiet: true }),
    });
  }
  return true;
}

/** Drops a template id from the schema for good (the page itself is not touched). */
export function forgetDatabaseTemplate(databaseId: string, templateId: string) {
  updateSchemaOf(databaseId, (schema) => removeTemplateId(schema, templateId));
}

/**
 * Adds a row from a template: its values, body, icon and cover, then `seed` (the view's
 * filter and group values) and `extra` on top. A template title with placeholders
 * ("Standup {{date}}") becomes the row's title; `title` overrides it. Does not open the row.
 */
export async function addRowFromTemplate(
  databaseId: string,
  templateId: string,
  seed: RowValues = {},
  options: { extra?: RowValues; title?: string; fallbackTitle?: string } = {},
): Promise<PageMeta | null> {
  const meta = databaseMeta(databaseId);
  const template = pageFromState(useAppStore.getState(), templateId);
  if (!meta || !template || template.parentId !== databaseId) return null;
  const schema = parseSchema(meta.data);
  // Two-way links that may only point at one row stay with the template.
  const own = relationValuesForCopy(databaseId, schema, parseRowValues(template.data));
  const values = rowValuesFromTemplate(schema, own, seed, options.extra);
  // `fallbackTitle` (a view's title filter) fills in when the template has no title.
  const title = options.title ?? (rowTitleFromTemplate(template.title, templateValues(new Date())) || options.fallbackTitle || "");
  const page = await useAppStore.getState().createFromTemplate(templateId, {
    parentId: databaseId,
    title,
    open: false,
    data: serializeRowValues(values),
  });
  if (page) syncRelations(databaseId, parseSchema(databaseMeta(databaseId)?.data), page.id, {}, values);
  return page;
}
