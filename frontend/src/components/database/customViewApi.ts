/**
 * What a custom view's code can use, written once: the editor's `noteral.database`
 * reference, the "Prompt for any AI" text and the context handed to the sidebar
 * assistant are all built from here, so they can't drift apart. The frame's prelude
 * (CustomView.tsx) implements exactly `CUSTOM_VIEW_API`; a test keeps the two in step.
 */
import type { Mention } from "../../assistant/mentions";
import { tokenInfo } from "../../lib/customizations";
import {
  DEFAULT_CUSTOM_VIEW,
  OPTION_COLORS,
  PROPERTY_TYPES,
  TITLE_ID,
  isComputed,
  propertyById,
  visiblePropertyIds,
  type DatabaseSchema,
  type DatabaseView,
  type Property,
} from "../../lib/database";
import { KIT_CLASSES } from "../../lib/viewFrame";
import { hasPermission } from "../../sdk-host/host";
import { METHODS, callersOf } from "../../sdk-host/spec";
import { APP_VIEW_PERMISSIONS } from "../ViewFrame";

/** Most rows handed to a custom view (keeps messages small). */
export const CUSTOM_VIEW_MAX_ROWS = 2000;

export interface CustomViewApiEntry {
  /** The member on `noteral.database`. */
  name: string;
  /** How it's used, as code. */
  usage: string;
  /** What it is or does. */
  doc: string;
}

/** `noteral.database`, member by member. */
export const CUSTOM_VIEW_API: CustomViewApiEntry[] = [
  {
    name: "rows",
    usage: "noteral.database.rows",
    doc: `The view's rows, already filtered and sorted by the view (at most ${CUSTOM_VIEW_MAX_ROWS}): [{ id, title, icon, values: { [property name]: value }, cells: { [property name]: display text } }]. The title is row.title, not in values.`,
  },
  {
    name: "schema",
    usage: "noteral.database.schema",
    doc: `The properties shown in this view, in order, title first: [{ id, name, type, options?: [{ name, color }] }]. The title's id is "${TITLE_ID}".`,
  },
  { name: "view", usage: "noteral.database.view", doc: "This view: { id, name, type }." },
  { name: "name", usage: "noteral.database.name", doc: "The collection's title." },
  {
    name: "onChange",
    usage: "noteral.database.onChange(fn)",
    doc: "Calls fn({ rows, schema, view, name, total }) right away, then whenever rows, properties or the view change. Returns a function that stops it. Render from here.",
  },
  { name: "openRow", usage: "noteral.database.openRow(rowId)", doc: "Opens the row the way the view's settings say (modal, side peek, tab…)." },
  {
    name: "setValue",
    usage: 'noteral.database.setValue(rowId, "Status", "Done")',
    doc: 'Sets one property by name (or id). Pass the option name for select and status, an array of names for multi-select, "YYYY-MM-DD" for dates, true/false for checkboxes, null to clear.',
  },
  { name: "setTitle", usage: 'noteral.database.setTitle(rowId, "New title")', doc: "Renames a row." },
  {
    name: "addRow",
    usage: 'noteral.database.addRow({ Status: "Todo" }, "Title")',
    doc: "Adds a row. Values are by property name; the view's filter values are filled in so the row shows up here.",
  },
  { name: "deleteRow", usage: "noteral.database.deleteRow(rowId)", doc: "Moves a row to the trash (it can be restored)." },
];

/** What each property type's value looks like in `row.values`. */
const VALUE_SHAPES: Partial<Record<string, string>> = {
  text: "string",
  number: "number",
  select: "option name or null",
  status: "option name or null",
  multiSelect: "array of option names",
  date: '"YYYY-MM-DD" (the start date) or null',
  checkbox: "true / false",
  url: "string",
  email: "string",
  phone: "string",
  createdTime: "timestamp",
  lastEdited: "timestamp",
  formula: 'its result; the type reads "formula:<result type>"',
  relation: "array of linked row ids",
  rollup: "the calculated value",
  button: "nothing (it holds no value)",
  custom: "whatever the plugin's type stores",
};

/** The reference shown under the code editor. */
export function customViewReference(): string {
  const lines = CUSTOM_VIEW_API.map((entry) => `${entry.usage}\n  // ${entry.doc}`);
  return [...lines, "", `Kit classes: ${KIT_CLASSES.join(", ")}`, "Theme: CSS variables such as var(--text), var(--bg-raised), var(--accent); they follow light and dark mode."].join("\n");
}

function apiList(indent = "- "): string {
  return CUSTOM_VIEW_API.map((entry) => `${indent}\`${entry.usage}\` — ${entry.doc}`).join("\n");
}

