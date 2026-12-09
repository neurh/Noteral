/**
 * Rail layout: which buttons the left rail shows, in which group (top or bottom) and in
 * what order. Stored in customizations.rail (the user's own, merged over layers'); the rail's
 * right-click menu, the "Customize rail" list and the SDK (rail.configure / rail.setItemLayout)
 * edit it.
 *
 * Item keys: built-ins are "builtin:<id>" (tree, browser, graph, plugins, settings, workspaces);
 * buttons added with rail.setItem use their contribution key ("plugin:<id>:<local>").
 * Settings can never be hidden, so nobody can lock the user out of the app's controls.
 * Pure module: no store or customizations imports.
 */

export type RailGroup = "top" | "bottom";
export const RAIL_GROUPS: readonly RailGroup[] = ["top", "bottom"];

export interface RailItemLayout {
  hidden?: boolean;
  group?: RailGroup;
  /** Lower comes first within the group. */
  order?: number;
}

export interface RailLayout {
  items?: Record<string, RailItemLayout>;
}

export type BuiltinRailId = "tree" | "today" | "browser" | "graph" | "terminal" | "plugins" | "settings" | "workspaces";

export interface BuiltinRailItem {
  id: BuiltinRailId;
  title: string;
  /** Lucide icon name (see PageIcon). */
  icon: string;
  group: RailGroup;
  order: number;
}

/** The buttons built into the rail, in their default places. */
export const BUILTIN_RAIL_ITEMS: readonly BuiltinRailItem[] = [
  { id: "tree", title: "Page tree", icon: "file-text", group: "top", order: 10 },
  { id: "graph", title: "Graph view", icon: "waypoints", group: "top", order: 30 },
  { id: "today", title: "Today's note", icon: "calendar", group: "top", order: 35 },
  // Tools you jump into rather than places in the notes: they sit at the foot, above Plugins.
  { id: "browser", title: "Browser", icon: "globe", group: "bottom", order: 6 },
  { id: "terminal", title: "Terminal", icon: "square-terminal", group: "bottom", order: 8 },
  { id: "plugins", title: "Plugins", icon: "puzzle", group: "bottom", order: 10 },
  { id: "settings", title: "Settings", icon: "settings", group: "bottom", order: 20 },
  { id: "workspaces", title: "Workspaces", icon: "layers", group: "bottom", order: 30 },
];

/** The one button that always shows: Settings is where every other layout is undone. */
export const RAIL_LOCKED_KEY = "builtin:settings";
/** Where contributed buttons go when they don't say: after the built-in top buttons. */
export const RAIL_DEFAULT_ORDER = 50;
const KEY = /^[A-Za-z0-9:._-]{1,200}$/;
const MAX_ITEMS = 80;
const STEP = 10;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isRailGroup(value: unknown): value is RailGroup {
  return value === "top" || value === "bottom";
}

export function normalizeRailItemLayout(value: unknown): RailItemLayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const item: RailItemLayout = {};
  if (typeof raw.hidden === "boolean") item.hidden = raw.hidden;
  if (isRailGroup(raw.group)) item.group = raw.group;
  if (finite(raw.order)) item.order = Math.max(-1000, Math.min(1000, Math.round(raw.order)));
  return Object.keys(item).length ? item : undefined;
}

export function normalizeRailLayout(value: unknown): RailLayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = (value as Record<string, unknown>).items;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const items: Record<string, RailItemLayout> = {};
  let count = 0;
  for (const [key, item] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY.test(key) || count >= MAX_ITEMS) continue;
    const clean = normalizeRailItemLayout(item);
    if (!clean) continue;
    if (key === RAIL_LOCKED_KEY) delete clean.hidden;
    if (!Object.keys(clean).length) continue;
    items[key] = clean;
    count += 1;
  }
  return count ? { items } : undefined;
}

/** `over` wins; item settings merge per key. */
export function mergeRailLayout(base: RailLayout | undefined, over: RailLayout | undefined): RailLayout | undefined {
  if (!base) return over;
  if (!over) return base;
  const items: Record<string, RailItemLayout> = { ...base.items };
  for (const [key, item] of Object.entries(over.items ?? {})) items[key] = { ...items[key], ...item };
  return Object.keys(items).length ? { items } : undefined;
}

export interface RailSlotInput {
  key: string;
  group: RailGroup;
  order: number;
}

export interface ResolvedRail<T> {
  top: T[];
  bottom: T[];
  /** Hidden by the layout, in their would-be groups and order. */
  hidden: T[];
}

export interface RailSlot<C> extends RailSlotInput {
  title: string;
  icon: string;
  /** Set for built-in buttons. */
  builtin?: BuiltinRailId;
  /** Set for contributed buttons. */
  item?: C;
}

/** Every rail button before the layout: built-ins first, then contributions in registration order. */
export function railSlots<C extends RailSlotInput & { title: string; icon: string }>(contributed: readonly C[]): RailSlot<C>[] {
  return [
    ...BUILTIN_RAIL_ITEMS.map((item): RailSlot<C> => ({ key: `builtin:${item.id}`, group: item.group, order: item.order, title: item.title, icon: item.icon, builtin: item.id })),
    ...contributed.map((item): RailSlot<C> => ({ key: item.key, group: item.group, order: item.order, title: item.title, icon: item.icon, item })),
  ];
}

