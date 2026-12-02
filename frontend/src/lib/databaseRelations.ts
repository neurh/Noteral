/**
 * Relations and rollups.
 *
 * A relation property stores a list of page ids (rows of the related
 * database). A rollup reads one property of those linked rows and sums it up
 * (count, sum, earliest date, percent checked, the values themselves …).
 *
 * Like formulas, rollup results are computed on every render and written into
 * the row values, so filters, sorts, groups, calculations, charts and formulas
 * treat them as ordinary values. They are never saved.
 */
import {
  TITLE_ID,
  asValueProperty,
  cellText,
  cellValue,
  dateEnd,
  dateStart,
  isEmptyValue,
  localDateOf,
  matchesFilter,
  optionById,
  propertyById,
  relationIds,
  type DatabaseRow,
  type DatabaseSchema,
  type FilterRule,
  type FormulaResultType,
  type OptionColor,
  type Property,
  type PropertyType,
  type RollupFunction,
} from "./database";

export interface RollupFunctionInfo {
  fn: RollupFunction;
  name: string;
  /** Short label for the property menu. */
  short: string;
  group: "show" | "count" | "percent" | "number" | "date" | "checkbox";
}

export const ROLLUP_FUNCTIONS: RollupFunctionInfo[] = [
  { fn: "showOriginal", name: "Show original", short: "Original", group: "show" },
  { fn: "showUnique", name: "Show unique values", short: "Unique", group: "show" },
  { fn: "countAll", name: "Count all", short: "Count", group: "count" },
  { fn: "countValues", name: "Count values", short: "Values", group: "count" },
  { fn: "countUnique", name: "Count unique values", short: "Unique count", group: "count" },
  { fn: "countEmpty", name: "Count empty", short: "Empty", group: "count" },
  { fn: "countNotEmpty", name: "Count not empty", short: "Not empty", group: "count" },
  { fn: "percentEmpty", name: "Percent empty", short: "% empty", group: "percent" },
  { fn: "percentNotEmpty", name: "Percent not empty", short: "% not empty", group: "percent" },
  { fn: "sum", name: "Sum", short: "Sum", group: "number" },
  { fn: "average", name: "Average", short: "Average", group: "number" },
  { fn: "median", name: "Median", short: "Median", group: "number" },
  { fn: "min", name: "Min", short: "Min", group: "number" },
  { fn: "max", name: "Max", short: "Max", group: "number" },
  { fn: "range", name: "Range", short: "Range", group: "number" },
  { fn: "earliest", name: "Earliest date", short: "Earliest", group: "date" },
  { fn: "latest", name: "Latest date", short: "Latest", group: "date" },
  { fn: "dateRange", name: "Date range", short: "Date range", group: "date" },
  { fn: "checked", name: "Checked", short: "Checked", group: "checkbox" },
  { fn: "unchecked", name: "Unchecked", short: "Unchecked", group: "checkbox" },
  { fn: "percentChecked", name: "Percent checked", short: "% checked", group: "checkbox" },
  { fn: "percentUnchecked", name: "Percent unchecked", short: "% unchecked", group: "checkbox" },
];

export function rollupFunctionInfo(fn: RollupFunction | undefined): RollupFunctionInfo | undefined {
  return ROLLUP_FUNCTIONS.find((item) => item.fn === fn);
}

const DATE_TYPES: PropertyType[] = ["date", "createdTime", "lastEdited"];

/** The functions that make sense for a related property of this (value) type. */
export function rollupFunctionsFor(target: Property | undefined): RollupFunctionInfo[] {
  const type = target ? asValueProperty(target).type : "text";
  return ROLLUP_FUNCTIONS.filter((item) => {
    if (item.group === "number") return type === "number";
    if (item.group === "date") return DATE_TYPES.includes(type);
    if (item.group === "checkbox") return type === "checkbox";
    if (type === "checkbox") return item.group === "show" || item.fn === "countAll";
    return true;
  });
}

/** What a rollup's results are, from its function (and the related property for "show original"). */
export function rollupResultType(fn: RollupFunction | undefined): FormulaResultType {
  const info = rollupFunctionInfo(fn);
  if (!info || info.group === "show") return "text";
  if (info.group === "date") return "date";
  return "number";
}

export function isPercentRollup(fn: RollupFunction | undefined): boolean {
  const group = rollupFunctionInfo(fn)?.group;
  return group === "percent" || fn === "percentChecked" || fn === "percentUnchecked";
}

/** A database as rollups see it: its schema (with formula result types) and its computed rows. */
export interface RelatedDatabase {
  schema: DatabaseSchema;
  rows: DatabaseRow[];
}

export interface RelationContext {
  /** A related database by id, with computed rows; undefined when missing or in the trash. */
  database: (id: string) => RelatedDatabase | undefined;
}

/** One shown item of a "show original / unique" rollup. */
export interface RollupItem {
  text: string;
  color?: OptionColor;
  /** The linked page this item came from (for "show original" of a title). */
  pageId?: string;
  kind?: "option" | "status" | "page" | "checkbox" | "text";
  checked?: boolean;
}

