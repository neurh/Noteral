// Each sidebar (right and left) is a stack of groups; each group is a panel with its own tab
// strip. The arrangement is saved with the customizations document (base, not a layer) so
// it survives restarts. Tabs that are not available right now (a plugin that is off) are
// skipped when resolving, hidden tabs are left out, and new tabs land in the last group.
// Both sidebars can show any tab: each starts with its own (native) tabs, and the other
// side's tabs show once placed there (dragged across or picked from the tabs menu).
import { BUILTIN_SIDEBAR_TABS, customizations } from "./customizations";
import type { Customizations, SidebarGroup, SidebarLayout } from "./customizations";

export const MAX_SIDEBAR_GROUPS = 6;

export type SidebarSide = "right" | "left";

/** Tabs of the left sidebar, in default order. */
export const LEFT_SIDEBAR_TABS = ["tree", "collections", "favorites", "recent", "calendar", "trash"] as const;

let groupSequence = 0;
export function newGroupId(): string {
  groupSequence += 1;
  return `g${Date.now().toString(36)}${groupSequence.toString(36)}`;
}

function layoutKey(side: SidebarSide): "sidebar" | "leftSidebar" {
  return side === "left" ? "leftSidebar" : "sidebar";
}

export function storedSidebar(doc: Customizations, side: SidebarSide = "right"): SidebarLayout | undefined {
  return doc[layoutKey(side)];
}

/** Whether a tab belongs to a side by default: the page tabs to the left, the rest to the right. */
export function isNativeTab(key: string, side: SidebarSide): boolean {
  const left = (LEFT_SIDEBAR_TABS as readonly string[]).includes(key);
  return side === "left" ? left : !left;
}

/**
 * Plugin tabs run one view each, so they live in one sidebar at a time. Built-in tabs can be
 * shown in both sidebars at once.
 */
export function isSharedTab(key: string): boolean {
  return (LEFT_SIDEBAR_TABS as readonly string[]).includes(key) || (BUILTIN_SIDEBAR_TABS as readonly string[]).includes(key);
}

/**
 * The groups to show for the tabs that exist now. A side shows the tabs placed in it plus its
 * own (native) tabs that are not hidden; tabs of the other side show only once placed. Always
 * returns at least one group, and never shows nothing while tabs exist.
 */
export function resolveSidebar(stored: SidebarLayout | undefined, available: readonly string[], side: SidebarSide = "right"): SidebarGroup[] {
  const groups = arrange(stored, available, side, new Set(stored?.hidden ?? []));
  if (groups.some((group) => group.tabs.length)) return groups;
  // Everything was hidden or moved away: fall back to the side's own tabs.
  const fallback = arrange(undefined, available, side, new Set());
  return fallback.some((group) => group.tabs.length) ? fallback : arrange(undefined, available, side === "left" ? "right" : "left", new Set());
}

/**
 * Tabs that take over while another is missing: a canvas has no Outline or Links tab, and its
 * Blocks tab (the cards it can add) is the closest thing. The stored choice is kept, so the
 * page tab comes back with the next page.
 */
const STAND_INS: Record<string, string> = { outline: "blocks", backlinks: "blocks" };

function standIn(missing: string, tabs: string[]): string {
  const other = STAND_INS[missing];
  return other && tabs.includes(other) ? other : tabs[0];
}

function arrange(stored: SidebarLayout | undefined, available: readonly string[], side: SidebarSide, hidden: Set<string>): SidebarGroup[] {
  const exists = new Set(available);
  const placed = new Set<string>();
  const groups: SidebarGroup[] = [];
  for (const group of stored?.groups ?? []) {
    const tabs = group.tabs.filter((tab) => exists.has(tab) && !placed.has(tab) && !hidden.has(tab));
    tabs.forEach((tab) => placed.add(tab));
    if (!tabs.length) continue;
    groups.push({ ...group, tabs, active: tabs.includes(group.active) ? group.active : standIn(group.active, tabs) });
  }
  const rest = available.filter((tab) => isNativeTab(tab, side) && !placed.has(tab) && !hidden.has(tab));
  if (rest.length) {
    if (groups.length) {
      const last = groups[groups.length - 1];
      groups[groups.length - 1] = { ...last, tabs: [...last.tabs, ...rest] };
    } else {
      groups.push({ id: "main", tabs: [...rest], active: rest[0], size: 1 });
    }
  }
  if (!groups.length) groups.push({ id: "main", tabs: [], active: "", size: 1 });
  return groups;
}

