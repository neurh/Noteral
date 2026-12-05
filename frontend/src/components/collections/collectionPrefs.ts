import type { Collection } from "../../lib/collectionTab";
import type { GroupKey, SortKey } from "../../lib/collections";

// Per-collection choices: how it is shown, sorted and grouped. Kept in this
// browser only (a convenience; the defaults are good without it).

export type ViewMode = "list" | "cards" | "table" | "board" | "calendar" | "cloud" | "gallery" | "grid";

export interface ViewOption<T extends string> {
  value: T;
  label: string;
}

const PAGE_SORTS: ViewOption<SortKey>[] = [
  { value: "recent", label: "Last edited" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Name" },
];
const PARENT_SORTS: ViewOption<SortKey>[] = [...PAGE_SORTS, { value: "count", label: "Most pages" }];
const ITEM_SORTS: ViewOption<SortKey>[] = [
  { value: "recent", label: "Page last edited" },
  { value: "title", label: "Name" },
  { value: "page", label: "Page name" },
];

const PAGE_GROUPS: ViewOption<GroupKey>[] = [
  { value: "none", label: "No grouping" },
  { value: "location", label: "Folder" },
  { value: "when", label: "Last edited" },
  { value: "facet", label: "Kind" },
];
const itemGroups = (facet: string): ViewOption<GroupKey>[] => [
  { value: "none", label: "No grouping" },
  { value: "page", label: "Page" },
  { value: "location", label: "Folder" },
  { value: "facet", label: facet },
  { value: "when", label: "Page last edited" },
];

export interface CollectionSpec {
  views: ViewMode[];
  sorts: ViewOption<SortKey>[];
  groups: ViewOption<GroupKey>[];
  /** What the facet chips filter by. */
  facetLabel: string;
  defaults: { view: ViewMode; sort: SortKey; group: GroupKey };
}

export const COLLECTION_SPECS: Record<Collection, CollectionSpec> = {
  pages: { views: ["list", "cards", "table"], sorts: PAGE_SORTS, groups: PAGE_GROUPS, facetLabel: "Kind", defaults: { view: "list", sort: "recent", group: "when" } },
  folders: { views: ["cards", "list", "table"], sorts: PARENT_SORTS, groups: PAGE_GROUPS.slice(0, 3), facetLabel: "Kind", defaults: { view: "cards", sort: "title", group: "none" } },
  databases: { views: ["cards", "list", "table"], sorts: PARENT_SORTS, groups: PAGE_GROUPS.slice(0, 3), facetLabel: "Kind", defaults: { view: "cards", sort: "recent", group: "none" } },
  canvases: {
    views: ["cards", "list", "table"],
    sorts: [...PAGE_SORTS, { value: "count", label: "Most cards" }],
    groups: PAGE_GROUPS.slice(0, 3),
    facetLabel: "Kind",
    defaults: { view: "cards", sort: "recent", group: "none" },
  },
  templates: { views: ["cards", "list"], sorts: PAGE_SORTS, groups: PAGE_GROUPS.slice(0, 1), facetLabel: "Kind", defaults: { view: "cards", sort: "title", group: "none" } },
  journal: { views: ["calendar", "list", "table"], sorts: [{ value: "recent", label: "Newest day" }, { value: "oldest", label: "Oldest day" }], groups: [{ value: "none", label: "No grouping" }, { value: "when", label: "Day" }], facetLabel: "Kind", defaults: { view: "calendar", sort: "recent", group: "none" } },
  tasks: {
    views: ["list", "board", "table"],
    sorts: [{ value: "due", label: "Due date" }, { value: "recent", label: "Page last edited" }, { value: "title", label: "Name" }, { value: "page", label: "Page name" }],
    groups: [{ value: "facet", label: "When due" }, { value: "page", label: "Page" }, { value: "location", label: "Folder" }, { value: "none", label: "No grouping" }],
    facetLabel: "Status",
    defaults: { view: "list", sort: "due", group: "facet" },
  },
  tags: {
    views: ["cloud", "list", "table"],
    sorts: [{ value: "count", label: "Most used" }, { value: "title", label: "Name" }, { value: "recent", label: "Recently used" }],
    groups: [{ value: "none", label: "No grouping" }, { value: "facet", label: "How often" }],
    facetLabel: "Use",
    defaults: { view: "cloud", sort: "count", group: "none" },
  },
  notes: { views: ["cards", "list", "table"], sorts: ITEM_SORTS, groups: itemGroups("Card type"), facetLabel: "Card type", defaults: { view: "cards", sort: "recent", group: "none" } },
  images: { views: ["gallery", "grid", "list"], sorts: ITEM_SORTS, groups: itemGroups("File type"), facetLabel: "Type", defaults: { view: "gallery", sort: "recent", group: "none" } },
  files: { views: ["list", "grid", "table"], sorts: ITEM_SORTS, groups: itemGroups("File type"), facetLabel: "Type", defaults: { view: "list", sort: "recent", group: "facet" } },
  links: { views: ["list", "cards", "table"], sorts: ITEM_SORTS, groups: itemGroups("Site"), facetLabel: "Site", defaults: { view: "list", sort: "recent", group: "none" } },
  code: { views: ["cards", "list", "table"], sorts: ITEM_SORTS, groups: itemGroups("Language"), facetLabel: "Language", defaults: { view: "cards", sort: "recent", group: "none" } },
  math: { views: ["cards", "list"], sorts: ITEM_SORTS, groups: itemGroups("Kind").filter((g) => g.value !== "facet"), facetLabel: "Kind", defaults: { view: "cards", sort: "recent", group: "none" } },
  blocks: { views: ["list", "cards", "table"], sorts: ITEM_SORTS, groups: itemGroups("Block type"), facetLabel: "Block type", defaults: { view: "list", sort: "recent", group: "facet" } },
};

export const VIEW_LABELS: Record<ViewMode, string> = {
  list: "List",
  cards: "Cards",
  table: "Table",
  board: "Board",
  calendar: "Calendar",
  cloud: "Cloud",
  gallery: "Gallery",
  grid: "Grid",
};

export interface CollectionPrefs {
  view: ViewMode;
  sort: SortKey;
  group: GroupKey;
}

const KEY = "noteral.collections.v1";

function readAll(): Record<string, Partial<CollectionPrefs>> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPrefs(collection: Collection): CollectionPrefs {
  const spec = COLLECTION_SPECS[collection];
  const saved = readAll()[collection] ?? {};
  return {
    view: spec.views.includes(saved.view as ViewMode) ? (saved.view as ViewMode) : spec.defaults.view,
    sort: spec.sorts.some((s) => s.value === saved.sort) ? (saved.sort as SortKey) : spec.defaults.sort,
    group: spec.groups.some((g) => g.value === saved.group) ? (saved.group as GroupKey) : spec.defaults.group,
  };
}

export function savePrefs(collection: Collection, prefs: CollectionPrefs) {
  try {
    const all = readAll();
    all[collection] = prefs;
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private windows and blocked storage: the choice lasts for this session.
  }
}
