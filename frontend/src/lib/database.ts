/**
 * Noteral databases.
 *
 * A database is a page of kind "database" whose `data` holds this schema. Its
 * rows are its child pages; each row's `data` holds `{ values }` keyed by
 * property id. The row title is the built-in "title" property, and created /
 * last-edited times come from the row's page metadata.
 */
import type { PageMeta } from "./api";

export const TITLE_ID = "title";

export type PropertyType =
  | "text"
  | "number"
  | "select"
  | "multiSelect"
  | "status"
  | "date"
  | "checkbox"
  | "url"
  | "email"
  | "phone"
  /** Uploaded images (workspace assets); the value is a list of `FileValue`. */
  | "images"
  /** Uploaded files of any kind (workspace assets); the value is a list of `FileValue`. */
  | "files"
  | "createdTime"
  | "lastEdited"
  | "formula"
  /** Links to pages of another (or the same) database; the value is a list of page ids. */
  | "relation"
  /** A calculation over a relation's linked pages (see `rollup`). Computed, never stored. */
  | "rollup"
  /** A button that runs actions on its row (see `button`). Holds no value. */
  | "button"
  /** A type a plugin or layer registers (databases.registerPropertyType); see `customType`. */
  | "custom";

export type OptionColor = "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";
export const OPTION_COLORS: OptionColor[] = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

export type StatusGroup = "todo" | "inProgress" | "complete";
export const STATUS_GROUPS: { id: StatusGroup; name: string }[] = [
  { id: "todo", name: "To-do" },
  { id: "inProgress", name: "In progress" },
  { id: "complete", name: "Complete" },
];

export interface SelectOption {
  id: string;
  name: string;
  color: OptionColor;
  group?: StatusGroup;
}

export type NumberFormat = "number" | "commas" | "percent" | "dollar" | "euro" | "pound" | "yen";
export const NUMBER_FORMATS: { id: NumberFormat; name: string }[] = [
  { id: "number", name: "Number" },
  { id: "commas", name: "Number with commas" },
  { id: "percent", name: "Percent" },
  { id: "dollar", name: "US dollar" },
  { id: "euro", name: "Euro" },
  { id: "pound", name: "Pound" },
  { id: "yen", name: "Yen" },
];

export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  options?: SelectOption[];
  format?: NumberFormat;
  /** Formula source for "formula" properties, e.g. `prop("Price") * prop("Qty")`. */
  formula?: string;
  /** How a formula's date results show. */
  dateFormat?: "relative" | "short" | "long" | "iso";
  /**
   * What a formula evaluates to, worked out from the rows on every render
   * (never saved). Filters, sorts, groups and calculations treat the formula
   * as a property of this type.
   */
  resultType?: FormulaResultType;
  /** How number values show (number properties and number formulas). Absent = plain number. */
  display?: NumberDisplay;
  /** For "custom" properties: the registered property type id, e.g. "rating". */
  customType?: string;
  /** For "custom" properties: the per-property options the type's config fields edit. */
  config?: Record<string, unknown>;
  /** For "relation" properties: which database it links to, and how. */
  relation?: RelationConfig;
  /** For "rollup" properties: what it reads through which relation, and how it sums it up. */
  rollup?: RollupConfig;
  /** For "button" properties: its look and the actions it runs. */
  button?: ButtonConfig;
  /** Icon shown in place of the type icon (emoji, `lucide:` icon or image URL). Absent = the type's icon. */
  icon?: string;
  /** For "date" properties: values carry a time of day ("YYYY-MM-DDTHH:mm", local wall time). */
  includeTime?: boolean;
  /** For "date" properties: how the day reads in cells. Absent = "short" ("Mar 5"). */
  dateDisplay?: DateDisplay;
  /** For "date" properties with time: 12-hour ("9:30 AM") or 24-hour ("09:30"). Absent = 12-hour. */
  timeDisplay?: TimeDisplay;
  /** For "date" properties with time: show only the day or only the time. Absent = both. */
  dateShow?: DateShow;
}

export type DateDisplay = "short" | "full" | "weekday" | "relative" | "mdy" | "dmy" | "ymd" | "month" | "year";
export const DATE_DISPLAYS: { id: DateDisplay; name: string }[] = [
  { id: "short", name: "Short" },
  { id: "full", name: "Full date" },
  { id: "weekday", name: "With weekday" },
  { id: "relative", name: "Relative" },
  { id: "mdy", name: "Month/Day/Year" },
  { id: "dmy", name: "Day/Month/Year" },
  { id: "ymd", name: "Year-Month-Day" },
  { id: "month", name: "Month and year" },
  { id: "year", name: "Year only" },
];
/** What a date-with-time value shows: the day and time, only the day, or only the time. */
export type DateShow = "both" | "date" | "time";
export const DATE_SHOWS: { id: DateShow; name: string; short: string }[] = [
  { id: "both", name: "Date and time", short: "Both" },
  { id: "date", name: "Date only", short: "Date" },
  { id: "time", name: "Time only", short: "Time" },
];
export type TimeDisplay = "12h" | "24h";
export const TIME_DISPLAYS: { id: TimeDisplay; name: string }[] = [
  { id: "12h", name: "12 hour" },
  { id: "24h", name: "24 hour" },
];

/** How a date property's values read: day style, and whether/how the time shows. */
export interface DateStyle {
  includeTime?: boolean;
  date?: DateDisplay;
  time?: TimeDisplay;
  /** With includeTime: "date" hides the time, "time" hides the day. Absent = both. */
  show?: DateShow;
}

export function dateStyleOf(property: Pick<Property, "includeTime" | "dateDisplay" | "timeDisplay" | "dateShow">): DateStyle {
  return { includeTime: !!property.includeTime, date: property.dateDisplay, time: property.timeDisplay, show: property.dateShow };
}

export interface RelationConfig {
  /** The database whose pages it links to (may be this database). Empty until chosen. */
  databaseId: string;
  /** Two-way relations: the matching relation property on the other database, kept in sync. */
  syncedPropertyId?: string;
  /** "one" allows a single linked page. */
  limit?: "one";
}

export type RollupFunction =
  | "showOriginal"
  | "showUnique"
  | "countAll"
  | "countValues"
  | "countUnique"
  | "countEmpty"
  | "countNotEmpty"
  | "percentEmpty"
  | "percentNotEmpty"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "earliest"
  | "latest"
  | "dateRange"
  | "checked"
  | "unchecked"
  | "percentChecked"
  | "percentUnchecked";

export interface RollupConfig {
  /** A relation property of this database. */
  relationId: string;
  /** A property of the related database ("title" for its pages' names). */
  propertyId: string;
  function: RollupFunction;
  /** Only related pages matching every one of these rules are rolled up. */
  where?: FilterRule[];
}

export type ButtonActionKind = "set" | "addPage" | "openPage" | "openUrl" | "notify" | "delete";

/**
 * How a "set" action changes its property: replace with `value`, clear it,
 * flip a checkbox, add `value` to a number, set a date to today (+ `value` days), or
 * add / remove items of a multi-select or relation.
 */
export type ButtonSetMode = "value" | "clear" | "toggle" | "increment" | "today" | "add" | "remove";

export interface ButtonAction {
  id: string;
  kind: ButtonActionKind;
  /** set: the property to change (may be the title). */
  propertyId?: string;
  mode?: ButtonSetMode;
  /** set: the value or amount; addPage: its property values. Text may use {Property} placeholders. */
  value?: unknown;
  /** addPage: the database to add to ("" or absent = this database). */
  databaseId?: string;
  /** addPage: the new page's title; notify: the message; openUrl: the address. {Property} placeholders fill in. */
  text?: string;
  /** addPage: values for the new page, by property id of the target database. */
  values?: RowValues;
  /** addPage: a relation property of the target database that should link back to this row. */
  linkPropertyId?: string;
  /** addPage: a relation property of this database that should link to the new page. */
  linkHereId?: string;
  /** addPage: open the new page afterwards. */
  open?: boolean;
}

export interface ButtonConfig {
  label?: string;
  /** "default" (or absent) uses the plain style. */
  color?: OptionColor;
  /** Emoji or icon shown before the label. */
  icon?: string;
  /** Ask before running. Always asked when an action deletes the page. */
  confirm?: boolean;
  actions: ButtonAction[];
}

export type FormulaResultType = "text" | "number" | "checkbox" | "date";

/**
 * Looks up a page (row) for relation titles and icons. Set by the app from its
 * page list; pure callers (tests, exports) get titles only when they set one.
 */
export interface RelatedPage {
  id: string;
  title: string;
  icon?: string;
  parentId?: string;
}
let relatedPageLookup: (id: string) => RelatedPage | undefined = () => undefined;
export function setRelatedPageLookup(lookup: (id: string) => RelatedPage | undefined) {
  relatedPageLookup = lookup;
}
export function relatedPage(id: string): RelatedPage | undefined {
  return relatedPageLookup(id);
}

/** A relation value as a list of page ids (tolerates a single id or junk). */
export function relationIds(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) if (typeof item === "string" && item && !out.includes(item)) out.push(item);
  return out;
}

/** Titles of the linked pages that still exist, in link order. */
export function relationTitles(value: unknown): string[] {
  const titles: string[] = [];
  for (const id of relationIds(value)) {
    const page = relatedPageLookup(id);
    if (page) titles.push(page.title.trim() || "Untitled");
  }
  return titles;
}

/**
 * One upload in an "images" or "files" property. `url` is the workspace asset
 * (`/__assets/…/<key>-name.ext`), so attachment cleanup counts it as used.
 */
export interface FileValue {
  url: string;
  name: string;
  /** Bytes, when known. */
  size?: number;
}

