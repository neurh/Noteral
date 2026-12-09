/**
 * Top bar layout: which buttons the window's top bar shows, on which side (left, center,
 * right) and in what order. Stored in customizations.topBar (the user's own, merged over
 * layers'); the top bar's right-click menu and the SDK (topBar.configure /
 * topBar.setItemLayout) edit it.
 *
 * Item keys: built-ins are "builtin:<id>" (sidebarLeft, search, assistant, sidebarRight);
 * buttons added with topBar.setItem use their contribution key ("plugin:<id>:<local>").
 * The window controls and the focus-mode exit are not items: they always show, so nobody
 * can lose the way to close the window or leave focus mode.
 * Pure module: no store or customizations imports.
 */

export type TopBarSide = "left" | "center" | "right";
export const TOPBAR_SIDES: readonly TopBarSide[] = ["left", "center", "right"];

export interface TopBarItemLayout {
  hidden?: boolean;
  side?: TopBarSide;
  /** Lower comes first within the side. */
  order?: number;
}

export interface TopBarLayout {
  items?: Record<string, TopBarItemLayout>;
}

export type BuiltinTopBarId = "sidebarLeft" | "search" | "assistant" | "sidebarRight";

export interface BuiltinTopBarItem {
  id: BuiltinTopBarId;
  title: string;
  /** Lucide icon name (see PageIcon). */
  icon: string;
  side: TopBarSide;
  order: number;
}

/** The items built into the top bar, in their default places. */
export const BUILTIN_TOPBAR_ITEMS: readonly BuiltinTopBarItem[] = [
  { id: "sidebarLeft", title: "Toggle sidebar", icon: "panel-left", side: "left", order: 10 },
  { id: "search", title: "Search", icon: "search", side: "center", order: 10 },
  { id: "assistant", title: "Assistant", icon: "sparkles", side: "center", order: 20 },
  { id: "sidebarRight", title: "Toggle inspector", icon: "panel-right", side: "right", order: 10 },
];

/** Where contributed buttons go when they don't say: after the built-ins of their side. */
export const TOPBAR_DEFAULT_ORDER = 50;
const KEY = /^[A-Za-z0-9:._-]{1,200}$/;
const MAX_ITEMS = 80;
const STEP = 10;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isTopBarSide(value: unknown): value is TopBarSide {
  return value === "left" || value === "center" || value === "right";
}

export function normalizeTopBarItemLayout(value: unknown): TopBarItemLayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const item: TopBarItemLayout = {};
  if (typeof raw.hidden === "boolean") item.hidden = raw.hidden;
  if (isTopBarSide(raw.side)) item.side = raw.side;
  if (finite(raw.order)) item.order = Math.max(-1000, Math.min(1000, Math.round(raw.order)));
  return Object.keys(item).length ? item : undefined;
}

export function normalizeTopBarLayout(value: unknown): TopBarLayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = (value as Record<string, unknown>).items;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const items: Record<string, TopBarItemLayout> = {};
  let count = 0;
  for (const [key, item] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY.test(key) || count >= MAX_ITEMS) continue;
    const clean = normalizeTopBarItemLayout(item);
    if (!clean) continue;
    items[key] = clean;
    count += 1;
  }
  return count ? { items } : undefined;
}

/** `over` wins; item settings merge per key. */
export function mergeTopBarLayout(base: TopBarLayout | undefined, over: TopBarLayout | undefined): TopBarLayout | undefined {
  if (!base) return over;
  if (!over) return base;
  const items: Record<string, TopBarItemLayout> = { ...base.items };
  for (const [key, item] of Object.entries(over.items ?? {})) items[key] = { ...items[key], ...item };
  return Object.keys(items).length ? { items } : undefined;
}

export interface TopBarSlotInput {
  key: string;
  side: TopBarSide;
  order: number;
}

export interface TopBarSlot<C> extends TopBarSlotInput {
  title: string;
  icon: string;
  /** Set for built-in items. */
  builtin?: BuiltinTopBarId;
  /** Set for contributed buttons. */
  item?: C;
}

export type TopBarRow<T> = T & { hidden: boolean };

export interface ResolvedTopBar<T> {
  left: T[];
  center: T[];
  right: T[];
  /** Hidden by the layout, in their would-be sides and order. */
  hidden: T[];
}

