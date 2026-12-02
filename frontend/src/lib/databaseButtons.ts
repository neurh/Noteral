/**
 * Button properties: a cell that runs a list of actions on its row — set
 * properties, add a page (anywhere, linked back), open a page or a link, show
 * a message, delete the row.
 */
import {
  TITLE_ID,
  cellText,
  cellValue,
  propertyById,
  relationIds,
  toISODate,
  type ButtonAction,
  type ButtonActionKind,
  type ButtonSetMode,
  type DatabaseRow,
  type DatabaseSchema,
  type Property,
  type RowValues,
} from "./database";

export const BUTTON_ACTIONS: { kind: ButtonActionKind; name: string; hint: string }[] = [
  { kind: "set", name: "Edit property", hint: "Change a property of this row" },
  { kind: "addPage", name: "Add a page", hint: "Create a page in a database" },
  { kind: "openPage", name: "Open this page", hint: "Open the row" },
  { kind: "openUrl", name: "Open a link", hint: "Open a web address" },
  { kind: "notify", name: "Show a message", hint: "A short note at the bottom" },
  { kind: "delete", name: "Delete this page", hint: "Move the row to the trash" },
];

/** The ways a "set" action can change a property of this type. */
export function setModesFor(property: Property | undefined): { mode: ButtonSetMode; name: string }[] {
  if (!property) return [];
  if (property.id === TITLE_ID) return [{ mode: "value", name: "Set to" }];
  switch (property.type) {
    case "checkbox":
      return [
        { mode: "toggle", name: "Toggle" },
        { mode: "value", name: "Set to" },
      ];
    case "number":
      return [
        { mode: "increment", name: "Add" },
        { mode: "value", name: "Set to" },
        { mode: "clear", name: "Clear" },
      ];
    case "date":
      return [
        { mode: "today", name: "Today" },
        { mode: "value", name: "Set to" },
        { mode: "clear", name: "Clear" },
      ];
    case "multiSelect":
    case "relation":
      return [
        { mode: "add", name: "Add" },
        { mode: "remove", name: "Remove" },
        { mode: "value", name: "Set to" },
        { mode: "clear", name: "Clear" },
      ];
    default:
      return [
        { mode: "value", name: "Set to" },
        { mode: "clear", name: "Clear" },
      ];
  }
}

/** Properties a button can change: stored, editable ones (and the title). */
export function settableProperties(schema: DatabaseSchema): Property[] {
  const blocked = ["formula", "rollup", "button", "createdTime", "lastEdited", "custom"];
  return [{ id: TITLE_ID, name: "Name", type: "text" } as Property, ...schema.properties.filter((p) => !blocked.includes(p.type))];
}

/** Replaces {Property name} placeholders with this row's values ("{Name}" is the title, "{today}" the date). */
export function fillTemplate(text: string, row: DatabaseRow | undefined, schema: DatabaseSchema, today = new Date()): string {
  return text.replace(/\{([^{}]+)\}/g, (match, raw: string) => {
    const name = raw.trim().toLowerCase();
    if (name === "today") return toISODate(today);
    if (!row) return match;
    if (name === "name" || name === "title") return row.meta.title.trim() || "Untitled";
    const property = schema.properties.find((p) => p.name.trim().toLowerCase() === name);
    return property ? cellText(row, property) : match;
  });
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** The new value a "set" action gives the property, from its current value. */
export function setActionValue(action: ButtonAction, property: Property, current: unknown, row: DatabaseRow | undefined, schema: DatabaseSchema, today = new Date()): unknown {
  const mode = action.mode ?? setModesFor(property)[0]?.mode ?? "value";
  const list = (value: unknown) => (property.type === "relation" ? relationIds(value) : Array.isArray(value) ? value.map(String) : []);
  switch (mode) {
    case "clear":
      return undefined;
    case "toggle":
      return !current;
    case "increment": {
      const by = Number(action.value ?? 1);
      const base = typeof current === "number" && Number.isFinite(current) ? current : 0;
      return Math.round((base + (Number.isFinite(by) ? by : 1)) * 1e9) / 1e9;
    }
    case "today": {
      const offset = Number(action.value ?? 0);
      return { start: toISODate(addDays(today, Number.isFinite(offset) ? offset : 0)) };
    }
    case "add": {
      const out = list(current);
      for (const id of list(action.value)) if (!out.includes(id)) out.push(id);
      if (property.type === "relation" && property.relation?.limit === "one") return out.slice(-1);
      return out;
    }
    case "remove": {
      const drop = list(action.value);
      const out = list(current).filter((id) => !drop.includes(id));
      return out.length ? out : undefined;
    }
    default: {
      const value = action.value;
      if (typeof value === "string" && ["text", "url", "email", "phone"].includes(property.type)) return fillTemplate(value, row, schema, today) || undefined;
      return value;
    }
  }
}

/** Applies every "set" action to a row's values; returns the new values and the new title (if any). */
export function applySetActions(actions: ButtonAction[], row: DatabaseRow, schema: DatabaseSchema, stored: RowValues, today = new Date()): { values: RowValues; title?: string; changed: boolean } {
  const values = { ...stored };
  let title: string | undefined;
  let changed = false;
  for (const action of actions) {
    if (action.kind !== "set" || !action.propertyId) continue;
    if (action.propertyId === TITLE_ID) {
      const next = fillTemplate(String(action.value ?? ""), row, schema, today);
      if (next !== row.meta.title) {
        title = next;
        changed = true;
      }
      continue;
    }
    const property = propertyById(schema, action.propertyId);
    if (!property || !settableProperties(schema).some((p) => p.id === property.id)) continue;
    values[property.id] = setActionValue(action, property, values[property.id] ?? cellValue(row, property), row, schema, today);
    changed = true;
  }
  return { values, title, changed };
}

/** What can go wrong with an action before it runs (shown in the editor). */
export function actionProblem(action: ButtonAction, schema: DatabaseSchema, databaseExists: (id: string) => boolean): string | undefined {
  switch (action.kind) {
    case "set":
      if (!action.propertyId) return "Choose a property";
      if (action.propertyId !== TITLE_ID && !propertyById(schema, action.propertyId)) return "Its property was deleted";
      return undefined;
    case "addPage":
      if (action.databaseId && !databaseExists(action.databaseId)) return "Its database is gone";
      return undefined;
    case "openUrl":
      return action.text?.trim() ? undefined : "Enter a link";
    case "notify":
      return action.text?.trim() ? undefined : "Enter a message";
    default:
      return undefined;
  }
}

/** A one-line description of an action for the button editor. */
export function describeAction(action: ButtonAction, schema: DatabaseSchema, databaseName: (id: string) => string): string {
  switch (action.kind) {
    case "set": {
      const property = action.propertyId === TITLE_ID ? { name: "Name" } : action.propertyId ? propertyById(schema, action.propertyId) : undefined;
      if (!property) return "Edit a property";
      const mode = setModesFor(action.propertyId === TITLE_ID ? ({ id: TITLE_ID, type: "text" } as Property) : (property as Property)).find((m) => m.mode === action.mode)?.name ?? "Set";
      return `${mode} · ${property.name}`;
    }
    case "addPage":
      return `Add a page to ${action.databaseId ? databaseName(action.databaseId) : "this database"}`;
    case "openUrl":
      return action.text?.trim() ? `Open ${action.text.trim()}` : "Open a link";
    case "notify":
      return action.text?.trim() ? `Say “${action.text.trim()}”` : "Show a message";
    default:
      return BUTTON_ACTIONS.find((item) => item.kind === action.kind)?.name ?? action.kind;
  }
}