/** Whether a type holds uploads (a list of `FileValue`). */
export function isFileType(type: PropertyType | undefined): type is "images" | "files" {
  return type === "images" || type === "files";
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"]);

/** Whether a file (by its name or URL) is an image the app can show. */
export function isImageFile(nameOrUrl: string): boolean {
  const ext = nameOrUrl.split(/[?#]/)[0].split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.has(ext);
}

/** A readable name for an asset URL: its last part without the upload key. */
export function fileNameOf(url: string): string {
  let last = url.split(/[?#]/)[0].split("/").pop() ?? "";
  try {
    last = decodeURIComponent(last);
  } catch {
    // Keep the raw text.
  }
  return last.replace(/^[0-9a-f]{16}-/, "") || "File";
}

/** A stored "images" / "files" value as its uploads (tolerates bare URLs; drops junk and repeats). */
export function fileValues(value: unknown): FileValue[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const out: FileValue[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    let file: FileValue | null = null;
    if (typeof item === "string" && item.trim()) file = { url: item.trim(), name: fileNameOf(item.trim()) };
    else if (item && typeof item === "object" && typeof (item as FileValue).url === "string" && (item as FileValue).url) {
      const { url, name, size } = item as FileValue;
      file = { url, name: typeof name === "string" && name.trim() ? name : fileNameOf(url) };
      if (typeof size === "number" && Number.isFinite(size) && size >= 0) file.size = size;
    }
    if (file && !seen.has(file.url)) {
      seen.add(file.url);
      out.push(file);
    }
  }
  return out;
}

/** "Show as" for numbers: the plain number, a progress bar or ring, a star rating or a colour scale. */
export type NumberDisplayStyle = "number" | "bar" | "ring" | "rating" | "heat";
export interface NumberDisplay {
  style: NumberDisplayStyle;
  /** Fill colour from the option palette; "default" (or absent) uses the accent. */
  color?: OptionColor;
  /** The value that means full ("Divide by"). Defaults: 100, 1 for percent, 5 for ratings. */
  max?: number;
  /** Show the number beside the bar / ring (default true). */
  showNumber?: boolean;
}

export type ViewType = "table" | "board" | "gallery" | "list" | "calendar" | "chart" | "graph" | "custom";

/** Where a row page opens when clicked. */
export type OpenMode = "modal" | "side" | "tab" | "current";
export const OPEN_MODES: { id: OpenMode; name: string; description: string }[] = [
  { id: "modal", name: "Center peek", description: "A centered window over the collection" },
  { id: "side", name: "Side peek", description: "A panel on the right" },
  { id: "tab", name: "New tab", description: "A new tab in this pane" },
  { id: "current", name: "Full page", description: "Replaces the current tab" },
];

/** A nested set of filter rules for advanced filters. */
export interface FilterGroup {
  id: string;
  mode: "and" | "or";
  items: FilterNode[];
}
export type FilterNode = FilterRule | FilterGroup;
export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return Array.isArray((node as FilterGroup).items);
}

/** Label modes of a graph view: fade in with zoom, every node that fits, or only the hovered one. */
export type GraphLabels = "auto" | "all" | "none";

/**
 * Settings of a graph view (rows as nodes). Everything is optional: missing or
 * stale values resolve to sensible defaults (see graphConfigOf in components/database/graphViewData.ts).
 */
export interface GraphViewConfig {
  /** Relation property ids whose links draw edges. Absent = every relation property. */
  relations?: string[];
  /** Links and @-mentions between row pages draw edges. Default on. */
  pageLinks?: boolean;
  /** Pages outside this database that rows relate to show as faint nodes. Default on. */
  outside?: boolean;
  /** Select, status or multi-select property whose option colours tint the nodes. "" = no colour. Absent = the first status/select. */
  colorBy?: string;
  /** "connections" (default), "uniform", or a number property id. */
  sizeBy?: string;
  /** Select, status or multi-select property: one hub node per option, joined to its rows. "" or absent = none. */
  groupBy?: string;
  /** Property shown as the node label. Absent = the title. */
  label?: string;
  labels?: GraphLabels;
  /** Rows without any edge. Default shown. */
  orphans?: boolean;
  /** Arrowheads pointing at the related or linked page. Default off. */
  arrows?: boolean;
  /** Link distance and repulsion as a multiple of the default (0.5–2). */
  spacing?: number;
  /** Height in pixels (inline databases); page databases fill the pane. */
  height?: number;
}

export type ChartKind = "bar" | "column" | "line" | "area" | "pie" | "donut" | "scatter" | "funnel" | "radar" | "heatmap" | "number";
export type ChartAggregate = "count" | "countValues" | "countUnique" | "sum" | "average" | "median" | "min" | "max";
export type DateBucket = "day" | "week" | "month" | "quarter" | "year";

/** Settings of a chart view. Everything is optional: sensible defaults apply. */
export interface ChartConfig {
  kind?: ChartKind;
  /** Property along the category axis (x for bars/lines, slices for pies). */
  x?: string;
  /** How dates on the category axis are grouped. */
  dateBucket?: DateBucket;
  /** Measure: count rows, or aggregate a numeric property. */
  aggregate?: ChartAggregate;
  y?: string;
  /** Second property that splits each category into series. */
  series?: string;
  stacked?: boolean;
  /** Stack to 100%. */
  normalize?: boolean;
  cumulative?: boolean;
  /** Category order. */
  sort?: "default" | "label" | "labelDesc" | "value" | "valueDesc";
  /** Show only the first N categories (others merge into "Other"). */
  limit?: number;
  omitEmpty?: boolean;
  smooth?: boolean;
  labels?: boolean;
  legend?: boolean;
  grid?: boolean;
  /** Palette id from CHART_PALETTES. */
  palette?: string;
  /** Chart height in pixels (inline databases); page databases fill the pane. */
  height?: number;
  /** Optional reference line on value axes. */
  goal?: number;
  /** Y axis bounds. */
  yMin?: number;
  yMax?: number;
  /** Number format for values; defaults to the measured property's. */
  format?: NumberFormat;
  title?: string;

  // ── Interaction ──
  /** Zoom and pan (cartesian, scatter and grid heatmaps). Default on. */
  zoom?: boolean;
  /** A range slider under the plot. Default off. */
  zoomSlider?: boolean;

  // ── Axes ──
  /** Title of the category axis (x for columns/lines, y for bars). */
  xTitle?: string;
  /** Title of the value axis. */
  yTitle?: string;
  /** Category axis labels. Default on. */
  xLabels?: boolean;
  /** Value axis labels. Default on. */
  yLabels?: boolean;
  /** Category label angle in degrees (0, 30, 45, 60 or 90); unset rotates when crowded. */
  labelAngle?: number;
  /** Logarithmic value axis (zero and negative values are left out). */
  logScale?: boolean;

  // ── Data labels ──
  /** What data labels show. Default "value" (bars/lines), "namePercent" (pies), "nameValue" (funnels). */
  labelContent?: ChartLabelContent;
  /** Where data labels sit; unset picks per chart. */
  labelPosition?: "inside" | "outside";

  // ── Colours & marks ──
  /** Single-series bars: one colour per category, or one colour for all. Unset follows option colours. */
  colorBy?: "category" | "single";
  /** Mark colour for single-colour charts: "accent" or an option colour name. Default "accent". */
  color?: string;
  /** Line shape (line, area, radar). Overrides `smooth`. Default "straight". */
  curve?: "straight" | "smooth" | "step";
  /** Point markers on lines; unset shows them when there are few points. */
  points?: boolean;
  /** Area charts fade their fill. Default on. */
  gradient?: boolean;
  /** Donut ring thickness, percent of the radius (10–90). Default 34. */
  donutWidth?: number;

  // ── Grouping ──
  /** With a limit, merge the rest into "Other" (default on) or drop it. */
  other?: boolean;
  /** Combo: a second measure drawn as a line on its own axis (column/line/area). */
  aggregate2?: ChartAggregate;
  y2?: string;

  // ── Legend, tooltip, reference line, empty state ──
  legendPosition?: "top" | "bottom" | "left" | "right";
  /** "group" lists every series at a category (default for bars/lines), "item" one mark, "off" none. */
  tooltip?: "group" | "item" | "off";
  /** Label of the goal line. Default "Goal". */
  goalLabel?: string;
  /** Message shown when the view has no rows. */
  emptyText?: string;
}

export type ChartLabelContent = "value" | "percent" | "name" | "nameValue" | "namePercent";

/** A fully custom view: HTML (with optional CSS/JS) rendered in a sandboxed frame. */
export interface CustomViewConfig {
  html: string;
  /** Frame height for inline databases; page databases fill the pane. */
  height?: number;
}

export type FilterOp =
  | "contains"
  | "notContains"
  | "is"
  | "isNot"
  | "startsWith"
  | "endsWith"
  | "isEmpty"
  | "isNotEmpty"
  | "eq"
  | "neq"
  | "gt"
  | "lt"
  | "gte"
  | "lte"
  | "before"
  | "after"
  | "onOrBefore"
  | "onOrAfter"
  | "within";

export interface FilterRule {
  id: string;
  propertyId: string;
  op: FilterOp;
  value?: unknown;
}

/** Relative dates a date filter can compare against (stored as the id). */
export const RELATIVE_DATES: { id: string; name: string }[] = [
  { id: "@today", name: "Today" },
  { id: "@yesterday", name: "Yesterday" },
  { id: "@tomorrow", name: "Tomorrow" },
  { id: "@weekAgo", name: "One week ago" },
  { id: "@weekAhead", name: "One week from now" },
  { id: "@monthAgo", name: "One month ago" },
  { id: "@monthAhead", name: "One month from now" },
  { id: "@yearAgo", name: "One year ago" },
];

/** Ranges for the "is within" date filter. */
export const DATE_RANGES: { id: string; name: string }[] = [
  { id: "pastWeek", name: "The past week" },
  { id: "pastMonth", name: "The past month" },
  { id: "pastYear", name: "The past year" },
  { id: "nextWeek", name: "The next week" },
  { id: "nextMonth", name: "The next month" },
  { id: "nextYear", name: "The next year" },
  { id: "thisWeek", name: "This week" },
  { id: "thisMonth", name: "This month" },
  { id: "thisYear", name: "This year" },
];

function shiftDays(base: Date, days: number): Date {
  const out = new Date(base);
  out.setDate(out.getDate() + days);
  return out;
}

function shiftMonths(base: Date, months: number): Date {
  const out = new Date(base);
  out.setMonth(out.getMonth() + months);
  return out;
}

/** Resolves a filter date ("2026-05-01" or a relative id like "@today") to an ISO day. */
export function resolveFilterDate(value: unknown, now = new Date()): string {
  const text = String(value ?? "");
  switch (text) {
    case "@today": return toISODate(now);
    case "@yesterday": return toISODate(shiftDays(now, -1));
    case "@tomorrow": return toISODate(shiftDays(now, 1));
    case "@weekAgo": return toISODate(shiftDays(now, -7));
    case "@weekAhead": return toISODate(shiftDays(now, 7));
    case "@monthAgo": return toISODate(shiftMonths(now, -1));
    case "@monthAhead": return toISODate(shiftMonths(now, 1));
    case "@yearAgo": return toISODate(shiftMonths(now, -12));
    default: return text;
  }
}

/** The inclusive [from, to] ISO days of a DATE_RANGES id. */
export function dateRangeOf(id: unknown, now = new Date()): [string, string] | null {
  const today = toISODate(now);
  switch (id) {
    case "pastWeek": return [toISODate(shiftDays(now, -7)), today];
    case "pastMonth": return [toISODate(shiftMonths(now, -1)), today];
    case "pastYear": return [toISODate(shiftMonths(now, -12)), today];
    case "nextWeek": return [today, toISODate(shiftDays(now, 7))];
    case "nextMonth": return [today, toISODate(shiftMonths(now, 1))];
    case "nextYear": return [today, toISODate(shiftMonths(now, 12))];
    case "thisWeek": {
      const start = shiftDays(now, -((now.getDay() + 6) % 7));
      return [toISODate(start), toISODate(shiftDays(start, 6))];
    }
    case "thisMonth": return [toISODate(new Date(now.getFullYear(), now.getMonth(), 1)), toISODate(new Date(now.getFullYear(), now.getMonth() + 1, 0))];
    case "thisYear": return [`${now.getFullYear()}-01-01`, `${now.getFullYear()}-12-31`];
    default: return null;
  }
}

export interface SortRule {
  propertyId: string;
  direction: "asc" | "desc";
}

export interface DatabaseView {
  id: string;
  name: string;
  type: ViewType;
  /** Icon shown on the tab (emoji or icon value from the icon picker). */
  icon?: string;
  /**
   * Set on views a database block created for itself (block id). Owned views
   * only appear in the blocks that reference them, not on the database page.
   */
  owner?: string;
  filters: FilterRule[];
  /** "and": every rule must match; "or": any rule. */
  filterMode?: "and" | "or";
  sorts: SortRule[];
  /** Property ids that are not shown in this view. */
  hidden: string[];
  /** Display order of property ids (title included). Missing ids follow. */
  order: string[];
  widths: Record<string, number>;
  /** Table: how each property's values line up in their column. Absent = the type's default (see `cellAlign`). */
  align?: Record<string, CellAlign>;
  groupBy?: string;
  /** Board groups hidden in this view. */
  hiddenGroups?: string[];
  dateProperty?: string;
  cardPreview?: "cover" | "none";
  wrap?: boolean;
  /** Table footer calculations per property id. */
  calcs?: Record<string, CalcKind>;
  /** Advanced filter tree, combined (AND) with the simple filters above. */
  advanced?: FilterGroup;
  /** Whether the filter/sort chips bar shows. Default true. */
  showFilterBar?: boolean;
  /** Inline databases: whether the title bar (icon and name) shows above the tabs. Default true. */
  showTitle?: boolean;
  /** Rows shown before "Load more" (table, list, gallery). 0/undefined = 50 page databases, 25 inline. */
  limit?: number;
  /** Show page icons next to row titles. Default true. */
  showIcons?: boolean;
  /** Where row pages open. Default "modal" (center peek). */
  openIn?: OpenMode;
  /** Gallery card size. */
  cardSize?: "small" | "medium" | "large";
  /** Group ids collapsed in grouped tables/lists/galleries. */
  collapsedGroups?: string[];
  hideEmptyGroups?: boolean;
  /** Board/grouped views: colour the columns by option colour. */
  colorColumns?: boolean;
  /** Table: show row numbers. */
  rowNumbers?: boolean;
  /** Chart settings (chart views). */
  chart?: ChartConfig;
  /** Graph settings (graph views). */
  graph?: GraphViewConfig;
  /** Custom view (custom views). */
  custom?: CustomViewConfig;
  /** Template the view's "New" button uses: a template id, "" for an empty page, unset to follow the database default. */
  defaultTemplate?: string;
}

export type CalcKind =
  | "none"
  | "countAll"
  | "countValues"
  | "countUnique"
  | "countEmpty"
  | "countNotEmpty"
  | "percentEmpty"
  | "percentNotEmpty"
  | "checked"
  | "unchecked"
  | "percentChecked"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "earliest"
  | "latest";

export interface DatabaseSchema {
  version: 1;
  titleName: string;
  properties: Property[];
  views: DatabaseView[];
  /** Locked databases keep their structure: no new properties, formula edits, or column moves/resizes. Rows and cells still change. */
  locked?: boolean;
  /**
   * Page ids of the database's templates, in menu order. Templates are pages under the
   * database like rows, but every row listing leaves them out (see `rowsOf`, `templateIdsOf`).
   */
  templates?: string[];
  /** Template id new rows start from; unset or "" = an empty page. Views can override it. */
  defaultTemplate?: string;
  /** How row pages lay out their properties: tabs, order, visibility (see lib/databaseRowPage). */
  rowPage?: RowPageConfig;
}

// Row page properties section (logic in lib/databaseRowPage).
/** "empty" = hide while the row has no value; "hidden" = always hidden. Absent = always shown. */
export type RowPropertyVisibility = "always" | "empty" | "hidden";

export interface RowPageTab {
  id: string;
  name: string;
  /** Shown before the name (emoji, `lucide:` icon or image URL). Absent = no icon. */
  icon?: string;
  /** The properties the tab shows, in order. */
  properties: string[];
}

export interface RowPageConfig {
  /** Property order on the "All" tab (ids); properties not listed follow in schema order. */
  order?: string[];
  /** Per-property visibility; absent = always shown. */
  visibility?: Record<string, "empty" | "hidden">;
  /** User tabs, after the built-in "All" tab. */
  tabs?: RowPageTab[];
  /** A name and icon given to the built-in "All" tab; absent = "All properties", no icon. */
  all?: { name?: string; icon?: string };
}

/** The built-in row page tab listing every property. */
export const ALL_TAB = "all";

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && !!id) : []);

/** A stored `rowPage` value, read field by field (bad parts fall away); undefined when there's nothing to keep. */
export function parseRowPage(raw: unknown): RowPageConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  const config: RowPageConfig = {};
  const order = [...new Set(strings(value.order))];
  if (order.length) config.order = order;
  if (value.visibility && typeof value.visibility === "object") {
    const visibility: Record<string, "empty" | "hidden"> = {};
    for (const [id, v] of Object.entries(value.visibility as Record<string, unknown>)) if (v === "empty" || v === "hidden") visibility[id] = v;
    if (Object.keys(visibility).length) config.visibility = visibility;
  }
  const tabs = (Array.isArray(value.tabs) ? value.tabs : [])
    .filter((tab): tab is Record<string, unknown> => !!tab && typeof tab === "object" && typeof (tab as RowPageTab).id === "string" && !!(tab as RowPageTab).id && (tab as RowPageTab).id !== ALL_TAB)
    .map((tab): RowPageTab => ({
      id: String(tab.id),
      name: String(tab.name ?? "").trim() || "Untitled",
      ...(typeof tab.icon === "string" && tab.icon ? { icon: tab.icon } : {}),
      properties: [...new Set(strings(tab.properties))],
    }));
  const seen = new Set<string>();
  const unique = tabs.filter((tab) => !seen.has(tab.id) && !!seen.add(tab.id));
  if (unique.length) config.tabs = unique;
  if (value.all && typeof value.all === "object") {
    const all = value.all as Record<string, unknown>;
    const name = typeof all.name === "string" ? all.name.trim() : "";
    const icon = typeof all.icon === "string" ? all.icon : "";
    if (name || icon) config.all = { ...(name ? { name } : {}), ...(icon ? { icon } : {}) };
  }
  return Object.keys(config).length ? config : undefined;
}

export interface DateValue {
  start: string;
  end?: string;
}

export type RowValues = Record<string, unknown>;

export interface DatabaseRow {
  id: string;
  meta: PageMeta;
  values: RowValues;
}

export const PROPERTY_TYPES: { type: PropertyType; name: string }[] = [
  { type: "text", name: "Text" },
  { type: "number", name: "Number" },
  { type: "select", name: "Select" },
  { type: "multiSelect", name: "Multi-select" },
  { type: "status", name: "Status" },
  { type: "date", name: "Date" },
  { type: "checkbox", name: "Checkbox" },
  { type: "url", name: "URL" },
  { type: "email", name: "Email" },
  { type: "phone", name: "Phone" },
  { type: "images", name: "Images" },
  { type: "files", name: "Files" },
  { type: "createdTime", name: "Created time" },
  { type: "lastEdited", name: "Last edited time" },
  { type: "formula", name: "Formula" },
  { type: "relation", name: "Relation" },
  { type: "rollup", name: "Rollup" },
  { type: "button", name: "Button" },
];

export const VIEW_TYPES: { type: ViewType; name: string }[] = [
  { type: "table", name: "Table" },
  { type: "board", name: "Board" },
  { type: "gallery", name: "Gallery" },
  { type: "list", name: "List" },
  { type: "calendar", name: "Calendar" },
  { type: "chart", name: "Chart" },
  { type: "graph", name: "Graph" },
  { type: "custom", name: "Custom" },
];

export function typeName(type: PropertyType): string {
  if (type === "custom") return "Plugin type";
  return PROPERTY_TYPES.find((item) => item.type === type)?.name ?? type;
}

export function uid(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36).slice(-4)}${random}`;
}

/**
 * How a custom property type's values behave for filters, sorts, groups and calculations.
 * Set by lib/contributions (which knows the registered types); pure modules stay pure.
 */
let customValueType: (customType: string) => FormulaResultType | undefined = () => undefined;
export function setCustomValueTypeResolver(resolve: (customType: string) => FormulaResultType | undefined) {
  customValueType = resolve;
}

function customResult(property: Property): FormulaResultType {
  return (property.customType && customValueType(property.customType)) || "text";
}

/**
 * A custom property's stored value: the value itself, or `{ value, ... }` when the type keeps
 * extra fields. Sorting, filtering and grouping use the `value` part.
 */
export function customPrimitive(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value) && "value" in (value as Record<string, unknown>)) return (value as Record<string, unknown>).value;
  return value;
}

export function isComputed(type: PropertyType): boolean {
  return type === "createdTime" || type === "lastEdited" || type === "formula" || type === "rollup" || type === "button";
}

/**
 * The type a property behaves as for filters, sorts, groups and calculations:
 * a formula acts as the type of its results.
 */
export function valueType(property: Property): PropertyType {
  if (property.type === "custom") return customResult(property);
  if (property.type === "rollup") return property.resultType ?? "number";
  return property.type === "formula" ? property.resultType ?? "text" : property.type;
}

/** The property as the type it behaves as (formulas → their result type). */
export function asValueProperty(property: Property): Property {
  if (property.type === "custom") return { ...property, type: customResult(property) };
  if (property.type === "rollup") return { ...property, type: property.resultType ?? "number" };
  return property.type === "formula" ? { ...property, type: property.resultType ?? "text" } : property;
}

export function hasOptions(type: PropertyType): boolean {
  return type === "select" || type === "multiSelect" || type === "status";
}

export function defaultStatusOptions(): SelectOption[] {
  return [
    { id: uid("opt"), name: "Not started", color: "default", group: "todo" },
    { id: uid("opt"), name: "In progress", color: "blue", group: "inProgress" },
    { id: uid("opt"), name: "Done", color: "green", group: "complete" },
  ];
}

/** A first chart that says something: rows per status/select, else per month created. */
export function defaultChart(schema: DatabaseSchema): ChartConfig {
  const option = schema.properties.find((p) => p.type === "status" || p.type === "select");
  if (option) return { kind: "column", x: option.id, aggregate: "count", sort: "default" };
  const date = schema.properties.find((p) => p.type === "date");
  return { kind: "line", x: date?.id ?? "createdTime", dateBucket: "month", aggregate: "count", sort: "default" };
}

/** A first graph: every relation and page link, tinted by the first status/select. */
export function defaultGraph(schema: DatabaseSchema): GraphViewConfig {
  const option = schema.properties.find((p) => p.type === "status" || p.type === "select");
  return { colorBy: option?.id ?? "" };
}

const GRAPH_LABELS: GraphLabels[] = ["auto", "all", "none"];

/** Keeps only well-typed graph settings from stored (possibly hand-edited or old) data. */
export function cleanGraphConfig(raw: unknown): GraphViewConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const out: GraphViewConfig = {};
  const text = (key: "colorBy" | "sizeBy" | "groupBy" | "label") => {
    if (typeof value[key] === "string") out[key] = value[key] as string;
  };
  const flag = (key: "pageLinks" | "outside" | "orphans" | "arrows") => {
    if (typeof value[key] === "boolean") out[key] = value[key] as boolean;
  };
  if (Array.isArray(value.relations)) out.relations = [...new Set(value.relations.filter((id): id is string => typeof id === "string" && !!id))];
  text("colorBy");
  text("sizeBy");
  text("groupBy");
  text("label");
  flag("pageLinks");
  flag("outside");
  flag("orphans");
  flag("arrows");
  if (GRAPH_LABELS.includes(value.labels as GraphLabels)) out.labels = value.labels as GraphLabels;
  if (typeof value.spacing === "number" && Number.isFinite(value.spacing)) out.spacing = Math.min(2, Math.max(0.5, value.spacing));
  if (typeof value.height === "number" && Number.isFinite(value.height)) out.height = Math.round(Math.min(900, Math.max(240, value.height)));
  return out;
}

export const DEFAULT_CUSTOM_VIEW = `<div class="n-list" id="rows"></div>
<script>
  // window.noteral.database: { schema, view, rows } — rows have id, title, icon, values (by property name) and cells (display text).
  function render({ rows }) {
    document.getElementById("rows").innerHTML = rows.map((row) =>
      \`<button class="n-item" data-id="\${row.id}">\${row.icon ? row.icon + " " : ""}\${row.title || "Untitled"}</button>\`).join("") || "<p class=\\"n-muted\\">No rows</p>";
  }
  noteral.database.onChange(render);
  document.addEventListener("click", (event) => {
    const item = event.target.closest("[data-id]");
    if (item) noteral.database.openRow(item.dataset.id);
  });
</script>`;

export function newView(type: ViewType, schema?: DatabaseSchema, name?: string): DatabaseView {
  const view: DatabaseView = {
    id: uid("view"),
    name: name ?? VIEW_TYPES.find((item) => item.type === type)?.name ?? "View",
    type,
    filters: [],
    sorts: [],
    hidden: [],
    order: [],
    widths: {},
  };
  if (schema) {
    if (type === "board") {
      view.groupBy = schema.properties.find((p) => p.type === "status" || p.type === "select")?.id;
      // The columns already say it; the cards can show it too from the view's properties.
      if (view.groupBy) view.hidden = [view.groupBy];
    }
    if (type === "calendar") {
      view.dateProperty = schema.properties.find((p) => p.type === "date")?.id;
      // Calendar entries start as titles only; properties are turned on in settings.
      view.hidden = schema.properties.map((p) => p.id);
    }
    if (type === "gallery" || type === "list") {
      // Cards and list rows start quiet: only the first couple of properties.
      view.hidden = schema.properties.slice(2).map((p) => p.id);
    }
    if (type === "gallery") view.cardPreview = "cover";
    if (type === "chart") view.chart = defaultChart(schema);
    if (type === "graph") view.graph = defaultGraph(schema);
  }
  if (type === "graph" && !view.graph) view.graph = {};
  if (type === "custom") view.custom = { html: DEFAULT_CUSTOM_VIEW };
  return view;
}

export function defaultSchema(): DatabaseSchema {
  const status: Property = { id: uid("prop"), name: "Status", type: "status", options: defaultStatusOptions() };
  const tags: Property = { id: uid("prop"), name: "Tags", type: "multiSelect", options: [] };
  const date: Property = { id: uid("prop"), name: "Date", type: "date" };
  const schema: DatabaseSchema = { version: 1, titleName: "Name", properties: [status, tags, date], views: [] };
  schema.views = [newView("table", schema, "Table")];
  return schema;
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function withGraph(raw: unknown): { graph?: GraphViewConfig } {
  const graph = cleanGraphConfig(raw);
  return graph ? { graph } : {};
}

/** A stored property icon (emoji, `lucide:` icon or image URL), or undefined when it is missing or unusable. */
export function propertyIconValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const icon = value.trim();
  return icon && icon.length <= 2048 ? icon : undefined;
}

/** Reads a schema defensively; malformed data yields a usable default. */
export function parseSchema(raw: string | undefined | null): DatabaseSchema {
  let value: Partial<DatabaseSchema> | null = null;
  try {
    value = raw ? (JSON.parse(raw) as Partial<DatabaseSchema>) : null;
  } catch {
    value = null;
  }
  if (!value || typeof value !== "object") {
    return { version: 1, titleName: "Name", properties: [], views: [newView("table", undefined, "Table")] };
  }
  const properties = asArray<Property>(value.properties)
    .filter((p) => p && typeof p.id === "string" && typeof p.type === "string")
    // resultType is worked out on render; a stale saved copy must not stick.
    .map(({ resultType: _resultType, icon, ...p }) => {
      const property: Property = { ...p, name: String(p.name ?? ""), options: hasOptions(p.type) ? asArray<SelectOption>(p.options) : p.options };
      const cleanIcon = propertyIconValue(icon);
      if (cleanIcon) property.icon = cleanIcon;
      return property;
    });
  let views = asArray<DatabaseView>(value.views)
    .filter((v) => v && typeof v.id === "string")
    .map(({ graph, ...v }) => ({
      ...v,
      // Graph settings are read field by field: a bad stored value falls back to its default.
      ...withGraph(graph),
      name: String(v.name ?? "View"),
      type: (VIEW_TYPES.some((t) => t.type === v.type) ? v.type : "table") as ViewType,
      filters: asArray<FilterRule>(v.filters),
      sorts: asArray<SortRule>(v.sorts),
      hidden: asArray<string>(v.hidden),
      order: asArray<string>(v.order),
      widths: v.widths && typeof v.widths === "object" ? v.widths : {},
    }));
  if (!views.length) views = [newView("table", undefined, "Table")];
  const schema: DatabaseSchema = { version: 1, titleName: String(value.titleName || "Name"), properties, views };
  if (value.locked === true) schema.locked = true;
  const templates = asArray<unknown>(value.templates).filter((id): id is string => typeof id === "string" && !!id);
  if (templates.length) schema.templates = [...new Set(templates)];
  if (typeof value.defaultTemplate === "string" && value.defaultTemplate) schema.defaultTemplate = value.defaultTemplate;
  const rowPage = parseRowPage(value.rowPage);
  if (rowPage) schema.rowPage = rowPage;
  return schema;
}

export function serializeSchema(schema: DatabaseSchema): string {
  return JSON.stringify(schema);
}

export function parseRowValues(raw: string | undefined | null): RowValues {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as { values?: RowValues };
    return value && typeof value.values === "object" && value.values ? value.values : {};
  } catch {
    return {};
  }
}

export function serializeRowValues(values: RowValues): string {
  const clean: RowValues = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    clean[key] = value;
  }
  return JSON.stringify({ values: clean });
}

