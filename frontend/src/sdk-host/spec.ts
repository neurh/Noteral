/**
 * The Noteral App API: every operation the app exposes to plugins and to the assistant.
 *
 * This file is pure data and is the single source of truth for
 *  - the plugin runtime (permission checks + validation, see ./host.ts),
 *  - the assistant's tools (see ../ai/tools.ts),
 *  - the SDK's typed client and the developer docs (scripts/build-sdk-docs.mjs).
 *
 * Adding a capability: add a spec here, implement it in ./handlers.ts (a unit test fails
 * until both exist), then run `npm run sdk:build` from the repo root.
 */
import { EMPTY, s, type JsonSchema, type ObjectSchema } from "./schema";

/** Permission ids. Keep in sync with internal/plugins/plugins.go (allowedPermissions). */
export type Permission =
  | "editor.read"
  | "editor.write"
  | "pages.read"
  | "pages.write"
  | "databases.read"
  | "databases.write"
  | "navigation"
  | "search.read"
  | "ui.status"
  | "ui.rail"
  | "ui.topbar"
  | "ui.panes"
  | "ui.notify"
  | "ui.panel"
  | "ui.modal"
  | "ui.overlay"
  | "ui.styles"
  | "settings.read"
  | "settings.write"
  | "assets.read"
  | "assets.write"
  | "workspaces.read"
  | "workspaces.write"
  | "layout"
  | "appearance"
  | "preferences"
  | "commands.execute"
  | "clipboard"
  | "network"
  | "network.local"
  | "blocks"
  | "nodes"
  | "home"
  | "menus"
  | "canvas";

/**
 * How far a method reaches. The assistant's modes are built from tiers:
 * Ask = read, Edit = read + content, Creator = everything.
 */
export type Tier = "read" | "content" | "app";

export type Caller = "plugin" | "assistant";

export interface MethodSpec {
  name: string;
  /** One line, imperative, shown in docs, the store and as the assistant tool description. */
  summary: string;
  /** Longer notes for docs and the assistant (behaviour, limits, gotchas). */
  details?: string;
  /** `null` = always allowed. */
  permission: Permission | null;
  tier: Tier;
  params: ObjectSchema;
  /** TypeScript type of the result (types live in sdk/src/types.ts). */
  returns: string;
  /** Who may call it. Defaults to both. */
  callers?: Caller[];
  /** The assistant must ask the user before running it (destructive or wide-reaching). */
  confirm?: boolean;
  /** A short TypeScript example for the docs. */
  example?: string;
}

export interface EventSpec {
  name: string;
  summary: string;
  permission: Permission | null;
  payload: string;
}

/**
 * Where a plugin is listed in Plugins (manifest "categories", up to 3). Keep in
 * sync with `Categories` in internal/plugins/meta.go and registry/validate.mjs.
 */
export const PLUGIN_CATEGORIES = [
  "appearance",
  "templates",
  "editor",
  "views",
  "databases",
  "home",
  "panels",
  "navigation",
  "productivity",
  "ai",
  "integrations",
  "import-export",
  "developer",
] as const;

export interface PermissionSpec {
  id: Permission;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
}

export const PERMISSIONS: PermissionSpec[] = [
  { id: "editor.read", title: "Read the open page", description: "Read the text, blocks and selection of the page you are editing.", risk: "low" },
  { id: "editor.write", title: "Edit the open page", description: "Insert, change and remove blocks in the page you are editing.", risk: "medium" },
  { id: "pages.read", title: "Read pages", description: "List pages and read the content of any page in the workspace.", risk: "medium" },
  { id: "pages.write", title: "Change pages", description: "Create, rename, move, rewrite and trash pages.", risk: "high" },
  { id: "databases.read", title: "Read databases", description: "Read database schemas and rows.", risk: "medium" },
  { id: "databases.write", title: "Change databases", description: "Create databases, add properties and add or edit rows.", risk: "high" },
  { id: "navigation", title: "Navigate", description: "Open pages and web addresses, go back and forward, open Home.", risk: "low" },
  { id: "search.read", title: "Search", description: "Run full-text searches across the workspace.", risk: "medium" },
  { id: "ui.status", title: "Status bar", description: "Show text and widgets in the status bar.", risk: "low" },
  { id: "ui.rail", title: "Rail buttons", description: "Add buttons to the left rail, and move or hide its buttons.", risk: "low" },
  { id: "ui.topbar", title: "Top bar", description: "Add buttons to the top bar, and move, hide or restyle its items.", risk: "low" },
  { id: "ui.panes", title: "Pane header buttons", description: "Add buttons to pane headers and the tab strip.", risk: "low" },
  { id: "ui.notify", title: "Notifications", description: "Show toast notifications.", risk: "low" },
  { id: "ui.panel", title: "Sidebar tabs", description: "Add tabs to the right sidebar.", risk: "low" },
  { id: "ui.modal", title: "Dialogs", description: "Ask you to confirm, type an answer or pick from a list.", risk: "low" },
  { id: "ui.overlay", title: "Floating overlays", description: "Float its own views above the app (timers, HUDs, sticky notes, effects). They can cover what's underneath.", risk: "medium" },
  { id: "ui.styles", title: "Plugin styles", description: "Add CSS to the app (for the plugin's own look).", risk: "medium" },
  { id: "settings.read", title: "Read its settings", description: "Read the plugin's own saved settings.", risk: "low" },
  { id: "settings.write", title: "Save its settings", description: "Save the plugin's own settings.", risk: "low" },
  { id: "assets.read", title: "Read files", description: "Read images and files attached to pages.", risk: "low" },
  { id: "assets.write", title: "Import files", description: "Ask you to pick an image or file and import it.", risk: "low" },
  { id: "workspaces.read", title: "See workspaces", description: "List workspaces and see which one is open.", risk: "low" },
  { id: "workspaces.write", title: "Manage workspaces", description: "Create, rename and switch workspaces.", risk: "high" },
  { id: "layout", title: "Layout", description: "Split panes, arrange sidebar tab groups, show or hide sidebars and resize panels.", risk: "low" },
  { id: "appearance", title: "Appearance", description: "Change colors, fonts and component styles across the app.", risk: "medium" },
  { id: "preferences", title: "Preferences", description: "Read and change app preferences such as theme and font size.", risk: "medium" },
  { id: "commands.execute", title: "Run commands", description: "Run any command from the command palette.", risk: "high" },
  { id: "clipboard", title: "Clipboard", description: "Read and write the clipboard.", risk: "medium" },
  { id: "network", title: "Internet access", description: "Make web requests, search the web and fetch pages.", risk: "high" },
  { id: "network.local", title: "Local network access", description: "Everything Internet access allows, plus servers on this computer and your local network (for example a local AI model).", risk: "high" },
  { id: "blocks", title: "Custom blocks", description: "Add new kinds of blocks to the editor (rendered in a sandbox).", risk: "low" },
  { id: "nodes", title: "Custom page types", description: "Add new kinds of items to the page tree (rendered in a sandbox).", risk: "low" },
  { id: "home", title: "Home", description: "Create, change and remove Home views and widgets.", risk: "medium" },
  { id: "menus", title: "Menu items", description: "Add items to page, tree, block, tab and status bar menus.", risk: "low" },
  { id: "canvas", title: "Canvas cards", description: "Add new kinds of cards to canvases and change open canvases (rendered in a sandbox).", risk: "low" },
];

