// The properties section of a database row's page: its tabs, property order and
// which properties show. Saved on the schema as `rowPage`, shared by every row.
import { ALL_TAB, dateStart, isEmptyValue, uid, type DatabaseSchema, type Property, type RowPageConfig, type RowPageTab, type RowPropertyVisibility } from "./database";

export { ALL_TAB, parseRowPage, type RowPageConfig, type RowPageTab, type RowPropertyVisibility } from "./database";

/** Drops empty parts so the saved schema stays small. */
function tidy(schema: DatabaseSchema) {
  const config = schema.rowPage;
  if (!config) return;
  if (config.order && !config.order.length) delete config.order;
  if (config.visibility && !Object.keys(config.visibility).length) delete config.visibility;
  if (config.tabs && !config.tabs.length) delete config.tabs;
  if (config.all && !config.all.name && !config.all.icon) delete config.all;
  if (!Object.keys(config).length) delete schema.rowPage;
}

function configOf(schema: DatabaseSchema): RowPageConfig {
  schema.rowPage ??= {};
  return schema.rowPage;
}

export function rowTabs(schema: DatabaseSchema): RowPageTab[] {
  return schema.rowPage?.tabs ?? [];
}

/** The built-in tab's default name. */
export const ALL_TAB_NAME = "All properties";

/** The built-in "All" tab as a tab: its name and icon (it lists every property, so `properties` is empty). */
export function allTab(schema: DatabaseSchema): RowPageTab {
  const all = schema.rowPage?.all;
  return { id: ALL_TAB, name: all?.name || ALL_TAB_NAME, ...(all?.icon ? { icon: all.icon } : {}), properties: [] };
}

/** A tab by id, the built-in one included. */
export function findTab(schema: DatabaseSchema, tabId: string): RowPageTab | undefined {
  return tabId === ALL_TAB ? allTab(schema) : rowTabs(schema).find((t) => t.id === tabId);
}

/** The properties a tab lists, in order (stale ids skipped). Unknown tabs read as "All". */
export function tabProperties(schema: DatabaseSchema, tabId: string): Property[] {
  const byId = new Map(schema.properties.map((p) => [p.id, p]));
  const tab = tabId === ALL_TAB ? undefined : rowTabs(schema).find((t) => t.id === tabId);
  if (tab) return tab.properties.map((id) => byId.get(id)).filter((p): p is Property => !!p);
  const order = schema.rowPage?.order ?? [];
  const listed = order.map((id) => byId.get(id)).filter((p): p is Property => !!p);
  const rest = schema.properties.filter((p) => !order.includes(p.id));
  return [...listed, ...rest];
}

export function visibilityOf(schema: DatabaseSchema, propertyId: string): RowPropertyVisibility {
  return schema.rowPage?.visibility?.[propertyId] ?? "always";
}

/** Whether a row has nothing in a property, for "hide when empty" (unchecked boxes count as empty; buttons never do). */
export function isRowValueEmpty(property: Property, value: unknown): boolean {
  if (property.type === "button") return false;
  if (property.type === "checkbox") return !value;
  return isEmptyValue(property.type === "date" ? dateStart(value) : value);
}

/** A tab's properties split into what shows and what the visibility settings tuck away for this row. */
export function splitByVisibility(schema: DatabaseSchema, properties: Property[], valueOf: (property: Property) => unknown): { shown: Property[]; tucked: Property[] } {
  const shown: Property[] = [];
  const tucked: Property[] = [];
  for (const property of properties) {
    const visibility = visibilityOf(schema, property.id);
    const hide = visibility === "hidden" || (visibility === "empty" && isRowValueEmpty(property, valueOf(property)));
    (hide ? tucked : shown).push(property);
  }
  return { shown, tucked };
}

// ---- Changes (run inside db.updateSchema) -------------------------------------------------

export function setVisibility(schema: DatabaseSchema, propertyId: string, visibility: RowPropertyVisibility) {
  const config = configOf(schema);
  const map = { ...(config.visibility ?? {}) };
  if (visibility === "always") delete map[propertyId];
  else map[propertyId] = visibility;
  config.visibility = map;
  tidy(schema);
}