function propertyTypeList(): string {
  return PROPERTY_TYPES.map(({ type, name }) => {
    const shape = VALUE_SHAPES[type];
    const readOnly = isComputed(type) ? " (read-only)" : "";
    return `- ${type} (${name}): ${shape ?? "string"}${readOnly}`;
  }).join("\n");
}

/** App API methods a custom view may call through `noteral.app.<namespace>.<method>(params)`. */
function appMethods(): string {
  const byNamespace = new Map<string, string[]>();
  for (const method of METHODS) {
    if (!callersOf(method).includes("plugin") || !hasPermission(APP_VIEW_PERMISSIONS, method.permission)) continue;
    // Registering suggesters and property types is for plugins, not a view.
    if (/\.(un)?register/.test(method.name)) continue;
    const [namespace, ...rest] = method.name.split(".");
    const list = byNamespace.get(namespace) ?? [];
    list.push(rest.join("."));
    byNamespace.set(namespace, list);
  }
  return [...byNamespace].map(([namespace, names]) => `- ${namespace}: ${names.join(", ")}`).join("\n");
}

function themeTokenList(): string {
  return tokenInfo()
    .filter((token) => token.group !== "layout")
    .map((token) => `--${token.name} (${token.description.toLowerCase()})`)
    .join(", ");
}

function propertyLine(property: Property): string {
  const type = property.id === TITLE_ID ? "title" : property.type === "formula" ? `formula:${property.resultType ?? "text"}` : property.type;
  const options = property.options?.length ? ` — options: ${property.options.map((option) => option.name).join(", ")}` : "";
  const readOnly = property.id !== TITLE_ID && isComputed(property.type) ? " (read-only)" : "";
  return `- "${property.name}": ${type}${readOnly}${options}`;
}

export interface CustomViewContext {
  /** The collection's title. */
  name: string;
  schema: DatabaseSchema;
  view: DatabaseView;
  /** The view's code as it is now (the editor's draft). */
  code: string;
}

/** The collection's properties as the view sees them, one per line. */
export function customViewProperties(schema: DatabaseSchema, view: DatabaseView): string {
  const shown = new Set(visiblePropertyIds(schema, view));
  const all = [TITLE_ID, ...schema.properties.map((property) => property.id)];
  const lines: string[] = [];
  for (const id of all) {
    const property = propertyById(schema, id);
    if (!property) continue;
    lines.push(`${propertyLine(property)}${shown.has(id) ? "" : " (hidden in this view, so not in rows or schema)"}`);
  }
  return lines.join("\n");
}

const EXAMPLE = `<div id="app"></div>
<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
  .card { display: flex; flex-direction: column; gap: 8px; cursor: pointer; }
  .card:hover { border-color: var(--border-strong); }
  .card-title { font-weight: 600; }
</style>
<script>
  const STATUS = "Status"; // a select or status property of this collection
  const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function render({ rows, schema }) {
    const options = schema.find((p) => p.name === STATUS)?.options?.map((o) => o.name) ?? [];
    const app = document.getElementById("app");
    if (!rows.length) {
      app.innerHTML = '<p class="n-muted">No rows yet.</p> <button class="n-btn primary" data-add>New row</button>';
      return;
    }
    app.innerHTML = '<div class="cards">' + rows.map((row) => \`
      <div class="n-card card" data-id="\${esc(row.id)}">
        <span class="card-title">\${esc(row.icon)} \${esc(row.title || "Untitled")}</span>
        \${options.length ? \`<select data-status="\${esc(row.id)}">\${["", ...options].map((name) =>
          \`<option \${name === row.values[STATUS] ? "selected" : ""}>\${esc(name)}</option>\`).join("")}</select>\` : ""}
      </div>\`).join("") + "</div>";
  }

  noteral.database.onChange(render);
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-add]")) return noteral.database.addRow({}, "New row");
    if (event.target.closest("select")) return;
    const card = event.target.closest("[data-id]");
    if (card) noteral.database.openRow(card.dataset.id);
  });
  document.addEventListener("change", (event) => {
    const id = event.target.dataset.status;
    if (id) noteral.database.setValue(id, STATUS, event.target.value || null);
  });
</script>`;

/**
 * A self-contained prompt for any AI chat: how custom views work, the full API, the
 * sandbox's limits, styling, an example, and this collection's properties and code.
 * It tells the AI to ask the person what they want before writing anything.
 */
