// Pure helpers for multi-selecting rows in the page tree.

interface Node {
  id: string;
}

/** Ids of the rows the tree currently shows, top to bottom. */
export function visibleOrder(children: Map<string, Node[]>, expanded: Set<string>): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const walk = (parent: string) => {
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      order.push(child.id);
      if (expanded.has(child.id)) walk(child.id);
    }
  };
  walk("");
  return order;
}

/** The visible rows from `from` to `to`, inclusive, in tree order. */
export function rangeBetween(order: string[], from: string | null | undefined, to: string): string[] {
  const end = order.indexOf(to);
  if (end < 0) return [];
  const start = from ? order.indexOf(from) : -1;
  if (start < 0) return [to];
  const [lo, hi] = start <= end ? [start, end] : [end, start];
  return order.slice(lo, hi + 1);
}

/**
 * The selected ids that are not inside another selected page, in tree order.
 * Trash, duplicate and move act on a whole subtree, so a selected child of a
 * selected parent would otherwise be handled twice.
 */
export function topLevelOnly(ids: Iterable<string>, parentOf: (id: string) => string | undefined, order: string[] = []): string[] {
  const set = new Set(ids);
  const result = [...set].filter((id) => {
    const seen = new Set<string>();
    for (let parent = parentOf(id); parent && !seen.has(parent); parent = parentOf(parent)) {
      if (set.has(parent)) return false;
      seen.add(parent);
    }
    return true;
  });
  const rank = new Map(order.map((id, index) => [id, index]));
  return result.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
}

/** What a key press on a tree row should do. */
export type TreeKeyAction =
  | { type: "focus"; id: string }
  | { type: "expand"; id: string }
  | { type: "collapse"; id: string }
  | { type: "open"; id: string }
  | { type: "rename"; id: string }
  | { type: "trash"; id: string }
  | { type: "menu"; id: string };

/**
 * Maps a key on the focused row to a tree action, following the usual tree
 * conventions: arrows move, → and ← open and close or step in and out, Home
 * and End jump to the ends. Returns null for keys the tree does not handle.
 */
export function treeKeyTarget(
  key: string,
  currentId: string,
  order: string[],
  children: Map<string, Node[]>,
  parentOf: (id: string) => string | undefined,
  expanded: Set<string>,
  shiftKey = false,
): TreeKeyAction | null {
  const index = order.indexOf(currentId);
  if (index < 0) return order.length && ["ArrowDown", "ArrowUp", "Home", "End"].includes(key) ? { type: "focus", id: order[key === "End" || key === "ArrowUp" ? order.length - 1 : 0] } : null;
  const hasChildren = (children.get(currentId)?.length ?? 0) > 0;
  switch (key) {
    case "ArrowDown":
      return index < order.length - 1 ? { type: "focus", id: order[index + 1] } : null;
    case "ArrowUp":
      return index > 0 ? { type: "focus", id: order[index - 1] } : null;
    case "Home":
      return index > 0 ? { type: "focus", id: order[0] } : null;
    case "End":
      return index < order.length - 1 ? { type: "focus", id: order[order.length - 1] } : null;
    case "ArrowRight": {
      if (!hasChildren) return null;
      if (!expanded.has(currentId)) return { type: "expand", id: currentId };
      const first = children.get(currentId)?.[0];
      return first ? { type: "focus", id: first.id } : null;
    }
    case "ArrowLeft": {
      if (hasChildren && expanded.has(currentId)) return { type: "collapse", id: currentId };
      const parent = parentOf(currentId);
      return parent && order.includes(parent) ? { type: "focus", id: parent } : null;
    }
    case "Enter":
      return { type: "open", id: currentId };
    case "F2":
      return { type: "rename", id: currentId };
    case "Delete":
      return { type: "trash", id: currentId };
    case "ContextMenu":
      return { type: "menu", id: currentId };
    case "F10":
      return shiftKey ? { type: "menu", id: currentId } : null;
    default:
      return null;
  }
}

/**
 * Opens every ancestor of the active row. Returns `current` itself when they
 * are all open already, so a re-run (after every save) is not a state change.
 */
export function withAncestorsExpanded(current: Set<string>, ancestors: readonly string[]): Set<string> {
  if (ancestors.every((id) => current.has(id))) return current;
  const next = new Set(current);
  for (const id of ancestors) next.add(id);
  return next;
}

/** Expanded ids that still name a page, so a stored list does not grow forever. */
export function pruneExpanded(ids: Iterable<string>, known: Set<string>): Set<string> {
  const kept = new Set<string>();
  for (const id of ids) if (known.has(id)) kept.add(id);
  return kept;
}

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const expandedKey = (workspaceId: string) => `noteral.tree.expanded.${workspaceId}`;

function browserStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The rows that were open in this workspace last time. Unreadable storage means none. */
export function loadExpanded(workspaceId: string, storage: KeyValueStore | null = browserStorage()): Set<string> {
  if (!workspaceId || !storage) return new Set();
  try {
    const parsed: unknown = JSON.parse(storage.getItem(expandedKey(workspaceId)) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && id !== "") : []);
  } catch {
    return new Set();
  }
}

/** Remembers the open rows for this workspace; an empty set clears the entry. */
export function storeExpanded(workspaceId: string, ids: Set<string>, storage: KeyValueStore | null = browserStorage()) {
  if (!workspaceId || !storage) return;
  try {
    if (ids.size) storage.setItem(expandedKey(workspaceId), JSON.stringify([...ids]));
    else storage.removeItem(expandedKey(workspaceId));
  } catch {
    // Storage full or blocked: the tree still works, it just won't remember.
  }
}