/** Every top bar item before the layout: built-ins first, then contributions in registration order. */
export function topBarSlots<C extends TopBarSlotInput & { title: string; icon: string }>(contributed: readonly C[]): TopBarSlot<C>[] {
  return [
    ...BUILTIN_TOPBAR_ITEMS.map((item): TopBarSlot<C> => ({ key: `builtin:${item.id}`, side: item.side, order: item.order, title: item.title, icon: item.icon, builtin: item.id })),
    ...contributed.map((item): TopBarSlot<C> => ({ key: item.key, side: item.side, order: item.order, title: item.title, icon: item.icon, item })),
  ];
}

/** Apply the layout: move, reorder and hide the slots. */
export function resolveTopBar<T extends TopBarSlotInput>(slots: readonly T[], layout: TopBarLayout | undefined): ResolvedTopBar<T> {
  const items = layout?.items ?? {};
  const placed = slots.map((slot, index) => {
    const custom = items[slot.key] ?? {};
    return { slot: { ...slot, side: custom.side ?? slot.side, order: custom.order ?? slot.order } as T, hidden: Boolean(custom.hidden), index };
  });
  // Stable: equal orders keep the input order (built-ins first, then contributions).
  placed.sort((a, b) => a.slot.order - b.slot.order || a.index - b.index);
  const out: ResolvedTopBar<T> = { left: [], center: [], right: [], hidden: [] };
  for (const entry of placed) {
    if (entry.hidden) out.hidden.push(entry.slot);
    else out[entry.slot.side].push(entry.slot);
  }
  return out;
}

/** Every item per side in its effective order, hidden ones included. */
export function topBarRows<T extends TopBarSlotInput>(slots: readonly T[], layout: TopBarLayout | undefined): Record<TopBarSide, TopBarRow<T>[]> {
  const shown: TopBarLayout = { items: {} };
  for (const [key, item] of Object.entries(layout?.items ?? {})) shown.items![key] = { ...item, hidden: false };
  const all = resolveTopBar(slots, shown);
  const row = (slot: T): TopBarRow<T> => ({ ...slot, hidden: Boolean(layout?.items?.[slot.key]?.hidden) });
  return { left: all.left.map(row), center: all.center.map(row), right: all.right.map(row) };
}

/**
 * The layout change that puts `key` at `index` on `side` (its current side when omitted;
 * its current place, or the end when the side changes, when `index` is omitted). `index`
 * counts visible items. The whole side is renumbered 10, 20, 30… (hidden items keep their
 * place among the others). Undefined when the key isn't a slot.
 */
export function topBarPlacePatch<T extends TopBarSlotInput>(
  slots: readonly T[],
  layout: TopBarLayout | undefined,
  key: string,
  to: { side?: TopBarSide; index?: number },
): TopBarLayout | undefined {
  const rows = topBarRows(slots, layout);
  const self = [...rows.left, ...rows.center, ...rows.right].find((slot) => slot.key === key);
  if (!self) return undefined;
  const side = to.side ?? self.side;
  const counted = (slot: TopBarRow<T>) => !slot.hidden || slot.key === key;
  const current = rows[side].filter(counted).findIndex((slot) => slot.key === key);
  const others = rows[side].filter((slot) => slot.key !== key);
  const targets = others.filter(counted);
  const wanted = to.index ?? (current >= 0 ? current : targets.length);
  const index = Math.max(0, Math.min(targets.length, Math.round(wanted)));
  const at = index < targets.length ? others.indexOf(targets[index]) : targets.length ? others.indexOf(targets[targets.length - 1]) + 1 : others.length;
  others.splice(at, 0, self);
  const items: Record<string, TopBarItemLayout> = {};
  others.forEach((slot, i) => {
    items[slot.key] = { side, order: (i + 1) * STEP };
  });
  return { items };
}

/** The change that moves `key` one place left (-1) or right (+1) on its side, or undefined at an end. */
export function topBarMovePatch<T extends TopBarSlotInput>(slots: readonly T[], layout: TopBarLayout | undefined, key: string, delta: -1 | 1): TopBarLayout | undefined {
  const rows = topBarRows(slots, layout);
  for (const side of TOPBAR_SIDES) {
    const list = rows[side].filter((slot) => !slot.hidden || slot.key === key);
    const index = list.findIndex((slot) => slot.key === key);
    if (index < 0) continue;
    const next = index + delta;
    if (next < 0 || next >= list.length) return undefined;
    return topBarPlacePatch(slots, layout, key, { side, index: next });
  }
  return undefined;
}

/** A built-in id ("search"), own local id or full key → the item key. */
export function topBarItemKey(id: string, known: readonly string[]): string {
  if (known.includes(id)) return id;
  if (known.includes(`builtin:${id}`)) return `builtin:${id}`;
  const suffix = known.filter((key) => key.endsWith(`:${id}`));
  return suffix.length === 1 ? suffix[0] : id;
}
