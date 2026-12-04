import type { PageMeta } from "./api";

// The trash as a tree: each trashed top page (ListTrash) with the trashed
// pages inside it (ListTrashContents), so a deleted folder can be opened and
// its pages restored one by one.

export interface TrashTree {
  /** Trashed pages inside each trashed page, in their original order. */
  children: Map<string, PageMeta[]>;
  /** How many trashed pages each one holds, all levels down. */
  inside: Map<string, number>;
}

export function buildTrashTree(roots: PageMeta[], contents: PageMeta[]): TrashTree {
  const children = new Map<string, PageMeta[]>();
  const known = new Set(roots.map((page) => page.id));
  for (const page of contents) known.add(page.id);
  for (const page of contents) {
    if (!page.parentId || !known.has(page.parentId) || page.parentId === page.id) continue;
    const list = children.get(page.parentId);
    if (list) list.push(page);
    else children.set(page.parentId, [page]);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position);
  const inside = new Map<string, number>();
  const visiting = new Set<string>();
  const count = (id: string): number => {
    const cached = inside.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let total = 0;
    for (const child of children.get(id) ?? []) total += 1 + count(child.id);
    visiting.delete(id);
    inside.set(id, total);
    return total;
  };
  for (const id of known) count(id);
  return { children, inside };
}

/**
 * The pages a search keeps: every page whose title matches, with the pages
 * above it (so it shows in place) — and which of those to open to reveal it.
 */
export function filterTrash(roots: PageMeta[], tree: TrashTree, query: string): { shown: Set<string>; open: Set<string>; matches: number } | null {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const shown = new Set<string>();
  const open = new Set<string>();
  let matches = 0;
  const walk = (page: PageMeta, path: string[]): boolean => {
    const hit = (page.title || "Untitled").toLocaleLowerCase().includes(needle);
    let below = false;
    for (const child of tree.children.get(page.id) ?? []) if (walk(child, [...path, page.id])) below = true;
    if (hit) matches += 1;
    if (hit || below) {
      shown.add(page.id);
      if (below) open.add(page.id);
      return true;
    }
    return false;
  };
  for (const root of roots) walk(root, []);
  return { shown, open, matches };
}

/** "Projects · 12 pages inside" style count text. */
export function insideLabel(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? "1 page inside" : `${count} pages inside`;
}