const rowCache = new WeakMap<PageMeta, DatabaseRow>();

const templateIdCache = new WeakMap<PageMeta, ReadonlySet<string>>();
const NO_TEMPLATES: ReadonlySet<string> = new Set();

/** Ids of a database's template pages (from its schema). Empty for anything that is not a database. */
export function templateIdsOf(meta: PageMeta | undefined): ReadonlySet<string> {
  if (!meta || meta.kind !== "database" || !meta.data || !meta.data.includes("templates")) return NO_TEMPLATES;
  let ids = templateIdCache.get(meta);
  if (!ids) {
    let list: unknown;
    try {
      list = (JSON.parse(meta.data) as { templates?: unknown }).templates;
    } catch {
      list = undefined;
    }
    ids = Array.isArray(list) ? new Set(list.filter((id): id is string => typeof id === "string")) : NO_TEMPLATES;
    templateIdCache.set(meta, ids);
  }
  return ids;
}

/**
 * Rows of a database. A row object is reused while its page meta is unchanged.
 * Template pages are left out: pass the database's template ids, or include the
 * database's own meta in `pages` so they can be read from its schema.
 */
export function rowsOf(pages: PageMeta[], databaseId: string, templates?: ReadonlySet<string>): DatabaseRow[] {
  const skip = templates ?? templateIdsOf(pages.find((page) => page.id === databaseId));
  return pages
    .filter((page) => page.parentId === databaseId && !skip.has(page.id))
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title))
    .map((meta) => {
      let row = rowCache.get(meta);
      if (!row) {
        row = { id: meta.id, meta, values: parseRowValues(meta.data) };
        rowCache.set(meta, row);
      }
      return row;
    });
}

