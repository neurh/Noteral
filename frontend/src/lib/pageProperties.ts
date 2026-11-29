import { parseRowValues, parseSchema, type DatabaseSchema, type Property, type RowValues } from "./database";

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

function serialize(value: Record<string, unknown>): string {
  const empty = !Object.keys(value).some((key) => key !== "properties") && !(Array.isArray(value.properties) && value.properties.length);
  return empty ? "" : JSON.stringify(value);
}