const pageId = s.str("Page id. Defaults to the page open in the focused pane.");
const markdown = s.str("Markdown. Headings, lists, checklists (- [ ]), quotes, code fences, tables and images are supported.", { maxLength: 200_000 });
/** Find-and-replace edits (pages.edit, source.edit, plugins.edit). */
const textEdits = s.arr(
  "Edits, applied in order.",
  s.obj(
    {
      find: s.str("Exact text to replace (include enough context to be unique).", { minLength: 1, maxLength: 100_000 }),
      replace: s.str("Replacement text (\"\" deletes).", { maxLength: 200_000 }),
      all: s.bool("Replace every occurrence.", { default: false }),
    },
    ["find", "replace"],
  ),
  50,
);
const blockIds = s.arr("Block ids, from editor.getBlocks.", s.str("Block id"), 500);
const pageKind = s.str("Item kind.", { enum: ["page", "folder"] });
const propertyRef = s.str("Property name or id (\"title\" or the title column's name for the title).", { maxLength: 100 });
const PROPERTY_TYPES = ["text", "number", "select", "multiSelect", "status", "date", "checkbox", "url", "email", "phone", "createdTime", "lastEdited", "formula", "custom"];
/** Plugin-defined property types (type "custom"). */
const customFields = {
  customType: s.str("For type custom: a registered property type id (databases.listPropertyTypes), e.g. \"rating\".", { maxLength: 64 }),
  config: s.json("For type custom: per-property options the type defines (its config fields), merged into the current ones; null for a key removes it."),
};
const VIEW_TYPES = ["table", "board", "gallery", "list", "calendar", "chart", "graph", "custom"];
const FILTER_OPS = ["contains", "notContains", "is", "isNot", "startsWith", "endsWith", "isEmpty", "isNotEmpty", "eq", "neq", "gt", "lt", "gte", "lte", "before", "after", "onOrBefore", "onOrAfter", "within"];
const NUMBER_FORMATS = ["number", "commas", "percent", "dollar", "euro", "pound", "yen"];
/** Formula settings shared by create / addProperty / updateProperty. */
const formulaFields = {
  formula: s.str("Formula source (type formula), e.g. {Price} * {Qty}, if({Done}, style(\"Done\", \"green\"), fromNow({Due})) or formatNumber({Ratio}, \"percent\"). May span lines with // comments. Validated; see databases.formulaFunctions.", { maxLength: 4000 }),
  format: s.str("Number format (number and formula properties).", { enum: NUMBER_FORMATS }),
  dateFormat: s.str("How date results of a formula show.", { enum: ["relative", "short", "long", "iso"] }),
  display: s.obj(
    {
      style: s.str("number = plain text (clears the display); bar / ring = progress toward max; rating = stars; heat = tinted by size.", { enum: ["number", "bar", "ring", "rating", "heat"] }),
      color: s.str("Fill colour; default = the app accent.", { enum: ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] }),
      max: s.num("The value that counts as full (bar/ring/heat; default 100, or 1 for percent format). For rating: the number of stars, 1–10 (default 5).", { minimum: 0 }),
      showNumber: s.bool("Bar / ring: also show the number (default true)."),
    },
    [],
    "How a number (or number-formula) property shows its value. Merged over the current display on updateProperty.",
  ),
};
const CALCS = ["none", "countAll", "countValues", "countUnique", "countEmpty", "countNotEmpty", "percentEmpty", "percentNotEmpty", "checked", "unchecked", "percentChecked", "sum", "average", "median", "min", "max", "range", "earliest", "latest"];
const filterRules = s.arr(
  "Filter rules (replaces the view's filters). Select/status values are option names (a list = any of); dates are ISO or @today/@yesterday/@tomorrow/@weekAgo/@weekAhead/@monthAgo/@monthAhead/@yearAgo; op within takes pastWeek|pastMonth|pastYear|nextWeek|nextMonth|nextYear|thisWeek|thisMonth|thisYear. Formulas filter as their result type.",
  s.obj({ property: propertyRef, op: s.str("Operator.", { enum: FILTER_OPS }), value: s.any("Value to compare with (omit for isEmpty / isNotEmpty).") }, ["property", "op"]),
  30,
);
const sortRules = s.arr("Sort rules, first wins (replaces the view's sorts).", s.obj({ property: propertyRef, direction: s.str("Direction.", { enum: ["asc", "desc"], default: "asc" }) }, ["property"]), 10);
const advancedFilter = s.obj(
  {
    mode: s.str("and: every item matches; or: any.", { enum: ["and", "or"], default: "and" }),
    items: s.arr("Rules { property, op, value } and nested groups { mode, items } (up to 4 levels).", s.map("A rule or a group."), 60),
  },
  ["items"],
  "Advanced filter tree, ANDed with `filters`. Pass { items: [] } to clear.",
);
const chartPatch = s.obj(
  {
    kind: s.str("Chart kind.", { enum: ["bar", "column", "line", "area", "pie", "donut", "scatter", "funnel", "radar", "heatmap", "number"] }),
    x: s.str("Category property (name), or createdTime / lastEdited. \"\" clears.", { maxLength: 100 }),
    dateBucket: s.str("Group dates on x by.", { enum: ["day", "week", "month", "quarter", "year"] }),
    aggregate: s.str("Measure. count = rows; sum/average/median/min/max need a number y; countValues/countUnique count y's values.", { enum: ["count", "countValues", "countUnique", "sum", "average", "median", "min", "max"] }),
    y: s.str("Measured property (name). \"\" clears.", { maxLength: 100 }),
    series: s.str("Property that splits each category into series. \"\" clears.", { maxLength: 100 }),
    stacked: s.bool("Stack series."),
    normalize: s.bool("Stack to 100%."),
    cumulative: s.bool("Running total."),
    sort: s.str("Category order.", { enum: ["default", "label", "labelDesc", "value", "valueDesc"] }),
    limit: s.int("Show the first N categories (the rest merge into Other).", { minimum: 1, maximum: 200 }),
    omitEmpty: s.bool("Skip the empty category."),
    smooth: s.bool("Smooth lines."),
    labels: s.bool("Value labels."),
    legend: s.bool("Legend."),
    grid: s.bool("Grid lines."),
    palette: s.str("Palette id.", { maxLength: 40 }),
    height: s.int("Height in px (inline databases).", { minimum: 120, maximum: 1200 }),
    goal: s.num("Reference line value."),
    yMin: s.num("Y axis minimum."),
    yMax: s.num("Y axis maximum."),
    format: s.str("Value number format.", { enum: NUMBER_FORMATS }),
    title: s.str("Chart title.", { maxLength: 120 }),
    zoom: s.bool("Zoom and pan (Ctrl/⌘+wheel, pinch, drag) on bar/column/line/area/scatter/grid heatmaps. Default true."),
    zoomSlider: s.bool("Range slider under the plot. Default false."),
    xTitle: s.str("Category axis title. \"\" clears.", { maxLength: 80 }),
    yTitle: s.str("Value axis title. \"\" clears.", { maxLength: 80 }),
    xLabels: s.bool("Category axis labels. Default true."),
    yLabels: s.bool("Value axis labels. Default true."),
    labelAngle: s.int("Category label angle in degrees: 0, 30, 45, 60 or 90; unset rotates when crowded.", { minimum: 0, maximum: 90 }),
    logScale: s.bool("Logarithmic value axis (zero/negative values are left out)."),
    labelContent: s.str("What data labels show. Default value (bars/lines), namePercent (pies), nameValue (funnels).", { enum: ["value", "percent", "name", "nameValue", "namePercent"] }),
    labelPosition: s.str("Where data labels sit; unset picks per chart.", { enum: ["inside", "outside"] }),
    colorBy: s.str("Single-series bars: a colour per category, or one colour. Unset follows option colours.", { enum: ["category", "single"] }),
    color: s.str("Colour of single-colour charts: accent or an option colour (gray, brown, orange, yellow, green, blue, purple, pink, red).", { maxLength: 20 }),
    curve: s.str("Line shape (line/area/radar); overrides smooth. Default straight.", { enum: ["straight", "smooth", "step"] }),
    points: s.bool("Point markers on lines; unset shows them when there are few points."),
    gradient: s.bool("Area fill fades out. Default true."),
    donutWidth: s.int("Donut ring thickness, % of the radius. Default 34.", { minimum: 10, maximum: 90 }),
    other: s.bool("With limit: merge the rest into Other (default true) or drop it."),
    aggregate2: s.str("Combo chart (column/line/area): a second measure drawn as a line on a right axis. \"\" clears.", { enum: ["", "count", "countValues", "countUnique", "sum", "average", "median", "min", "max"] }),
    y2: s.str("Property (name) measured by aggregate2. \"\" clears.", { maxLength: 100 }),
    legendPosition: s.str("Legend position. Default top.", { enum: ["top", "bottom", "left", "right"] }),
    tooltip: s.str("Tooltip: group (all series at a category, default), item (one mark) or off.", { enum: ["group", "item", "off"] }),
    goalLabel: s.str("Goal line label. Default \"Goal\".", { maxLength: 60 }),
    emptyText: s.str("Message shown when the view has no rows.", { maxLength: 160 }),
  },
  [],
  "Chart settings (chart views); merged into the current ones.",
);
const graphPatch = s.obj(
  {
    relations: s.arr("Relation properties (names) whose links draw edges. Default every relation property; [] for none.", propertyRef, 50),
    pageLinks: s.bool("Draw edges for page links and @-mentions between row pages (default true)."),
    outside: s.bool("Show related pages outside this database as extra nodes (default true)."),
    colorBy: s.str("Select, multi-select or status property (name) that colours nodes. Default the first status/select; \"\" for none.", { maxLength: 100 }),
    sizeBy: s.str("Node size: \"connections\" (default), \"uniform\", or a number property (name).", { maxLength: 100 }),
    groupBy: s.str("Select, multi-select or status property (name) whose options become hub nodes. \"\" for none.", { maxLength: 100 }),
    label: s.str("Property (name) shown as the node label. Default the title.", { maxLength: 100 }),
    labels: s.str("Which labels show: auto (as zoom allows, default), all, none.", { enum: ["auto", "all", "none"] }),
    orphans: s.bool("Show rows with no connections (default true)."),
    arrows: s.bool("Draw arrows on one-way relations (default false)."),
    spacing: s.num("Layout spacing, 0.5–2 (default 1).", { minimum: 0.5, maximum: 2 }),
    height: s.int("Height of the graph in an inline database, px (default 420).", { minimum: 240, maximum: 900 }),
  },
  [],
  "Graph settings (graph views); merged into the current ones. Each row is a node.",
);
const viewPatch = {
  name: s.str("View name.", { maxLength: 80 }),
  icon: s.str("Tab icon: an emoji, or \"\" to use the layout icon.", { maxLength: 64 }),
  type: s.str("Layout.", { enum: VIEW_TYPES }),
  filters: filterRules,
  filterMode: s.str("Match all rules (and) or any (or).", { enum: ["and", "or"] }),
  advanced: advancedFilter,
  sorts: sortRules,
  groupBy: s.str("Grouping property. Boards: select, multi-select, status or checkbox; tables, lists and galleries: any property but the title. \"\" removes grouping.", { maxLength: 100 }),
  hiddenGroups: s.arr("Groups to hide (option names, true/false, or \"none\").", s.str("Group name."), 100),
  collapsedGroups: s.arr("Groups shown collapsed (table/list/gallery).", s.str("Group name."), 100),
  hideEmptyGroups: s.bool("Hide groups with no rows."),
  colorColumns: s.bool("Colour board columns / groups by option colour."),
  show: s.arr("Properties to show, in order (others are hidden).", propertyRef, 100),
  hide: s.arr("Properties to hide.", propertyRef, 100),
  order: s.arr("Property order (names or ids).", propertyRef, 100),
  widths: s.map("Property → column width in px (table).", { type: "number" }),
  calcs: s.map("Property → footer calculation (table).", { type: "string", enum: CALCS }),
  dateProperty: s.str("Date property for calendar views.", { maxLength: 100 }),
  cardPreview: s.str("Card preview for board/gallery.", { enum: ["cover", "none"] }),
  cardSize: s.str("Gallery card size.", { enum: ["small", "medium", "large"] }),
  wrap: s.bool("Wrap long cell text."),
  rowNumbers: s.bool("Table row numbers."),
  showFilterBar: s.bool("Show the filter/sort chip bar (default true)."),
  showIcons: s.bool("Show page icons beside titles (default true)."),
  limit: s.int("Rows shown before \"Load more\" (0 = default).", { minimum: 0, maximum: 1000 }),
  openIn: s.str("Where row pages open: modal (center peek, default), side (side peek), tab, current.", { enum: ["modal", "side", "tab", "current"] }),
  chart: chartPatch,
  graph: graphPatch,
  custom: s.obj(
    {
      html: s.str("HTML/CSS/JS for a custom view, rendered in a sandboxed frame. The script gets window.noteral.database = { schema, view, rows } plus onChange(fn), openRow(id), setValue(rowId, propertyName, value), addRow(values?). Theme tokens are CSS variables; kit classes n-btn, n-card, n-list, n-item, n-chip, n-muted are predefined.", { maxLength: 400_000 }),
      height: s.int("Frame height in px (inline databases).", { minimum: 120, maximum: 2000 }),
    },
    [],
    "Custom view settings (custom views).",
  ),
};
const htmlView = s.str(
  "HTML for a sandboxed view (a fragment or a full document; inline <style> and <script> are fine, no remote scripts). The script gets a global `noteral` (props, setData, call, on, open, notify — see the View API guide). Theme tokens are available as CSS variables, and the kit classes n-btn, n-input, n-card, n-row, n-col, n-grid, n-chip, n-list, n-muted are predefined.",
  { maxLength: 400_000 },
);
const newProperties = s.arr(
  "Columns besides the title.",
  s.obj(
    {
      name: s.str("Property name.", { maxLength: 100 }),
      type: s.str("Property type.", { enum: PROPERTY_TYPES }),
      options: s.arr("Options for select / multiSelect / status.", s.str("Option name."), 50),
      ...formulaFields,
        ...customFields,
    },
    ["name", "type"],
  ),
  40,
);
const iconParam = s.str("Icon: an emoji or a Lucide icon name such as \"chart-line\".", { maxLength: 60 });
const menuSlot = s.str(
  "Menu: page (the page ⋯ actions menu), tree (page tree item menu), block (block handle menu), tab (a pane's tab options ⌄ menu), tabItem (right-click a tab), status (right-click the status bar), assistant (the AI button's ⌄ menu next to search) or treeSelection (several pages selected in the tree).",
  { enum: ["page", "tree", "block", "tab", "tabItem", "status", "assistant", "treeSelection"] },
);
const settingField = s.obj(
  {
    key: s.str("Option key (letters, digits, . - _).", { maxLength: 64, minLength: 1 }),
    type: s.str(
      "Control: toggle, text, textarea, number, slider, select, color, secret (masked; kept out of exported settings; no default), multiselect (string[] of option values), list (string[] the user edits), keybinding (a shortcut such as \"Mod+Shift+K\"), date (YYYY-MM-DD).",
      { enum: ["toggle", "text", "textarea", "number", "slider", "select", "color", "secret", "multiselect", "list", "keybinding", "date"] },
    ),
    label: s.str("Label.", { maxLength: 80 }),
    description: s.str("Help text under the control.", { maxLength: 300 }),
    section: s.str("Heading to group under.", { maxLength: 60 }),
    placeholder: s.str("Placeholder (text fields).", { maxLength: 120 }),
    default: s.any("Default value."),
    options: s.arr("Choices (select, multiselect).", s.obj({ value: s.str("Stored value.", { maxLength: 120 }), label: s.str("Label.", { maxLength: 120 }) }, ["value"]), 40),
    min: s.num("Minimum (number, slider)."),
    max: s.num("Maximum (number, slider)."),
    step: s.num("Step (number, slider)."),
    maxItems: s.int("Most entries (list, multiselect). Default 50.", { minimum: 1, maximum: 500 }),
  },
  ["key", "type"],
);
const popupRect = s.obj(
  { x: s.num("Left."), y: s.num("Top."), width: s.num("Width."), height: s.num("Height.") },
  ["x", "y"],
  "Rect to open next to (window coordinates, or frame coordinates from a view — noteral.menu/popover fill it from an element).",
);
const popupAnchor: JsonSchema = {
  description:
    'What to open next to: a rect { x, y, width?, height? } (window coordinates, or frame coordinates from a view — noteral.menu/popover fill it from an element), or a name: "self" (the calling view\'s frame), "status:<widget id>" (your status widget), "block:<block id>", "selection" or "pointer".',
  anyOf: [popupRect, { type: "string", maxLength: 200 }],
};
const popupPlacement = s.str("Where to open relative to the anchor (\"center\" = middle of the window).", {
  enum: ["bottom-start", "bottom-end", "bottom-center", "top-start", "top-end", "top-center", "right-start", "right-end", "right-center", "left-start", "left-end", "left-center", "center"],
});
const menuEntry = s.any(
  'A menu item { id, label, icon?, hint?, description?, checked?, danger?, disabled?, children? }, a header { type: "header", label }, or a separator ("-" or { type: "separator" }).',
);
const statusWidth: JsonSchema = {
  description: 'Width: px (16-1200), "auto" (fit content), "fill" (take the free space) or "NN%" of the bar. HTML widgets default to 120px.',
  anyOf: [{ type: "integer", minimum: 16, maximum: 1200 }, { type: "string", maxLength: 8 }],
};
const statusWidgetLook = {
  minWidth: s.int("Minimum width in px.", { minimum: 0, maximum: 2000 }),
  maxWidth: s.int("Maximum width in px.", { minimum: 16, maximum: 4000 }),
  popup: s.any(
    'Popover opened by a click, anchored to the widget: { html, width?, height?, placement?, bare?, persistent?, data? } (or just the html string). Default placement opens upwards, aligned to the widget\'s side.',
  ),
  badge: s.any("Small pill after the text: a count or short label (max 24 chars)."),
  tone: s.str("Colour preset.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] }),
  color: s.str("Text colour: hex, rgb()/hsl(), var(--token) or a CSS colour name.", { maxLength: 60 }),
  background: s.str("Background colour (same forms as color).", { maxLength: 60 }),
  progress: s.num("0–1: a thin progress bar along the widget's bottom edge.", { minimum: 0, maximum: 1 }),
  data: s.any("JSON for HTML widgets as noteral.props.data (changes arrive without reloading)."),
};
const layerParam = s.str(
  "Customization layer to write to. Assistant: defaults to this chat's layer (so the user can switch it off). Plugins: defaults to the plugin's own layer. \"base\" writes the base look.",
  { maxLength: 80 },
);
/** A field an update method can clear with null (the schema subset has no null type, so it is JSON-typed; handlers check it). */
const clearable = (schema: JsonSchema): JsonSchema => ({ description: `${(schema as { description?: string }).description ?? ""} null removes it.`.trim(), json: true, anyOf: [schema] });
const topBarSide = s.str("Top bar side.", { enum: ["left", "center", "right"] });
const paneSlot = s.str("Where in the pane header: actions (beside split / maximize) or tabs (after the + new tab button).", { enum: ["actions", "tabs"] });
// Nullable (null clears the field), so these are JSON-typed; the handler checks every value.
const chromeLength = (description: string): JsonSchema => ({ description: `${description} A number or "12px"; null clears it.`, json: true, anyOf: [{ type: "number" }, { type: "string", maxLength: 12 }] });
const chromeColor = (description: string): JsonSchema => ({ description: `${description} Hex, rgb()/hsl(), var(--token), color-mix() or a CSS colour name; null clears it.`, json: true, anyOf: [{ type: "string", maxLength: 120 }] });
const chromeRegion = s.str("Frame region.", {
  enum: ["app", "topbar", "paneHeader", "tabs", "sidebarHeader", "leftSidebar", "rightSidebar", "rail", "statusBar"],
});
/** layout.setChrome's field list (mirrors CHROME_FIELDS in lib/chrome.ts; a test keeps them in step). */
export const CHROME_DOC = [
  "- app: background, panelGap (0-24)",
  "- topbar: height (28-80), background, border, color, paddingX (0-48), gap (0-32), itemGap (0-24), searchWidth (160-800), search (full | compact)",
  "- paneHeader: height (28-72), background, inactiveBackground, border, paddingX (0-32), gap (0-24), actions (always | hover | hidden)",
  "- tabs: height (20-48), minWidth (40-300), maxWidth (80-480), radius (0-16), fontSize (9-18), gap (0-16), color, background, hoverBackground, activeColor, activeBackground, activeBorder, indicatorColor, indicator (none | top | bottom), icons (show | hidden), close (auto | always | hidden), newTab (show | hidden)",
  "- sidebarHeader: height (28-72), background, border",
  "- leftSidebar: background, border, frame, radius (0-24)",
  "- rightSidebar: background, border, radius (0-24)",
  "- rail: width (40-96), background, buttonSize (24-56), gap (0-24), iconColor, activeBackground, activeColor, indicator (show | hidden)",
  "- statusBar: background, color, border",
].join("\n");
const panelActions = s.arr("Buttons under Markdown content; pressing one raises panel:action (plugins).", s.obj({ id: s.str("Action id."), label: s.str("Label.", { maxLength: 40 }), primary: s.bool("Primary style.") }, ["id", "label"]), 8);
const widgetPatch = {
  type: s.str("Widget type (see home.widgetTypes). \"html\" is a fully custom widget.", { maxLength: 40 }),
  x: s.int("Column (0-23).", { minimum: 0, maximum: 23 }),
  y: s.int("Row (10px rows).", { minimum: 0, maximum: 2000 }),
  w: s.int("Width in columns (1-24).", { minimum: 1, maximum: 24 }),
  h: s.int("Height in rows (1 row = 10px).", { minimum: 1, maximum: 200 }),
  title: s.str("Card title.", { maxLength: 120 }),
  hideTitle: s.bool("Hide the title."),
  style: s.str("Card style.", { enum: ["default", "glass", "solid", "outline", "flat"] }),
  tint: s.str("Accent color (#rrggbb).", { maxLength: 20 }),
  variant: s.str("Widget-specific variant (e.g. clock: digital|analog|minimal).", { maxLength: 40 }),
  text: s.str("Text / Markdown for note, text and prompt widgets.", { maxLength: 20_000 }),
  limit: s.int("Items to show.", { minimum: 1, maximum: 50 }),
  pageId: s.str("Page/folder/database the widget points at."),
  pageIds: s.arr("Pages for links/gallery widgets.", s.str("Page id."), 50),
  url: s.str("Image URL or link.", { maxLength: 4000 }),
  date: s.str("ISO date for countdowns.", { maxLength: 40 }),
  html: htmlView,
  css: s.str("Extra CSS for this widget's card (`&` = the card).", { maxLength: 20_000 }),
  data: s.any("Free-form data for html widgets (noteral.props.data)."),
};

const SCOPE = s.str("\"workspace\" (default): data for the open workspace only. \"global\": shared by every workspace.", { enum: ["workspace", "global"] });

/** canvas.build's new cards, lines and layout (canvas.saveTemplate takes the same). */
const BUILD_LAYOUT = s.str("How new cards are arranged.", { enum: ["mindmap", "flow", "grid", "columns", "timeline"], default: "grid" });
const SHAPE_ENUM = ["rect", "rounded", "ellipse", "diamond", "triangle", "hexagon", "parallelogram", "cylinder"];
const SHAPE_HELP = "Shape cards: the outline — rounded/rect (step), ellipse (start/end), diamond (decision), parallelogram (input/output), cylinder (database), hexagon (preparation), triangle.";
const BUILD_CARDS = s.arr(
  "New cards.",
  s.obj(
    {
      key: s.str("Your short name for this card (unique in the call).", { maxLength: 40 }),
      kind: s.str("Card kind.", { enum: ["note", "card", "shape", "todo"], default: "note" }),
      text: s.str("Markdown. Keep notes short (under ~25 words); a card can hold a heading and bullets.", { maxLength: 20_000 }),
      shape: s.str(SHAPE_HELP + " Implies kind shape.", { enum: SHAPE_ENUM }),
      color: s.str("A tone (gray, brown, orange, yellow, green, blue, purple, pink, red) or #rrggbb.", { maxLength: 20 }),
      parent: s.str("Key of a new card, or id of an existing card, this one hangs off (drawn as a line).", { maxLength: 40 }),
      group: s.str("Column label, for layout columns.", { maxLength: 80 }),
    },
    ["text"],
  ),
  80,
);
const BUILD_LINKS = s.arr(
  "Extra lines between cards (new keys or existing ids).",
  s.obj({ from: s.str("Key or id the line starts at.", { maxLength: 40 }), to: s.str("Key or id it points to.", { maxLength: 40 }), label: s.str("1–3 words on the line.", { maxLength: 60 }) }, ["from", "to"]),
  200,
);

export const METHODS: MethodSpec[] = [
  // ── app ────────────────────────────────────────────────────────────────
  {
    name: "app.state",
    summary: "What the window shows now: the open page, panes and their tabs, sidebars and their tabs, whether the assistant is open, the open overlay, theme, window size and history.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "AppState",
  },
  {
    name: "app.info",
    summary: "Get the app version, SDK version, theme and the open workspace.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "AppInfo",
    example: `const info = await app.info();\nconsole.log(info.appVersion, info.theme);`,
  },

  // ── editor ─────────────────────────────────────────────────────────────
  {
    name: "editor.getActive",
    summary: "Get the page open in the focused pane, or null when Home or nothing is open.",
    permission: "editor.read",
    tier: "read",
    params: EMPTY,
    returns: "ActivePage | null",
  },
  {
    name: "editor.getMarkdown",
    summary: "Read the open page (or some of its blocks) as Markdown.",
    details: "Custom blocks such as embedded databases come out as a short placeholder.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ pageId, blockIds }),
    returns: "string",
    example: `const md = await app.editor.getMarkdown();`,
  },
  {
    name: "editor.getBlocks",
    summary: "List the open page's blocks with ids, types, text and nested children.",
    details: "Use the ids with editor.updateBlock, editor.replaceBlocks, editor.removeBlocks and editor.insertMarkdown.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ pageId }),
    returns: "BlockSummary[]",
  },
  {
    name: "editor.getSelection",
    summary: "Get the selected text, the selected block ids and the block with the cursor.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ pageId }),
    returns: "EditorSelection",
  },
  {
    name: "editor.getBlock",
    summary: "Get one block by id: type, text, props, children, parent and neighbours.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ blockId: s.str("Block id."), pageId }, ["blockId"]),
    returns: "BlockDetail",
  },
  {
    name: "editor.snapshot",
    summary: "Get word count, block count, plain text and outline of the open page.",
    permission: "editor.read",
    tier: "read",
    params: EMPTY,
    returns: "EditorSnapshot | null",
  },
  {
    name: "editor.insertMarkdown",
    summary: "Insert Markdown at the cursor, at the start or end, or before/after a block.",
    permission: "editor.write",
    tier: "content",
    params: s.obj(
      {
        markdown,
        position: s.str("Where to insert. 'before'/'after' need blockId.", { enum: ["cursor", "start", "end", "before", "after"], default: "end" }),
        blockId: s.str("Anchor block for 'before'/'after'."),
        pageId,
      },
      ["markdown"],
    ),
    returns: "{ blockIds: string[] }",
    example: `await app.editor.insertMarkdown({ markdown: "## Summary\\n- one\\n- two", position: "end" });`,
  },
  {
    name: "editor.replaceBlocks",
    summary: "Replace blocks with new content parsed from Markdown.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ blockIds, markdown, pageId }, ["blockIds", "markdown"]),
    returns: "{ blockIds: string[] }",
  },
  {
    name: "editor.updateBlock",
    summary: "Change one block's type, text or props (e.g. heading level, checked).",
    details: "Types: paragraph, heading (props.level 1-3), bulletListItem, numberedListItem, checkListItem (props.checked), quote, codeBlock (props.language).",
    permission: "editor.write",
    tier: "content",
    params: s.obj(
      {
        blockId: s.str("Block id."),
        type: s.str("New block type."),
        text: s.str("New plain text content.", { maxLength: 20_000 }),
        props: s.map("Block props to set."),
        pageId,
      },
      ["blockId"],
    ),
    returns: "void",
  },
  {
    name: "editor.removeBlocks",
    summary: "Remove blocks from the open page.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ blockIds, pageId }, ["blockIds"]),
    returns: "void",
  },
  {
    name: "editor.moveBlocks",
    summary: "Move blocks one step up or down, or before/after another block. Block ids stay the same.",
    details: "Pass `direction`, or `targetBlockId` with `placement`. Moving past the first or last block does nothing. Moves are one undo step.",
    permission: "editor.write",
    tier: "content",
    params: s.obj(
      {
        blockIds,
        direction: s.str("One step up or down.", { enum: ["up", "down"] }),
        targetBlockId: s.str("Move next to this block instead."),
        placement: s.str("Side of targetBlockId.", { enum: ["before", "after"], default: "after" }),
        pageId,
      },
      ["blockIds"],
    ),
    returns: "void",
    example: `const { cursorBlockId } = await app.editor.getSelection();
await app.editor.moveBlocks({ blockIds: [cursorBlockId], direction: "up" });`,
  },
  {
    name: "editor.insertText",
    summary: "Type plain text at the cursor, replacing the selection.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ text: s.str("Text to insert.", { maxLength: 20000 }), pageId }, ["text"]),
    returns: "void",
  },
  {
    name: "editor.formatText",
    summary: "Make the selection (or whole blocks) bold, italic, coloured, code or a link.",
    details: "`mode` \"toggle\" (default) flips each style, \"add\" sets it and \"remove\" clears it. Colours are the editor's names: gray, brown, red, orange, yellow, green, blue, purple, pink. Needs a non-empty selection unless `blockIds` is given.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({
      styles: s.obj({
        bold: s.bool("Bold."),
        italic: s.bool("Italic."),
        underline: s.bool("Underline."),
        strike: s.bool("Strikethrough."),
        code: s.bool("Inline code."),
        textColor: s.str("Text colour name.", { enum: ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] }),
        backgroundColor: s.str("Highlight colour name.", { enum: ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] }),
      }),
      mode: s.str("How styles apply.", { enum: ["toggle", "add", "remove"], default: "toggle" }),
      link: s.str("Turn the selection into a link to this URL.", { maxLength: 2000 }),
      blockIds: s.arr("Format these whole blocks instead of the selection.", s.str("Block id"), 500),
      pageId,
    }),
    returns: "void",
    example: `await app.editor.formatText({ styles: { bold: true, textColor: "red" }, mode: "add" });`,
  },
  {
    name: "editor.setMarkdown",
    summary: "Replace the whole open page with Markdown.",
    details: "Undoable with editor.undo. Prefer targeted edits for small changes.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ markdown, pageId }, ["markdown"]),
    returns: "void",
  },
  {
    name: "editor.insertBlocks",
    summary: "Insert simple blocks after the cursor (SDK 1 shape).",
    permission: "editor.write",
    tier: "content",
    callers: ["plugin"],
    params: s.obj(
      {
        blocks: s.arr(
          "Blocks to insert.",
          s.obj(
            {
              type: s.str("Block type.", { enum: ["paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "quote", "codeBlock"] }),
              text: s.str("Text.", { maxLength: 20_000 }),
              level: s.int("Heading level.", { minimum: 1, maximum: 3 }),
              checked: s.bool("Checklist state."),
            },
            ["type"],
          ),
          100,
        ),
      },
      ["blocks"],
    ),
    returns: "void",
  },
  { name: "editor.undo", summary: "Undo the last edit in the open page.", permission: "editor.write", tier: "content", params: s.obj({ pageId }), returns: "boolean" },
  { name: "editor.redo", summary: "Redo the last undone edit in the open page.", permission: "editor.write", tier: "content", params: s.obj({ pageId }), returns: "boolean" },
  {
    name: "editor.scrollToBlock",
    summary: "Scroll the open page to a block.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ blockId: s.str("Block id."), pageId }, ["blockId"]),
    returns: "void",
  },
  {
    name: "editor.select",
    summary: "Put the cursor at the start or end of a block, or select a run of blocks.",
    permission: "editor.read",
    tier: "read",
    params: s.obj(
      {
        blockId: s.str("Block id."),
        endBlockId: s.str("Select from blockId to this block."),
        placement: s.str("Where the cursor goes.", { enum: ["start", "end"], default: "end" }),
        pageId,
      },
      ["blockId"],
    ),
    returns: "void",
  },
  {
    name: "editor.focus",
    summary: "Focus the open page's text or its title.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ target: s.str("What to focus.", { enum: ["text", "title"], default: "text" }), pageId }),
    returns: "void",
  },
  {
    name: "editor.openFind",
    summary: "Open the find bar (or find & replace) in the open page.",
    permission: "editor.read",
    tier: "read",
    params: s.obj({ replace: s.bool("Show the replace row.") }),
    returns: "void",
  },

  // ── pages ──────────────────────────────────────────────────────────────
  {
    name: "pages.list",
    summary: "List pages, folders and databases in the open workspace.",
    details: "Pass parentId \"\" for top-level items. Database rows are pages whose parent is the database.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({
      parentId: s.str("Only children of this item. \"\" = top level."),
      kind: s.str("Only this kind.", { enum: ["page", "folder", "database"] }),
      query: s.str("Only titles containing this text (case-insensitive)."),
      limit: s.int("Maximum results.", { minimum: 1, maximum: 2000, default: 500 }),
      includeRows: s.bool("Include database rows.", { default: false }),
    }),
    returns: "PageInfo[]",
    example: `const pages = await app.pages.list({ parentId: "" });`,
  },
  {
    name: "pages.stats",
    summary: "Content facts about a page: words, characters, blocks by type, headings, to-dos, links, page links, embedded databases, images, tables, code blocks, reading time, child pages (defaults to the open page).",
    details: "Open pages are counted from the live editor (unsaved edits included); closed pages from the saved copy. Database pages also return rows, properties and views.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ pageId: s.str("Page id (default: the open page).") }),
    returns: "PageStats",
    example: 'const s = await noteral.app.pages.stats(); noteral.setData(`${s.words} words · ${s.readingMinutes} min`);',
  },
  { name: "pages.get", summary: "Get one page's metadata.", permission: "pages.read", tier: "read", params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]), returns: "PageInfo" },
  {
    name: "pages.read",
    summary: "Read any page's content as Markdown or plain text.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ pageId: s.str("Page id."), format: s.str("Output format.", { enum: ["markdown", "text"], default: "markdown" }) }, ["pageId"]),
    returns: "PageContent",
  },
  {
    name: "pages.path",
    summary: "Get the breadcrumb path (ancestors, top first) of a page.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]),
    returns: "PageInfo[]",
  },
  { name: "pages.favorites", summary: "List favorite pages.", permission: "pages.read", tier: "read", params: EMPTY, returns: "PageInfo[]" },
  { name: "pages.recent", summary: "List recently opened pages.", permission: "pages.read", tier: "read", params: EMPTY, returns: "PageInfo[]" },
  { name: "pages.backlinks", summary: "List pages that link to a page.", permission: "pages.read", tier: "read", params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]), returns: "PageInfo[]" },
  { name: "pages.trash", summary: "List trashed pages.", permission: "pages.read", tier: "read", params: EMPTY, returns: "PageInfo[]" },
  {
    name: "pages.create",
    summary: "Create a page or folder, optionally with Markdown content.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({
      title: s.str("Title.", { maxLength: 300 }),
      parentId: s.str("Parent page or folder id. Omit for top level."),
      kind: pageKind,
      markdown,
      icon: s.str("Emoji icon."),
      cover: s.str("Cover, as for pages.setCover (a color, gradient, image URL or built-in cover).", { maxLength: 2000 }),
      open: s.bool("Open it in a tab.", { default: true }),
    }),
    returns: "PageInfo",
    example: `const page = await app.pages.create({ title: "Weekly review", markdown: "## Wins\\n- " });`,
  },
  {
    name: "pages.write",
    summary: "Replace a page's whole content with Markdown.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), markdown }, ["pageId", "markdown"]),
    returns: "void",
  },
  {
    name: "pages.edit",
    summary: "Change part of a page by find-and-replace, without resending the whole page.",
    details:
      "Each edit's find must match the page's Markdown exactly once (copy it from pages.read or editor.getMarkdown); whitespace differences are tolerated. Set all: true to replace every match. Edits apply in order; if one fails nothing changes. Open pages keep untouched blocks. Prefer this over pages.write / editor.setMarkdown for anything smaller than a rewrite.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id. Defaults to the page open in the focused pane."), edits: textEdits }, ["edits"]),
    returns: "{ replaced: number; blocksChanged?: number }",
    example: `await app.pages.edit({ pageId, edits: [{ find: "Due: Friday", replace: "Due: Monday" }] });`,
  },
  {
    name: "pages.append",
    summary: "Append Markdown to the end of a page.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), markdown }, ["pageId", "markdown"]),
    returns: "void",
  },
  { name: "pages.rename", summary: "Rename a page.", permission: "pages.write", tier: "content", params: s.obj({ pageId: s.str("Page id."), title: s.str("New title.", { maxLength: 300 }) }, ["pageId", "title"]), returns: "void" },
  {
    name: "pages.setIcon",
    summary: "Set a page's icon (an emoji, or \"\" to clear).",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), icon: s.str("Emoji or \"\".", { maxLength: 64 }) }, ["pageId", "icon"]),
    returns: "void",
  },
  {
    name: "pages.setCover",
    summary: "Set a page's cover: a color, gradient, image URL or built-in cover, or \"\" to clear. Returns the stored value.",
    details: [
      "Accepted: a hex color (\"#4b7187\"); any CSS color or linear-/radial-/conic-gradient (no url()); an http(s) image URL, plain or as url(…); an uploaded asset (/__assets/…); a built-in cover by name or value (\"Ocean wave\", \"image:ocean-wave\", \"gradient:first-light\") — see pages.listCovers; or a value read back from PageInfo.cover.",
      "A web image is downloaded into the workspace (so it keeps working offline and when the site changes) unless save is false; the stored value is then an /__assets/… address.",
      "To find a photo for a topic, use web.searchImages and pass a result's url. The assistant can also pass an image file from its chat folder as \"sandbox:<path>\" (an image the user attached or one it made).",
      "Anything that can't be shown is rejected with an error instead of saving a blank cover, so a resolved call means the cover is visible.",
    ].join(" "),
    permission: "pages.write",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Page id."),
        cover: s.str("Cover value.", { maxLength: 2000 }),
        save: s.bool("Copy a web image into the workspace instead of linking to it.", { default: true }),
      },
      ["pageId", "cover"],
    ),
    returns: "{ cover: string }",
  },
  {
    name: "pages.listCovers",
    summary: "List the built-in covers (colors, gradients, photos) with the value to pass to pages.setCover.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ kind: s.str("Only this kind.", { enum: ["color", "gradient", "image"] }) }),
    returns: "{ value: string; name: string; kind: \"color\" | \"gradient\" | \"image\"; tags: string[] }[]",
  },
  {
    name: "pages.getBackground",
    summary: "Read the page's background (the layer behind the whole page, not the cover), or null.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ pageId: s.str("Page id. Default: the active page.") }),
    returns: "PageBackgroundInfo | null",
  },
  {
    name: "pages.setBackground",
    summary: "Set the background behind a whole page: a color, gradient, image or animated ASCII scene (null clears).",
    details: [
      "kind color: value is a CSS color (hex, rgb()/hsl()/oklch(), a name or var(--token)).",
      "kind gradient: value is a CSS linear-/radial-/conic-gradient (no url()).",
      "kind image: value is an https URL, a data:image URL (max 48 KB) or an uploaded asset (/__assets/…).",
      "kind ascii: ascii = { scene (required): ascii-moon | ascii-sunset | ascii-galaxy | ascii-rain | ascii-dunes | ascii-topo (\"moon\" ok), speed 0.25–3 (default 1), ink \"#rrggbb\", density fine|normal|large, still: bool, cursor: bool }. Uses the same ASCII engine as Home backgrounds.",
      "opacity (0–1) fades the background; dim (0–1) lays a page-colored veil over it so text stays readable (defaults: image 0.35, ascii 0.55, else 0).",
      "Saved per workspace. Users set it from the page ⋯ menu → Background….",
    ].join(" "),
    permission: "pages.write",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Page id. Default: the active page."),
        background: s.any("{ kind: color|gradient|image|ascii, value?, ascii?, opacity?, dim? }, or null to remove."),
      },
      ["background"],
    ),
    returns: "PageBackgroundInfo | null",
    example: "await noteral.pages.setBackground({ background: { kind: 'ascii', ascii: { scene: 'rain', speed: 0.8 }, dim: 0.6 } })",
  },
  {
    name: "pages.move",
    summary: "Move a page under another parent, optionally before a sibling.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), parentId: s.str("New parent id, \"\" for top level."), beforeId: s.str("Sibling to place it before.") }, ["pageId", "parentId"]),
    returns: "void",
  },
  {
    name: "pages.duplicate",
    summary: "Duplicate a page with its sub-pages.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), open: s.bool("Open the copy.", { default: false }) }, ["pageId"]),
    returns: "void",
  },
  {
    name: "pages.moveToTrash",
    summary: "Move a page (and its sub-pages) to the trash.",
    permission: "pages.write",
    tier: "content",
    confirm: true,
    params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]),
    returns: "void",
  },
  { name: "pages.restore", summary: "Restore a page from the trash.", permission: "pages.write", tier: "content", params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]), returns: "void" },
  {
    name: "pages.setFavorite",
    summary: "Add a page to favorites or remove it.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ pageId: s.str("Page id."), favorite: s.bool("Favorite or not.") }, ["pageId", "favorite"]),
    returns: "void",
  },

  // ── databases ──────────────────────────────────────────────────────────
  { name: "databases.list", summary: "List databases with their row counts.", permission: "databases.read", tier: "read", params: EMPTY, returns: "DatabaseInfo[]" },
  {
    name: "databases.getSchema",
    summary: "Get a database's properties (columns) and views.",
    permission: "databases.read",
    tier: "read",
    params: s.obj({ databaseId: s.str("Database id.") }, ["databaseId"]),
    returns: "DatabaseSchemaInfo",
  },
  {
    name: "databases.queryRows",
    summary: "Read a database's rows with values keyed by property name.",
    details: "Select/status values come back as option names; relation values as lists of linked row ids; rollups as their computed result (a list of texts for show-original/unique). Buttons are left out. `where` matches exact values (case-insensitive for text).",
    permission: "databases.read",
    tier: "read",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        where: s.map("Property name → value that must match."),
        limit: s.int("Maximum rows.", { minimum: 1, maximum: 2000, default: 200 }),
      },
      ["databaseId"],
    ),
    returns: "DatabaseRowInfo[]",
    example: `const rows = await app.databases.queryRows({ databaseId, where: { Status: "Done" } });`,
  },
  {
    name: "databases.create",
    summary: "Create a database (a page in the tree) with properties and a first view.",
    details: "To put a database inside a page's content, use databases.embed instead. Property types: text, number, select, multiSelect, status, date, checkbox, url, email, phone, createdTime, lastEdited, formula (give `formula`).",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        title: s.str("Database title.", { maxLength: 300 }),
        parentId: s.str("Parent page/folder id."),
        properties: newProperties,
        view: s.str("First view type.", { enum: VIEW_TYPES, default: "table" }),
        open: s.bool("Open it in a tab.", { default: true }),
      },
      ["title"],
    ),
    returns: "{ databaseId: string }",
  },
  {
    name: "databases.embed",
    summary: "Put a database inside a page's content: a new inline database, or a linked view of an existing one.",
    details:
      "With databaseId the block links that database (it stays where it is). Without it a new database is created as a child of the page (title, properties, view as in databases.create). Inserts at the end unless position says otherwise; before/after need blockId (from editor.getBlocks) or anchor (text of a block). Works whether or not the page is open. In page Markdown an embedded database is the line <!-- database:ID Title -->; keep it when editing.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Page to insert into. Defaults to the page open in the focused pane."),
        databaseId: s.str("Existing database to link. Omit to create a new inline database."),
        title: s.str("New database title.", { maxLength: 300 }),
        properties: newProperties,
        view: s.str("First view type of a new database.", { enum: VIEW_TYPES, default: "table" }),
        position: s.str("Where in the page.", { enum: ["start", "end", "before", "after"], default: "end" }),
        blockId: s.str("Anchor block for before/after."),
        anchor: s.str("Or: text from the anchor block (first block containing it).", { maxLength: 300 }),
      },
    ),
    returns: "{ databaseId: string; pageId: string; created: boolean }",
    example: `await app.databases.embed({ pageId, title: "Tasks", properties: [{ name: "Status", type: "status" }, { name: "Due", type: "date" }], view: "board" });`,
  },
  {
    name: "databases.addProperty",
    summary: "Add a property (column) to a database.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        name: s.str("Property name.", { maxLength: 100 }),
        type: s.str("Property type.", { enum: PROPERTY_TYPES }),
        options: s.arr("Options for select / multiSelect / status.", s.str("Option name."), 50),
        ...formulaFields,
        ...customFields,
      },
      ["databaseId", "name", "type"],
    ),
    returns: "{ propertyId: string }",
  },
  {
    name: "databases.addRow",
    summary: "Add a row; values are keyed by property name.",
    details: "Dates: ISO \"2026-03-01\". Selects: option name (created if missing). Multi-select: array of names. Checkbox: boolean. `template` starts the row from one of the database's templates (id or name, or \"default\" for the database's default template): its values, page content, icon and cover are copied, then `values` and `title` apply on top. Without it the row starts empty.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        title: s.str("Row title.", { maxLength: 300 }),
        values: s.map("Property name → value."),
        template: s.str("Template id or name, or \"default\" (see databases.listTemplates).", { maxLength: 300 }),
      },
      ["databaseId"],
    ),
    returns: "{ rowId: string }",
    example: `await app.databases.addRow({ databaseId, template: "Bug report", values: { Priority: "High" } });`,
  },
  {
    name: "databases.listTemplates",
    summary: "List a database's templates (the choices under its New button).",
    details: "Templates are pages under the database that are not rows: queryRows, row counts and relations leave them out. Each has the database's properties; read or edit its content with pages.read / pages.write and its values with databases.updateRow.",
    permission: "databases.read",
    tier: "read",
    params: s.obj({ databaseId: s.str("Database id.") }, ["databaseId"]),
    returns: "DatabaseTemplateInfo[]",
  },
  {
    name: "databases.createTemplate",
    summary: "Add a template to a database.",
    details: "Values are keyed by property name, as in addRow. Rows made from it start with its title, with placeholders ({{date}}, {{weekday}}, …) filled in. Pass default: true to make new rows in every view start from it.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        title: s.str("Template name.", { maxLength: 300 }),
        values: s.map("Property name → value."),
        markdown: s.str("The template's page content, as Markdown.", { maxLength: 200_000 }),
        default: s.bool("Make it the database's default template.", { default: false }),
      },
      ["databaseId", "title"],
    ),
    returns: "{ templateId: string }",
    example: `await app.databases.createTemplate({ databaseId, title: "Bug report", values: { Status: "Triage" }, markdown: "## Steps to reproduce\n\n## Expected\n", default: true });`,
  },
  {
    name: "databases.setDefaultTemplate",
    summary: "Choose the template new rows start from.",
    details: "templateId \"\" means an empty page. With viewId the choice applies to that view only; without, it applies to every view (clearing per-view choices). Delete a template with pages.moveToTrash.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        templateId: s.str("Template id or name; \"\" for an empty page.", { maxLength: 300 }),
        viewId: s.str("A view id or name, to set only that view's default."),
      },
      ["databaseId", "templateId"],
    ),
    returns: "void",
  },
  {
    name: "databases.addRows",
    summary: "Add many rows in one call (up to 500). Prefer this over repeated addRow.",
    details: "Each row is { title?, values? } with values keyed by property name, same rules as addRow. All rows are created in one transaction, in order.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        rows: s.arr("Rows to add.", s.obj({ title: s.str("Row title.", { maxLength: 300 }), values: s.map("Property name → value.") }), 500),
      },
      ["databaseId", "rows"],
    ),
    returns: "{ rowIds: string[]; count: number }",
    example: `await app.databases.addRows({ databaseId, rows: [{ title: "Ship v2", values: { Status: "Doing" } }, { title: "Write docs" }] });`,
  },
  {
    name: "databases.updateRows",
    summary: "Change many rows in one call (up to 500).",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        updates: s.arr("Row changes.", s.obj({ rowId: s.str("Row (page) id."), title: s.str("New title.", { maxLength: 300 }), values: s.map("Property name → value. null clears.") }, ["rowId"]), 500),
      },
      ["updates"],
    ),
    returns: "{ count: number }",
  },
  {
    name: "databases.updateRow",
    summary: "Change a row's title and/or values (keyed by property name).",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ rowId: s.str("Row (page) id."), title: s.str("New title.", { maxLength: 300 }), values: s.map("Property name → value. null clears.") }, ["rowId"]),
    returns: "void",
  },

  {
    name: "databases.getView",
    summary: "Get one view with its filters, sorts, grouping, visible properties and calculations.",
    permission: "databases.read",
    tier: "read",
    params: s.obj({ databaseId: s.str("Database id."), viewId: s.str("View id (defaults to the first view).") }, ["databaseId"]),
    returns: "DatabaseViewInfo",
  },
  {
    name: "databases.queryView",
    summary: "Read rows the way a view shows them (its filters and sorts applied), optionally with a search.",
    permission: "databases.read",
    tier: "read",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        viewId: s.str("View id (defaults to the first view)."),
        search: s.str("Text search across all properties.", { maxLength: 200 }),
        filters: filterRules,
        filterMode: s.str("and | or for `filters`.", { enum: ["and", "or"] }),
        advanced: advancedFilter,
        sorts: sortRules,
        limit: s.int("Maximum rows.", { minimum: 1, maximum: 2000, default: 200 }),
      },
      ["databaseId"],
    ),
    returns: "DatabaseRowInfo[]",
    example: `const late = await app.databases.queryView({ databaseId, filters: [{ property: "Due", op: "before", value: "2026-01-01" }], sorts: [{ property: "Due" }] });`,
  },
  {
    name: "databases.addView",
    summary: "Add a view (table, board, gallery, list, calendar, chart, graph or custom) with optional filters, sorts, grouping and settings.",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), ...viewPatch, type: s.str("Layout.", { enum: VIEW_TYPES, default: "table" }) }, ["databaseId"]),
    returns: "DatabaseViewInfo",
    example: `await app.databases.addView({ databaseId, type: "chart", name: "Spend by month", chart: { kind: "column", x: "Date", dateBucket: "month", aggregate: "sum", y: "Amount" } });`,
  },
  {
    name: "databases.updateView",
    summary: "Change a view: layout, filters (simple and advanced), sorts, grouping, visible properties, calculations, chart, graph or custom settings, where rows open.",
    details: "Only the fields you pass change. `filters`, `sorts` and `advanced` replace the existing ones; pass [] / { items: [] } to clear. `chart` and `graph` merge into the current settings.",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), viewId: s.str("View id."), ...viewPatch }, ["databaseId", "viewId"]),
    returns: "DatabaseViewInfo",
  },
  {
    name: "databases.removeView",
    summary: "Remove a view (a database keeps at least one).",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), viewId: s.str("View id.") }, ["databaseId", "viewId"]),
    returns: "void",
  },
  {
    name: "databases.duplicateView",
    summary: "Copy a view with all its settings.",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), viewId: s.str("View id."), name: s.str("Name of the copy.", { maxLength: 80 }) }, ["databaseId", "viewId"]),
    returns: "DatabaseViewInfo",
  },
  {
    name: "databases.moveView",
    summary: "Move a view to another position in the view tabs.",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), viewId: s.str("View id."), index: s.int("New position (0 = first).", { minimum: 0, maximum: 100 }) }, ["databaseId", "viewId", "index"]),
    returns: "void",
  },
  {
    name: "databases.updateProperty",
    summary: "Rename a property, change its type, icon, formula, number/date format or select options.",
    details: "`options` replaces the option list for select / multi-select / status; existing options keep their ids when the name matches. Changing the type converts existing values where possible (a formula turned into another type keeps its current results). Renaming updates references in other formulas.",
    permission: "databases.write",
    tier: "content",
    params: s.obj(
      {
        databaseId: s.str("Database id."),
        property: propertyRef,
        name: s.str("New name.", { maxLength: 100 }),
        type: s.str("New type.", { enum: PROPERTY_TYPES }),
        icon: s.str("Icon shown before the name in place of the type icon: an emoji, \"lucide:<name>\" or an image URL. \"\" restores the type icon.", { maxLength: 2048 }),
        ...formulaFields,
        ...customFields,
        options: s.arr(
          "Options (select / multi-select / status).",
          s.obj({ name: s.str("Option name.", { maxLength: 100 }), color: s.str("Color name.", { enum: ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] }), group: s.str("Status group.", { enum: ["todo", "inProgress", "complete"] }) }, ["name"]),
          100,
        ),
      },
      ["databaseId", "property"],
    ),
    returns: "DatabaseSchemaInfo",
  },
  {
    name: "databases.formulaFunctions",
    summary: "The formula language: syntax and every function (math, text, style/link formatting, dates, lists, lambdas), one line each.",
    permission: "databases.read",
    tier: "read",
    params: EMPTY,
    returns: "string",
  },
  {
    name: "databases.checkFormula",
    summary: "Check a formula against a database without saving: errors (with line/column and did-you-mean hints), result type and sample results.",
    permission: "databases.read",
    tier: "read",
    params: s.obj({ databaseId: s.str("Database id."), formula: s.str("Formula source.", { maxLength: 4000 }), property: s.str("Formula property it is for (so it may use the others).", { maxLength: 100 }) }, ["databaseId", "formula"]),
    returns: "{ ok: boolean; error?: string; resultType?: string; sample?: { title: string; value: unknown; error?: string }[] }",
  },
  {
    name: "databases.removeProperty",
    summary: "Delete a property and its values from every row.",
    permission: "databases.write",
    tier: "content",
    confirm: true,
    params: s.obj({ databaseId: s.str("Database id."), property: propertyRef }, ["databaseId", "property"]),
    returns: "void",
  },
  {
    name: "databases.deleteRows",
    summary: "Move rows to the trash.",
    permission: "databases.write",
    tier: "content",
    confirm: true,
    params: s.obj({ rowIds: s.arr("Row ids.", s.str("Row id."), 500) }, ["rowIds"]),
    returns: "{ deleted: number }",
  },
  {
    name: "databases.setLocked",
    summary: "Lock or unlock a database. A locked database keeps its structure: no new properties, formula or type changes, and no column moves or resizes (for the user, plugins and the assistant). Rows, cells and views still change freely.",
    permission: "databases.write",
    tier: "content",
    confirm: true,
    params: s.obj({ databaseId: s.str("Database id."), locked: s.bool("true to lock, false to unlock.") }, ["databaseId", "locked"]),
    returns: "{ locked: boolean }",
  },
  {
    name: "databases.rename",
    summary: "Rename a database or its title column.",
    permission: "databases.write",
    tier: "content",
    params: s.obj({ databaseId: s.str("Database id."), title: s.str("New database title.", { maxLength: 300 }), titleColumn: s.str("New name of the title column.", { maxLength: 100 }) }, ["databaseId"]),
    returns: "void",
  },

  // ── workspaces ─────────────────────────────────────────────────────────
  { name: "workspaces.list", summary: "List workspaces.", permission: "workspaces.read", tier: "read", params: EMPTY, returns: "WorkspaceInfo[]" },
  {
    name: "workspaces.stats",
    summary: "Counts for the open workspace: pages, databases, rows, folders, favorites, trash, nesting depth, last edited page; with content: true also total words, characters, to-dos and the longest pages.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({
      content: s.bool("Also read every page's text (slower).", { default: false }),
      limit: s.int("Pages to read with content (default 500).", { minimum: 1, maximum: 2000 }),
    }),
    returns: "WorkspaceStats",
  },
  { name: "workspaces.current", summary: "Get the open workspace.", permission: "workspaces.read", tier: "read", params: EMPTY, returns: "WorkspaceInfo | null" },
  { name: "workspaces.open", summary: "Switch to another workspace.", permission: "workspaces.write", tier: "app", confirm: true, params: s.obj({ workspaceId: s.str("Workspace id.") }, ["workspaceId"]), returns: "void" },
  { name: "workspaces.create", summary: "Create a workspace and switch to it.", permission: "workspaces.write", tier: "app", confirm: true, params: s.obj({ name: s.str("Name.", { maxLength: 80, minLength: 1 }) }, ["name"]), returns: "void" },
  { name: "workspaces.rename", summary: "Rename a workspace.", permission: "workspaces.write", tier: "app", params: s.obj({ workspaceId: s.str("Workspace id."), name: s.str("New name.", { maxLength: 80, minLength: 1 }) }, ["workspaceId", "name"]), returns: "void" },

  // ── navigation & tabs ─────────────────────────────────────────────────
  { name: "navigation.openPage", summary: "Open a page in the focused pane.", permission: "navigation", tier: "read", params: s.obj({ pageId: s.str("Page id.") }, ["pageId"]), returns: "void" },
  { name: "navigation.openHome", summary: "Open a Home tab.", permission: "navigation", tier: "read", params: EMPTY, returns: "void" },
  { name: "navigation.back", summary: "Go back in history.", permission: "navigation", tier: "read", params: EMPTY, returns: "void" },
  { name: "navigation.forward", summary: "Go forward in history.", permission: "navigation", tier: "read", params: EMPTY, returns: "void" },
  {
    name: "browser.open",
    summary: "Open a web address in the app's browser, in a new tab or an open one.",
    details: "The tab opens in the focused pane and comes to the front unless background is true. mode \"reader\" shows the page's readable text instead of the site. external opens the system browser instead. Plain words (no address) search the web with the browser's search engine. Returns the browser tab's id, which tabId accepts to reuse it.",
    permission: "navigation",
    tier: "read",
    params: s.obj(
      {
        url: s.str("http(s) address, a bare domain (\"example.com\") or words to search.", { maxLength: 4000, minLength: 1 }),
        tabId: s.str("A browser tab to load it in instead of a new tab (from an earlier browser.open or tabs.list)."),
        background: s.bool("Open behind the current tab.", { default: false }),
        mode: s.str("How to show the page. Default: the browser's setting.", { enum: ["web", "reader"] }),
        external: s.bool("Open in the system browser instead of the app.", { default: false }),
      },
      ["url"],
    ),
    returns: "{ tabId: string | null; url: string }",
    example: `await app.browser.open({ url: "https://developer.mozilla.org" });`,
  },
  { name: "tabs.list", summary: "List open tabs (page tabs and Home tabs).", permission: "navigation", tier: "read", params: EMPTY, returns: "TabInfo[]" },
  { name: "tabs.close", summary: "Close a tab.", permission: "navigation", tier: "content", params: s.obj({ tabId: s.str("Tab id (a page id or a Home tab id).") }, ["tabId"]), returns: "void" },

  // ── layout ─────────────────────────────────────────────────────────────
  { name: "layout.get", summary: "Get panes, sidebars and their sizes.", permission: "layout", tier: "read", params: EMPTY, returns: "LayoutInfo" },
  {
    name: "layout.split",
    summary: "Split a pane; the new pane opens Home.",
    permission: "layout",
    tier: "app",
    params: s.obj({ paneId: s.str("Pane id. Defaults to the focused pane."), side: s.str("Side of the new pane.", { enum: ["left", "right", "top", "bottom"] }) }, ["side"]),
    returns: "void",
  },
  { name: "layout.closePane", summary: "Close a pane and its tabs.", permission: "layout", tier: "app", params: s.obj({ paneId: s.str("Pane id.") }, ["paneId"]), returns: "void" },
  { name: "layout.toggleMaximize", summary: "Maximize a pane or restore it.", permission: "layout", tier: "app", params: s.obj({ paneId: s.str("Pane id. Defaults to the focused pane.") }), returns: "void" },
  {
    name: "layout.setPanels",
    summary: "Show/hide the sidebars and rail, resize them, or switch their tabs.",
    permission: "layout",
    tier: "app",
    params: s.obj({
      leftOpen: s.bool("Show the left sidebar."),
      rightOpen: s.bool("Show the right sidebar."),
      railOpen: s.bool("Show the rail."),
      leftWidth: s.int("Left sidebar width (220–420).", { minimum: 220, maximum: 420 }),
      rightWidth: s.int("Right sidebar width (240–440).", { minimum: 240, maximum: 440 }),
      leftTab: s.str("Left sidebar tab.", { enum: ["tree", "collections", "favorites", "recent", "calendar", "trash"] }),
      rightTab: s.str("Right sidebar tab.", { enum: ["outline", "blocks", "backlinks", "graph", "info", "assistant"] }),
    }),
    returns: "void",
  },
  {
    name: "layout.openOverlay",
    summary: "Open an app dialog (command palette, library, plugins, settings, workspaces) or close it.",
    permission: "layout",
    tier: "read",
    params: s.obj({ overlay: s.str("Dialog to open; \"none\" closes.", { enum: ["palette", "library", "plugins", "settings", "workspaces", "none"] }) }, ["overlay"]),
    returns: "void",
  },

  // ── search ─────────────────────────────────────────────────────────────
  {
    name: "search.query",
    summary: "Full-text search across the open workspace.",
    permission: "search.read",
    tier: "read",
    params: s.obj({ query: s.str("Search text.", { maxLength: 500, minLength: 1 }), limit: s.int("Maximum hits.", { minimum: 1, maximum: 50, default: 20 }) }, ["query"]),
    returns: "SearchHitInfo[]",
  },

  // ── assets ─────────────────────────────────────────────────────────────
  { name: "assets.pickImage", summary: "Ask the user to pick an image; returns its URL.", permission: "assets.write", tier: "content", callers: ["plugin"], params: EMPTY, returns: "string | null" },
  { name: "assets.pickFile", summary: "Ask the user to pick a file; returns its URL.", permission: "assets.write", tier: "content", callers: ["plugin"], params: EMPTY, returns: "string | null" },

  // ── plugin settings ────────────────────────────────────────────────────
  { name: "settings.get", summary: "Read the plugin's saved settings.", permission: "settings.read", tier: "read", callers: ["plugin"], params: EMPTY, returns: "Record<string, unknown>" },
  { name: "settings.set", summary: "Merge a patch into the plugin's saved settings.", permission: "settings.write", tier: "content", callers: ["plugin"], params: s.obj({ patch: s.map("Keys to set; null removes.") }, ["patch"]), returns: "Record<string, unknown>" },
  {
    name: "settings.options",
    summary: "The plugin's user options: saved values merged over the defaults of its declared fields.",
    details: "Fields come from manifest contributes.settings and settings.define. The user edits them in the plugin's Configure dialog (Plugins → Installed → Options, the palette's \"Configure <plugin>\", or settings.openOptions); each change raises settings:changed.",
    permission: "settings.read",
    tier: "read",
    callers: ["plugin"],
    params: EMPTY,
    returns: "Record<string, unknown>",
  },
  {
    name: "settings.define",
    summary: "Declare (replace) the fields of the plugin's Options screen at runtime.",
    permission: "settings.read",
    tier: "app",
    callers: ["plugin"],
    params: s.obj({ fields: s.arr("Fields, in order.", settingField, 40) }, ["fields"]),
    returns: "SettingFieldInfo[]",
  },

  {
    name: "settings.openOptions",
    summary: "Open the plugin's Configure dialog (its option fields and its custom options page).",
    details: "Users also reach it from Plugins → Installed, the command palette (\"Configure <plugin>\") and the right-click menu of the plugin's status widgets.",
    permission: null,
    tier: "app",
    callers: ["plugin"],
    params: EMPTY,
    returns: "void",
  },
  {
    name: "settings.setPage",
    summary: "Give the plugin's Configure dialog a custom HTML options page (null removes it).",
    details:
      "The page is a sandboxed view like a panel: it can call noteral.call('settings.options'), noteral.call('settings.set', …) and noteral.close() to dismiss the dialog. The plain option fields still show below it unless showFields is false. Register it again on every start (it isn't saved).",
    permission: null,
    tier: "app",
    callers: ["plugin"],
    params: s.obj({
      html: s.str("Page HTML (body content; scripts allowed). Empty or omitted removes the page.", { maxLength: 200_000 }),
      title: s.str("Dialog title. Default \"<plugin> options\".", { maxLength: 80 }),
      width: s.int("Dialog width in px (320-1000).", { minimum: 320, maximum: 1000 }),
      height: s.int("Page height in px (80-900). The view also resizes to its content.", { minimum: 80, maximum: 900 }),
      showFields: s.bool("Show the declared option fields under the page (default true)."),
      open: s.bool("Open the dialog right away."),
    }),
    returns: "void",
    example: "await noteral.settings.setPage({ html: '<h3>Hello</h3><button class=\"n-btn\" onclick=\"noteral.close()\">Done</button>' })",
  },

  // ── preferences ────────────────────────────────────────────────────────
  { name: "preferences.get", summary: "Read app preferences (theme, fonts, page width, autosave, …).", permission: "preferences", tier: "read", params: EMPTY, returns: "Preferences" },
  {
    name: "preferences.update",
    summary: "Change app preferences.",
    permission: "preferences",
    tier: "app",
    params: s.obj({
      theme: s.str("Theme.", { enum: ["light", "dark", "system"] }),
      editorFont: s.str("Reading font.", { enum: ["serif", "sans"] }),
      fontSize: s.int("Editor font size (15–20).", { minimum: 15, maximum: 20 }),
      lineHeight: s.num("Editor line height (1.45–1.9).", { minimum: 1.45, maximum: 1.9 }),
      pageWidth: s.int("Page width in px (640–900).", { minimum: 640, maximum: 900 }),
      fullWidth: s.bool("Use the full pane width."),
      autosaveDelay: s.int("Autosave delay in ms (300–2000).", { minimum: 300, maximum: 2000 }),
      spellcheck: s.bool("Spellcheck."),
      reduceMotion: s.bool("Reduce motion."),
      showStats: s.bool("Show word count in the status bar."),
    }),
    returns: "Preferences",
  },

  // ── appearance ─────────────────────────────────────────────────────────
  { name: "appearance.get", summary: "Get the current customizations (tokens, CSS snippets, component styles).", permission: "appearance", tier: "read", params: EMPTY, returns: "Customizations" },
  { name: "appearance.listTokens", summary: "List the design tokens with their default light and dark values.", permission: "appearance", tier: "read", params: EMPTY, returns: "TokenInfo[]" },
  { name: "appearance.listComponents", summary: "List the app components that can be styled or hidden.", permission: "appearance", tier: "read", params: EMPTY, returns: "ComponentInfo[]" },
  {
    name: "appearance.setTokens",
    summary: "Override design tokens (colors, fonts, radii, sizes) for light and/or dark.",
    details: "Keys are token names without the leading dashes, e.g. { accent: \"#2f6fdf\", \"radius-md\": \"12px\" }. A null value removes an override.",
    permission: "appearance",
    tier: "app",
    params: s.obj({ light: s.map("Token → CSS value for the light theme."), dark: s.map("Token → CSS value for the dark theme."), both: s.map("Token → CSS value for both themes."), layer: layerParam }),
    returns: "Customizations",
    example: `await app.appearance.setTokens({ both: { accent: "#2f6fdf" }, dark: { bg: "#111418" } });`,
  },
  {
    name: "appearance.styleComponent",
    summary: "Style or hide an app component (see appearance.listComponents).",
    details: "`css` is a list of declarations applied to the component's root, e.g. \"border-radius: 16px; background: var(--bg-sunken)\". Use `rules` for nested selectors.",
    permission: "appearance",
    tier: "app",
    params: s.obj(
      {
        component: s.str("Component id."),
        css: s.str("CSS declarations for the component root. \"\" clears.", { maxLength: 4000 }),
        rules: s.str("Extra CSS rules; `&` is replaced by the component selector.", { maxLength: 8000 }),
        hidden: s.bool("Hide the component."),
        layer: layerParam,
      },
      ["component"],
    ),
    returns: "Customizations",
  },
  {
    name: "appearance.addCss",
    summary: "Add or replace a named CSS snippet applied to the whole app.",
    permission: "appearance",
    tier: "app",
    params: s.obj(
      { id: s.str("Snippet id (letters, digits, dashes).", { maxLength: 48, minLength: 1 }), css: s.str("CSS.", { maxLength: 50_000 }), label: s.str("Human label.", { maxLength: 80 }), enabled: s.bool("Enabled.", { default: true }), layer: layerParam },
      ["id", "css"],
    ),
    returns: "Customizations",
  },
  { name: "appearance.removeCss", summary: "Remove a CSS snippet.", permission: "appearance", tier: "app", params: s.obj({ id: s.str("Snippet id."), layer: layerParam }, ["id"]), returns: "Customizations" },
  {
    name: "appearance.reset",
    summary: "Reset customizations (all, or only tokens, CSS snippets or component styles).",
    permission: "appearance",
    tier: "app",
    confirm: true,
    params: s.obj({ scope: s.str("What to reset.", { enum: ["all", "tokens", "css", "components"], default: "all" }), layer: layerParam }),
    returns: "Customizations",
  },
  {
    name: "appearance.listLayers",
    summary: "List customization layers: switchable bundles of looks, sidebar tabs, status widgets, block and page types.",
    details: "The assistant writes each chat's changes to its own layer; plugins get one too. Users see each one as a customization in the plugin manager (Plugins → Installed / Created), where it can be turned off, renamed, exported to a file or removed.",
    permission: "appearance",
    tier: "read",
    params: EMPTY,
    returns: "LayerInfo[]",
  },
  {
    name: "appearance.setLayer",
    summary: "Create a layer or change its name (rename it), description, on/off state, or how it shows in Plugins (icon, color, categories).",
    permission: "appearance",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Layer id (lowercase letters, digits, dots, dashes, colons).", { maxLength: 80, minLength: 1 }),
        name: s.str("Name.", { maxLength: 80 }),
        description: s.str("What it changes.", { maxLength: 400 }),
        enabled: s.bool("On or off."),
        icon: s.str("Icon in Plugins: a Lucide name such as \"palette\" or \"emoji:🎨\". \"\" restores the default.", { maxLength: 64 }),
        color: s.str("Icon tile colour, #rrggbb. \"\" uses the app accent.", { maxLength: 7 }),
        categories: s.arr("Up to 3 Plugins categories. [] lets Plugins place it by what it changes.", s.str("Category.", { enum: [...PLUGIN_CATEGORIES] }), 3),
      },
      ["id"],
    ),
    returns: "LayerInfo",
  },
  {
    name: "appearance.setLayerPermissions",
    summary: "Set the App API permissions a layer's HTML views (tabs, widgets, blocks, pages) run with.",
    details: "By default layer views can read pages, databases and the editor, navigate and notify. Granting write permissions lets their scripts change content.",
    permission: "appearance",
    tier: "app",
    confirm: true,
    params: s.obj({ id: s.str("Layer id."), permissions: s.arr("Permission ids.", s.str("Permission id."), 40) }, ["id", "permissions"]),
    returns: "LayerInfo",
  },
  { name: "appearance.removeLayer", summary: "Delete a layer and everything it adds.", permission: "appearance", tier: "app", confirm: true, params: s.obj({ id: s.str("Layer id.") }, ["id"]), returns: "void" },

  // ── commands ───────────────────────────────────────────────────────────
  { name: "commands.list", summary: "List every command in the command palette.", permission: null, tier: "read", params: s.obj({ query: s.str("Filter by title or category.") }), returns: "CommandInfo[]" },
  { name: "commands.execute", summary: "Run a command by id.", permission: "commands.execute", tier: "app", params: s.obj({ id: s.str("Command id.") }, ["id"]), returns: "void" },

  // ── ui ─────────────────────────────────────────────────────────────────
  {
    name: "ui.notify",
    summary: "Show a toast notification.",
    permission: "ui.notify",
    tier: "read",
    params: s.obj({ message: s.str("Message.", { maxLength: 300, minLength: 1 }), kind: s.str("Tone.", { enum: ["info", "success", "error"], default: "info" }) }, ["message"]),
    returns: "void",
  },
  {
    name: "ui.confirm",
    summary: "Ask the user to confirm something.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      { title: s.str("Title.", { maxLength: 120 }), message: s.str("Message.", { maxLength: 2000 }), confirmLabel: s.str("Confirm button label.", { maxLength: 40 }), danger: s.bool("Destructive styling.") },
      ["title"],
    ),
    returns: "boolean",
  },
  {
    name: "ui.prompt",
    summary: "Ask the user to type a value. Resolves to null when cancelled.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      { title: s.str("Title.", { maxLength: 120 }), message: s.str("Message.", { maxLength: 2000 }), placeholder: s.str("Placeholder.", { maxLength: 120 }), value: s.str("Initial value.", { maxLength: 2000 }), multiline: s.bool("Multi-line input.") },
      ["title"],
    ),
    returns: "string | null",
  },
  {
    name: "ui.pick",
    summary: "Ask the user to pick one item from a list. Resolves to the id or null.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        title: s.str("Title.", { maxLength: 120 }),
        items: s.arr("Choices.", s.obj({ id: s.str("Id."), label: s.str("Label.", { maxLength: 120 }), description: s.str("Hint.", { maxLength: 200 }) }, ["id", "label"]), 200),
      },
      ["title", "items"],
    ),
    returns: "string | null",
  },
  {
    name: "ui.ask",
    summary: "Ask the user one question, or several in rounds, with choices and/or a free-text answer, and wait for the reply.",
    details:
      "For the assistant this renders an inline question card in the chat; for plugins a dialog. Use it to clarify requirements or let the user choose between options instead of guessing. Pass `question` for one question. Pass `questions` (up to 8) to ask several in one go: the user answers them one after another with Back, Skip and Skip all, and `question` becomes an optional intro. Returns { answer, choices, cancelled }, plus `answers` (one { question, answer, choices, cancelled } per round) when `questions` was used.",
    permission: "ui.modal",
    tier: "read",
    params: s.obj({
      question: s.str("The question (with `questions`: an optional intro line).", { maxLength: 1000 }),
      options: s.arr("Choices.", s.obj({ label: s.str("Choice label.", { maxLength: 120 }), description: s.str("One-line explanation.", { maxLength: 300 }) }, ["label"]), 8),
      multiple: s.bool("Allow picking several choices.", { default: false }),
      allowText: s.bool("Allow a typed answer (always on when there are no options).", { default: true }),
      placeholder: s.str("Placeholder for the typed answer.", { maxLength: 120 }),
      questions: s.arr(
        "Several questions asked in rounds, one after another. Each takes the same fields as a single ask.",
        s.obj(
          {
            question: s.str("The question.", { maxLength: 1000, minLength: 1 }),
            options: s.arr("Choices.", s.obj({ label: s.str("Choice label.", { maxLength: 120 }), description: s.str("One-line explanation.", { maxLength: 300 }) }, ["label"]), 8),
            multiple: s.bool("Allow picking several choices.", { default: false }),
            allowText: s.bool("Allow a typed answer (always on when there are no options).", { default: true }),
            placeholder: s.str("Placeholder for the typed answer.", { maxLength: 120 }),
          },
          ["question"],
        ),
        8,
      ),
    }),
    returns: "AskResult",
  },
  {
    name: "ui.menu",
    summary: "Open a menu (context menu or dropdown) and wait for the choice. Resolves to the chosen item id, or null when dismissed.",
    details:
      "Items can have icons (emoji or Lucide names), hints (shortcuts), descriptions, check marks, danger styling, headers, separators (\"-\") and submenus (`children`, up to 3 levels). In a view use `noteral.menu(items, event)` or `noteral.menu(items, element)` — it positions the menu at the click or under the element, even from a small widget. Without a position the menu opens at the last pointer position.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        items: s.arr("Menu items.", menuEntry, 200),
        x: s.num("Open at this x (window, or frame coordinates from a view)."),
        y: s.num("Open at this y."),
        anchor: popupAnchor,
        placement: popupPlacement,
        width: s.int("Menu width in px.", { minimum: 140, maximum: 480 }),
        filter: s.bool("Show a filter box above the items (long lists).", { default: false }),
      },
      ["items"],
    ),
    returns: "string | null",
    example: 'const choice = await noteral.menu([{ id: "rename", label: "Rename", icon: "pencil" }, "-", { label: "Color", children: [{ id: "red", label: "Red" }, { id: "blue", label: "Blue" }] }, { id: "delete", label: "Delete", danger: true }], event);',
  },
  {
    name: "ui.showModal",
    summary: "Open a modal dialog that renders your HTML, and wait until it closes. Resolves to the value passed to noteral.close(value) (or noteral.setData), or null when dismissed.",
    details:
      "The modal runs the HTML in a sandboxed view with your permissions (it can call noteral.call / noteral.app.* like any view). `data` arrives as `noteral.props.data`. Set `bare` to draw your own header, `dismissible: false` to require noteral.close().",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        html: htmlView,
        title: s.str("Title (also the accessible name).", { maxLength: 120 }),
        subtitle: s.str("Line under the title.", { maxLength: 240 }),
        data: s.any("JSON passed to the view as noteral.props.data."),
        width: s.int("Max width in px (default 820).", { minimum: 240, maximum: 1400 }),
        height: s.int("Fixed height in px; omit to grow with the content.", { minimum: 80, maximum: 1200 }),
        dismissible: s.bool("Escape / backdrop / close button close it.", { default: true }),
        bare: s.bool("No header or padding around the view.", { default: false }),
      },
      ["html"],
    ),
    returns: "unknown",
    example: 'const result = await noteral.modal({ title: "Pick a color", width: 360, html: \'<button class="n-btn" onclick="noteral.close(\\\'red\\\')">Red</button>\' });',
  },
  {
    name: "ui.popover",
    summary: "Open a small floating panel with your HTML next to an element or point; it closes on outside click or Escape. Resolves to the value passed to noteral.close(value), or null.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        html: htmlView,
        data: s.any("JSON passed to the view as noteral.props.data."),
        x: s.num("Open at this x."),
        y: s.num("Open at this y."),
        anchor: popupAnchor,
        placement: popupPlacement,
        offset: s.int("Gap to the anchor in px (default 4).", { minimum: -40, maximum: 80 }),
        width: s.int("Width in px (default 300).", { minimum: 120, maximum: 900 }),
        height: s.int("Fixed height in px; omit to grow with the content.", { minimum: 40, maximum: 900 }),
        maxHeight: s.int("Cap for a growing popover (default 70% of the window).", { minimum: 40, maximum: 2000 }),
        name: s.str("Your name for it: opening the same name again replaces it, and ui.updatePopover / ui.closePopups can target it.", { maxLength: 64 }),
        toggle: s.bool("With a name: close it instead if it is already open (a status widget's click)."),
        bare: s.bool("No background, border, radius or shadow — your HTML paints the whole panel (transparent popovers, custom shapes)."),
        persistent: s.bool("Outside clicks don't close it (Escape, noteral.close or a toggle do)."),
        escape: s.bool("Escape closes it (default true)."),
      },
      ["html"],
    ),
    returns: "unknown",
    details:
      "A popover opened from inside another popover keeps its parent open. Opening one closes your other non-persistent popovers. Plugin code without a view can anchor to \"status:<widget id>\" or the `anchor` a status command receives.",
    example: 'button.onclick = () => noteral.popover({ html: "<p>Details…</p>", width: 260, name: "details", toggle: true }, button);',
  },
  {
    name: "ui.updatePopover",
    summary: "Change an open popover by name: new data (sent to the view as props, no reload), html, size or position. Returns false when it isn't open.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        name: s.str("The name it was opened with.", { maxLength: 64 }),
        data: s.any("New noteral.props.data."),
        html: htmlView,
        anchor: popupAnchor,
        placement: popupPlacement,
        width: s.int("Width in px.", { minimum: 120, maximum: 900 }),
        height: s.int("Height in px.", { minimum: 40, maximum: 900 }),
      },
      ["name"],
    ),
    returns: "boolean",
  },
  {
    name: "ui.closePopups",
    summary: "Close every modal and popover you opened, or only the popover with `name`.",
    permission: "ui.modal",
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ name: s.str("Only this named popover.", { maxLength: 64 }) }),
    returns: "void",
  },
  {
    name: "ui.setStatus",
    summary: "Show text in the status bar (declare the item in manifest.contributes.statusItems or by id).",
    permission: "ui.status",
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ itemId: s.str("Status item id."), text: s.str("Text; \"\" hides it.", { maxLength: 160 }), title: s.str("Tooltip.", { maxLength: 200 }) }, ["itemId", "text"]),
    returns: "void",
  },
  {
    name: "ui.setPanel",
    summary: "Render a sidebar panel from Markdown, with optional action buttons.",
    details: "Buttons raise the panel:action event with the action id.",
    permission: "ui.panel",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        panelId: s.str("Panel id."),
        title: s.str("Panel title.", { maxLength: 80 }),
        markdown: s.str("Panel content.", { maxLength: 20_000 }),
        actions: s.arr("Buttons.", s.obj({ id: s.str("Action id."), label: s.str("Label.", { maxLength: 40 }), primary: s.bool("Primary style.") }, ["id", "label"]), 6),
      },
      ["panelId", "markdown"],
    ),
    returns: "void",
  },
  {
    name: "ui.addStyles",
    summary: "Add CSS for the plugin's own look (replaces the plugin's previous styles).",
    permission: "ui.styles",
    tier: "app",
    callers: ["plugin"],
    params: s.obj({ css: s.str("CSS.", { maxLength: 100_000 }) }, ["css"]),
    returns: "void",
  },

  // ── clipboard ──────────────────────────────────────────────────────────
  { name: "clipboard.readText", summary: "Read text from the clipboard.", permission: "clipboard", tier: "read", params: EMPTY, returns: "string" },
  { name: "clipboard.writeText", summary: "Copy text to the clipboard.", permission: "clipboard", tier: "content", params: s.obj({ text: s.str("Text.", { maxLength: 1_000_000 }) }, ["text"]), returns: "void" },

  // ── web & network ─────────────────────────────────────────────────────
  {
    name: "web.search",
    summary: "Search the web (free, no API key). Returns titles, URLs and snippets.",
    details: "Uses DuckDuckGo with Wikipedia as a fallback. Fetch a result's URL with web.fetch to read it.",
    permission: "network",
    tier: "read",
    params: s.obj({ query: s.str("Search query.", { maxLength: 400, minLength: 1 }), limit: s.int("Maximum results.", { minimum: 1, maximum: 20, default: 8 }) }, ["query"]),
    returns: "WebSearchResult",
  },
  {
    name: "web.fetch",
    summary: "Fetch a web page and return its readable text, title and links.",
    permission: "network",
    tier: "read",
    params: s.obj({ url: s.str("http(s) URL.", { maxLength: 4000, minLength: 1 }), maxChars: s.int("Maximum characters of text.", { minimum: 500, maximum: 100_000, default: 20_000 }) }, ["url"]),
    returns: "WebPage",
  },
  {
    name: "web.searchImages",
    summary: "Search openly licensed photos (free, no API key). Returns image URLs with size, creator and license.",
    details: "Uses Openverse with Wikimedia Commons as a fallback. orientation \"landscape\" suits page covers. Pass a result's url to pages.setCover, or put it in Markdown as an image. Credit the creator when the license asks for it.",
    permission: "network",
    tier: "read",
    params: s.obj(
      {
        query: s.str("What the image should show, e.g. \"misty mountain lake\".", { maxLength: 300, minLength: 1 }),
        orientation: s.str("Shape of the image.", { enum: ["any", "landscape", "portrait", "square"], default: "any" }),
        limit: s.int("Maximum results.", { minimum: 1, maximum: 30, default: 8 }),
      },
      ["query"],
    ),
    returns: "WebImageSearchResult",
    example: `const { results } = await app.web.searchImages({ query: "misty mountain lake", orientation: "landscape" });\nawait app.pages.setCover({ pageId, cover: results[0].url });`,
  },
  {
    name: "network.request",
    summary: "Make an HTTP request (any method, headers and body) through the app.",
    details: "Requests to localhost and private networks are blocked unless the plugin holds network.local (e.g. to talk to Ollama or a home server). Send binary bodies base64 encoded with bodyEncoding \"base64\"; binary responses come back base64 encoded (encoding \"base64\"). Responses over 3 MB are truncated.",
    permission: "network",
    tier: "read",
    callers: ["plugin"],
    params: s.obj(
      {
        url: s.str("http(s) URL.", { maxLength: 4000, minLength: 1 }),
        method: s.str("HTTP method.", { enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"], default: "GET" }),
        headers: s.map("Request headers.", { type: "string" }),
        body: s.str("Request body (text, or base64 with bodyEncoding \"base64\").", { maxLength: 4_000_000 }),
        bodyEncoding: s.str("How body is encoded.", { enum: ["text", "base64"], default: "text" }),
        timeoutMs: s.int("Milliseconds before giving up.", { minimum: 1000, maximum: 30000, default: 30000 }),
      },
      ["url"],
    ),
    returns: "HttpResponse",
  },

  // ── sidebar ───────────────────────────────────────────────────────────
  {
    name: "sidebar.list",
    summary: "List the right sidebar's tab groups (stacked panels) and every available tab.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "SidebarInfo",
  },
  {
    name: "sidebar.setTab",
    summary: "Add or update a right-sidebar tab with Markdown (+ buttons) or a full HTML view.",
    details:
      "Tabs from plugins live while the plugin runs; tabs from the assistant are saved in the chat's customization layer. A new tab is added to the first group unless `group` says otherwise; `split: true` opens it in a new group below.",
    permission: "ui.panel",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Tab id, unique for this plugin or layer (letters, digits, dots, dashes).", { maxLength: 64, minLength: 1 }),
        title: s.str("Tab title.", { maxLength: 60, minLength: 1 }),
        icon: iconParam,
        markdown: s.str("Markdown content.", { maxLength: 40_000 }),
        actions: panelActions,
        html: htmlView,
        open: s.bool("Show the sidebar and activate the tab.", { default: false }),
        split: s.bool("Open in a new group below the others.", { default: false }),
        layer: layerParam,
      },
      ["id", "title"],
    ),
    returns: "SidebarTabInfo",
    example: `await app.sidebar.setTab({ id: "tasks", title: "Tasks", icon: "list-checks", html: "<ul id=list class=n-list></ul><script>noteral.app.databases.queryRows({databaseId:'…'}).then(r=>list.innerHTML=r.map(x=>'<li>'+x.title).join(''))</script>", open: true });`,
  },
  { name: "sidebar.removeTab", summary: "Remove a tab added with sidebar.setTab.", permission: "ui.panel", tier: "app", params: s.obj({ id: s.str("Tab id."), layer: layerParam }, ["id"]), returns: "void" },
  {
    name: "sidebar.openTab",
    summary: "Show the right sidebar and activate a tab (built-in: outline, backlinks, info, assistant).",
    permission: "layout",
    tier: "read",
    params: s.obj({ id: s.str("Tab id or key (see sidebar.list)."), split: s.bool("Move it into a new group below.", { default: false }) }, ["id"]),
    returns: "void",
  },
  {
    name: "sidebar.setLayout",
    summary: "Arrange the right sidebar: stacked groups of tabs, their order, sizes and active tabs.",
    details: "Each group is a panel with its own tab strip; groups stack top to bottom and `size` is a relative height. Tabs not listed stay in the last group.",
    permission: "layout",
    tier: "app",
    params: s.obj(
      {
        groups: s.arr(
          "Groups, top to bottom (max 6).",
          s.obj({ tabs: s.arr("Tab keys in order.", s.str("Tab key."), 40), active: s.str("Active tab key."), size: s.num("Relative height (default 1).", { minimum: 0.1, maximum: 10 }) }, ["tabs"]),
          6,
        ),
        width: s.int("Sidebar width in px.", { minimum: 240, maximum: 900 }),
      },
      ["groups"],
    ),
    returns: "SidebarInfo",
  },
  {
    name: "sidebar.moveTab",
    summary: "Move a tab to another group (or a new group) and position.",
    permission: "layout",
    tier: "app",
    params: s.obj({ id: s.str("Tab key."), group: s.int("Target group index; -1 = new group at the bottom.", { minimum: -1, maximum: 5 }), index: s.int("Position in the group.", { minimum: 0, maximum: 40 }) }, ["id", "group"]),
    returns: "SidebarInfo",
  },

  // ── status bar ────────────────────────────────────────────────────────
  { name: "statusBar.list", summary: "List status bar widgets (built-in and custom).", permission: null, tier: "read", params: EMPTY, returns: "StatusWidgetInfo[]" },
  {
    name: "statusBar.setWidget",
    summary: "Add or replace a status bar widget: text with an icon, badge, colours and progress, or a small HTML view; a click runs a command or opens a popup next to it.",
    details:
      'HTML widgets render in a 22px-high sandboxed frame and can call the App API with the owner\'s permissions; width "auto" fits their content, "fill" or "100%" takes all the free space of the bar (the other side shrinks to its content). `popup` opens your HTML in a popover anchored to the widget (a second click closes it). Plugin commands run from a widget get { source: "status", widget, anchor } as their argument. Use statusBar.updateWidget for live values.',
    permission: "ui.status",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Widget id.", { maxLength: 64, minLength: 1 }),
        text: s.str("Text.", { maxLength: 160 }),
        tooltip: s.str("Tooltip.", { maxLength: 300 }),
        icon: iconParam,
        html: htmlView,
        width: statusWidth,
        side: s.str("Side.", { enum: ["left", "center", "right"], default: "right" }),
        order: s.int("Order (lower first).", { minimum: -100, maximum: 100, default: 0 }),
        command: s.str("Command id to run on click (see commands.list).", { maxLength: 200 }),
        ...statusWidgetLook,
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "StatusWidgetInfo",
  },
  {
    name: "statusBar.updateWidget",
    summary: "Change some fields of one of your status widgets (text, badge, progress, data, popup…) without resending it; null removes a field.",
    details: "Cheap enough for live values (timers, counters, sync progress). HTML widgets receive a changed `data` as noteral.props.data without reloading.",
    permission: "ui.status",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Widget id.", { maxLength: 64, minLength: 1 }),
        text: s.str("Text.", { maxLength: 160 }),
        tooltip: s.str("Tooltip.", { maxLength: 300 }),
        icon: iconParam,
        html: htmlView,
        width: statusWidth,
        side: s.str("Side.", { enum: ["left", "center", "right"] }),
        order: s.int("Order (lower first).", { minimum: -100, maximum: 100 }),
        command: s.str("Command id to run on click.", { maxLength: 200 }),
        ...statusWidgetLook,
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "unknown",
  },
  {
    name: "ui.listOverlays",
    summary: "List floating overlays (yours and others'), with owner, position and stack.",
    permission: "ui.overlay",
    tier: "app",
    params: s.obj({}),
    returns: "unknown",
  },
  {
    name: "ui.setOverlay",
    summary: "Create or replace a floating overlay: your HTML view pinned above the app (a HUD, timer, mini player, sticky note, toast area or full-screen effect).",
    details:
      "Overlays sit in a layer over every pane and don't move the layout. position picks a corner/edge/center or \"full\" (covers the window); x/y offset from it. interactive:false lets clicks pass through (pure decoration/visual effects). draggable adds a grip the user drags (remembered; double-click the grip resets). chrome adds the app's card border and shadow. stack \"top\" puts it above menus and dialogs too (use sparingly). The view gets props.data and the overlay's own id; ui.updateOverlay changes fields without reloading the view.",
    permission: "ui.overlay",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Overlay id (letters, digits, dots, dashes, underscores).", { maxLength: 64, minLength: 1 }),
        html: htmlView,
        title: s.str("Name shown on the drag grip and to screen readers.", { maxLength: 80 }),
        position: s.str("Where it's pinned.", { enum: ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right", "full"], default: "bottom-right" }),
        x: s.int("Horizontal offset in px from the position (positive moves inward).", { minimum: -4000, maximum: 4000 }),
        y: s.int("Vertical offset in px from the position (positive moves inward).", { minimum: -4000, maximum: 4000 }),
        width: { description: "Width: px (8-8000) or \"NN%\" of the window. Default 280 (full: 100%).", anyOf: [{ type: "integer", minimum: 8, maximum: 8000 }, { type: "string", maxLength: 8 }] },
        height: { description: "Height: px, \"NN%\" of the window, or \"auto\" (default: fits the content).", anyOf: [{ type: "integer", minimum: 8, maximum: 8000 }, { type: "string", maxLength: 8 }] },
        interactive: s.bool("false: clicks pass through to the app underneath.", { default: true }),
        draggable: s.bool("Show a grip so the user can move it.", { default: false }),
        chrome: s.bool("Card border, background and shadow around the view.", { default: false }),
        opacity: s.num("Opacity 0.05-1.", { minimum: 0.05, maximum: 1 }),
        stack: s.str("app (default): above the app, below menus/popovers/dialogs. top: above everything.", { enum: ["app", "top"] }),
        hidden: s.bool("Keep it registered but hidden.", { default: false }),
        order: s.int("Stacking order among overlays (higher on top).", { minimum: -100, maximum: 100 }),
        data: s.json("Passed to the view as noteral.props.data."),
        layer: layerParam,
      },
      ["id", "html"],
    ),
    returns: "unknown",
  },
  {
    name: "ui.updateOverlay",
    summary: "Change some fields of one of your overlays (data, position, hidden, opacity…); null removes a field. A changed data reaches the view as props without reloading.",
    permission: "ui.overlay",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Overlay id.", { maxLength: 64, minLength: 1 }),
        html: htmlView,
        title: s.str("Title.", { maxLength: 80 }),
        position: s.str("Position.", { enum: ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right", "full"] }),
        x: s.int("X offset.", { minimum: -4000, maximum: 4000 }),
        y: s.int("Y offset.", { minimum: -4000, maximum: 4000 }),
        width: { description: "Width (px or NN%).", anyOf: [{ type: "integer", minimum: 8, maximum: 8000 }, { type: "string", maxLength: 8 }] },
        height: { description: "Height (px, NN% or auto).", anyOf: [{ type: "integer", minimum: 8, maximum: 8000 }, { type: "string", maxLength: 8 }] },
        interactive: s.bool("Clickable."),
        draggable: s.bool("Draggable."),
        chrome: s.bool("Card chrome."),
        opacity: s.num("Opacity.", { minimum: 0.05, maximum: 1 }),
        stack: s.str("Stack.", { enum: ["app", "top"] }),
        hidden: s.bool("Hidden."),
        order: s.int("Order.", { minimum: -100, maximum: 100 }),
        data: s.json("New props.data."),
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "unknown",
  },
  { name: "ui.removeOverlay", summary: "Remove one of your floating overlays.", permission: "ui.overlay", tier: "app", params: s.obj({ id: s.str("Overlay id."), layer: layerParam }, ["id"]), returns: "void" },
  {
    name: "databases.listPropertyTypes",
    summary: "List the custom database property types plugins and layers registered (use one with type \"custom\" + customType).",
    permission: "databases.read",
    tier: "app",
    params: s.obj({}),
    returns: "unknown",
  },
  {
    name: "databases.registerPropertyType",
    summary: "Register a new database property type with its own cell look, editor and per-property options (ratings, progress, tags, colors, money, links…).",
    details:
      "valueType (text, number, checkbox, date) decides how values sort, filter, group and calculate. render is a cell template: {{value}}, {{text}}, {{config.key}}, {{row.title}}, filters {{value | percent}} (upper, lower, fixed:n, round:n, number, date, default:x, truncate:n, times:n, divide:n, plus:n, minus:n, min:n, max:n, clamp01, join:\", \", length, json), blocks {{#if value >= 3}}…{{else}}…{{/if}}, {{#unless empty}}, {{#each value}}{{this}}{{/each}}, {{#repeat config.max}}{{@number}}{{/repeat}}. Output is escaped and sanitized (no script, no remote loads) and shown in a shadow root styled by css (theme variables like var(--accent) work). In a cell, clicking an element with data-value=\"json\" sets the value (add data-toggle to clear it when it's already set); data-edit opens the editor. editor is an HTML view in a popover: props { value, raw, config, property, row }; noteral.setData(v) saves, noteral.close(v?) saves (if given) and closes. Without editor, the value type's built-in editor is used. config fields (like plugin settings: toggle, text, number, slider, select, color…) appear in the property's menu. SDK plugins can render cells in their worker instead (registerPropertyType({ render: (ctx) => html })).",
    permission: "databases.read",
    tier: "app",
    params: s.obj(
      {
        type: s.str("Type id stored in databases — keep it stable (lowercase letters, digits, dots, dashes, underscores).", { maxLength: 64, minLength: 1 }),
        title: s.str("Name in the type picker.", { maxLength: 60 }),
        icon: iconParam,
        description: s.str("Shown in the type picker.", { maxLength: 200 }),
        valueType: s.str("How values behave.", { enum: ["text", "number", "checkbox", "date"], default: "text" }),
        render: s.str("Cell template (see details).", { maxLength: 40_000 }),
        css: s.str("CSS for cells (scoped to the cell's shadow root).", { maxLength: 40_000 }),
        editor: htmlView,
        editorWidth: s.int("Editor popover width in px.", { minimum: 120, maximum: 900 }),
        editorHeight: s.int("Editor's initial height in px.", { minimum: 40, maximum: 900 }),
        config: s.arr("Per-property options: { key, type (toggle, text, textarea, number, slider, select, color), label, description?, default?, options?, min?, max?, step? }.", s.json("Field"), 20),
        defaultValue: s.json("Value shown for rows that have none."),
        align: s.str("Cell alignment.", { enum: ["start", "center", "end"] }),
        renderer: s.bool("The plugin renders cells itself (set by the SDK when render is a function).", { default: false }),
        layer: layerParam,
      },
      ["type"],
    ),
    returns: "unknown",
  },
  { name: "databases.unregisterPropertyType", summary: "Remove a property type you registered (existing values are kept and show as plain text).", permission: "databases.read", tier: "app", params: s.obj({ type: s.str("Type id."), layer: layerParam }, ["type"]), returns: "void" },
  { name: "statusBar.removeWidget", summary: "Remove a status bar widget.", permission: "ui.status", tier: "app", params: s.obj({ id: s.str("Widget id."), layer: layerParam }, ["id"]), returns: "void" },
  {
    name: "statusBar.getLayout",
    summary: "The status bar layout in effect (separators, gap, height, per-item hidden/side/order/width) and every item with where it shows now.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "StatusBarLayoutInfo",
  },
  {
    name: "statusBar.configure",
    summary: "Customize the whole status bar: hide/move/reorder/resize any item (built-in or custom), separators between items, gap, height, padding, text size, or hide the bar.",
    details:
      "Item keys come from statusBar.list (built-ins: builtin:save, builtin:stats, builtin:plugins, builtin:page, builtin:clock, builtin:local; a short id like \"save\" or your own widget id also works). Separators default to none. Widths: px number, \"auto\", \"fill\" (takes free space) or \"NN%\" of the bar. Changes merge with the current layout; reset: true starts over. Plugins write their own layer (applies while they run); the assistant writes its chat layer, or the user's settings with layer: \"base\".",
    permission: "ui.status",
    tier: "app",
    params: s.obj({
      separator: s.str("What goes between items.", { enum: ["none", "line", "dot", "slash", "space"] }),
      gap: s.int("Space between items, px.", { minimum: 0, maximum: 48 }),
      height: s.int("Bar height, px.", { minimum: 16, maximum: 48 }),
      padding: s.int("Side padding, px.", { minimum: 0, maximum: 48 }),
      fontSize: s.num("Text size, px.", { minimum: 8, maximum: 16 }),
      hidden: s.bool("Hide the whole status bar."),
      items: s.map("Per item: { hidden?, side?: left|center|right, order? (-1000..1000), width?, align?: start|center|end }, keyed by item key."),
      reset: s.bool("Clear this target's layout first.", { default: false }),
      layer: layerParam,
    }),
    returns: "StatusBarLayoutInfo",
    example: 'await noteral.app.statusBar.configure({ separator: "line", items: { "builtin:save": { side: "right", order: 100 }, "builtin:clock": { hidden: false } } });',
  },
  {
    name: "statusBar.setItem",
    summary: "Show, hide, move, reorder or resize one status bar item (built-in or custom).",
    permission: "ui.status",
    tier: "app",
    params: s.obj(
      {
        key: s.str("Item key or id (see statusBar.list).", { maxLength: 200, minLength: 1 }),
        hidden: s.bool("Hide it."),
        side: s.str("Side.", { enum: ["left", "center", "right"] }),
        order: s.int("Order (lower first).", { minimum: -1000, maximum: 1000 }),
        width: statusWidth,
        align: s.str("Content alignment within its width.", { enum: ["start", "center", "end"] }),
        layer: layerParam,
      },
      ["key"],
    ),
    returns: "StatusBarLayoutInfo",
  },

  // ── rail ────────────────────────────────────────────────────────────────
  {
    name: "rail.list",
    summary: "List the rail buttons (built-in and added by plugins or layers) with where each shows now: group, order, position and whether it is hidden.",
    details:
      "Built-in keys: builtin:tree (page tree), builtin:browser, builtin:graph (graph view), builtin:today (today's daily note), builtin:terminal (a system terminal tab), builtin:plugins, builtin:settings, builtin:workspaces. Added buttons use their contribution key (\"plugin:<plugin id>:<id>\"). Order is top group first, then bottom, then hidden buttons.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "RailItemInfo[]",
    example: 'const hidden = (await noteral.app.rail.list()).filter((button) => button.hidden);',
  },
  {
    name: "rail.setItem",
    summary: "Add or replace a button on the left rail: an icon with a tooltip and an optional badge; a click runs a command, opens a popover next to it or shows one of your sidebar tabs.",
    details:
      "Give exactly what a click should do: `command` (an app command id, or one of your plugin's commands, which then gets { source: \"rail\", item, anchor }), `popup` (your HTML in a popover beside the button; a second click closes it) or `tab` (a sidebar tab id or key; the button shows pressed while that tab is open and a second click closes the sidebar). Buttons go to the top group after the built-ins unless `group`/`order` say otherwise (built-ins use orders 10, 20, 30); the user's own rail layout always wins. At most 6 buttons per plugin or layer. Use rail.updateItem for badges and live state.",
    permission: "ui.rail",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id (letters, digits, dots, dashes, underscores).", { maxLength: 64, minLength: 1 }),
        title: s.str("Name, shown as the tooltip and in the Customize rail list.", { maxLength: 60, minLength: 1 }),
        icon: iconParam,
        tooltip: s.str("Longer hover text (defaults to the title).", { maxLength: 300 }),
        group: s.str("Rail group.", { enum: ["top", "bottom"], default: "top" }),
        order: s.int("Order within the group (lower first; built-ins use 10, 20, 30).", { minimum: -1000, maximum: 1000, default: 50 }),
        command: s.str("Command id to run on click (see commands.list).", { maxLength: 160 }),
        popup: s.any("Popover opened by a click, beside the button: { html, width?, height?, placement?, bare?, persistent?, data? } (or just the html string). Default placement: right-start."),
        tab: s.str("Sidebar tab to show on click: a tab id (yours first) or key from sidebar.list.", { maxLength: 200 }),
        badge: s.any("Small pill on the button's corner: a count or short label (max 12 chars)."),
        tone: s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] }),
        active: s.bool("Draw the button pressed (e.g. while your panel is open)."),
        layer: layerParam,
      },
      ["id", "title", "icon"],
    ),
    returns: "RailItemInfo",
    example: 'await noteral.app.rail.setItem({ id: "inbox", title: "Inbox", icon: "inbox", tab: "inbox", badge: 3, tone: "accent" });',
  },
  {
    name: "rail.updateItem",
    summary: "Change some fields of one of your rail buttons (badge, icon, title, active, action…) without resending it; null removes a field.",
    details: "Cheap enough for live counts. title and icon can be changed but not removed, and the button must keep a command, popup or tab.",
    permission: "ui.rail",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id.", { maxLength: 64, minLength: 1 }),
        title: s.str("Name.", { maxLength: 60 }),
        icon: iconParam,
        tooltip: s.str("Hover text.", { maxLength: 300 }),
        group: s.str("Rail group.", { enum: ["top", "bottom"] }),
        order: s.int("Order within the group.", { minimum: -1000, maximum: 1000 }),
        command: s.str("Command id to run on click.", { maxLength: 160 }),
        popup: s.any("Popover opened by a click (see rail.setItem)."),
        tab: s.str("Sidebar tab to show on click.", { maxLength: 200 }),
        badge: s.any("Badge text or count (null removes it)."),
        tone: s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] }),
        active: s.bool("Draw the button pressed."),
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "unknown",
    example: 'await noteral.app.rail.updateItem({ id: "inbox", badge: unread || null });',
  },
  {
    name: "rail.removeItem",
    summary: "Remove one of your rail buttons. Built-in buttons can't be removed; hide them with rail.setItemLayout.",
    permission: "ui.rail",
    tier: "app",
    params: s.obj({ id: s.str("Button id."), layer: layerParam }, ["id"]),
    returns: "void",
  },
  {
    name: "rail.getLayout",
    summary: "The rail layout in effect (per-button group/order/hidden overrides) and every button with where it shows now.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "RailLayoutInfo",
  },
  {
    name: "rail.configure",
    summary: "Customize the whole rail: move any button (built-in or added) between the top and bottom groups, reorder or hide it; reset: true restores the default rail.",
    details:
      "Item keys come from rail.list (built-ins: builtin:tree, builtin:browser, builtin:graph, builtin:today, builtin:terminal, builtin:plugins, builtin:settings, builtin:workspaces; a short id like \"graph\" or your own button id also works). Settings (builtin:settings) can be moved but never hidden, so the user can always get back. Changes merge with the current layout; reset: true starts over. Plugins write their own layer (applies while they run, under the user's own layout); the assistant writes its chat layer, or the user's settings with layer: \"base\".",
    permission: "ui.rail",
    tier: "app",
    params: s.obj({
      items: s.map("Per button: { group?: top|bottom, order? (-1000..1000, lower first), hidden? }, keyed by button key."),
      reset: s.bool("Clear this target's rail layout first.", { default: false }),
      layer: layerParam,
    }),
    returns: "RailLayoutInfo",
    example: 'await noteral.app.rail.configure({ items: { "builtin:browser": { hidden: true }, "builtin:graph": { group: "bottom", order: 5 } } });',
  },
  {
    name: "rail.setItemLayout",
    summary: "Show, hide or move one rail button (built-in or added): change its group, give it an order, or put it at an index among the visible buttons of its group.",
    details: "`index` (0 = first) renumbers the group's visible buttons 10, 20, 30… so it lands exactly there; use either index or order. Settings can't be hidden.",
    permission: "ui.rail",
    tier: "app",
    params: s.obj(
      {
        key: s.str("Button key or id (see rail.list).", { maxLength: 200, minLength: 1 }),
        group: s.str("Rail group.", { enum: ["top", "bottom"] }),
        order: s.int("Order within the group (lower first).", { minimum: -1000, maximum: 1000 }),
        index: s.int("Position among the group's visible buttons, 0 = first.", { minimum: 0, maximum: 100 }),
        hidden: s.bool("Hide it (false shows it again)."),
        layer: layerParam,
      },
      ["key"],
    ),
    returns: "RailLayoutInfo",
    example: 'await noteral.app.rail.setItemLayout({ key: "builtin:graph", group: "top", index: 0 });',
  },

  // ── top bar ─────────────────────────────────────────────────────────────
  {
    name: "topBar.list",
    summary: "List the top bar items (built-in and added by plugins or layers) with where each shows now: side, order, position and whether it is hidden.",
    details:
      "Built-in keys: builtin:sidebarLeft (left sidebar toggle), builtin:search (the search box), builtin:assistant (the AI button; it joins the search box while it directly follows it), builtin:sidebarRight (inspector toggle). Added buttons use their contribution key (\"plugin:<plugin id>:<id>\"). The window controls and the focus-mode exit button aren't items and always show. Order is left, center, right, then hidden items.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "TopBarItemInfo[]",
    example: 'const items = await noteral.app.topBar.list();',
  },
  {
    name: "topBar.setItem",
    summary: "Add or replace a button on the top bar: an icon (and optional label) with a tooltip and badge; a click runs a command, opens a popover under it or shows one of your sidebar tabs.",
    details:
      "Give what a click should do: `command` (an app command id, or one of your plugin's commands, which then gets { source: \"topBar\", item, anchor }), `popup` (your HTML in a popover under the button; a second click closes it) or `tab` (a sidebar tab id or key; the button shows pressed while it is open). Buttons go to the right side unless `side` says otherwise, after the built-ins (they use orders 10 and 20); the user's own top bar layout always wins. At most 6 buttons per plugin or layer. Use topBar.updateItem for badges and live state.",
    permission: "ui.topbar",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id (letters, digits, dots, dashes, underscores).", { maxLength: 64, minLength: 1 }),
        title: s.str("Name, shown as the tooltip and in the right-click menu.", { maxLength: 60, minLength: 1 }),
        icon: iconParam,
        label: s.str("Short text after the icon (keep it to a word or two).", { maxLength: 24 }),
        tooltip: s.str("Longer hover text (defaults to the title).", { maxLength: 300 }),
        side: topBarSide,
        order: s.int("Order within the side (lower first; built-ins use 10, 20).", { minimum: -1000, maximum: 1000, default: 50 }),
        command: s.str("Command id to run on click (see commands.list).", { maxLength: 160 }),
        popup: s.any("Popover opened by a click, under the button: { html, width?, height?, placement?, bare?, persistent?, data? } (or just the html string). Default placement: bottom-end."),
        tab: s.str("Sidebar tab to show on click: a tab id (yours first) or key from sidebar.list.", { maxLength: 200 }),
        badge: s.any("Small pill on the button's corner: a count or short label (max 12 chars)."),
        tone: s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] }),
        active: s.bool("Draw the button pressed (e.g. while your panel is open)."),
        layer: layerParam,
      },
      ["id", "title", "icon"],
    ),
    returns: "TopBarItemInfo",
    example: 'await noteral.app.topBar.setItem({ id: "sync", title: "Sync now", icon: "refresh-cw", side: "right", command: "sync" });',
  },
  {
    name: "topBar.updateItem",
    summary: "Change some fields of one of your top bar buttons (badge, icon, label, active, action…) without resending it; null removes a field.",
    details: "Cheap enough for live counts. title and icon can be changed but not removed, and the button must keep a command, popup or tab.",
    permission: "ui.topbar",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id.", { maxLength: 64, minLength: 1 }),
        title: s.str("Name.", { maxLength: 60 }),
        icon: iconParam,
        label: clearable(s.str("Short text after the icon.", { maxLength: 24 })),
        tooltip: clearable(s.str("Hover text.", { maxLength: 300 })),
        side: topBarSide,
        order: s.int("Order within the side.", { minimum: -1000, maximum: 1000 }),
        command: clearable(s.str("Command id to run on click.", { maxLength: 160 })),
        popup: clearable(s.any("Popover opened by a click (see topBar.setItem).")),
        tab: clearable(s.str("Sidebar tab to show on click.", { maxLength: 200 })),
        badge: clearable(s.any("Badge text or count.")),
        tone: clearable(s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] })),
        active: clearable(s.bool("Draw the button pressed.")),
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "unknown",
    example: 'await noteral.app.topBar.updateItem({ id: "sync", badge: pending || null, tone: "warning" });',
  },
  {
    name: "topBar.removeItem",
    summary: "Remove one of your top bar buttons. Built-in items can't be removed; hide them with topBar.setItemLayout.",
    permission: "ui.topbar",
    tier: "app",
    params: s.obj({ id: s.str("Button id."), layer: layerParam }, ["id"]),
    returns: "void",
  },
  {
    name: "topBar.getLayout",
    summary: "The top bar layout in effect (per-item side/order/hidden overrides), its style fields, and every item with where it shows now.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "TopBarLayoutInfo",
  },
  {
    name: "topBar.configure",
    summary: "Customize the whole top bar: move any item (built-in or added) between the left, center and right, reorder or hide it, and set its height, background, border, padding, gaps and search width; reset: true restores the default top bar.",
    details:
      "Item keys come from topBar.list (built-ins: builtin:sidebarLeft, builtin:search, builtin:assistant, builtin:sidebarRight; a short id like \"search\" or your own button id also works). Style fields are the \"topbar\" region of layout.setChrome: height (28-80 px), background, border, color (colours: hex, rgb()/hsl(), var(--token), color-mix() or a name), paddingX (0-48), gap (0-32), itemGap (0-24), searchWidth (160-800) and search (\"full\" or \"compact\"); null clears one. Changes merge with the current layout; reset: true clears this target's top bar layout and style first. Plugins write their own layer (applies while they run, so it reverts when the plugin is turned off); the assistant writes its chat layer, or the user's settings with layer: \"base\".",
    permission: "ui.topbar",
    tier: "app",
    params: s.obj({
      items: s.map("Per item: { side?: left|center|right, order? (-1000..1000, lower first), hidden? }, keyed by item key."),
      height: chromeLength("Bar height in px (28-80, default 46)."),
      background: chromeColor("Bar background (default transparent)."),
      border: chromeColor("Line under the bar (default none)."),
      color: chromeColor("Icon colour of the bar's buttons."),
      paddingX: chromeLength("Left and right padding in px (0-48, default 10)."),
      gap: chromeLength("Space between the left, center and right groups in px (0-32, default 12)."),
      itemGap: chromeLength("Space between buttons in a group in px (0-24)."),
      searchWidth: chromeLength("Widest the center group grows in px (160-800, default 430)."),
      search: { description: 'Search box: "full" (label and shortcut) or "compact" (icon only); null clears it.', json: true, anyOf: [{ type: "string", enum: ["full", "compact"] }] },
      reset: s.bool("Clear this target's top bar layout and style first.", { default: false }),
      layer: layerParam,
    }),
    returns: "TopBarLayoutInfo",
    example: 'await noteral.app.topBar.configure({ items: { "builtin:search": { side: "left", order: 5 } }, height: 40, border: "var(--border)" });',
  },
  {
    name: "topBar.setItemLayout",
    summary: "Show, hide or move one top bar item (built-in or added): change its side, give it an order, or put it at an index among the visible items of its side.",
    details: "`index` (0 = first) renumbers that side's visible items 10, 20, 30… so it lands exactly there; use either index or order.",
    permission: "ui.topbar",
    tier: "app",
    params: s.obj(
      {
        key: s.str("Item key or id (see topBar.list).", { maxLength: 200, minLength: 1 }),
        side: topBarSide,
        order: s.int("Order within the side (lower first).", { minimum: -1000, maximum: 1000 }),
        index: s.int("Position among the side's visible items, 0 = first.", { minimum: 0, maximum: 100 }),
        hidden: s.bool("Hide it (false shows it again)."),
        layer: layerParam,
      },
      ["key"],
    ),
    returns: "TopBarLayoutInfo",
    example: 'await noteral.app.topBar.setItemLayout({ key: "builtin:assistant", side: "right", index: 0 });',
  },

  // ── pane header ─────────────────────────────────────────────────────────
  {
    name: "paneHeader.list",
    summary: "List the buttons added to pane headers (by plugins or layers) with their slot, order and owner.",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "PaneActionInfo[]",
  },
  {
    name: "paneHeader.setAction",
    summary: "Add or replace a button in every pane header: beside the split and maximize buttons, or at the end of the tab strip after the + button. A click runs a command or opens a popover under it.",
    details:
      "`command` (an app command id, or one of your plugin's commands, which then gets { source: \"paneHeader\", item, anchor, paneId, tabId, pageId? } so you know which pane was clicked) or `popup` (your HTML under the button; its noteral.props.data gets the same paneId, tabId and pageId). slot \"actions\" (default) puts it first in the header's action buttons; \"tabs\" puts it after the + new tab button. panes: \"focused\" shows it only on the focused pane. At most 6 buttons per plugin or layer.",
    permission: "ui.panes",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id (letters, digits, dots, dashes, underscores).", { maxLength: 64, minLength: 1 }),
        title: s.str("Name, shown as the tooltip.", { maxLength: 60, minLength: 1 }),
        icon: iconParam,
        tooltip: s.str("Longer hover text (defaults to the title).", { maxLength: 300 }),
        slot: paneSlot,
        order: s.int("Order within the slot (lower first).", { minimum: -1000, maximum: 1000, default: 50 }),
        panes: s.str("Which panes show it.", { enum: ["all", "focused"], default: "all" }),
        command: s.str("Command id to run on click (see commands.list).", { maxLength: 160 }),
        popup: s.any("Popover opened by a click, under the button: { html, width?, height?, placement?, bare?, persistent?, data? } (or just the html string)."),
        badge: s.any("Small pill on the button's corner: a count or short label (max 12 chars)."),
        tone: s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] }),
        active: s.bool("Draw the button pressed."),
        layer: layerParam,
      },
      ["id", "title", "icon"],
    ),
    returns: "PaneActionInfo",
    example: 'await noteral.app.paneHeader.setAction({ id: "focus", title: "Reading mode", icon: "book-open", command: "toggleReading" });',
  },
  {
    name: "paneHeader.updateAction",
    summary: "Change some fields of one of your pane header buttons (badge, icon, active, action…) without resending it; null removes a field.",
    permission: "ui.panes",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Button id.", { maxLength: 64, minLength: 1 }),
        title: s.str("Name.", { maxLength: 60 }),
        icon: iconParam,
        tooltip: clearable(s.str("Hover text.", { maxLength: 300 })),
        slot: paneSlot,
        order: s.int("Order within the slot.", { minimum: -1000, maximum: 1000 }),
        panes: s.str("Which panes show it.", { enum: ["all", "focused"] }),
        command: clearable(s.str("Command id to run on click.", { maxLength: 160 })),
        popup: clearable(s.any("Popover opened by a click (see paneHeader.setAction).")),
        badge: clearable(s.any("Badge text or count.")),
        tone: clearable(s.str("Badge colour.", { enum: ["default", "muted", "accent", "success", "warning", "danger"] })),
        active: clearable(s.bool("Draw the button pressed.")),
        layer: layerParam,
      },
      ["id"],
    ),
    returns: "unknown",
  },
  {
    name: "paneHeader.removeAction",
    summary: "Remove one of your pane header buttons.",
    permission: "ui.panes",
    tier: "app",
    params: s.obj({ id: s.str("Button id."), layer: layerParam }, ["id"]),
    returns: "void",
  },

  // ── chrome styles ───────────────────────────────────────────────────────
  {
    name: "layout.getChrome",
    summary: "The style of the app frame in effect (top bar, pane headers, tabs, sidebars, rail, status bar), what this caller set itself, and every region's fields with their kind, range and current value.",
    permission: null,
    tier: "read",
    params: s.obj({ layer: layerParam }),
    returns: "ChromeInfo",
  },
  {
    name: "layout.setChrome",
    summary: "Style a region of the app frame: heights, widths, padding, gaps, radii and colours of the top bar, pane headers, tabs, sidebars, sidebar headers, rail and status bar, plus switches such as hiding tab icons or close buttons.",
    details: `Regions and fields (lengths are px numbers or "12px" in the range shown; colours are hex, rgb()/hsl(), var(--token), color-mix() or a CSS colour name; null clears a field):\n${CHROME_DOC}\nThe status bar's height, padding, font size and gap are set with statusBar.configure. Everything is checked before anything is written; unknown fields and values out of range are errors, never raw CSS. Plugins write their own layer (applies while they run, so the frame reverts when the plugin is turned off or removed); the assistant writes its chat layer, or the user's settings with layer: "base". replace: true replaces the region's fields instead of merging.`,
    permission: "appearance",
    tier: "app",
    params: s.obj({
      region: chromeRegion,
      style: s.map("Fields for that region, e.g. { height: 30, activeBackground: \"var(--accent-soft)\" }."),
      styles: s.map("Several regions at once: { tabs: { … }, rail: { … } }."),
      replace: s.bool("Replace the region's fields instead of merging.", { default: false }),
      layer: layerParam,
    }),
    returns: "ChromeInfo",
    example: 'await noteral.app.layout.setChrome({ region: "tabs", style: { height: 26, radius: 4, indicator: "bottom", close: "always" } });',
  },
  {
    name: "layout.resetChrome",
    summary: "Clear the chrome styles this caller set: one region, or every region when none is given.",
    permission: "appearance",
    tier: "app",
    params: s.obj({ region: chromeRegion, layer: layerParam }),
    returns: "ChromeInfo",
  },

  // ── menus ───────────────────────────────────────────────────────────────
  { name: "menus.list", summary: "List custom items in app menus (optionally one menu).", permission: null, tier: "read", params: s.obj({ menu: menuSlot }), returns: "MenuItemInfo[]" },
  {
    name: "menus.addItem",
    summary: "Add or update an item in an app menu: the page \"…\" menu, tree item menu, block menu, sidebar tab menu or status bar menu.",
    details:
      "Choosing the item runs `command`. For plugins it is one of the plugin's own command ids and the handler gets the menu context { menu, pageId, kind, nodeType, blockId, blockType, tabKey } (Plugin.addMenuItem does this for you). For assistant layers it is any app command id from commands.list.",
    permission: "menus",
    tier: "app",
    params: s.obj(
      {
        id: s.str("Item id.", { maxLength: 64, minLength: 1 }),
        menu: menuSlot,
        title: s.str("Label.", { maxLength: 80, minLength: 1 }),
        icon: iconParam,
        command: s.str("Command to run (see details).", { maxLength: 200, minLength: 1 }),
        kinds: s.arr("Only for these item kinds (page and tree menus).", s.str("Kind.", { enum: ["page", "folder", "database", "custom"] }), 4),
        nodeTypes: s.arr("Only for these custom page types.", s.str("Type id."), 20),
        blockTypes: s.arr("Only for these block types (block menu), e.g. paragraph, heading, or a custom type.", s.str("Block type."), 20),
        danger: s.bool("Show in red (destructive).", { default: false }),
        layer: layerParam,
      },
      ["id", "menu", "title", "command"],
    ),
    returns: "MenuItemInfo",
  },
  { name: "menus.removeItem", summary: "Remove a custom menu item.", permission: "menus", tier: "app", params: s.obj({ id: s.str("Item id."), layer: layerParam }, ["id"]), returns: "void" },

  // ── custom blocks ─────────────────────────────────────────────────────
  {
    name: "blocks.registerType",
    summary: "Register a custom editor block type rendered by an HTML view; it appears in the slash menu.",
    details:
      "Each block stores JSON data in the page. In the view, read it from `noteral.props.data` and save changes with `noteral.setData(next)`; `noteral.props.editable` says whether the page can be edited. Keep `type` stable: documents reference it.",
    permission: "blocks",
    tier: "app",
    params: s.obj(
      {
        type: s.str("Type id, e.g. \"kanban-mini\" (lowercase letters, digits, dots, dashes).", { maxLength: 64, minLength: 1 }),
        title: s.str("Name in the slash menu.", { maxLength: 60, minLength: 1 }),
        description: s.str("Slash menu hint.", { maxLength: 160 }),
        icon: iconParam,
        keywords: s.arr("Extra search words.", s.str("Keyword."), 12),
        html: htmlView,
        defaultData: s.any("Data for new blocks."),
        height: s.int("Initial height in px (the view auto-resizes).", { minimum: 24, maximum: 2000, default: 120 }),
        layer: layerParam,
      },
      ["type", "title", "html"],
    ),
    returns: "BlockTypeInfo",
    example: `await app.blocks.registerType({ type: "counter", title: "Counter", icon: "plus", defaultData: { n: 0 }, html: "<button class=n-btn id=b></button><script>const r=()=>b.textContent='Clicked '+noteral.props.data.n;r();noteral.onProps(r);b.onclick=()=>noteral.setData({n:noteral.props.data.n+1})</script>" });`,
  },
  { name: "blocks.unregisterType", summary: "Remove a custom block type (existing blocks show a placeholder).", permission: "blocks", tier: "app", params: s.obj({ type: s.str("Type id."), layer: layerParam }, ["type"]), returns: "void" },
  { name: "blocks.listTypes", summary: "List custom block types.", permission: null, tier: "read", params: EMPTY, returns: "BlockTypeInfo[]" },
  {
    name: "blocks.insert",
    summary: "Insert a custom block into the open page.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ type: s.str("Custom block type."), data: s.any("Block data (defaults to the type's defaultData)."), after: s.str("Insert after this block id (default: end of page).") }, ["type"]),
    returns: "{ blockId: string }",
  },
  {
    name: "blocks.setData",
    summary: "Replace the data of a custom block in the open page.",
    permission: "editor.write",
    tier: "content",
    params: s.obj({ blockId: s.str("Block id."), data: s.any("New data.") }, ["blockId", "data"]),
    returns: "void",
  },

  // ── custom nodes (page types) ─────────────────────────────────────────
  {
    name: "nodes.registerType",
    summary: "Register a custom page type for the page tree, opened in a full-page HTML view.",
    details:
      "Items of this type are created with nodes.create or from the tree's New menu. The view gets `noteral.props` = { pageId, title, icon, data, editable, layout } and saves with `noteral.setData(next)`. Items can have children like folders.",
    permission: "nodes",
    tier: "app",
    params: s.obj(
      {
        type: s.str("Type id (lowercase letters, digits, dots, dashes).", { maxLength: 64, minLength: 1 }),
        title: s.str("Type name, e.g. \"Kanban board\".", { maxLength: 60, minLength: 1 }),
        description: s.str("Shown in the New menu.", { maxLength: 160 }),
        icon: iconParam,
        html: htmlView,
        defaultData: s.any("Data for new items."),
        layout: s.str("\"full\" (default): the view is the whole page, edge to edge, and owns its scrolling; render your own header from noteral.props.title/icon. \"page\": a normal page head (icon, cover, title) above the view, which grows with its content so the page scrolls once.", { enum: ["full", "page"], default: "full" }),
        layer: layerParam,
      },
      ["type", "title", "html"],
    ),
    returns: "NodeTypeInfo",
  },
  { name: "nodes.unregisterType", summary: "Remove a custom page type (existing items show a placeholder).", permission: "nodes", tier: "app", params: s.obj({ type: s.str("Type id."), layer: layerParam }, ["type"]), returns: "void" },
  { name: "nodes.listTypes", summary: "List custom page types.", permission: null, tier: "read", params: EMPTY, returns: "NodeTypeInfo[]" },
  {
    name: "nodes.create",
    summary: "Create an item of a custom page type in the tree.",
    permission: "pages.write",
    tier: "content",
    params: s.obj({ type: s.str("Custom page type."), title: s.str("Title.", { maxLength: 300 }), parentId: s.str("Parent page/folder id."), data: s.any("Initial data (defaults to the type's defaultData)."), open: s.bool("Open it.", { default: true }) }, ["type"]),
    returns: "{ pageId: string }",
  },
  { name: "nodes.getData", summary: "Read a custom item's type and data.", permission: "pages.read", tier: "read", params: s.obj({ pageId: s.str("Item id.") }, ["pageId"]), returns: "{ type: string; data: unknown }" },
  { name: "nodes.setData", summary: "Replace a custom item's data.", permission: "pages.write", tier: "content", params: s.obj({ pageId: s.str("Item id."), data: s.any("New data.") }, ["pageId", "data"]), returns: "void" },

  // ── canvas ────────────────────────────────────────────────────────────
  {
    name: "canvas.registerCardType",
    summary: "Register a custom card type for canvases, drawn by an HTML view that fills the card.",
    details:
      "Cards of this type are added with canvas.addCards ({ type: \"custom\", cardType }) or from the canvas's add menu. The view (surface \"card\") fills the card's box and does not resize it; the canvas owns size and position. It gets `noteral.props` = { data, cardId, pageId, width, height, color, selected, editable, theme } and saves with `noteral.setData(next)` (one undo step). `noteral.onProps(fn)` runs when the card is resized, recolored, selected or its data changes. Registering the same type again replaces it; cards already on canvases keep their data.",
    permission: "canvas",
    tier: "app",
    params: s.obj(
      {
        type: s.str("Type id (lowercase letters, digits, dots, dashes), e.g. \"acme.counter\".", { maxLength: 64, minLength: 1 }),
        title: s.str("Type name shown in the add menu, e.g. \"Counter\".", { maxLength: 60, minLength: 1 }),
        description: s.str("Shown in the add menu.", { maxLength: 160 }),
        icon: iconParam,
        html: htmlView,
        defaultData: s.json("Data for new cards (a JSON object)."),
        width: s.int("Default width in canvas units.", { minimum: 80, maximum: 2000, default: 320 }),
        height: s.int("Default height in canvas units.", { minimum: 60, maximum: 2000, default: 220 }),
        resizable: s.bool("Whether the user can resize the card.", { default: true }),
        keepRatio: s.bool("Keep the width/height ratio when resizing.", { default: false }),
        layer: layerParam,
      },
      ["type", "title", "html"],
    ),
    returns: "CardTypeInfo",
    example: `await app.canvas.registerCardType({\n  type: "acme.counter",\n  title: "Counter",\n  icon: "plus",\n  width: 220,\n  height: 140,\n  defaultData: { label: "Count", value: 0 },\n  html: \`<button id="b" class="n-btn"></button>\n<script>\n  const b = document.getElementById("b");\n  const draw = () => (b.textContent = noteral.props.data.label + ": " + noteral.props.data.value);\n  b.onclick = () => noteral.setData({ ...noteral.props.data, value: noteral.props.data.value + 1 });\n  noteral.onProps(draw);\n  draw();\n</script>\`,\n});`,
  },
  { name: "canvas.unregisterCardType", summary: "Remove a custom card type (cards already on canvases show a placeholder and keep their data).", permission: "canvas", tier: "app", params: s.obj({ type: s.str("Type id."), layer: layerParam }, ["type"]), returns: "void" },
  { name: "canvas.listCardTypes", summary: "List custom canvas card types.", permission: null, tier: "read", params: EMPTY, returns: "CardTypeInfo[]" },
  {
    name: "canvas.read",
    summary: "Read a canvas: its cards and the lines between them.",
    details:
      "Without pageId, reads the canvas used most recently (it must be open). With pageId, opens that canvas if needed. Includes unsaved edits. Positions and sizes are in canvas units; x/y is the card's top-left corner. `selected` lists the ids of the cards the user has selected: when the user says \"these\" or \"the selection\", it means those.",
    permission: "pages.read",
    tier: "read",
    params: s.obj({ pageId: s.str("Canvas page id. Defaults to the canvas used most recently.") }),
    returns: "CanvasInfo",
    example: `const canvas = await app.canvas.read();\nconst notes = canvas.cards.filter((card) => card.type === "note");`,
  },
  {
    name: "canvas.addCards",
    summary: "Add cards to a canvas.",
    details:
      "Each card is { type, … }: text, note and shape take text (Markdown); page takes pageId; link, embed and image take url; group takes label; icon takes icon (an emoji sticker or a Lucide icon, label = caption); custom takes cardType (from canvas.listCardTypes) and data (defaults to the type's defaultData). Omitted x/y = a free spot near the middle of the view; omitted size = the kind's default. Adding is one undo step. Returns the new card ids in order.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Canvas page id. Defaults to the canvas used most recently."),
        cards: s.arr(
          "Cards to add.",
          s.obj(
            {
              type: s.str("Card kind.", { enum: ["text", "note", "shape", "page", "link", "embed", "image", "group", "custom", "icon"] }),
              text: s.str("Markdown (text, note, shape).", { maxLength: 20_000 }),
              shape: s.str(SHAPE_HELP, { enum: SHAPE_ENUM }),
              title: s.str("Title (link, embed, image).", { maxLength: 300 }),
              url: s.str("URL (link, embed, image).", { maxLength: 2000 }),
              pageId: s.str("Page shown (page cards)."),
              label: s.str("Group label, or an icon card's caption.", { maxLength: 200 }),
              icon: s.str("Icon cards: \"emoji:🚀\" or \"lucide:rocket\" (optionally \":#rrggbb\").", { maxLength: 300 }),
              color: s.str("A tone (gray, brown, orange, yellow, green, blue, purple, pink, red) or #rrggbb.", { maxLength: 20 }),
              x: s.num("Left edge in canvas units."),
              y: s.num("Top edge in canvas units."),
              width: s.num("Width in canvas units.", { minimum: 1, maximum: 10_000 }),
              height: s.num("Height in canvas units.", { minimum: 1, maximum: 10_000 }),
              cardType: s.str("Custom card type (custom cards).", { maxLength: 64 }),
              data: s.map("Card data (custom cards), JSON up to 256 KB."),
            },
            ["type"],
          ),
          100,
        ),
        select: s.bool("Select the new cards and move the view to them.", { default: false }),
      },
      ["cards"],
    ),
    returns: "string[]",
    example: `const [a, b] = await app.canvas.addCards({\n  cards: [\n    { type: "note", text: "Idea", color: "yellow" },\n    { type: "custom", cardType: "acme.counter", data: { label: "Votes", value: 0 } },\n  ],\n});\nawait app.canvas.connect({ from: a, to: b, label: "counts" });`,
  },
  {
    name: "canvas.build",
    summary: "Build on a canvas in one step: new cards laid out as a mind map, flow, grid, columns or timeline, with lines, rewrites and frames.",
    details:
      "The best way to add more than one card. Describe structure, not positions: the canvas lays cards out tidily in free space and never on top of existing work. " +
      "Each new card has your own `key`. `parent` (a new card's key, or an existing card's id from canvas.read) hangs a card off another with a line: children of an existing card are placed beside it. " +
      "Layouts: mindmap (one root with parent links, branches split left and right), flow (steps linked with `links`, laid out by depth), grid, columns (cards with `group` = column label, each column framed), timeline (in order, linked automatically). " +
      "Kinds: note (sticky, yellow unless colored), card (Markdown text card), shape, todo (each line becomes a checkbox task). " +
      "`updates` rewrites existing text cards (locked cards are left alone). `groups` frames existing cards side by side under a label, moving them (organizing). " +
      "`links` connect any mix of new keys and existing ids. All of it is one undo step; the new and changed cards are selected and shown. Returns each new key's card id.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Canvas page id. Defaults to the canvas used most recently."),
        layout: BUILD_LAYOUT,
        cards: BUILD_CARDS,
        links: BUILD_LINKS,
        updates: s.arr("New text for existing cards.", s.obj({ id: s.str("Existing card id.", { maxLength: 40 }), text: s.str("The card's new Markdown text.", { maxLength: 20_000 }) }, ["id", "text"]), 100),
        groups: s.arr(
          "Frames around existing cards, placed side by side.",
          s.obj({ label: s.str("Frame label.", { maxLength: 80 }), cards: s.arr("Existing card ids.", s.str("Card id.", { maxLength: 40 }), 200), color: s.str("A tone.", { maxLength: 20 }) }, ["label", "cards"]),
          20,
        ),
        select: s.bool("Select what changed and move the view to it.", { default: true }),
      },
      [],
    ),
    returns: "CanvasBuildResult",
    example: `await app.canvas.build({\n  layout: "mindmap",\n  cards: [\n    { key: "root", kind: "card", text: "## Launch" },\n    { key: "a", text: "Beta list", parent: "root" },\n    { key: "b", text: "Press kit", parent: "root", color: "blue" },\n    { key: "c", kind: "todo", text: "Write post\\nRecord demo", parent: "b" },\n  ],\n});`,
  },
  {
    name: "canvas.updateCard",
    summary: "Change a card on a canvas: text, position, size, color, data or lock.",
    details:
      "Only the given fields change. `data` replaces a custom card's data (a card view can do the same with noteral.setData). An empty string clears text, title, url, label or color. `icon` changes an icon card's icon. One undo step.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Canvas page id. Defaults to the canvas used most recently."),
        id: s.str("Card id."),
        patch: s.obj(
          {
            text: s.str("Markdown (text, note, shape).", { maxLength: 20_000 }),
            shape: s.str(SHAPE_HELP, { enum: SHAPE_ENUM }),
            title: s.str("Title.", { maxLength: 300 }),
            url: s.str("URL.", { maxLength: 2000 }),
            label: s.str("Group label, or an icon card's caption.", { maxLength: 200 }),
            icon: s.str("Icon cards: the new icon, \"emoji:🚀\" or \"lucide:rocket\".", { maxLength: 300 }),
            color: s.str("A tone or #rrggbb; \"\" for the default.", { maxLength: 20 }),
            x: s.num("Left edge."),
            y: s.num("Top edge."),
            width: s.num("Width.", { minimum: 1, maximum: 10_000 }),
            height: s.num("Height.", { minimum: 1, maximum: 10_000 }),
            data: s.map("New data (custom cards), JSON up to 256 KB."),
            locked: s.bool("Lock the card in place."),
          },
          [],
          "Fields to change.",
        ),
      },
      ["id", "patch"],
    ),
    returns: "void",
  },
  {
    name: "canvas.removeCards",
    summary: "Remove cards from a canvas, with the lines attached to them.",
    details: "Ids of lines (from canvas.read links) are accepted too. One undo step.",
    permission: "canvas",
    tier: "content",
    confirm: true,
    params: s.obj({ pageId: s.str("Canvas page id. Defaults to the canvas used most recently."), ids: s.arr("Card or line ids.", s.str("Id."), 500) }, ["ids"]),
    returns: "void",
  },
  {
    name: "canvas.connect",
    summary: "Draw a line from one card to another.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Canvas page id. Defaults to the canvas used most recently."),
        from: s.str("Card id the line starts at."),
        to: s.str("Card id the line ends at (with an arrow)."),
        label: s.str("Text on the line.", { maxLength: 200 }),
        color: s.str("A tone or #rrggbb.", { maxLength: 20 }),
      },
      ["from", "to"],
    ),
    returns: "string",
  },
  {
    name: "canvas.listTemplates",
    summary: "List the canvas templates: the built-in ones and the user's own.",
    details: "The same list as the canvas's Templates menu (hidden built-ins are left out). `source` is \"builtin\", \"user\" (saved from a selection) or \"assistant\".",
    permission: null,
    tier: "read",
    params: EMPTY,
    returns: "CanvasTemplateInfo[]",
  },
  {
    name: "canvas.insertTemplate",
    summary: "Drop a template's cards onto a canvas.",
    details: "The cards get new ids and land in free space near the middle of the view, or centred on x/y. They are selected and shown. One undo step. Returns the new card ids.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        pageId: s.str("Canvas page id. Defaults to the canvas used most recently."),
        template: s.str("Template id from canvas.listTemplates.", { maxLength: 64 }),
        x: s.num("Centre x in canvas units."),
        y: s.num("Centre y in canvas units."),
      },
      ["template"],
    ),
    returns: "string[]",
    example: `const [first] = await app.canvas.listTemplates();\nawait app.canvas.insertTemplate({ template: first.id });`,
  },
  {
    name: "canvas.saveTemplate",
    summary: "Save a canvas template the user can drop on any canvas from the Templates menu.",
    details:
      "Give the template its cards one of three ways: `cardIds` copies those cards from the canvas (groups bring their contents, lines between them come too); `cards` (+ `layout`, `links`) describes new cards exactly like canvas.build, without touching the canvas; neither copies the selection, or the whole canvas when nothing is selected. " +
      "Good templates are reusable: headings, prompts and empty slots (\"Goal: …\"), not one-off content. With `id` (a template you or the user saved earlier) it is replaced; with `id` and no cards only the name and description change. Returns the template id.",
    permission: "canvas",
    tier: "content",
    params: s.obj(
      {
        name: s.str("Template name, as shown in the menu.", { maxLength: 80 }),
        description: s.str("One line on what it is for.", { maxLength: 240 }),
        id: s.str("Replace this saved template instead of adding one.", { maxLength: 64 }),
        pageId: s.str("Canvas to copy cards from. Defaults to the canvas used most recently."),
        cardIds: s.arr("Cards to copy from the canvas.", s.str("Card id.", { maxLength: 40 }), 400),
        layout: BUILD_LAYOUT,
        cards: BUILD_CARDS,
        links: BUILD_LINKS,
      },
      ["name"],
    ),
    returns: "string",
    example: `const id = await app.canvas.saveTemplate({\n  name: "Weekly review",\n  layout: "columns",\n  cards: [\n    { key: "w", group: "Wins", text: "What went well?" },\n    { key: "l", group: "Lessons", text: "What did I learn?" },\n    { key: "n", group: "Next week", kind: "todo", text: "Top priority\\nSecond priority" },\n  ],\n});`,
  },
  {
    name: "canvas.removeTemplate",
    summary: "Delete one of the user's canvas templates, or hide a built-in one from the Templates menu.",
    details: "Cards already placed from the template stay. Hidden built-ins come back from the Templates menu.",
    permission: "canvas",
    tier: "content",
    confirm: true,
    params: s.obj({ template: s.str("Template id from canvas.listTemplates.", { maxLength: 64 }) }, ["template"]),
    returns: "void",
  },

  // ── home ──────────────────────────────────────────────────────────────
  { name: "home.listViews", summary: "List Home views (built-in templates and custom views).", permission: null, tier: "read", params: EMPTY, returns: "HomeViewSummary[]" },
  { name: "home.widgetTypes", summary: "List Home widget types with their default sizes.", permission: null, tier: "read", params: EMPTY, returns: "HomeWidgetTypeInfo[]" },
  { name: "home.getView", summary: "Get a custom Home view with all widgets and settings.", permission: null, tier: "read", params: s.obj({ viewId: s.str("Custom view id.") }, ["viewId"]), returns: "HomeViewInfo" },
  {
    name: "home.createView",
    summary: "Create a custom Home view (empty, from a template layout, or a copy).",
    permission: "home",
    tier: "app",
    params: s.obj({ name: s.str("View name.", { maxLength: 40 }), from: s.str("Copy this custom view id instead of starting from the default layout."), empty: s.bool("Start with no widgets."), open: s.bool("Open it in the active Home tab.", { default: true }) }),
    returns: "HomeViewInfo",
  },
  {
    name: "home.updateView",
    summary: "Change a custom view's settings: name, width, gap, card style, radius, shadow, font, accent, CSS.",
    details: "`css` is scoped to the view: `&` is the Home view root, and `.home-card` / `[data-widget-type=…]` target cards.",
    permission: "home",
    tier: "app",
    params: s.obj(
      {
        viewId: s.str("Custom view id."),
        name: s.str("Name.", { maxLength: 40 }),
        title: s.str("Greeting headline override.", { maxLength: 120 }),
        width: s.str("Content width.", { enum: ["narrow", "wide", "full"] }),
        gap: s.str("Spacing.", { enum: ["tight", "normal", "roomy"] }),
        cards: s.str("Default card style.", { enum: ["glass", "solid", "outline", "flat"] }),
        radius: s.int("Card radius px.", { minimum: 0, maximum: 28 }),
        shadow: s.str("Card shadow.", { enum: ["none", "soft", "lifted"] }),
        font: s.str("Font.", { enum: ["serif", "sans", "mono"] }),
        valign: s.str("Vertical alignment.", { enum: ["top", "center"] }),
        accent: s.str("Accent #rrggbb (\"\" resets).", { maxLength: 20 }),
        css: s.str("Custom CSS for the view.", { maxLength: 50_000 }),
      },
      ["viewId"],
    ),
    returns: "HomeViewInfo",
  },
  { name: "home.removeView", summary: "Delete a custom Home view.", permission: "home", tier: "app", confirm: true, params: s.obj({ viewId: s.str("Custom view id.") }, ["viewId"]), returns: "void" },
  { name: "home.setDefault", summary: "Make a view (template id or custom view id) the default for new Home tabs.", permission: "home", tier: "app", params: s.obj({ viewId: s.str("View id.") }, ["viewId"]), returns: "void" },
  { name: "home.open", summary: "Open a Home view (template id or custom view id) in a Home tab.", permission: "navigation", tier: "read", params: s.obj({ viewId: s.str("View id.") }, ["viewId"]), returns: "void" },
  {
    name: "home.setBackground",
    summary: "Set a Home view's background: a preset, a color, a gradient or an animated wallpaper.",
    permission: "home",
    tier: "app",
    params: s.obj(
      {
        viewId: s.str("View id (template or custom)."),
        background: s.str("Preset id (see home.listViews → backgrounds), \"custom-color\" or \"custom-gradient\"."),
        color: s.str("#rrggbb for custom-color."),
        gradient: s.obj({ from: s.str("#rrggbb"), to: s.str("#rrggbb"), angle: s.int("Degrees.", { minimum: 0, maximum: 360 }), kind: s.str("Kind.", { enum: ["linear", "radial"] }) }, ["from", "to"]),
      },
      ["viewId", "background"],
    ),
    returns: "void",
  },
  {
    name: "home.addWidget",
    summary: "Add a widget to a custom Home view; type \"html\" is a fully custom widget (HTML/CSS/JS).",
    details: "Without x/y the widget goes into the first free spot. HTML widgets get `noteral.props` = { data, widgetId, viewId } and can persist with `noteral.setData(next)`.",
    permission: "home",
    tier: "app",
    params: s.obj({ viewId: s.str("Custom view id."), ...widgetPatch, type: s.str("Widget type (see home.widgetTypes).", { maxLength: 40 }) }, ["viewId", "type"]),
    returns: "HomeWidgetInfo",
    example: `await app.home.addWidget({ viewId, type: "html", title: "Weather", w: 8, h: 14, html: "<div class=n-card>☀️ 21°</div>" });`,
  },
  { name: "home.updateWidget", summary: "Change a Home widget (position, size, style, content).", permission: "home", tier: "app", params: s.obj({ viewId: s.str("Custom view id."), widgetId: s.str("Widget id."), ...widgetPatch }, ["viewId", "widgetId"]), returns: "HomeWidgetInfo" },
  { name: "home.removeWidget", summary: "Remove a Home widget.", permission: "home", tier: "app", params: s.obj({ viewId: s.str("Custom view id."), widgetId: s.str("Widget id.") }, ["viewId", "widgetId"]), returns: "void" },

  // ── views (plugins → their HTML views) ────────────────────────────────
  {
    name: "views.post",
    summary: "Send a message to the plugin's HTML views (tabs, widgets, blocks, pages); they receive it with noteral.onMessage.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ name: s.str("Message name.", { maxLength: 80 }), payload: s.any("JSON payload."), view: s.str("Only this view key (from the view:message event).") }, ["name"]),
    returns: "{ delivered: number }",
  },

  // ── source (assistant only) ────────────────────────────────────────────
  {
    name: "source.list",
    summary: "List everything with editable text (HTML, CSS, Markdown, plugin code) and its target id.",
    details: "Covers sidebar tabs, status widgets, block and page types, CSS snippets, component styles, Home widgets/views and plugins. Use the target with source.get / source.edit (plugins: plugins.edit).",
    permission: null,
    tier: "read",
    callers: ["assistant"],
    params: s.obj({ kind: s.str("Only this kind.", { enum: ["sidebar", "status", "block", "node", "css", "component", "home", "homeview", "plugin"] }) }),
    returns: "SourceEntry[]",
  },
  {
    name: "source.get",
    summary: "Read the current text of a target (e.g. a widget's HTML) before editing it.",
    details: "Pass startLine/endLine to read part of a long file. Fields: sidebar html|markdown, status html|text, block/node html, css css, component css|rules, home html|css|text, homeview css, plugin code|styles.",
    permission: null,
    tier: "read",
    callers: ["assistant"],
    params: s.obj(
      {
        target: s.str("Target from source.list, e.g. status:pomodoro, home:<viewId>/<widgetId>, plugin:<id>."),
        field: s.str("Which text (defaults to the main one)."),
        layer: s.str("Layer id when the same id exists in several layers."),
        startLine: s.int("First line (1-based).", { minimum: 1 }),
        endLine: s.int("Last line.", { minimum: 1 }),
      },
      ["target"],
    ),
    returns: "{ target: string; owner: string; field: string; lines: number; length: number; text: string }",
  },
  {
    name: "source.edit",
    summary: "Change part of a widget, tab, block/page type, CSS or Home widget by find-and-replace.",
    details:
      "Read it with source.get first; each find must match exactly once (whitespace differences tolerated) unless all: true. Edits apply in order and are all-or-nothing. Far cheaper than resending the whole HTML with setWidget/setTab/registerType — use it for every change to something that exists. Plugin code: use plugins.edit.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    params: s.obj({ target: s.str("Target from source.list."), field: s.str("Which text (defaults to the main one)."), layer: s.str("Layer id when ambiguous."), edits: textEdits }, ["target", "edits"]),
    returns: "{ target: string; field: string; replaced: number; length: number; owner?: string }",
  },

  // ── storage (plugin-private data) ──────────────────────────────────────
  {
    name: "storage.get",
    summary: "Read a value from the plugin's private storage. Returns null when the key is missing.",
    details: "Private to the plugin, kept on disk under the app's data folder and removed when the plugin is uninstalled. Values are any JSON up to 8 MB each, 64 MB and 5000 keys per plugin. Keys: letters, digits and . _ : / @ + - (no \"..\"), up to 200 characters. Workspace scope (default) keeps one copy per workspace, like a vault's .obsidian/plugins/<id>/data.json.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ key: s.str("Storage key.", { maxLength: 200, minLength: 1 }), scope: SCOPE }, ["key"]),
    returns: "unknown",
    example: 'const cache = (await app.storage.get({ key: "index" })) ?? {};',
  },
  {
    name: "storage.set",
    summary: "Write a JSON value to the plugin's private storage. null deletes the key.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ key: s.str("Storage key.", { maxLength: 200, minLength: 1 }), value: s.json("Any JSON value; null deletes."), scope: SCOPE }, ["key"]),
    returns: "void",
    example: 'await app.storage.set({ key: "index", value: { built: Date.now(), pages } });',
  },
  { name: "storage.delete", summary: "Remove a key from the plugin's private storage.", permission: null, tier: "read", callers: ["plugin"], params: s.obj({ key: s.str("Storage key.", { maxLength: 200, minLength: 1 }), scope: SCOPE }, ["key"]), returns: "void" },
  { name: "storage.list", summary: "List the plugin's storage keys, optionally under a prefix.", permission: null, tier: "read", callers: ["plugin"], params: s.obj({ prefix: s.str("Only keys starting with this.", { maxLength: 200 }), scope: SCOPE }), returns: "StorageEntryInfo[]" },
  { name: "storage.clear", summary: "Delete every key (or every key under a prefix) in one scope. Returns how many were removed.", permission: null, tier: "read", callers: ["plugin"], params: s.obj({ prefix: s.str("Only keys starting with this.", { maxLength: 200 }), scope: SCOPE }), returns: "number" },
  { name: "storage.usage", summary: "How many keys and bytes the plugin stores across all scopes, and its quota.", permission: null, tier: "read", callers: ["plugin"], params: EMPTY, returns: "StorageUsageInfo" },

  // ── runtime (the plugin's own bundle) ──────────────────────────────────
  {
    name: "runtime.readFile",
    summary: "Read a file shipped in the plugin's bundle (templates, JSON data, wasm, fonts…).",
    details: "Paths are relative to the bundle root, e.g. \"data/emoji.json\". Up to 8 MB per file. Use encoding \"base64\" for binary files. Dotfiles and settings.json are not readable.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ path: s.str("Path inside the bundle.", { maxLength: 400, minLength: 1 }), encoding: s.str("Result encoding.", { enum: ["text", "base64"], default: "text" }) }, ["path"]),
    returns: "string",
    example: 'const words = JSON.parse(await app.runtime.readFile({ path: "data/words.json" }));',
  },

  // ── editor extensions ──────────────────────────────────────────────────
  {
    name: "editor.registerSuggester",
    summary: "Open a menu of your items when the user types a trigger character in a page (like @ mentions or [[ links).",
    details: "Use Plugin.registerSuggester(options, getItems, onSelect?) rather than calling this directly: it wires the handlers for you. The trigger is one character other than \"/\" (the slash menu) and \":\" (the emoji picker) — the slash menu is shared; add slash items with addCommand category \"Plugins\"). Trigger \"@\" doesn't open a second menu: your items join the built-in mention menu (pages, dates) under your plugin's name or each item's group — Plugin.registerMentions(options, getItems, onSelect?) is the shorthand. Trigger \"#\" joins the built-in tag menu (existing #tags) the same way. Items with pageId insert a page mention chip. Up to 8 suggesters per plugin. getItems must answer within 3 seconds.",
    permission: "editor.read",
    tier: "read",
    callers: ["plugin"],
    params: s.obj({
      id: s.str("Suggester id, unique within the plugin.", { maxLength: 64, minLength: 1 }),
      trigger: s.str("One character, e.g. \"@\".", { maxLength: 2, minLength: 1 }),
      minChars: s.int("Characters to type after the trigger before asking you.", { minimum: 0, maximum: 10, default: 0 }),
      maxItems: s.int("Most items shown.", { minimum: 1, maximum: 50, default: 12 }),
      onSelect: s.bool("Call your onSelect handler instead of inserting the item's text."),
    }, ["id", "trigger"]),
    returns: "void",
  },
  { name: "editor.unregisterSuggester", summary: "Remove one of the plugin's suggesters.", permission: "editor.read", tier: "read", callers: ["plugin"], params: s.obj({ id: s.str("Suggester id.", { maxLength: 64, minLength: 1 }) }, ["id"]), returns: "void" },

  // ── plugins talking to plugins ─────────────────────────────────────────
  {
    name: "plugins.expose",
    summary: "Publish methods other plugins can call with plugins.call.",
    details: "Use Plugin.exposeApi({ name: handler, … }) rather than calling this directly. A handler runs inside your plugin with your permissions, so only expose what is safe for any plugin to call; the caller's id is passed as the second argument. Up to 100 methods.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ methods: s.arr("Method names.", s.str("Method name.", { maxLength: 64 }), 100) }, ["methods"]),
    returns: "void",
  },
  { name: "plugins.running", summary: "List running plugins and the methods each one exposes.", permission: null, tier: "read", callers: ["plugin"], params: EMPTY, returns: "PluginApiInfo[]" },
  {
    name: "plugins.call",
    summary: "Call a method another running plugin exposed.",
    details: "Rejects when the plugin is not installed, not running or does not expose the method. Default timeout 10 seconds, at most 30.",
    permission: null,
    tier: "read",
    callers: ["plugin"],
    params: s.obj({ plugin: s.str("Plugin id, e.g. com.example.dataview.", { maxLength: 120, minLength: 1 }), method: s.str("Exposed method name.", { maxLength: 64, minLength: 1 }), args: s.json("Any JSON passed to the method."), timeoutMs: s.int("Milliseconds to wait.", { minimum: 100, maximum: 30000, default: 10000 }) }, ["plugin", "method"]),
    returns: "unknown",
    example: 'const tasks = await app.plugins.call({ plugin: "com.example.tasks", method: "query", args: { done: false } });',
  },

  // ── plugins (assistant only) ───────────────────────────────────────────
  { name: "plugins.list", summary: "List installed plugins.", permission: null, tier: "read", callers: ["assistant"], params: EMPTY, returns: "PluginInfo[]" },
  {
    name: "plugins.docs",
    summary: "Look up the plugin guide, the full API reference (including plugin-only methods such as storage, suggesters, popovers and plugins.expose) and type definitions.",
    details:
      "Use it while writing or fixing a plugin instead of guessing. No arguments: an index of guide sections, namespaces, events and permissions. topic: guide sections matching words (e.g. \"overlays\", \"property types\", \"storage\", \"view runtime\", \"manifest contributes\"). method: one method (\"statusBar.setWidget\") or a whole namespace (\"storage\") with parameters. type: a type definition (\"PropertyTypeDefinition\").",
    permission: null,
    tier: "read",
    callers: ["assistant"],
    params: s.obj({
      topic: s.str("Words to find in the guide.", { maxLength: 200 }),
      method: s.str("A method name or a namespace.", { maxLength: 100 }),
      type: s.str("A type name.", { maxLength: 100 }),
      full: s.bool("For a namespace, include every method's parameters.", { default: false }),
    }),
    returns: "PluginDocsResult",
  },
  {
    name: "plugins.getSource",
    summary: "Read an installed plugin's manifest, code and styles.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    params: s.obj({ id: s.str("Plugin id.") }, ["id"]),
    returns: "PluginSourceInfo",
  },
  {
    name: "plugins.edit",
    summary: "Change an installed plugin's code, styles or details by find-and-replace, then test and reinstall it.",
    details: "Read it with plugins.getSource (or source.get plugin:<id>) first. The patch version is bumped automatically. Can also update permissions, description, and how it shows in Plugins: the display name (name; the id never changes), categories, icon, color and keywords. Passing only those listing details saves them in place: no reinstall, no test run, same version. Same test run and health check as plugins.create otherwise. Only plugins made by the assistant or installed from a file can be edited.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    confirm: true,
    params: s.obj(
      {
        id: s.str("Plugin id."),
        file: s.str("Which file the edits change.", { enum: ["code", "styles"], default: "code" }),
        edits: textEdits,
        permissions: s.arr("Replace the permission list.", s.str("Permission id."), 30),
        description: s.str("New description.", { maxLength: 500 }),
        name: s.str("New display name shown in Plugins (the id stays the same).", { maxLength: 80 }),
        categories: s.arr("Replace its categories in Plugins (up to 3; [] clears them).", s.str("Category.", { enum: [...PLUGIN_CATEGORIES] }), 3),
        icon: s.str("Its icon in Plugins: a lucide icon name (e.g. \"timer\") or \"emoji:⏱️\"; \"\" restores the default.", { maxLength: 64 }),
        color: s.str("Accent colour of its icon as #rrggbb; \"\" restores the app accent.", { maxLength: 7 }),
        keywords: s.arr("Replace its search keywords (lowercase, up to 12, each ≤ 32 characters).", s.str("Keyword.", { maxLength: 32 }), 12),
        version: s.str("Explicit new version (default: bump patch)."),
        skipTest: s.bool("Install even if the test run reports errors.", { default: false }),
      },
      ["id"],
    ),
    returns: "PluginInstallResult & { version: string; replaced: number }",
  },
  {
    name: "plugins.create",
    summary: "Install (or update) a plugin written by the assistant. The user reviews the code and permissions first.",
    details:
      "code is plain JavaScript run in a sandbox. It must call Noteral.register(class extends Noteral.Plugin { async onload() {…} onunload() {…} }). Use this.app.<namespace>.<method>(params) for every App API method (e.g. this.app.sidebar.setTab, this.app.statusBar.setWidget, this.app.blocks.registerType, this.app.nodes.registerType, this.app.home.addWidget), this.addCommand({ id, title, run }), this.setStatus(itemId, text), this.setPanel(panelId, { title, markdown, actions }), this.onPanelAction(panelId, fn), this.onViewMessage(fn), this.registerEvent(eventName, fn), this.addStyles(css), this.loadData() / this.saveData(patch), this.storage.get/set/list/delete, this.readFile(path), this.registerSuggester(def, getItems, onSelect), this.registerPropertyType(def), this.addOverlay(def), this.exposeApi(methods) / this.callPlugin(id, method, args) and this.register(cleanup). Look up details with plugins.docs. The plugin is test-run first (see plugins.test) and, after installing, its start-up is checked: the result's `health` reports errors so you can fix and reinstall.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    confirm: true,
    params: s.obj(
      {
        manifest: s.obj(
          {
            id: s.str("Reverse-DNS id, e.g. com.assistant.word-goal.", { maxLength: 80 }),
            name: s.str("Name.", { maxLength: 80 }),
            version: s.str("Semver, e.g. 1.0.0."),
            description: s.str("What it does.", { maxLength: 500 }),
            permissions: s.arr("Permissions the code needs.", s.str("Permission id."), 30),
            commands: s.arr("Commands it adds.", s.obj({ id: s.str("Command id (lowercase, dashes)."), title: s.str("Title.") }, ["id", "title"]), 30),
            statusItems: s.arr("Status bar items.", s.obj({ id: s.str("Item id."), label: s.str("Label.") }, ["id", "label"]), 10),
            panels: s.arr("Sidebar panels.", s.obj({ id: s.str("Panel id."), title: s.str("Title.") }, ["id", "title"]), 5),
            categories: s.arr("Where it is listed in Plugins (up to 3).", s.str("Category.", { enum: [...PLUGIN_CATEGORIES] }), 3),
            icon: s.str("Its icon in Plugins: a lucide icon name (e.g. \"timer\") or \"emoji:⏱️\".", { maxLength: 64 }),
            color: s.str("Accent colour of its icon, #rrggbb.", { maxLength: 7 }),
            keywords: s.arr("Search keywords (lowercase).", s.str("Keyword.", { maxLength: 32 }), 12),
          },
          ["id", "name", "version", "description"],
        ),
        code: s.str("Plugin JavaScript.", { maxLength: 500_000, minLength: 1 }),
        styles: s.str("Optional CSS (needs ui.styles).", { maxLength: 100_000 }),
        skipTest: s.bool("Install even if the test run reports errors.", { default: false }),
      },
      ["manifest", "code"],
    ),
    returns: "PluginInstallResult",
  },
  {
    name: "plugins.test",
    summary: "Run plugin code in a throw-away sandbox without installing it, and report errors, logs, commands and UI it registered.",
    details: "Write calls (except UI registration) are skipped during the test. Always test before plugins.create and fix every reported error.",
    permission: null,
    tier: "read",
    callers: ["assistant"],
    params: s.obj(
      {
        manifest: s.obj({ id: s.str("Plugin id."), name: s.str("Name."), version: s.str("Version."), permissions: s.arr("Permissions.", s.str("Permission id."), 40) }, ["id", "name"]),
        code: s.str("Plugin JavaScript.", { maxLength: 500_000, minLength: 1 }),
        styles: s.str("CSS.", { maxLength: 100_000 }),
        waitMs: s.int("How long to watch it (ms).", { minimum: 300, maximum: 8000, default: 1500 }),
      },
      ["manifest", "code"],
    ),
    returns: "PluginTestResult",
  },
  {
    name: "plugins.logs",
    summary: "Read an installed plugin's recent errors, warnings and console output.",
    permission: null,
    tier: "read",
    callers: ["assistant"],
    params: s.obj({ id: s.str("Plugin id."), limit: s.int("Entries.", { minimum: 1, maximum: 200, default: 50 }) }, ["id"]),
    returns: "LogEntryInfo[]",
  },
  {
    name: "plugins.uninstall",
    summary: "Uninstall a plugin.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    confirm: true,
    params: s.obj({ id: s.str("Plugin id.") }, ["id"]),
    returns: "void",
  },
  {
    name: "plugins.setEnabled",
    summary: "Enable or disable an installed plugin.",
    permission: null,
    tier: "app",
    callers: ["assistant"],
    params: s.obj({ id: s.str("Plugin id."), enabled: s.bool("Enabled.") }, ["id", "enabled"]),
    returns: "void",
  },
];