/** Ordered property ids of a view, title first unless the view moved it. */
export function orderedPropertyIds(schema: DatabaseSchema, view: DatabaseView): string[] {
  const all = [TITLE_ID, ...schema.properties.map((p) => p.id)];
  const known = new Set(all);
  const ordered = view.order.filter((id) => known.has(id));
  for (const id of all) if (!ordered.includes(id)) ordered.push(id);
  return ordered;
}

export function visiblePropertyIds(schema: DatabaseSchema, view: DatabaseView): string[] {
  const hidden = new Set(view.hidden);
  return orderedPropertyIds(schema, view).filter((id) => id === TITLE_ID || !hidden.has(id));
}

export type CellAlign = "left" | "center" | "right";
export const CELL_ALIGNS: { id: CellAlign; name: string }[] = [
  { id: "left", name: "Left" },
  { id: "center", name: "Center" },
  { id: "right", name: "Right" },
];

/** Where a property's values sit in a table cell when the view doesn't say: numbers right, the rest left. */
export function defaultAlign(property: Property): CellAlign {
  const type = valueType(property);
  return type === "number" ? "right" : "left";
}

/** How a table view lines up a property's values. */
export function cellAlign(view: DatabaseView, property: Property): CellAlign {
  const set = view.align?.[property.id];
  return set === "left" || set === "center" || set === "right" ? set : defaultAlign(property);
}