/** Items of "show original / unique" rollups, keyed by the computed row's values object. */
const rollupCells = new WeakMap<object, Record<string, RollupItem[]>>();

export function rollupItems(row: DatabaseRow, propertyId: string): RollupItem[] | undefined {
  return rollupCells.get(row.values)?.[propertyId];
}

function itemsOf(row: DatabaseRow, target: Property): RollupItem[] {
  if (target.id === TITLE_ID) return [{ text: row.meta.title.trim() || "Untitled", pageId: row.id, kind: "page" }];
  const property = asValueProperty(target);
  const value = cellValue(row, property);
  switch (property.type) {
    case "select":
    case "status": {
      const option = optionById(property, value);
      return option ? [{ text: option.name, color: option.color, kind: property.type === "status" ? "status" : "option" }] : [];
    }
    case "multiSelect":
      return (Array.isArray(value) ? value : [])
        .map((id) => optionById(property, id))
        .filter((option) => !!option)
        .map((option) => ({ text: option!.name, color: option!.color, kind: "option" as const }));
    case "relation":
      return relationIds(value).flatMap((id) => {
        const text = cellText({ ...row, values: { [property.id]: [id] } }, property);
        return text ? [{ text, pageId: id, kind: "page" as const }] : [];
      });
    case "checkbox":
      return [{ text: value ? "Checked" : "Unchecked", kind: "checkbox", checked: !!value }];
    default: {
      const text = cellText(row, target);
      return text ? [{ text, kind: "text" }] : [];
    }
  }
}

function dayKeys(row: DatabaseRow, target: Property): string[] {
  const property = asValueProperty(target);
  const value = cellValue(row, property);
  if (property.type === "date") return [dateStart(value), dateEnd(value)].filter(Boolean);
  if (typeof value === "string" && value) return [localDateOf(value)].filter(Boolean);
  return [];
}

function emptyOf(row: DatabaseRow, target: Property): boolean {
  if (target.id === TITLE_ID) return !row.meta.title.trim();
  const property = asValueProperty(target);
  const value = cellValue(row, property);
  if (property.type === "checkbox") return !value;
  return isEmptyValue(property.type === "date" ? dateStart(value) : value);
}

