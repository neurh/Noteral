/**
 * The plugin store's categories. A manifest (or registry entry) names up to
 * three in "categories"; plugins that name none are placed by what they
 * contribute and the permissions they ask for, so every plugin lands
 * somewhere useful. The ids are PLUGIN_CATEGORIES in sdk-host/spec.ts (kept in sync with
 * `Categories` in internal/plugins/meta.go and registry/validate.mjs).
 */
import type { CommunityPlugin, Manifest } from "./api";
import type { Layer } from "./customizations";
import { PLUGIN_CATEGORIES } from "../sdk-host/spec";

export const CATEGORY_IDS = PLUGIN_CATEGORIES;

export type CategoryId = (typeof CATEGORY_IDS)[number];

export interface CategoryInfo {
  id: CategoryId;
  label: string;
  /** A lucide icon name, drawn with IconGlyph. */
  icon: string;
  /** One line shown on the category's page. */
  blurb: string;
}

export const CATEGORIES: readonly CategoryInfo[] = [
  { id: "appearance", label: "Themes & appearance", icon: "palette", blurb: "Colours, fonts, spacing and whole new looks for Noteral." },
  { id: "templates", label: "Templates", icon: "layout-template", blurb: "Ready-made pages, databases and structures to start from." },
  { id: "editor", label: "Blocks & editor", icon: "blocks", blurb: "New blocks, inline nodes and tools for writing." },
  { id: "views", label: "Pages & views", icon: "layout-dashboard", blurb: "New ways to look at pages: boards, canvases, timelines and more." },
  { id: "databases", label: "Databases", icon: "database", blurb: "Properties, formulas and views for your databases." },
  { id: "home", label: "Widgets & Home", icon: "house", blurb: "Widgets for the Home screen and the status bar." },
  { id: "panels", label: "Sidebar & panels", icon: "panel-right", blurb: "Sidebar tabs and panels that sit beside your notes." },
  { id: "navigation", label: "Navigation & search", icon: "compass", blurb: "Find, jump and move around your workspace faster." },
  { id: "productivity", label: "Productivity", icon: "circle-check-big", blurb: "Tasks, timers, habits and commands that save time." },
  { id: "ai", label: "AI", icon: "sparkles", blurb: "Assistants, writing help and models working on your notes." },
  { id: "integrations", label: "Integrations & sync", icon: "plug", blurb: "Connect Noteral to other apps and services." },
  { id: "import-export", label: "Import & export", icon: "arrow-left-right", blurb: "Bring notes in and take them out in other formats." },
  { id: "developer", label: "Developer tools", icon: "square-terminal", blurb: "Code, debugging and tools for plugin authors." },
];

const byId = new Map(CATEGORIES.map((category) => [category.id, category]));

export function categoryInfo(id: string): CategoryInfo | undefined {
  return byId.get(id as CategoryId);
}

export function isCategory(id: unknown): id is CategoryId {
  return typeof id === "string" && byId.has(id as CategoryId);
}

/** The valid categories from a list, lowercased, deduplicated, at most three. */
export function cleanCategories(values: readonly unknown[] | null | undefined): CategoryId[] {
  const out: CategoryId[] = [];
  for (const value of values ?? []) {
    const id = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (isCategory(id) && !out.includes(id)) out.push(id);
    if (out.length === 3) break;
  }
  return out;
}

const WORDS: [CategoryId, RegExp][] = [
  ["appearance", /\b(theme|themes|colou?rs?|fonts?|dark mode|light mode|palette|styles?|appearance|look)\b/],
  ["templates", /\b(templates?|starter|boilerplate|scaffold)\b/],
  ["ai", /\b(ai|gpt|llm|openai|claude|gemini|ollama|chatbot|summari[sz]e)\b/],
  ["import-export", /\b(import|export|markdown export|pdf|csv|backup)\b/],
  ["integrations", /\b(sync|github|google|calendar|notion|obsidian|slack|todoist|webhook|api)\b/],
  ["databases", /\b(database|databases|table|formula|properties|kanban)\b/],
  ["productivity", /\b(tasks?|todo|timers?|pomodoro|habits?|focus|reminders?|shortcuts?)\b/],
  ["navigation", /\b(search|navigate|navigation|jump|quick switcher|bookmarks?|outline)\b/],
  ["developer", /\b(debug|developer|devtools|code|json|regex|sdk)\b/],
];