/** Tabs that exist now but are not showing in this side: its hidden tabs and the other side's. */
export function hiddenSidebarTabs(stored: SidebarLayout | undefined, available: readonly string[], side: SidebarSide = "right"): string[] {
  const shown = new Set(resolveSidebar(stored, available, side).flatMap((group) => group.tabs));
  const rest = available.filter((tab) => !shown.has(tab));
  return [...rest.filter((tab) => isNativeTab(tab, side)), ...rest.filter((tab) => !isNativeTab(tab, side))];
}

/** Available right sidebar tab keys in default order: built-ins first, then contributions. */
export function availableTabs(contributionKeys: readonly string[]): string[] {
  return [...BUILTIN_SIDEBAR_TABS, ...contributionKeys];
}

/**
 * Save a side's groups. Tabs that are placed but do not exist right now (a plugin that is off,
 * the page tabs while no page is open) are kept in their panel so they come back later.
 */
function save(groups: SidebarGroup[], side: SidebarSide, available: readonly string[], hidden?: string[]) {
  customizations.update((draft) => {
    const key = layoutKey(side);
    const kept = groups.filter((group) => group.tabs.length).map((group) => ({ ...group, tabs: [...group.tabs] }));
    const exists = new Set(available);
    const used = new Set(kept.flatMap((group) => group.tabs));
    const nextHidden = hidden ?? draft[key]?.hidden ?? [];
    for (const group of draft[key]?.groups ?? []) {
      const absent = group.tabs.filter((tab) => !exists.has(tab) && !used.has(tab) && !nextHidden.includes(tab));
      if (!absent.length) continue;
      const target = kept.find((item) => item.id === group.id) ?? kept[kept.length - 1];
      if (!target) continue;
      target.tabs.push(...absent);
      absent.forEach((tab) => used.add(tab));
    }
    const limited = kept.slice(0, MAX_SIDEBAR_GROUPS);
    draft[key] = limited.length || nextHidden.length ? { groups: limited, ...(nextHidden.length ? { hidden: nextHidden } : {}) } : undefined;
  });
}

function current(available: readonly string[], side: SidebarSide): SidebarGroup[] {
  return resolveSidebar(storedSidebar(customizations.get(), side), available, side).map((group) => ({ ...group, tabs: [...group.tabs] }));
}

function storedHidden(side: SidebarSide): string[] {
  return [...(storedSidebar(customizations.get(), side)?.hidden ?? [])];
}

export function groupOfTab(groups: SidebarGroup[], key: string): number {
  return groups.findIndex((group) => group.tabs.includes(key));
}

/** Whether a tab is showing in a side right now. */
export function sidebarShows(key: string, available: readonly string[], side: SidebarSide): boolean {
  return groupOfTab(current(available, side), key) >= 0;
}

/**
 * Make a tab the active one in its group. A tab that is not showing (hidden, or the other
 * side's) is shown first, at the end of the first group, since something asked for it.
 * Returns false if the tab is unknown.
 */
export function activateSidebarTab(key: string, available: readonly string[], side: SidebarSide = "right"): boolean {
  if (!available.includes(key)) return false;
  const groups = current(available, side);
  const index = groupOfTab(groups, key);
  if (index < 0) {
    showSidebarTab(key, available, side);
    return true;
  }
  if (groups[index].active === key) return true;
  groups[index] = { ...groups[index], active: key };
  save(groups, side, available);
  return true;
}

export type SidebarPlace = { group: number; index?: number } | { split: number };

/**
 * Put a tab at a place in a side, taking it from wherever it is in that side. `{ group, index }`
 * puts it in a panel's tab strip (group -1 or past the end: a new panel at the bottom);
 * `{ split }` makes a new panel at that position (0 = top). The tab is shown and active.
 * A plugin tab leaves the other sidebar, since it can only run in one place.
 */
