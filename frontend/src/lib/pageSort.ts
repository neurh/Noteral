import type { PageMeta } from "./api";

/** The ways a folder's pages can be sorted. Dates sort newest first. */
export type PageSortBy = "name-asc" | "name-desc" | "created-desc" | "edited-desc";

export const PAGE_SORT_LABELS: Record<PageSortBy, string> = {
  "name-asc": "Name, A to Z",
  "name-desc": "Name, Z to A",
  "created-desc": "Newest created first",
  "edited-desc": "Last edited first",
};

type SortablePage = Pick<PageMeta, "id" | "parentId" | "title" | "position" | "createdAt" | "updatedAt" | "deletedAt">;

// "Note 2" before "Note 10", and "apple" next to "Apple".
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function nameOf(page: SortablePage): string {
  return page.title.trim() || "Untitled";
}

function time(value: string | undefined): number {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/** A parent's children ("" = top level) in their sidebar order, trashed ones left out. */
export function siblingsInOrder<T extends SortablePage>(pages: readonly T[], parentId: string): T[] {
  return pages
    .filter((page) => page.parentId === parentId && !page.deletedAt)
    .sort((a, b) => a.position - b.position || collator.compare(a.title, b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The ids of a parent's children in the requested order. Ties (same name, same time) keep
 * their current order, then fall back to the id, so sorting twice changes nothing.
 */
export function sortedSiblingIds(pages: readonly SortablePage[], parentId: string, by: PageSortBy): string[] {
  const current = siblingsInOrder(pages, parentId);
  const rank = new Map(current.map((page, index) => [page.id, index]));
  const compare = (a: SortablePage, b: SortablePage): number => {
    switch (by) {
      case "name-asc":
        return collator.compare(nameOf(a), nameOf(b));
      case "name-desc":
        return collator.compare(nameOf(b), nameOf(a));
      case "created-desc":
        return time(b.createdAt) - time(a.createdAt);
      case "edited-desc":
        return time(b.updatedAt) - time(a.updatedAt);
    }
  };
  return [...current].sort((a, b) => compare(a, b) || rank.get(a.id)! - rank.get(b.id)!).map((page) => page.id);
}

/** True when sorting would change nothing. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