/** Apply the layout: move, reorder and hide the slots (Settings never hides). */
export function resolveRail<T extends RailSlotInput>(slots: readonly T[], layout: RailLayout | undefined): ResolvedRail<T> {
  const items = layout?.items ?? {};
  const placed = slots.map((slot, index) => {
    const custom = items[slot.key] ?? {};
    return {
      slot: { ...slot, group: custom.group ?? slot.group, order: custom.order ?? slot.order } as T,
      hidden: Boolean(custom.hidden) && slot.key !== RAIL_LOCKED_KEY,
      index,
    };
  });
  // Stable: equal orders keep the input order (built-ins first, then contributions).
  placed.sort((a, b) => a.slot.order - b.slot.order || a.index - b.index);
  const out: ResolvedRail<T> = { top: [], bottom: [], hidden: [] };
  for (const entry of placed) {
    if (entry.hidden) out.hidden.push(entry.slot);
    else out[entry.slot.group].push(entry.slot);
  }
  return out;
}

export function isRailItemHidden(key: string, layout: RailLayout | undefined): boolean {
  return key !== RAIL_LOCKED_KEY && Boolean(layout?.items?.[key]?.hidden);
}

export type RailRow<T> = T & { hidden: boolean };

/** Every button per group in its effective order, hidden ones included (for the Customize rail list). */
export function railRows<T extends RailSlotInput>(slots: readonly T[], layout: RailLayout | undefined): Record<RailGroup, RailRow<T>[]> {
  const shown: RailLayout = { items: {} };
  for (const [key, item] of Object.entries(layout?.items ?? {})) shown.items![key] = { ...item, hidden: false };
  const all = resolveRail(slots, shown);
  const row = (slot: T): RailRow<T> => ({ ...slot, hidden: isRailItemHidden(slot.key, layout) });
  return { top: all.top.map(row), bottom: all.bottom.map(row) };
}

/**
 * The layout change that puts `key` at `index` in `group` (its current group when omitted;
 * its current place, or the end when the group changes, when `index` is omitted). `index`
 * counts the visible buttons, or every button with `{ hidden: true }` (the Customize list).
 * The whole group is renumbered 10, 20, 30… (hidden buttons keep their place among the
 * others), so the result doesn't depend on earlier orders. Undefined when the key isn't a slot.
 */
export function railPlacePatch<T extends RailSlotInput>(
  slots: readonly T[],
  layout: RailLayout | undefined,
  key: string,
  to: { group?: RailGroup; index?: number },
  count: { hidden?: boolean } = {},
): RailLayout | undefined {
  const rows = railRows(slots, layout);
  const self = [...rows.top, ...rows.bottom].find((slot) => slot.key === key);
  if (!self) return undefined;
  const group = to.group ?? self.group;
  const counted = (slot: RailRow<T>) => count.hidden || !slot.hidden || slot.key === key;
  const current = rows[group].filter(counted).findIndex((slot) => slot.key === key);
  const others = rows[group].filter((slot) => slot.key !== key);
  const targets = others.filter(counted);
  const wanted = to.index ?? (current >= 0 ? current : targets.length);
  const index = Math.max(0, Math.min(targets.length, Math.round(wanted)));
  // Insert before the index-th counted button, or after the last one.
  const at = index < targets.length ? others.indexOf(targets[index]) : targets.length ? others.indexOf(targets[targets.length - 1]) + 1 : others.length;
  others.splice(at, 0, self);
  const items: Record<string, RailItemLayout> = {};
  others.forEach((slot, i) => {
    items[slot.key] = { group, order: (i + 1) * STEP };
  });
  return { items };
}

/** The change that moves `key` one place up (-1) or down (+1) in its group, or undefined at an end. */
export function railMovePatch<T extends RailSlotInput>(
  slots: readonly T[],
  layout: RailLayout | undefined,
  key: string,
  delta: -1 | 1,
  count: { hidden?: boolean } = {},
): RailLayout | undefined {
  const rows = railRows(slots, layout);
  for (const group of RAIL_GROUPS) {
    const list = rows[group].filter((slot) => count.hidden || !slot.hidden || slot.key === key);
    const index = list.findIndex((slot) => slot.key === key);
    if (index < 0) continue;
    const next = index + delta;
    if (next < 0 || next >= list.length) return undefined;
    return railPlacePatch(slots, layout, key, { group, index: next }, count);
  }
  return undefined;
}

/** A built-in id ("graph"), own local id or full key → the item key. */
export function railItemKey(id: string, known: readonly string[]): string {
  if (known.includes(id)) return id;
  if (known.includes(`builtin:${id}`)) return `builtin:${id}`;
  const suffix = known.filter((key) => key.endsWith(`:${id}`));
  return suffix.length === 1 ? suffix[0] : id;
}