export function customViewPrompt(context: CustomViewContext): string {
  const code = context.code.trim();
  const starter = !code || code === DEFAULT_CUSTOM_VIEW.trim();
  return `You are helping me build a custom view for a collection (a database) in Noteral, a desktop notes app. A custom view is a small piece of HTML, CSS and JavaScript that Noteral shows in place of a table or board.

Before you write any code, ask me what I want: what the view should show (cards, list, board, timeline, calendar, chart, stats, a form…), which properties matter, how it should look, and what clicking or editing should do. Ask a few short questions, wait for my answers, then write the view.

## How a custom view runs
- The code is one HTML fragment (or a full HTML document) with inline <style> and <script>. Noteral renders it in a sandboxed iframe inside the collection.
- Scripts get a global \`noteral\`. \`noteral.database\` holds the view's rows and is the only way to change them.
- Render from \`noteral.database.onChange(render)\`: it runs right away and again on every change, so rebuild the DOM there. Use plain modern JavaScript; no libraries are available.
- Escape row text before putting it in innerHTML.

## noteral.database
${apiList()}

## Values by property type (row.values)
${propertyTypeList()}
Option colors are one of: ${OPTION_COLORS.join(", ")}.

## More from \`noteral\`
- \`noteral.notify(message, kind)\` — a toast; kind is "info", "success" or "error".
- \`noteral.open(target)\` — opens a page id, noteral://page/<id> or an https link. Plain <a href> links work too.
- \`noteral.menu(items, event)\` / \`noteral.contextMenu(event, items)\` — a native menu; items are { id, label }, resolves the chosen id.
- \`noteral.theme\` ("light" or "dark") and \`noteral.onTheme(fn)\`.
- \`noteral.props.database.total\` — how many rows the view has (rows stops at ${CUSTOM_VIEW_MAX_ROWS}).
- \`noteral.app.<namespace>.<method>(params)\` returns a Promise. A custom view may call:
${appMethods()}

## Sandbox limits
- The iframe has \`sandbox="allow-scripts"\`: no access to the app's window or DOM, no cookies, storage may be unavailable.
- Content-Security-Policy: only inline scripts and styles. No external scripts, stylesheets or web fonts (fonts only as data: URLs), and no fetch, XHR or WebSocket. Images and media may load from https:, data: and blob: URLs.
- Formula, rollup, created/edited time and button properties are read-only.
- rows and schema only include the properties visible in this view.

## Styling
- Use the theme's CSS variables instead of fixed colors, so the view matches the app in light and dark mode: ${themeTokenList()}.
- Built-in kit classes (your own CSS always wins over them): ${KIT_CLASSES.join(", ")}. Plain buttons, inputs, selects and tables are already styled.
- The page background is transparent. On a collection's own page the view fills the available height and scrolls inside itself; embedded in a document it grows with its content (up to 1600px) unless an inline height is set.

## Example
\`\`\`html
${EXAMPLE}
\`\`\`

## My collection
"${context.name.trim() || "Untitled"}", view "${context.view.name || "Custom view"}". Properties (use these names exactly):
${customViewProperties(context.schema, context.view)}
${starter ? "\nThe view still has the starter code." : `\nThe view's current code:\n\`\`\`html\n${code}\n\`\`\``}

## When you answer
After I've told you what I want, reply with the complete code for the view in one \`\`\`html block that I can paste into "Edit code" and save. Only use the API above.`;
}

/** Most characters of the current code sent to the sidebar assistant (a mention holds 8000). */
const ASSISTANT_CODE_LIMIT = 4000;

/**
 * The sidebar assistant's context for "Ask AI": which view to change, how, the API
 * and the current code. Sent as a mention so the composer stays short.
 */
export function customViewMention(context: CustomViewContext & { databaseId: string }): Mention {
  const code = context.code.trim();
  const clipped = code.length > ASSISTANT_CODE_LIMIT;
  const label = `${context.view.name || "Custom view"} (custom view)`;
  const content = `Custom view "${context.view.name || "Custom view"}" of the collection "${context.name.trim() || "Untitled"}" (databaseId ${context.databaseId}, viewId ${context.view.id}).
Write or change its code with databases.updateView { databaseId, viewId, custom: { html } }, always sending the whole document. Read the saved code with databases.getView when needed.
The code is HTML with inline <style> and <script>, rendered in a sandboxed iframe (inline scripts only, no network, no libraries). Render from noteral.database.onChange; escape row text; style with theme CSS variables (var(--text), var(--bg-raised), var(--border), var(--accent)…) and the kit classes ${KIT_CLASSES.join(", ")}.
noteral.database:
${apiList()}
Properties (use these names):
${customViewProperties(context.schema, context.view)}
${code === DEFAULT_CUSTOM_VIEW.trim() ? "The view still has the starter code." : `Current code${clipped ? ` (first ${ASSISTANT_CODE_LIMIT} characters; databases.getView has all of it)` : ""}:\n${clipped ? code.slice(0, ASSISTANT_CODE_LIMIT) : code}`}
If the request is unclear, ask what the view should show and do before writing it.`;
  return { kind: "text", id: `custom-view:${context.databaseId}:${context.view.id}`, label, content };
}
