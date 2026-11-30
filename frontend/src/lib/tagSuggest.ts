import { tagKey, type TagEntry } from "./tags";

/** A tag the # menu can offer, with how many pages use it. */
export interface TagSuggestion {
  name: string;
  pages: number;
}

/** Every tag name once (case-insensitive, first spelling wins) with its page count. */
export function tagSuggestions(tags: readonly TagEntry[]): TagSuggestion[] {
  const seen = new Map<string, TagSuggestion>();
  for (const tag of tags) {
    const key = tagKey(tag.name);
    const found = seen.get(key);
    if (found) found.pages = Math.max(found.pages, tag.pages.length);
    else seen.set(key, { name: tag.name, pages: tag.pages.length });
  }
  return [...seen.values()];
}

function score(name: string, query: string): number {
  if (!query) return 3;
  const key = tagKey(name);
  if (key === query) return 0;
  if (key.startsWith(query)) return 1;
  // "#lis" finds #project/lisbon; "#q" finds #project/q4.
  if (key.split("/").some((part) => part.startsWith(query))) return 2;
  if (query.length >= 2 && key.includes(query)) return 4;
  return -1;
}

/**
 * Tags for what was typed after #: the exact tag first, then tags starting with
 * it, then tags with a part (after /) starting with it, then tags containing it.
 * Within a rank the most used come first. An empty query lists the most used.
 */
export function rankTagSuggestions(tags: readonly TagSuggestion[], query: string, limit = 8): TagSuggestion[] {
  const wanted = tagKey(query.trim());
  return tags
    .map((tag) => ({ tag, rank: score(tag.name, wanted) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || b.tag.pages - a.tag.pages || a.tag.name.localeCompare(b.tag.name))
    .slice(0, limit)
    .map((entry) => entry.tag);
}

/** "3 pages" / "1 page" under a suggested tag. */
export function tagPagesLabel(count: number): string {
  return count === 1 ? "1 page" : `${count} pages`;
}