export function placeSidebarTab(key: string, place: SidebarPlace, available: readonly string[], side: SidebarSide = "right"): SidebarGroup[] {
  if (!available.includes(key)) throw new Error(`Unknown sidebar tab "${key}". Use sidebar.list to see tab keys.`);
  const groups = current(available, side);
  const from = groupOfTab(groups, key);
  const source = from >= 0 ? groups[from] : null;
  let position: number | null = null;
  let target: SidebarGroup | null = null;
  let at: number | undefined;
  if ("split" in place) {
    if (source && source.tabs.length === 1 && (place.split === from || place.split === from + 1)) return groups;
    if (groups.filter((group) => group.tabs.length).length >= MAX_SIDEBAR_GROUPS) throw new Error(`The sidebar has at most ${MAX_SIDEBAR_GROUPS} panels.`);
    position = Math.max(0, Math.min(place.split, groups.length));
  } else if (place.group < 0 || place.group >= groups.length || !groups[place.group].tabs.length) {
    if (source && source.tabs.length === 1) return groups;
    if (groups.filter((group) => group.tabs.length).length >= MAX_SIDEBAR_GROUPS) throw new Error(`The sidebar has at most ${MAX_SIDEBAR_GROUPS} groups.`);
    position = groups.length;
  } else {
    target = groups[place.group];
    if (target === source && target.tabs.length === 1) return groups;
    at = place.index;
    // Indexes after the tab's own position shift by one once it is taken out.
    const own = target.tabs.indexOf(key);
    if (at !== undefined && own >= 0 && own < at) at -= 1;
  }
  if (source) {
    const was = source.tabs.indexOf(key);
    source.tabs = source.tabs.filter((tab) => tab !== key);
    if (source.active === key) source.active = source.tabs[Math.max(0, was - 1)] ?? source.tabs[0] ?? "";
  }
  if (position !== null) {
    target = { id: newGroupId(), tabs: [], active: key, size: source?.size || 1 };
    groups.splice(position, 0, target);
  }
  const into = target as SidebarGroup;
  const index = at === undefined ? into.tabs.length : Math.max(0, Math.min(at, into.tabs.length));
  into.tabs.splice(index, 0, key);
  into.active = key;
  const kept = groups.filter((group) => group.tabs.length);
  save(kept, side, available, storedHidden(side).filter((tab) => tab !== key));
  if (!isSharedTab(key)) removeSidebarTab(key, available, otherSide(side), true);
  return kept;
}

export function otherSide(side: SidebarSide): SidebarSide {
  return side === "left" ? "right" : "left";
}

/**
 * Move a tab to a group at a position. `group` -1 (or one past the end) makes a new group
 * at the bottom; groups left empty disappear.
 */
export function moveSidebarTab(key: string, group: number, index: number | undefined, available: readonly string[], side: SidebarSide = "right"): SidebarGroup[] {
  const groups = current(available, side);
  const from = groupOfTab(groups, key);
  if (from < 0) throw new Error(`Unknown sidebar tab "${key}". Use sidebar.list to see tab keys.`);
  // Callers give the index as it is with the tab taken out.
  const own = group === from ? groups[from].tabs.indexOf(key) : -1;
  const adjusted = index !== undefined && own >= 0 && own < index ? index + 1 : index;
  return placeSidebarTab(key, { group, index: adjusted }, available, side);
}

/**
 * Take a tab out into a new panel inserted at `at` (0 = top; groups.length = bottom). The
 * new panel gets the same share of height as the one it came from.
 */
export function splitSidebarTab(key: string, at: number, available: readonly string[], side: SidebarSide = "right"): SidebarGroup[] {
  if (groupOfTab(current(available, side), key) < 0) throw new Error(`Unknown sidebar tab "${key}".`);
  return placeSidebarTab(key, { split: at }, available, side);
}

/**
 * Take a tab out of a side. A side's own tab is remembered as hidden; the other side's tab is
 * just no longer placed. The last showing tab stays unless `force`.
 */