/** The rollup of `linked` rows' `target` property: its cell value, plus shown items for "show" functions. */
export function computeRollup(linked: DatabaseRow[], target: Property, fn: RollupFunction): { value: unknown; items?: RollupItem[] } {
  const total = linked.length;
  const ratio = (n: number) => (total ? n / total : undefined);
  switch (fn) {
    case "showOriginal":
    case "showUnique": {
      let items = linked.flatMap((row) => itemsOf(row, target));
      if (fn === "showUnique") {
        const seen = new Set<string>();
        items = items.filter((item) => {
          const key = item.text.trim().toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      return { value: items.length ? items.map((item) => item.text).join(", ") : undefined, items };
    }
    case "countAll":
      return { value: total };
    case "countValues":
      return {
        value: linked.reduce((n, row) => {
          if (emptyOf(row, target)) return n;
          const value = cellValue(row, asValueProperty(target));
          return n + (Array.isArray(value) ? value.length : 1);
        }, 0),
      };
    case "countUnique": {
      const keys = new Set<string>();
      for (const row of linked) for (const item of itemsOf(row, target)) if (item.kind !== "checkbox" || item.checked) keys.add(item.text.trim().toLowerCase());
      return { value: keys.size };
    }
    case "countEmpty":
      return { value: linked.filter((row) => emptyOf(row, target)).length };
    case "countNotEmpty":
      return { value: linked.filter((row) => !emptyOf(row, target)).length };
    case "percentEmpty":
      return { value: ratio(linked.filter((row) => emptyOf(row, target)).length) };
    case "percentNotEmpty":
      return { value: ratio(linked.filter((row) => !emptyOf(row, target)).length) };
    case "checked":
    case "unchecked":
    case "percentChecked":
    case "percentUnchecked": {
      const property = asValueProperty(target);
      const checked = linked.filter((row) => !!cellValue(row, property)).length;
      const n = fn === "checked" || fn === "percentChecked" ? checked : total - checked;
      return { value: fn.startsWith("percent") ? ratio(n) : n };
    }
    case "earliest":
    case "latest":
    case "dateRange": {
      const days = linked.flatMap((row) => dayKeys(row, target)).sort();
      if (!days.length) return { value: undefined };
      const first = days[0];
      const last = days[days.length - 1];
      if (fn === "earliest") return { value: { start: first } };
      if (fn === "latest") return { value: { start: last } };
      return { value: first === last ? { start: first } : { start: first, end: last } };
    }
    default: {
      const property = asValueProperty(target);
      const nums = linked
        .map((row) => cellValue(row, property))
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
        .sort((a, b) => a - b);
      if (!nums.length) return { value: fn === "sum" ? 0 : undefined };
      const sum = nums.reduce((a, b) => a + b, 0);
      let result: number;
      if (fn === "sum") result = sum;
      else if (fn === "average") result = sum / nums.length;
      else if (fn === "median") result = nums.length % 2 ? nums[(nums.length - 1) / 2] : (nums[nums.length / 2 - 1] + nums[nums.length / 2]) / 2;
      else if (fn === "min") result = nums[0];
      else if (fn === "max") result = nums[nums.length - 1];
      else result = nums[nums.length - 1] - nums[0];
      // Float noise (0.1 + 0.2) stays out of the cell.
      return { value: Math.round(result * 1e9) / 1e9 };
    }
  }
}

/** The related database and property a rollup reads, or why it can't. */
export function rollupSource(
  schema: DatabaseSchema,
  property: Property,
  ctx: RelationContext,
): { relation: Property; related: RelatedDatabase; target: Property } | { problem: string } {
  const config = property.rollup;
  if (!config?.relationId) return { problem: "Choose a relation" };
  const relation = schema.properties.find((item) => item.id === config.relationId);
  if (!relation || relation.type !== "relation") return { problem: "Its relation was deleted" };
  if (!relation.relation?.databaseId) return { problem: "Its relation has no database" };
  const related = ctx.database(relation.relation.databaseId);
  if (!related) return { problem: "The related database is gone" };
  if (!config.propertyId) return { problem: "Choose a property" };
  const target = propertyById(related.schema, config.propertyId);
  if (!target) return { problem: "Its property was deleted" };
  return { relation, related, target };
}

/** Whether a related page passes a rollup's "only pages where" rules (rules on deleted properties are ignored). */
export function rollupKeeps(row: DatabaseRow, schema: DatabaseSchema, where: FilterRule[]): boolean {
  for (const rule of where) {
    const property = propertyById(schema, rule.propertyId);
    if (property && !matchesFilter(row, property, rule)) return false;
  }
  return true;
}

/** Ids of every database the schema's relations point at. */
export function relatedDatabaseIds(schema: DatabaseSchema): string[] {
  const ids: string[] = [];
  for (const property of schema.properties) {
    const id = property.type === "relation" ? property.relation?.databaseId : undefined;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function hasRelations(schema: DatabaseSchema): boolean {
  return schema.properties.some((p) => p.type === "relation" || p.type === "rollup");
}

/**
 * Fills in relation values (only links to pages that are still rows of the related database) and rollup
 * results, and returns the schema with each rollup's result type. Run it
 * before formulas, so formulas can use rollups.
 */
export function withRelations(rows: DatabaseRow[], schema: DatabaseSchema, ctx: RelationContext, exists: (pageId: string, databaseId: string) => boolean): { rows: DatabaseRow[]; schema: DatabaseSchema } {
  if (!hasRelations(schema)) return { rows, schema };
  const relations = schema.properties.filter((p) => p.type === "relation");
  const rollups = schema.properties.filter((p) => p.type === "rollup");
  const sources = new Map<string, ReturnType<typeof rollupSource>>();
  const lookups = new Map<string, Map<string, DatabaseRow>>();
  for (const property of rollups) {
    const source = rollupSource(schema, property, ctx);
    sources.set(property.id, source);
    if ("related" in source && !lookups.has(source.relation.id)) lookups.set(source.relation.id, new Map(source.related.rows.map((row) => [row.id, row])));
  }

  const typedSchema: DatabaseSchema = {
    ...schema,
    properties: schema.properties.map((p) => {
      if (p.type !== "rollup") return p;
      const fn = p.rollup?.function ?? "showOriginal";
      // Percent rollups read as percentages unless a format was picked.
      return { ...p, resultType: rollupResultType(fn), ...(isPercentRollup(fn) && !p.format ? { format: "percent" as const } : {}) };
    }),
  };

  const out = rows.map((row) => {
    const values = { ...row.values };
    let items: Record<string, RollupItem[]> | undefined;
    for (const property of relations) {
      const target = property.relation?.databaseId ?? "";
      const ids = target ? relationIds(row.values[property.id]).filter((id) => exists(id, target)) : [];
      values[property.id] = ids.length ? ids : undefined;
    }
    for (const property of rollups) {
      const source = sources.get(property.id);
      if (!source || !("related" in source)) {
        values[property.id] = undefined;
        continue;
      }
      const lookup = lookups.get(source.relation.id)!;
      const where = property.rollup?.where ?? [];
      const linked = relationIds(values[source.relation.id])
        .map((id) => lookup.get(id))
        .filter((r): r is DatabaseRow => !!r && rollupKeeps(r, source.related.schema, where));
      const result = computeRollup(linked, source.target, property.rollup!.function ?? "showOriginal");
      values[property.id] = result.value;
      if (result.items) (items ??= {})[property.id] = result.items;
    }
    if (items) rollupCells.set(values, items);
    return { ...row, values };
  });
  return { rows: out, schema: typedSchema };
}

/** Keeps a row's shown rollup items when a later pass (formulas) copies its values. */
export function carryRollupItems(from: object, to: object) {
  const items = rollupCells.get(from);
  if (items) rollupCells.set(to, items);
}
