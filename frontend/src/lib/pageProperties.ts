import { OPTION_COLORS, parseRowValues, parseSchema, uid, type DatabaseSchema, type Property, type RowValues, type SelectOption } from "./database";

/**
 * A plain page's own properties live in its `data`, next to its values:
 * `{ properties: Property[], values: { [propertyId]: value } }`.
 *
 * The layout is chosen so the database readers work on it unchanged:
 * `parseSchema` reads `properties`, `parseRowValues` reads `values`. Each
 * writer below keeps the other half (and any unknown keys) as it was.
 */
export interface PagePropertyData {
  properties: Property[];
  values: RowValues;
}

function rawObject(raw: string | undefined | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The page's properties as a database schema (views are not stored for pages). */
export function pagePropertySchema(raw: string | undefined | null): DatabaseSchema {
  const base = rawObject(raw);
  return parseSchema(JSON.stringify({ properties: base.properties ?? [], locked: base.locked }));
}

export function pagePropertyValues(raw: string | undefined | null): RowValues {
  return parseRowValues(raw);
}

/** Replaces the property list, dropping values of properties that are gone. */
export function withPageSchema(raw: string | undefined | null, schema: DatabaseSchema): string {
  const base = rawObject(raw);
  const ids = new Set(schema.properties.map((p) => p.id));
  const values: RowValues = {};
  for (const [key, value] of Object.entries(parseRowValues(raw))) if (ids.has(key)) values[key] = value;
  const next: Record<string, unknown> = { ...base, properties: schema.properties.map(({ resultType: _resultType, ...p }) => p) };
  if (Object.keys(values).length) next.values = values;
  else delete next.values;
  if (schema.locked) next.locked = true;
  else delete next.locked;
  return serialize(next);
}

/** Replaces the values, keeping the property list. */
export function withPageValues(raw: string | undefined | null, values: RowValues): string {
  const base = rawObject(raw);
  const clean: RowValues = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    clean[key] = value;
  }
  const next: Record<string, unknown> = { ...base };
  if (Object.keys(clean).length) next.values = clean;
  else delete next.values;
  return serialize(next);
}

/**
 * Whether the page is locked against editing in the app (`data.readOnly`).
 * Not the same as `locked`, which locks only the property list.
 */
export function isPageReadOnly(raw: string | undefined | null): boolean {
  return rawObject(raw).readOnly === true;
}

/** Locks or unlocks the page for editing, keeping its properties, values and the rest. */
export function withPageReadOnly(raw: string | undefined | null, readOnly: boolean): string {
  const next: Record<string, unknown> = { ...rawObject(raw) };
  if (readOnly) next.readOnly = true;
  else delete next.readOnly;
  return serialize(next);
}

/** A property named "aliases" or "alias" (any case) holds a page's other names. */
function isAliasProperty(property: { name?: unknown }): boolean {
  const name = String(property.name ?? "").trim().toLowerCase();
  return name === "aliases" || name === "alias";
}

/** Trimmed, without blanks or case-insensitive repeats, in their first spelling. */
function cleanAliases(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const value = name.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

const ALIAS_CACHE_CAP = 2000;
const aliasCache = new Map<string, string[]>();
const NO_ALIASES: string[] = [];

/**
 * The page's aliases: the values of its "aliases" (or "alias") property.
 * Select options give their names; a text value is split on commas and
 * new lines. Memoized by `raw`, because ranking calls it on every keystroke.
 *
 * Rows of a collection keep their values under the parent database's schema,
 * not in their own `properties`, so only plain pages have aliases.
 */
export function pageAliases(raw: string | undefined | null): string[] {
  if (!raw) return NO_ALIASES;
  const cached = aliasCache.get(raw);
  if (cached) return cached;
  const base = rawObject(raw);
  const properties = Array.isArray(base.properties) ? (base.properties as Record<string, unknown>[]) : [];
  const values = base.values && typeof base.values === "object" ? (base.values as Record<string, unknown>) : {};
  const names: string[] = [];
  for (const property of properties) {
    if (!property || typeof property !== "object" || !isAliasProperty(property)) continue;
    const value = values[String(property.id)];
    if (property.type === "multiSelect" || property.type === "select") {
      const options = Array.isArray(property.options) ? (property.options as { id?: unknown; name?: unknown }[]) : [];
      const byId = new Map(options.map((option) => [String(option?.id), String(option?.name ?? "")]));
      for (const id of Array.isArray(value) ? value : value == null ? [] : [value]) {
        const name = byId.get(String(id));
        if (name) names.push(name);
      }
    } else if (typeof value === "string") {
      names.push(...value.split(/[,\n]/));
    }
  }
  const out = names.length ? cleanAliases(names) : NO_ALIASES;
  if (aliasCache.size >= ALIAS_CACHE_CAP) aliasCache.delete(aliasCache.keys().next().value as string);
  aliasCache.set(raw, out);
  return out;
}

/**
 * Sets the page's aliases: creates or rewrites a multiSelect "aliases"
 * property (keeping its id and the colors of names it already had), and
 * keeps every other property, value and key. No aliases removes the value.
 */
export function withPageAliases(raw: string | undefined | null, aliases: string[]): string {
  const base = rawObject(raw);
  const names = cleanAliases(aliases);
  const properties = Array.isArray(base.properties) ? [...(base.properties as Property[])] : [];
  const values: RowValues = { ...parseRowValues(raw) };
  let index = properties.findIndex((property) => property && isAliasProperty(property) && (property.type === "multiSelect" || property.type === "select"));
  if (index < 0) index = properties.findIndex((property) => property && isAliasProperty(property));
  const existing = index >= 0 ? properties[index] : undefined;
  const keep = new Map((existing?.options ?? []).map((option) => [option.name.toLowerCase(), option]));
  const options: SelectOption[] = names.map(
    (name, position) => keep.get(name.toLowerCase()) ?? { id: uid("opt"), name, color: OPTION_COLORS[(position % (OPTION_COLORS.length - 1)) + 1] },
  );
  const property: Property = { ...(existing ?? {}), id: existing?.id ?? uid("prop"), name: existing?.name ?? "aliases", type: "multiSelect", options };
  if (index >= 0) properties[index] = property;
  else properties.push(property);
  if (options.length) values[property.id] = options.map((option) => option.id);
  else delete values[property.id];
  const next: Record<string, unknown> = { ...base, properties };
  if (Object.keys(values).length) next.values = values;
  else delete next.values;
  return serialize(next);
}

function serialize(value: Record<string, unknown>): string {
  const empty = !Object.keys(value).some((key) => key !== "properties") && !(Array.isArray(value.properties) && value.properties.length);
  return empty ? "" : JSON.stringify(value);
}