export function propertyById(schema: DatabaseSchema, id: string): Property | undefined {
  if (id === TITLE_ID) return { id: TITLE_ID, name: schema.titleName, type: "text" };
  return schema.properties.find((p) => p.id === id);
}

export function optionById(property: Property | undefined, id: unknown): SelectOption | undefined {
  if (typeof id !== "string") return undefined;
  return property?.options?.find((option) => option.id === id);
}

/** The raw value of a property, with computed and title properties resolved. */
export function cellValue(row: DatabaseRow, property: Property): unknown {
  if (property.id === TITLE_ID) return row.meta.title;
  if (property.type === "createdTime") return row.meta.createdAt;
  if (property.type === "lastEdited") return row.meta.updatedAt;
  // Custom types (also when seen through asValueProperty) may store { value, ... }.
  if (property.customType) return customPrimitive(row.values[property.id]);
  return row.values[property.id];
}

export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "" || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return !(value as DateValue).start;
  return false;
}

export function dateStart(value: unknown): string {
  if (typeof value === "string") return value.slice(0, 10);
  if (value && typeof value === "object") return String((value as DateValue).start ?? "").slice(0, 10);
  return "";
}

/** A stored date cell (string or `{start, end}`) as a DateValue, times kept; null when empty. */
export function toDateValue(value: unknown): DateValue | null {
  if (typeof value === "string") return dateStart(value) ? { start: value } : null;
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as DateValue;
  if (!start || !dateStart(start)) return null;
  return end && dateStart(end) ? { start, end } : { start };
}

function dateSortTime(value: unknown): string {
  if (typeof value === "string") return timeOf(value);
  if (value && typeof value === "object") return timeOf(String((value as DateValue).start ?? ""));
  return "";
}

export function dateEnd(value: unknown): string {
  if (value && typeof value === "object") return String((value as DateValue).end ?? "").slice(0, 10);
  return "";
}

/** Local calendar date as YYYY-MM-DD. */
export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** The local calendar date of a stored timestamp (RFC 3339) or a date. */
export function localDateOf(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : toISODate(date);
}

export function parseISODate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatDate(value: string, display: DateDisplay = "short", now: Date = new Date()): string {
  const date = parseISODate(value);
  if (!date) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const [y, m, d] = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())];
  switch (display) {
    case "full":
      return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
    case "weekday":
      return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(y === now.getFullYear() ? {} : { year: "numeric" }) });
    case "month":
      return date.toLocaleDateString(undefined, { month: "short", year: "numeric" });
    case "year":
      return String(y);
    case "mdy":
      return `${m}/${d}/${y}`;
    case "dmy":
      return `${d}/${m}/${y}`;
    case "ymd":
      return `${y}-${m}-${d}`;
    case "relative": {
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const days = Math.round((date.getTime() - today.getTime()) / 864e5);
      if (days === 0) return "Today";
      if (days === 1) return "Tomorrow";
      if (days === -1) return "Yesterday";
      if (days > 1 && days < 7) return date.toLocaleDateString(undefined, { weekday: "long" });
      if (days < 0 && days > -7) return `${-days} days ago`;
      break;
    }
  }
  const sameYear = y === now.getFullYear();
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** The "HH:mm" time a stored date value carries ("YYYY-MM-DDTHH:mm"), or "" for a plain day. */
export function timeOf(value: string): string {
  const match = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})/.exec(value);
  return match ? `${match[1]}:${match[2]}` : "";
}

/** A stored date value for `day` at `time` ("HH:mm"); a plain day when `time` is empty. */
export function withTime(day: string, time: string): string {
  const d = day.slice(0, 10);
  return time ? `${d}T${time}` : d;
}

/**
 * Reads a typed time of day: "9", "9:30", "0930", "21:30", "9pm", "9:30 p.m.", "noon",
 * "midnight". Returns "HH:mm", or null when it isn't a time.
 */
export function parseTimeText(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\./g, "");
  if (!t) return null;
  if (t === "noon") return "12:00";
  if (t === "midnight") return "00:00";
  const match = /^(\d{1,2})(?:[:h]?(\d{2}))?\s*(am|pm|a|p)?$/.exec(t);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "a" && hour === 12) hour = 0;
    else if (meridiem === "p" && hour !== 12) hour += 12;
  } else if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** "HH:mm" as it reads: "9:30 AM" (12-hour, the default) or "09:30" (24-hour). */
export function formatTime(time: string, display: TimeDisplay = "12h"): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return "";
  if (display === "24h") return `${match[1]}:${match[2]}`;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * One end of a date value as it reads in a cell: the day, plus its time when the
 * property includes time and the value carries one.
 */
export function formatDateAt(value: string, style: DateStyle | boolean = {}): string {
  const st = typeof style === "boolean" ? { includeTime: style } : style;
  const day = formatDate(value, st.date);
  if (!day || !st.includeTime || st.show === "date") return day;
  const time = timeOf(value);
  if (!time) return day;
  // "Time only" still names the day of a value that has no time.
  if (st.show === "time") return formatTime(time, st.time);
  return `${day} ${formatTime(time, st.time)}`;
}

/** A whole date value as text: "Mar 5", "Mar 5 9:30 AM → 11:00 AM", "Mar 5 → Mar 8". */
export function formatDateValue(value: unknown, style: DateStyle | boolean = {}): string {
  const st = typeof style === "boolean" ? { includeTime: style } : style;
  const raw = (end: boolean): string => {
    if (typeof value === "string") return end ? "" : value;
    if (value && typeof value === "object") return String((end ? (value as DateValue).end : (value as DateValue).start) ?? "");
    return "";
  };
  const start = raw(false);
  const end = raw(true);
  if (!dateStart(start)) return "";
  const from = formatDateAt(start, st);
  if (!dateStart(end)) return from;
  const showsTime = st.includeTime && st.show !== "date";
  // Same day with times: "Mar 5 9:30 AM → 11:00 AM".
  if (showsTime && dateStart(end) === dateStart(start) && timeOf(end)) return `${from} → ${formatTime(timeOf(end), st.time)}`;
  const to = formatDateAt(end, st);
  // Ends that read the same ("Mar 5 → Mar 5", "2026 → 2026") show once.
  return to === from ? from : `${from} → ${to}`;
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function formatNumber(value: unknown, format: NumberFormat = "number"): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  switch (format) {
    case "commas":
      return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
    case "percent":
      return `${(value * 100).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`;
    case "dollar":
      return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
    case "euro":
      return value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
    case "pound":
      return value.toLocaleString("en-GB", { style: "currency", currency: "GBP" });
    case "yen":
      return value.toLocaleString("ja-JP", { style: "currency", currency: "JPY" });
    default:
      return String(value);
  }
}

/** Plain text of a cell, used for search, filters on text and exports. */
export function cellText(row: DatabaseRow, input: Property): string {
  if (input.type === "custom") {
    const raw = row.values[input.id];
    if (raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { text?: unknown }).text === "string") return (raw as { text: string }).text;
    if (raw && typeof raw === "object" && !("value" in raw)) return JSON.stringify(raw).slice(0, 200);
  }
  const property = asValueProperty(input);
  const value = cellValue(row, property);
  switch (property.type) {
    case "select":
    case "status":
      return optionById(property, value)?.name ?? "";
    case "multiSelect":
      return (Array.isArray(value) ? value : []).map((id) => optionById(property, id)?.name ?? "").filter(Boolean).join(", ");
    case "checkbox":
      return value ? "Yes" : "";
    case "number":
      return formatNumber(value, property.format);
    case "relation":
      return relationTitles(value).join(", ");
    case "images":
    case "files":
      return fileValues(value).map((file) => file.name).join(", ");
    case "button":
      return "";
    case "date":
      return formatDateValue(value, dateStyleOf(property));
    case "createdTime":
    case "lastEdited":
      return typeof value === "string" ? formatDateTime(value) : "";
    default:
      return typeof value === "string" ? value : value == null ? "" : String(value);
  }
}

