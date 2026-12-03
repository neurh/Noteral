/**
 * Page templates: any page inside the top-level "Templates" folder. A new page made from one
 * gets a copy of its blocks, with placeholders such as {{date}} filled in and fresh block ids.
 * A template titled "Daily note" shapes every new daily note. Pure helpers; the store creates.
 */
import type { PageMeta } from "./api";
import { addDays, dailyNoteTitle, findTopLevelFolder } from "./dailyNotes";

export const TEMPLATES_FOLDER_TITLE = "Templates";
export const DAILY_TEMPLATE_TITLE = "Daily note";

/** Placeholders a template can use, for the help text. */
export const TEMPLATE_PLACEHOLDERS = ["{{date}}", "{{time}}", "{{weekday}}", "{{yesterday}}", "{{tomorrow}}", "{{title}}"] as const;

export type TemplateValues = Record<string, string>;

export function findTemplatesFolder(pages: readonly PageMeta[]): PageMeta | undefined {
  return findTopLevelFolder(pages, TEMPLATES_FOLDER_TITLE);
}

/** Pages (and databases) directly inside the Templates folder, in sidebar order. */
export function templatePages(pages: readonly PageMeta[]): PageMeta[] {
  const folder = findTemplatesFolder(pages);
  if (!folder) return [];
  return pages
    .filter((page) => page.parentId === folder.id && page.kind === "page" && !page.deletedAt)
    .sort((a, b) => a.position - b.position);
}

/** The template used for new daily notes, if the user made one. */
export function dailyNoteTemplate(pages: readonly PageMeta[]): PageMeta | undefined {
  const wanted = DAILY_TEMPLATE_TITLE.toLowerCase();
  return templatePages(pages).find((page) => page.title.trim().toLowerCase() === wanted);
}

export function isTemplate(pages: readonly PageMeta[], page: PageMeta | undefined): boolean {
  const folder = page ? findTemplatesFolder(pages) : undefined;
  return !!folder && page!.parentId === folder.id && page!.kind === "page";
}

/** Placeholder values for a moment. `date` is the day the page is about (a daily note's day). */
export function templateValues(now: Date, day: Date = now): TemplateValues {
  return {
    date: dailyNoteTitle(day),
    time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    weekday: day.toLocaleDateString(undefined, { weekday: "long" }),
    yesterday: dailyNoteTitle(addDays(day, -1)),
    tomorrow: dailyNoteTitle(addDays(day, 1)),
  };
}

/** Replace `{{name}}` (spaces and case ignored) with its value; unknown names are left alone. */
export function fillTemplateText(text: string, values: TemplateValues): string {
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (match, name: string) => values[name.toLowerCase()] ?? match);
}

/** The title a page made from `template` starts with: the template's own title, filled in. */
export function templatePageTitle(template: PageMeta, values: TemplateValues): string {
  const filled = fillTemplateText(template.title, values).trim();
  return filled === template.title.trim() ? template.title.trim() : filled;
}

function newBlockId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * A template's BlockNote document ready for a new page: every text run filled in and every
 * block given a new id (so block links never point into the copy). Unreadable JSON → "".
 */
export function fillTemplateDoc(docJson: string, values: TemplateValues, makeId: () => string = newBlockId): string {
  let doc: unknown;
  try {
    doc = JSON.parse(docJson || "[]");
  } catch {
    return "";
  }
  if (!Array.isArray(doc)) return "";
  const walk = (value: unknown, inBlockList: boolean): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, inBlockList));
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "text" && typeof child === "string") out[key] = fillTemplateText(child, values);
      else if (key === "id" && inBlockList && typeof child === "string") out[key] = makeId();
      else out[key] = walk(child, key === "children");
    }
    return out;
  };
  return JSON.stringify(walk(doc, true));
}

/**
 * True when a BlockNote document has nothing in it: no blocks, or only empty
 * paragraphs without children. Accepts the block array or its JSON.
 */
export function isBlankDocument(doc: string | readonly unknown[]): boolean {
  let blocks: unknown = doc;
  if (typeof doc === "string") {
    try {
      blocks = JSON.parse(doc || "[]");
    } catch {
      return false;
    }
  }
  if (!Array.isArray(blocks)) return false;
  return blocks.every((block) => {
    if (!block || typeof block !== "object") return false;
    const { type, content, children } = block as { type?: unknown; content?: unknown; children?: unknown };
    if (type !== "paragraph") return false;
    if (Array.isArray(children) && children.length) return false;
    if (content === undefined || content === null) return true;
    if (typeof content === "string") return content.trim() === "";
    return Array.isArray(content) && content.every((run) => !!run && typeof run === "object" && (run as { type?: unknown }).type === "text" && String((run as { text?: unknown }).text ?? "").trim() === "");
  });
}