function textOf(...parts: (string | readonly string[] | null | undefined)[]): string {
  return parts.flatMap((part) => (Array.isArray(part) ? part : [part ?? ""])).join(" ").toLowerCase();
}

/** Categories for a manifest: its own, or a best guess from what it adds and asks for. */
export function manifestCategories(manifest: Manifest | undefined | null): CategoryId[] {
  if (!manifest) return [];
  const own = cleanCategories(manifest.categories);
  if (own.length) return own;
  const out = new Set<CategoryId>();
  const permissions = new Set(manifest.permissions ?? []);
  const c = manifest.contributes ?? {};
  const text = textOf(manifest.name, manifest.description, manifest.keywords);
  if (permissions.has("appearance") || permissions.has("ui.styles")) out.add("appearance");
  if (permissions.has("blocks") || permissions.has("nodes")) out.add("editor");
  if (permissions.has("databases.write") || permissions.has("databases.read")) out.add("databases");
  if (permissions.has("home")) out.add("home");
  if (permissions.has("canvas") || permissions.has("ui.panes")) out.add("views");
  if (permissions.has("ui.panel") || (c.panels?.length ?? 0) > 0) out.add("panels");
  if (permissions.has("network")) out.add("integrations");
  for (const [id, re] of WORDS) if (re.test(text)) out.add(id);
  if (!out.size && (permissions.has("navigation") || permissions.has("search.read"))) out.add("navigation");
  if (!out.size && (c.commands?.length || permissions.has("ui.status"))) out.add("productivity");
  return CATEGORY_IDS.filter((id) => out.has(id)).slice(0, 3);
}

/** Categories for a registry entry: the entry's, then its release manifest's, then a guess from its text. */
export function communityCategories(entry: CommunityPlugin, manifest?: Manifest): CategoryId[] {
  const own = cleanCategories(entry.categories);
  if (own.length) return own;
  if (manifest) {
    const fromManifest = manifestCategories(manifest);
    if (fromManifest.length) return fromManifest;
  }
  const text = textOf(entry.name, entry.description, entry.tags, entry.keywords);
  const out: CategoryId[] = [];
  for (const [id, re] of WORDS) if (re.test(text) && out.length < 3) out.push(id);
  for (const tag of entry.tags ?? []) {
    const id = tag.trim().toLowerCase();
    if (isCategory(id) && !out.includes(id) && out.length < 3) out.push(id);
  }
  return out;
}

/** Categories for an assistant customization (a layer that is not a plugin). */
export function layerCategories(layer: Layer): CategoryId[] {
  const own = cleanCategories(layer.categories);
  if (own.length) return own;
  const out = new Set<CategoryId>();
  const hasLook =
    Object.keys(layer.tokens?.light ?? {}).length > 0 ||
    Object.keys(layer.tokens?.dark ?? {}).length > 0 ||
    Object.keys(layer.components ?? {}).length > 0 ||
    (layer.css ?? []).length > 0 ||
    Boolean(layer.chrome);
  if (hasLook) out.add("appearance");
  if ((layer.blockTypes ?? []).length || (layer.nodeTypes ?? []).length || (layer.menuItems ?? []).length) out.add("editor");
  if ((layer.propertyTypes ?? []).length) out.add("databases");
  if ((layer.cardTypes ?? []).length) out.add("views");
  if ((layer.sidebarTabs ?? []).length || (layer.overlays ?? []).length) out.add("panels");
  if ((layer.statusWidgets ?? []).length) out.add("home");
  if ((layer.railItems ?? []).length || (layer.topBarItems ?? []).length || (layer.paneActions ?? []).length || layer.rail || layer.topBar || layer.statusBar) out.add("navigation");
  return CATEGORY_IDS.filter((id) => out.has(id)).slice(0, 3);
}

/** How many items fall into each category. */
export function countCategories<T>(items: readonly T[], categoriesOf: (item: T) => readonly CategoryId[]): Map<CategoryId, number> {
  const counts = new Map<CategoryId, number>();
  for (const item of items) for (const id of categoriesOf(item)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/** Accent colours offered for a plugin's icon. */
export const PLUGIN_COLORS = ["#7c5cff", "#4b7187", "#2f8f6b", "#c68d4d", "#d4765c", "#b1533d", "#8d5558", "#6f4c63", "#64727d", "#2c2822"];