export function filterOpsFor(input: PropertyType | Property): { op: FilterOp; name: string }[] {
  const type = typeof input === "string" ? input : valueType(input);
  switch (type) {
    case "number":
      return [
        { op: "eq", name: "=" },
        { op: "neq", name: "≠" },
        { op: "gt", name: ">" },
        { op: "lt", name: "<" },
        { op: "gte", name: "≥" },
        { op: "lte", name: "≤" },
        { op: "isEmpty", name: "Is empty" },
        { op: "isNotEmpty", name: "Is not empty" },
      ];
    case "select":
    case "status":
      return [
        { op: "is", name: "Is" },
        { op: "isNot", name: "Is not" },
        { op: "isEmpty", name: "Is empty" },
        { op: "isNotEmpty", name: "Is not empty" },
      ];
    case "multiSelect":
    case "relation":
    case "images":
    case "files":
      return [
        { op: "contains", name: "Contains" },
        { op: "notContains", name: "Does not contain" },
        { op: "isEmpty", name: "Is empty" },
        { op: "isNotEmpty", name: "Is not empty" },
      ];
    case "checkbox":
      return [{ op: "is", name: "Is" }];
    case "date":
    case "createdTime":
    case "lastEdited":
      return [
        { op: "is", name: "Is" },
        { op: "before", name: "Is before" },
        { op: "after", name: "Is after" },
        { op: "onOrBefore", name: "Is on or before" },
        { op: "onOrAfter", name: "Is on or after" },
        { op: "within", name: "Is within" },
        { op: "isEmpty", name: "Is empty" },
        { op: "isNotEmpty", name: "Is not empty" },
      ];
    default:
      return [
        { op: "contains", name: "Contains" },
        { op: "notContains", name: "Does not contain" },
        { op: "is", name: "Is" },
        { op: "isNot", name: "Is not" },
        { op: "startsWith", name: "Starts with" },
        { op: "endsWith", name: "Ends with" },
        { op: "isEmpty", name: "Is empty" },
        { op: "isNotEmpty", name: "Is not empty" },
      ];
  }
}

export function opNeedsValue(op: FilterOp): boolean {
  return op !== "isEmpty" && op !== "isNotEmpty";
}

export function defaultFilter(property: Property): FilterRule {
  const op = filterOpsFor(property)[0].op;
  return { id: uid("flt"), propertyId: property.id, op, value: valueType(property) === "checkbox" ? true : undefined };
}

/** Whether a rule is complete enough to apply; half-written rules are ignored. */
export function filterIsActive(rule: FilterRule): boolean {
  if (!opNeedsValue(rule.op)) return true;
  if (rule.value === undefined || rule.value === null || rule.value === "") return false;
  if (Array.isArray(rule.value) && !rule.value.length) return false;
  return true;
}

function dateKey(property: Property, value: unknown): string {
  if (property.type === "createdTime" || property.type === "lastEdited") return typeof value === "string" ? localDateOf(value) : "";
  return dateStart(value);
}

export function matchesFilter(row: DatabaseRow, input: Property, rule: FilterRule, now = new Date()): boolean {
  if (!filterIsActive(rule)) return true;
  const property = asValueProperty(input);
  const value = cellValue(row, property);
  if (rule.op === "isEmpty") return property.type === "checkbox" ? !value : isEmptyValue(property.type === "date" ? dateStart(value) : value);
  if (rule.op === "isNotEmpty") return property.type === "checkbox" ? !!value : !isEmptyValue(property.type === "date" ? dateStart(value) : value);
  switch (property.type) {
    case "number": {
      if (typeof value !== "number") return false;
      const target = Number(rule.value);
      if (!Number.isFinite(target)) return true;
      switch (rule.op) {
        case "eq": return value === target;
        case "neq": return value !== target;
        case "gt": return value > target;
        case "lt": return value < target;
        case "gte": return value >= target;
        case "lte": return value <= target;
        default: return true;
      }
    }
    case "select":
    case "status": {
      // A list value means "is any of" / "is none of".
      const targets = Array.isArray(rule.value) ? rule.value : [rule.value];
      const hit = targets.includes(value);
      return rule.op === "isNot" ? !hit : hit;
    }
    case "multiSelect": {
      const list = Array.isArray(value) ? value : [];
      const targets = Array.isArray(rule.value) ? rule.value : [rule.value];
      const hit = targets.some((target) => list.includes(target));
      return rule.op === "notContains" ? !hit : hit;
    }
    case "checkbox":
      return !!value === !!rule.value;
    case "relation": {
      // Targets are linked page ids (from the page picker) or text matched against linked titles.
      const ids = relationIds(value);
      const titles = relationTitles(ids).map((title) => title.toLowerCase());
      const targets = (Array.isArray(rule.value) ? rule.value : [rule.value]).map((target) => String(target ?? "")).filter(Boolean);
      const hit = targets.some((target) => ids.includes(target) || titles.some((title) => title.includes(target.toLowerCase())));
      return rule.op === "notContains" ? !hit : hit;
    }
    case "images":
    case "files": {
      // Contains: a file whose name has the text.
      const target = String(rule.value ?? "").trim().toLowerCase();
      const hit = fileValues(value).some((file) => file.name.toLowerCase().includes(target));
      return rule.op === "notContains" ? !hit : hit;
    }
    case "date":
    case "createdTime":
    case "lastEdited": {
      const key = dateKey(property, value);
      if (!key) return false;
      if (rule.op === "within") {
        const range = dateRangeOf(rule.value, now);
        return range ? key >= range[0] && key <= range[1] : true;
      }
      const target = resolveFilterDate(rule.value, now);
      switch (rule.op) {
        case "is": return key === target;
        case "before": return key < target;
        case "after": return key > target;
        case "onOrBefore": return key <= target;
        case "onOrAfter": return key >= target;
        default: return true;
      }
    }
    default: {
      const text = cellText(row, property).toLowerCase();
      const target = String(rule.value ?? "").toLowerCase();
      switch (rule.op) {
        case "contains": return text.includes(target);
        case "notContains": return !text.includes(target);
        case "is": return text === target;
        case "isNot": return text !== target;
        case "startsWith": return text.startsWith(target);
        case "endsWith": return text.endsWith(target);
        default: return true;
      }
    }
  }
}

function compareValues(a: DatabaseRow, b: DatabaseRow, input: Property): number {
  const property = asValueProperty(input);
  const av = cellValue(a, property);
  const bv = cellValue(b, property);
  const aEmpty = property.type === "checkbox" ? false : isEmptyValue(property.type === "date" ? dateStart(av) : av);
  const bEmpty = property.type === "checkbox" ? false : isEmptyValue(property.type === "date" ? dateStart(bv) : bv);
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  switch (property.type) {
    case "number":
      return (av as number) - (bv as number);
    case "checkbox":
      return Number(!!av) - Number(!!bv);
    case "select":
    case "status": {
      // Options sort in their defined order, the way they read in the menu.
      const options = property.options ?? [];
      return options.findIndex((o) => o.id === av) - options.findIndex((o) => o.id === bv);
    }
    case "date":
      // Day first, then the time of day (a plain day sorts before timed values on it).
      return dateStart(av).localeCompare(dateStart(bv)) || (property.includeTime ? dateSortTime(av).localeCompare(dateSortTime(bv)) : 0);
    case "createdTime":
    case "lastEdited":
      return String(av).localeCompare(String(bv));
    default:
      return cellText(a, property).localeCompare(cellText(b, property), undefined, { numeric: true, sensitivity: "base" });
  }
}

/** Whether a row passes an advanced filter group (empty groups pass). */
export function matchesGroup(row: DatabaseRow, schema: DatabaseSchema, group: FilterGroup, depth = 0): boolean {
  const results: boolean[] = [];
  for (const node of group.items) {
    if (isFilterGroup(node)) {
      if (depth > 4 || !countRules(node)) continue;
      results.push(matchesGroup(row, schema, node, depth + 1));
      continue;
    }
    const property = propertyById(schema, node.propertyId);
    if (!property || !filterIsActive(node)) continue;
    results.push(matchesFilter(row, property, node));
  }
  if (!results.length) return true;
  return group.mode === "or" ? results.some(Boolean) : results.every(Boolean);
}

/** Active rules in a filter tree. */
export function countRules(group: FilterGroup | undefined): number {
  if (!group) return 0;
  let n = 0;
  for (const node of group.items) n += isFilterGroup(node) ? countRules(node) : filterIsActive(node) ? 1 : 0;
  return n;
}

export function emptyFilterGroup(mode: "and" | "or" = "and"): FilterGroup {
  return { id: uid("grp"), mode, items: [] };
}

/** Sorts rows by a list of rules; empties stay last, the given order breaks ties. */
export function sortRows(rows: DatabaseRow[], schema: DatabaseSchema, rules: SortRule[]): DatabaseRow[] {
  const sorts = rules
    .map((sort) => ({ sort, property: propertyById(schema, sort.propertyId) }))
    .filter((item): item is { sort: SortRule; property: Property } => !!item.property)
    .map((item) => ({ ...item, property: asValueProperty(item.property) }));
  if (!sorts.length) return rows;
  const index = new Map(rows.map((row, i) => [row.id, i]));
  const blank = (property: Property, value: unknown) => property.type !== "checkbox" && isEmptyValue(property.type === "date" ? dateStart(value) : value);
  return [...rows].sort((a, b) => {
    for (const { sort, property } of sorts) {
      const result = compareValues(a, b, property);
      if (result !== 0) {
        // Empty values stay last in both directions.
        const emptyInvolved = blank(property, cellValue(a, property)) || blank(property, cellValue(b, property));
        return sort.direction === "desc" && !emptyInvolved ? -result : result;
      }
    }
    return (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0);
  });
}