export const EVENTS: EventSpec[] = [
  { name: "document:changed", summary: "The open page changed (debounced). Payload is the editor snapshot.", permission: "editor.read", payload: "EditorSnapshot" },
  { name: "page:opened", summary: "A different page (or Home) became active.", permission: null, payload: "ActivePage | null" },
  { name: "theme:changed", summary: "Light/dark theme changed.", permission: null, payload: "{ theme: \"light\" | \"dark\" }" },
  { name: "workspace:opened", summary: "A workspace was opened.", permission: null, payload: "WorkspaceInfo" },
  { name: "selection:changed", summary: "The cursor or selection moved in the open page (debounced).", permission: "editor.read", payload: "EditorSelection & { pageId: string }" },
  { name: "layout:changed", summary: "Panes, tabs, sidebars or their tabs changed (debounced).", permission: "layout", payload: "LayoutInfo" },
  { name: "pages:changed", summary: "Pages were created, renamed, moved or trashed (one summary per batch; see page:created and friends for details).", permission: "pages.read", payload: "{ count: number; created: string[]; renamed: string[]; moved: string[]; deleted: string[] }" },
  { name: "panel:action", summary: "A button in one of the plugin's panels or Markdown tabs was pressed.", permission: "ui.panel", payload: "{ panelId: string; actionId: string }" },
  { name: "settings:changed", summary: "The user changed the plugin's options.", permission: "settings.read", payload: "{ options: Record<string, unknown>; changed: string[] }" },
  { name: "page:created", summary: "A page, folder, database or custom node was created.", permission: "pages.read", payload: "PageEventInfo" },
  { name: "page:renamed", summary: "A page's title changed.", permission: "pages.read", payload: "PageEventInfo & { previousTitle: string }" },
  { name: "page:moved", summary: "A page moved to another parent.", permission: "pages.read", payload: "PageEventInfo & { previousParentId: string | null }" },
  { name: "page:deleted", summary: "A page was moved to the trash.", permission: "pages.read", payload: "PageEventInfo" },
  { name: "page:saved", summary: "A page's content was saved (any page, not only the open one; debounced per page).", permission: "pages.read", payload: "{ pageId: string; title: string }" },
  { name: "view:message", summary: "One of the plugin's HTML views called noteral.post(name, payload).", permission: null, payload: "{ view: string; name: string; payload: unknown }" },
];

export const METHOD_MAP: ReadonlyMap<string, MethodSpec> = new Map(METHODS.map((method) => [method.name, method]));

export function callersOf(method: MethodSpec): Caller[] {
  return method.callers ?? ["plugin", "assistant"];
}

export const NAMESPACES = Array.from(new Set(METHODS.map((method) => method.name.split(".")[0])));
