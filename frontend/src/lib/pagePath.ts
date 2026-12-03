import type { PageMeta } from "./api";

type PageLookup = ReadonlyMap<string, PageMeta> | readonly PageMeta[];

function toIndex(pages: PageLookup): ReadonlyMap<string, PageMeta> {
  if (!Array.isArray(pages)) return pages as ReadonlyMap<string, PageMeta>;
  return new Map((pages as readonly PageMeta[]).map((page) => [page.id, page]));
}

/**
 * The ancestors of a page, outermost first, not including the page itself.
 * Stops at a missing parent, at a cycle, and after `max` ancestors (the ones
 * closest to the page are kept).
 */
export function pageTrail(pages: PageLookup, pageId: string, max = 6): PageMeta[] {
  const index = toIndex(pages);
  const trail: PageMeta[] = [];
  const seen = new Set<string>([pageId]);
  let parentId = index.get(pageId)?.parentId ?? "";
  while (parentId && !seen.has(parentId) && trail.length < max) {
    seen.add(parentId);
    const parent = index.get(parentId);
    if (!parent) break;
    trail.unshift(parent);
    parentId = parent.parentId;
  }
  return trail;
}

/** "Projects / Q3" for a trail; empty for a top-level page. */
export function pageTrailLabel(trail: readonly PageMeta[]): string {
  return trail.map((page) => page.title.trim() || "Untitled").join(" / ");
}