/** Applies a view's filters (simple and advanced), search and sorts; the row order is the fallback. */
export function applyView(rows: DatabaseRow[], schema: DatabaseSchema, view: DatabaseView, search = ""): DatabaseRow[] {
  const rules = view.filters
    .map((rule) => ({ rule, property: propertyById(schema, rule.propertyId) }))
    .filter((item): item is { rule: FilterRule; property: Property } => !!item.property && filterIsActive(item.rule));
  const advanced = countRules(view.advanced) ? view.advanced : undefined;
  const needle = search.trim().toLowerCase();
  const searchable = [propertyById(schema, TITLE_ID)!, ...schema.properties];
  const out = rows.filter((row) => {
    if (rules.length) {
      const results = rules.map(({ rule, property }) => matchesFilter(row, property, rule));
      const ok = view.filterMode === "or" ? results.some(Boolean) : results.every(Boolean);
      if (!ok) return false;
    }
    if (advanced && !matchesGroup(row, schema, advanced)) return false;
    if (needle) return searchable.some((property) => cellText(row, property).toLowerCase().includes(needle));
    return true;
  });
  return sortRows(out, schema, view.sorts);
}

export interface BoardGroup {
  id: string;
  name: string;
  color: OptionColor;
  option?: SelectOption;
  rows: DatabaseRow[];
}

export const NO_GROUP = "__none";

/** Types that board columns can be built from (values that can be set by dragging). */
export const BOARD_GROUP_TYPES: PropertyType[] = ["select", "multiSelect", "status", "checkbox", "relation"];

/** Whether a property can group rows (tables, lists and galleries group by anything but long text). */
export function canGroupBy(property: Property | undefined): boolean {
  return !!property && property.id !== TITLE_ID && property.type !== "button" && !isFileType(property.type);
}

const MONTH_FORMAT: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };

/**
 * Splits rows into groups by a property. Option properties keep their option
 * order with "No X" first; checkboxes split checked/unchecked; dates group by
 * month (newest first); anything else groups by its text value.
 */
export function groupRows(rows: DatabaseRow[], input: Property | undefined): BoardGroup[] {
  if (!input) return [{ id: NO_GROUP, name: "All", color: "default", rows }];
  const property = asValueProperty(input);
  if (property.type === "checkbox") {
    return [
      { id: "true", name: "Checked", color: "green", rows: rows.filter((row) => !!cellValue(row, property)) },
      { id: "false", name: "Unchecked", color: "default", rows: rows.filter((row) => !cellValue(row, property)) },
    ];
  }
  if (property.type === "relation") {
    // One group per linked page, in order of first appearance; a row with several links shows in each.
    const none: BoardGroup = { id: NO_GROUP, name: `No ${property.name || "value"}`, color: "default", rows: [] };
    const groups = new Map<string, BoardGroup>();
    for (const row of rows) {
      const ids = relationIds(row.values[property.id]);
      if (!ids.length) none.rows.push(row);
      for (const id of ids) {
        let group = groups.get(id);
        if (!group) {
          group = { id, name: relatedPageLookup(id)?.title.trim() || "Untitled", color: "default", rows: [] };
          groups.set(id, group);
        }
        group.rows.push(row);
      }
    }
    return [none, ...[...groups.values()].sort((a, b) => a.name.localeCompare(b.name))];
  }
  if (hasOptions(property.type)) {
    const options = property.options ?? [];
    const known = new Set(options.map((o) => o.id));
    const none: BoardGroup = {
      id: NO_GROUP,
      name: `No ${property.name || "value"}`,
      color: "default",
      rows: rows.filter((row) => {
        const value = row.values[property.id];
        if (property.type === "multiSelect") return !Array.isArray(value) || !value.some((id) => known.has(id));
        return typeof value !== "string" || !known.has(value);
      }),
    };
    const groups = options.map((option) => ({
      id: option.id,
      name: option.name,
      color: option.color,
      option,
      rows: rows.filter((row) => {
        const value = row.values[property.id];
        return property.type === "multiSelect" ? Array.isArray(value) && value.includes(option.id) : value === option.id;
      }),
    }));
    return [none, ...groups];
  }
  const buckets = new Map<string, { name: string; rows: DatabaseRow[] }>();
  const none: BoardGroup = { id: NO_GROUP, name: `No ${property.name || "value"}`, color: "default", rows: [] };
  const dated = property.type === "date" || property.type === "createdTime" || property.type === "lastEdited";
  for (const row of rows) {
    const value = cellValue(row, property);
    let key = "";
    let name = "";
    if (dated) {
      const day = property.type === "date" ? dateStart(value) : typeof value === "string" ? localDateOf(value) : "";
      if (day) {
        key = day.slice(0, 7);
        name = parseISODate(`${key}-01`)?.toLocaleDateString(undefined, MONTH_FORMAT) ?? key;
      }
    } else if (property.type === "number") {
      if (typeof value === "number" && Number.isFinite(value)) {
        key = String(value);
        name = formatNumber(value, property.format);
      }
    } else {
      name = cellText(row, property).trim();
      key = name.toLowerCase();
    }
    if (!key) {
      none.rows.push(row);
      continue;
    }
    const bucket = buckets.get(key) ?? { name, rows: [] };
    bucket.rows.push(row);
    buckets.set(key, bucket);
  }
  const keys = [...buckets.keys()].sort((x, y) =>
    dated ? y.localeCompare(x) : property.type === "number" ? Number(x) - Number(y) : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }),
  );
  const groups: BoardGroup[] = keys.map((key) => ({ id: `v:${key}`, name: buckets.get(key)!.name, color: "default", rows: buckets.get(key)!.rows }));
  return [...groups, none];
}

/**
 * The filter rules a new row must pass to show in a view: the simple filters
 * (when they are ANDed, or there is only one) and the advanced tree's AND
 * branches. An OR with more than one live branch has no single answer, so it
 * seeds nothing.
 */
function seedRules(schema: DatabaseSchema, view: DatabaseView): FilterRule[] {
  const live = (rule: FilterRule) => !!propertyById(schema, rule.propertyId) && filterIsActive(rule);
  const out: FilterRule[] = [];
  const simple = view.filters.filter(live);
  if (simple.length === 1 || view.filterMode !== "or") out.push(...simple);
  const walk = (group: FilterGroup, depth: number) => {
    if (depth > 4) return;
    const items = group.items.filter((node) => (isFilterGroup(node) ? countRules(node) > 0 : live(node)));
    if (group.mode === "or" && items.length > 1) return;
    for (const node of items) {
      if (isFilterGroup(node)) walk(node, depth + 1);
      else out.push(node);
    }
  };
  if (view.advanced) walk(view.advanced, 0);
  return out;
}

/** An option id from a filter target: the id itself, or an option's name. */
function seedOptionId(property: Property, target: unknown): string | undefined {
  const options = property.options ?? [];
  if (typeof target !== "string" || !target) return undefined;
  if (options.some((option) => option.id === target)) return target;
  const name = target.trim().toLowerCase();
  return options.find((option) => option.name.trim().toLowerCase() === name)?.id;
}

function shiftISODay(day: string, days: number): string {
  const date = parseISODate(day);
  return date ? toISODate(shiftDays(date, days)) : "";
}

/** A value that passes one rule, or undefined when the rule doesn't pin one down. */
function seedForRule(property: Property, rule: FilterRule, now: Date): unknown {
  const targets = Array.isArray(rule.value) ? rule.value : [rule.value];
  switch (property.type) {
    case "select":
    case "status":
      if (rule.op !== "is") return undefined;
      return targets.map((target) => seedOptionId(property, target)).find(Boolean);
    case "multiSelect": {
      if (rule.op !== "contains") return undefined;
      const id = targets.map((target) => seedOptionId(property, target)).find(Boolean);
      return id ? [id] : undefined;
    }
    case "relation": {
      if (rule.op !== "contains") return undefined;
      // Only page ids (picked in the filter) can be linked; text filters seed nothing.
      const id = targets.map((target) => String(target ?? "")).find((target) => !!target && relatedPageLookup(target));
      return id ? [id] : undefined;
    }
    case "checkbox":
      if (rule.op === "is") return !!rule.value;
      return rule.op === "isNotEmpty" ? true : undefined;
    case "number": {
      const n = Number(rule.value);
      if (rule.value === "" || !Number.isFinite(n)) return undefined;
      if (rule.op === "eq" || rule.op === "gte" || rule.op === "lte") return n;
      if (rule.op === "gt") return n + 1;
      if (rule.op === "lt") return n - 1;
      return undefined;
    }
    case "date": {
      if (rule.op === "within") {
        const range = dateRangeOf(rule.value, now);
        if (!range) return undefined;
        const today = toISODate(now);
        return { start: today >= range[0] && today <= range[1] ? today : range[0] };
      }
      const day = resolveFilterDate(rule.value, now);
      if (!parseISODate(day)) return undefined;
      const start =
        rule.op === "is" || rule.op === "onOrAfter" || rule.op === "onOrBefore" ? day
        : rule.op === "after" ? shiftISODay(day, 1)
        : rule.op === "before" ? shiftISODay(day, -1)
        : "";
      return start ? { start } : undefined;
    }
    case "text":
    case "url":
    case "email":
    case "phone":
      return rule.op === "is" || rule.op === "contains" || rule.op === "startsWith" || rule.op === "endsWith" ? String(rule.value) : undefined;
    default:
      // Computed and plugin types: nothing a new row can be given.
      return undefined;
  }
}

/**
 * What a new row should start with so it lands inside a view: values (and a
 * title) inferred from its filters. Every rule on a property is checked against
 * the inferred value, so "Estimate > 3 and < 4" or "Status is A and is not A"
 * seed nothing rather than something the view would hide.
 */
