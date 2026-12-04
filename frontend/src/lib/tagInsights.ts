// Figures for the Tags window: a colour per tag family, usage stats, tags
// that travel together, and the orders the lists can be sorted in.
import { pagesUnderTag, tagKey, type TagEntry, type TagPageEntry, type TagRow } from "./tags";

export const TAG_TONES = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"] as const;
export type TagTone = (typeof TAG_TONES)[number];

/** A stable colour for a tag; sub-tags share their top-level tag's colour. */
export function tagTone(name: string): TagTone {
  const root = tagKey(name).split("/")[0] ?? "";
  let hash = 2166136261;
  for (let i = 0; i < root.length; i++) {
    hash ^= root.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return TAG_TONES[(hash >>> 0) % TAG_TONES.length];
}

export interface TagStats {
  pages: number;
  /** Every time the tag (or a sub-tag) is written. */
  mentions: number;
  /** When a page carrying it last changed; "" when none. */
  lastUsed: string;
}

export function tagStats(pages: readonly TagPageEntry[]): TagStats {
  let mentions = 0;
  let lastUsed = "";
  for (const entry of pages) {
    mentions += Math.max(1, entry.count);
    if (entry.page.updatedAt > lastUsed) lastUsed = entry.page.updatedAt;
  }
  return { pages: pages.length, mentions, lastUsed };
}

export interface RelatedTag {
  name: string;
  /** Pages carrying both tags. */
  shared: number;
}

/**
 * Tags written on the same pages as `name`, most shared first. The tag's own
 * family (parents and sub-tags) is left out: that relation is shown already.
 */
export function relatedTags(tags: readonly TagEntry[], name: string, limit = 8): RelatedTag[] {
  const key = tagKey(name);
  const own = new Set(pagesUnderTag(tags, name).map((entry) => entry.page.id));
  if (!own.size) return [];
  const family = (other: string) => other === key || other.startsWith(`${key}/`) || key.startsWith(`${other}/`);
  const result: RelatedTag[] = [];
  for (const tag of tags) {
    const other = tagKey(tag.name);
    if (family(other)) continue;
    const shared = tag.pages.filter((entry) => own.has(entry.page.id)).length;
    if (shared) result.push({ name: tag.name, shared });
  }
  return result.sort((a, b) => b.shared - a.shared || a.name.localeCompare(b.name)).slice(0, limit);
}

export type TagSort = "used" | "name" | "recent";

/**
 * The tag list in an order. "used" keeps the tree (tagTree's own order);
 * the others flatten it so a sub-tag sorts on its own merits.
 */
export function sortTagRows(rows: readonly TagRow[], sort: TagSort, lastUsed: (name: string) => string): TagRow[] {
  if (sort === "used") return [...rows];
  const flat = [...rows];
  if (sort === "name") return flat.sort((a, b) => tagKey(a.name).localeCompare(tagKey(b.name)));
  return flat.sort((a, b) => lastUsed(b.name).localeCompare(lastUsed(a.name)) || b.pageCount - a.pageCount || a.name.localeCompare(b.name));
}

export type TagPageSort = "recent" | "mentions" | "title";

export function sortTagPages(pages: readonly TagPageEntry[], sort: TagPageSort): TagPageEntry[] {
  const list = [...pages];
  if (sort === "mentions") return list.sort((a, b) => b.count - a.count || b.page.updatedAt.localeCompare(a.page.updatedAt));
  if (sort === "title") return list.sort((a, b) => (a.page.title || "Untitled").localeCompare(b.page.title || "Untitled", undefined, { sensitivity: "base" }));
  return list.sort((a, b) => b.page.updatedAt.localeCompare(a.page.updatedAt));
}

/** The ancestors of a nested tag, outermost first: "a/b/c" → ["a", "a/b"]. */
export function tagAncestors(name: string): string[] {
  const parts = name.split("/");
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}