function removeSidebarTab(key: string, available: readonly string[], side: SidebarSide, force = false): boolean {
  const groups = current(available, side);
  if (groupOfTab(groups, key) < 0) return false;
  const visible = groups.reduce((sum, group) => sum + group.tabs.length, 0);
  if (visible <= 1 && !force) throw new Error("Keep at least one tab in the sidebar.");
  const next = groups.map((group) => {
    const tabs = group.tabs.filter((tab) => tab !== key);
    return { ...group, tabs, active: group.active === key ? tabs[Math.max(0, group.tabs.indexOf(key) - 1)] ?? tabs[0] ?? "" : group.active };
  });
  const hidden = storedHidden(side).filter((tab) => tab !== key);
  if (isNativeTab(key, side)) hidden.push(key);
  save(next, side, available, hidden);
  return true;
}

/** Hide a tab in a side. The last visible tab cannot be hidden. */
export function hideSidebarTab(key: string, available: readonly string[], side: SidebarSide = "right"): void {
  removeSidebarTab(key, available, side);
}

/** Show a tab in a side (hidden, or the other side's), at the end of `group` (default: the first) and make it active. */
export function showSidebarTab(key: string, available: readonly string[], side: SidebarSide = "right", group = 0): void {
  const groups = current(available, side).filter((item) => item.tabs.length);
  if (groupOfTab(groups, key) >= 0) {
    activateSidebarTab(key, available, side);
    return;
  }
  placeSidebarTab(key, { group: groups.length ? Math.max(0, Math.min(group, groups.length - 1)) : -1 }, available, side);
}

/**
 * Move a tab from one sidebar to a place in the other. It stays behind as well when it is the
 * last tab of the side it came from.
 */
export function transferSidebarTab(key: string, from: SidebarSide, place: SidebarPlace, available: readonly string[]): SidebarGroup[] {
  const to = otherSide(from);
  const groups = placeSidebarTab(key, place, available, to);
  if (isSharedTab(key)) {
    const source = current(available, from);
    const visible = source.reduce((sum, group) => sum + group.tabs.length, 0);
    if (groupOfTab(source, key) >= 0 && visible > 1) removeSidebarTab(key, available, from);
  }
  return groups;
}

/** Put every tab back into one panel, in default order, with nothing hidden. */
export function resetSidebar(side: SidebarSide = "right"): void {
  customizations.update((draft) => {
    draft[layoutKey(side)] = undefined;
  });
}

export function setSidebarGroups(groups: { tabs: string[]; active?: string; size?: number }[], available: readonly string[], side: SidebarSide = "right"): SidebarGroup[] {
  const exists = new Set(available);
  const seen = new Set<string>();
  const unknown: string[] = [];
  const next: SidebarGroup[] = [];
  for (const group of groups.slice(0, MAX_SIDEBAR_GROUPS)) {
    const tabs: string[] = [];
    for (const tab of group.tabs) {
      if (!exists.has(tab)) unknown.push(tab);
      else if (!seen.has(tab)) {
        seen.add(tab);
        tabs.push(tab);
      }
    }
    if (!tabs.length) continue;
    next.push({ id: newGroupId(), tabs, active: group.active && tabs.includes(group.active) ? group.active : tabs[0], size: group.size ?? 1 });
  }
  if (unknown.length) throw new Error(`Unknown sidebar tabs: ${unknown.join(", ")}. Use sidebar.list to see tab keys.`);
  if (!next.length) throw new Error("Give at least one group with tabs.");
  // Tabs placed explicitly are shown again.
  const hidden = storedHidden(side).filter((tab) => !seen.has(tab));
  save(next, side, available, hidden);
  for (const tab of seen) if (!isSharedTab(tab)) removeSidebarTab(tab, available, otherSide(side), true);
  return resolveSidebar({ groups: next, hidden }, available, side);
}

export function resizeSidebarGroups(sizes: number[], available: readonly string[], side: SidebarSide = "right") {
  const groups = current(available, side);
  sizes.forEach((size, index) => {
    if (groups[index]) groups[index] = { ...groups[index], size: Math.max(0.1, Math.min(10, size)) };
  });
  save(groups, side, available);
}