export function seedForView(schema: DatabaseSchema, view: DatabaseView, now = new Date()): { values: RowValues; title: string } {
  const byProperty = new Map<string, FilterRule[]>();
  for (const rule of seedRules(schema, view)) byProperty.set(rule.propertyId, [...(byProperty.get(rule.propertyId) ?? []), rule]);
  const values: RowValues = {};
  let title = "";
  for (const [id, rules] of byProperty) {
    const property = propertyById(schema, id);
    if (!property || (id !== TITLE_ID && isComputed(property.type))) continue;
    // Option rules are checked by id, also when one was saved with an option's name.
    const checks = hasOptions(property.type)
      ? rules.map((rule) => ({ ...rule, value: Array.isArray(rule.value) ? rule.value.map((target) => seedOptionId(property, target) ?? target) : seedOptionId(property, rule.value) ?? rule.value }))
      : rules;
    const passes = (value: unknown) => {
      const row: DatabaseRow = { id: "", meta: { title: id === TITLE_ID ? String(value) : "" } as PageMeta, values: { [id]: value } };
      return checks.every((rule) => matchesFilter(row, property, rule, now));
    };
    const candidates = rules.map((rule) => seedForRule(property, rule, now)).filter((value) => value !== undefined);
    if (!candidates.length) continue;
    // Several "contains" rules on one multi-select all hold at once.
    const merged = property.type === "multiSelect" || property.type === "relation" ? [[...new Set(candidates.flat() as string[])], ...candidates] : candidates;
    const value = merged.find(passes);
    if (value === undefined) continue;
    if (id === TITLE_ID) title = String(value);
    else values[id] = value;
  }
  return { values, title };
}

/** Values a new row should start with so it lands inside the current view. */
export function seedValuesForView(schema: DatabaseSchema, view: DatabaseView, now = new Date()): RowValues {
  return seedForView(schema, view, now).values;
}

/** Converts a stored value when a property changes type, keeping what it can. */
export function convertValue(value: unknown, from: Property, to: Property): unknown {
  if (value === undefined || value === null) return undefined;
  const fromOptions = from.options ?? [];
  const optionNames = (ids: unknown): string[] =>
    (Array.isArray(ids) ? ids : [ids]).map((id) => fromOptions.find((o) => o.id === id)?.name ?? "").filter(Boolean);
  let text = "";
  if (hasOptions(from.type)) text = optionNames(value).join(", ");
  else if (from.type === "date") text = dateStart(value);
  else if (from.type === "checkbox") text = value ? "Yes" : "";
  else if (from.type === "relation") text = relationTitles(value).join(", ");
  else if (isFileType(from.type)) text = fileValues(value).map((file) => file.name).join(", ");
  else if (Array.isArray(value)) text = value.map(String).join(", ");
  else if (typeof value === "object") text = dateStart(value);
  else text = String(value);
  switch (to.type) {
    case "relation":
      // Links only survive between relations (to the same database).
      return from.type === "relation" && from.relation?.databaseId === to.relation?.databaseId ? value : undefined;
    case "rollup":
    case "button":
    case "formula":
      return undefined;
    case "images":
    case "files": {
      // Uploads only move between upload types; images keep just the images.
      if (!isFileType(from.type)) return undefined;
      const files = fileValues(value).filter((file) => to.type === "files" || isImageFile(file.name) || isImageFile(file.url));
      return files.length ? files : undefined;
    }
    case "number": {
      const cleaned = String(text).replace(/[^0-9.eE+-]/g, "");
      const n = Number(cleaned);
      return /\d/.test(cleaned) && Number.isFinite(n) ? n : undefined;
    }
    case "checkbox":
      return from.type === "checkbox" ? value : ["yes", "true", "1", "x", "done"].includes(text.trim().toLowerCase());
    case "date":
      return from.type === "date" ? value : /^\d{4}-\d{2}-\d{2}/.test(text) ? { start: text.slice(0, 10) } : undefined;
    case "select":
    case "status":
    case "multiSelect": {
      const names = hasOptions(from.type) ? optionNames(value) : text.split(",").map((s) => s.trim()).filter(Boolean);
      const ids = names.map((name) => to.options?.find((o) => o.name.toLowerCase() === name.toLowerCase())?.id).filter((id): id is string => !!id);
      return to.type === "multiSelect" ? ids : ids[0];
    }
    case "createdTime":
    case "lastEdited":
      return undefined;
    default:
      return text || undefined;
  }
}

/** Option lists for a property after a type change: names carry over. */
export function optionsForTypeChange(from: Property, to: PropertyType, rows: DatabaseRow[]): SelectOption[] | undefined {
  if (!hasOptions(to)) return undefined;
  if (hasOptions(from.type)) {
    const carried = (from.options ?? []).map((o) => ({ ...o }));
    if (to === "status") {
      if (!carried.length) return defaultStatusOptions();
      return carried.map((o, i) => ({ ...o, group: o.group ?? (i === carried.length - 1 ? "complete" : i === 0 ? "todo" : "inProgress") }));
    }
    return carried.map(({ group: _group, ...o }) => o);
  }
  if (to === "status") return defaultStatusOptions();
  // Text becomes options: one per distinct comma-separated value.
  const names = new Set<string>();
  for (const row of rows) {
    const value = row.values[from.id];
    const text = from.type === "date" ? dateStart(value) : from.type === "checkbox" ? "" : value == null ? "" : String(value);
    for (const part of text.split(",")) if (part.trim()) names.add(part.trim());
  }
  return [...names].slice(0, 100).map((name, i) => ({ id: uid("opt"), name, color: OPTION_COLORS[(i + 1) % OPTION_COLORS.length] }));
}

export function nextOptionColor(options: SelectOption[]): OptionColor {
  const used = new Set(options.map((o) => o.color));
  return OPTION_COLORS.slice(1).find((c) => !used.has(c)) ?? OPTION_COLORS[(options.length % (OPTION_COLORS.length - 1)) + 1];
}

/** Unique property name: "Text", "Text 2", ... */
export function uniquePropertyName(schema: DatabaseSchema, base: string): string {
  const names = new Set([schema.titleName, ...schema.properties.map((p) => p.name)].map((n) => n.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let i = 2; i < 1000; i += 1) if (!names.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
  return `${base} ${Date.now()}`;
}

export function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function calcsFor(input: PropertyType | Property): { kind: CalcKind; name: string; short: string }[] {
  const type = typeof input === "string" ? input : valueType(input);
  const base: { kind: CalcKind; name: string; short: string }[] = [
    { kind: "none", name: "None", short: "" },
    { kind: "countAll", name: "Count all", short: "Count" },
  ];
  if (type === "checkbox") {
    return [
      ...base,
      { kind: "checked", name: "Checked", short: "Checked" },
      { kind: "unchecked", name: "Unchecked", short: "Unchecked" },
      { kind: "percentChecked", name: "Percent checked", short: "Checked" },
    ];
  }
  const counts: { kind: CalcKind; name: string; short: string }[] = [
    { kind: "countValues", name: "Count values", short: "Values" },
    { kind: "countUnique", name: "Count unique values", short: "Unique" },
    { kind: "countEmpty", name: "Count empty", short: "Empty" },
    { kind: "countNotEmpty", name: "Count not empty", short: "Not empty" },
    { kind: "percentEmpty", name: "Percent empty", short: "Empty" },
    { kind: "percentNotEmpty", name: "Percent not empty", short: "Not empty" },
  ];
  if (type === "number") {
    return [
      ...base,
      ...counts,
      { kind: "sum", name: "Sum", short: "Sum" },
      { kind: "average", name: "Average", short: "Average" },
      { kind: "median", name: "Median", short: "Median" },
      { kind: "min", name: "Min", short: "Min" },
      { kind: "max", name: "Max", short: "Max" },
      { kind: "range", name: "Range", short: "Range" },
    ];
  }
  if (type === "date" || type === "createdTime" || type === "lastEdited") {
    return [...base, ...counts, { kind: "earliest", name: "Earliest date", short: "Earliest" }, { kind: "latest", name: "Latest date", short: "Latest" }];
  }
  return [...base, ...counts];
}

/** A column summary for the table footer; "" when the kind does not apply. */
export function computeCalc(rows: DatabaseRow[], input: Property, kind: CalcKind): string {
  if (kind === "none") return "";
  const property = asValueProperty(input);
  const values = rows.map((row) => cellValue(row, property));
  const empty = (value: unknown) => (property.type === "date" ? !dateStart(value) : property.type === "checkbox" ? !value : isEmptyValue(value));
  const total = rows.length;
  const pct = (n: number) => (total ? `${Math.round((n / total) * 1000) / 10}%` : "0%");
  const filled = values.filter((v) => !empty(v));
  switch (kind) {
    case "countAll":
      return String(total);
    case "countValues":
      return String(property.type === "multiSelect" || property.type === "relation" ? filled.reduce<number>((n, v) => n + (v as unknown[]).length, 0) : filled.length);
    case "countUnique": {
      const keys = new Set<string>();
      for (const v of filled) {
        // Uploads count by file.
        if (Array.isArray(v)) v.forEach((item) => keys.add(item && typeof item === "object" ? String((item as FileValue).url ?? JSON.stringify(item)) : String(item)));
        else keys.add(property.type === "date" ? dateStart(v) : typeof v === "object" ? JSON.stringify(v) : String(v).trim().toLowerCase());
      }
      return String(keys.size);
    }
    case "countEmpty":
      return String(total - filled.length);
    case "countNotEmpty":
      return String(filled.length);
    case "percentEmpty":
      return pct(total - filled.length);
    case "percentNotEmpty":
      return pct(filled.length);
    case "checked":
      return String(values.filter(Boolean).length);
    case "unchecked":
      return String(values.filter((v) => !v).length);
    case "percentChecked":
      return pct(values.filter(Boolean).length);
    case "earliest":
    case "latest": {
      const keys = values
        .map((v) => (property.type === "date" ? dateStart(v) : typeof v === "string" ? localDateOf(v) : ""))
        .filter(Boolean)
        .sort();
      if (!keys.length) return "";
      return formatDate(kind === "earliest" ? keys[0] : keys[keys.length - 1]);
    }
    default: {
      const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
      if (!nums.length) return "";
      const sum = nums.reduce((a, b) => a + b, 0);
      let result = 0;
      if (kind === "sum") result = sum;
      else if (kind === "average") result = sum / nums.length;
      else if (kind === "median") result = nums.length % 2 ? nums[(nums.length - 1) / 2] : (nums[nums.length / 2 - 1] + nums[nums.length / 2]) / 2;
      else if (kind === "min") result = nums[0];
      else if (kind === "max") result = nums[nums.length - 1];
      else if (kind === "range") result = nums[nums.length - 1] - nums[0];
      const rounded = Math.round(result * 100) / 100;
      return formatNumber(rounded, property.format ?? "number");
    }
  }
}