/** Adds a tab (listing `properties`) and returns its id. */
export function addTab(schema: DatabaseSchema, name: string, properties: string[] = []): string {
  const config = configOf(schema);
  const id = uid("tab");
  config.tabs = [...(config.tabs ?? []), { id, name: name.trim() || "Untitled", properties: [...new Set(properties)] }];
  return id;
}

export function renameTab(schema: DatabaseSchema, tabId: string, name: string) {
  const clean = name.trim();
  if (tabId === ALL_TAB) {
    const all = { ...(configOf(schema).all ?? {}) };
    if (clean && clean !== ALL_TAB_NAME) all.name = clean;
    else delete all.name;
    configOf(schema).all = all;
    tidy(schema);
    return;
  }
  const tab = schema.rowPage?.tabs?.find((t) => t.id === tabId);
  if (tab && clean) tab.name = clean;
}

/** Sets a tab's icon; an empty value removes it. */
export function setTabIcon(schema: DatabaseSchema, tabId: string, icon: string) {
  if (tabId === ALL_TAB) {
    const all = { ...(configOf(schema).all ?? {}) };
    if (icon) all.icon = icon;
    else delete all.icon;
    configOf(schema).all = all;
    tidy(schema);
    return;
  }
  const tab = schema.rowPage?.tabs?.find((t) => t.id === tabId);
  if (!tab) return;
  if (icon) tab.icon = icon;
  else delete tab.icon;
}

export function removeTab(schema: DatabaseSchema, tabId: string) {
  if (!schema.rowPage?.tabs) return;
  schema.rowPage.tabs = schema.rowPage.tabs.filter((t) => t.id !== tabId);
  tidy(schema);
}

/** Moves a tab to sit before `beforeId` ("" = last). */
export function moveTab(schema: DatabaseSchema, tabId: string, beforeId: string) {
  const tabs = schema.rowPage?.tabs;
  const tab = tabs?.find((t) => t.id === tabId);
  if (!tabs || !tab || tabId === beforeId) return;
  const rest = tabs.filter((t) => t.id !== tabId);
  const at = beforeId ? rest.findIndex((t) => t.id === beforeId) : -1;
  rest.splice(at >= 0 ? at : rest.length, 0, tab);
  schema.rowPage!.tabs = rest;
}

/** Puts a property in a tab (at the end) or takes it out. */
export function setInTab(schema: DatabaseSchema, tabId: string, propertyId: string, included: boolean) {
  const tab = schema.rowPage?.tabs?.find((t) => t.id === tabId);
  if (!tab) return;
  const without = tab.properties.filter((id) => id !== propertyId);
  tab.properties = included ? [...without, propertyId] : without;
}

/**
 * Moves a property within a tab's order to just before or after `targetId`.
 * On "All" this writes the full row-page order, so later properties keep following.
 */
export function moveInTab(schema: DatabaseSchema, tabId: string, propertyId: string, targetId: string, after: boolean) {
  if (propertyId === targetId) return;
  const ids = tabProperties(schema, tabId).map((p) => p.id);
  if (!ids.includes(propertyId) || !ids.includes(targetId)) return;
  const rest = ids.filter((id) => id !== propertyId);
  rest.splice(rest.indexOf(targetId) + (after ? 1 : 0), 0, propertyId);
  if (tabId === ALL_TAB) configOf(schema).order = rest;
  else {
    const tab = schema.rowPage?.tabs?.find((t) => t.id === tabId);
    // Stale ids in the saved list go on the end so they don't jump around.
    if (tab) tab.properties = [...rest, ...tab.properties.filter((id) => !rest.includes(id))];
  }
}

/** Forgets a removed property everywhere in the row page settings. */
export function pruneRowPage(schema: DatabaseSchema, propertyId: string) {
  const config = schema.rowPage;
  if (!config) return;
  if (config.order) config.order = config.order.filter((id) => id !== propertyId);
  if (config.visibility) delete config.visibility[propertyId];
  for (const tab of config.tabs ?? []) tab.properties = tab.properties.filter((id) => id !== propertyId);
  tidy(schema);
}
