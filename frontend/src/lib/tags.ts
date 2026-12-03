import { list, type MentionSnippet, type TagInfo, type TagPage } from "./api";

/** A tagged page with its lists filled in (bindings send null for empty). */
export type TagPageEntry = Omit<TagPage, "snippets"> & { snippets: MentionSnippet[] };
/** A tag with its pages, ready for the Tags view. */
export interface TagEntry {
  name: string;
  pages: TagPageEntry[];
}

export function normalizeTags(tags: TagInfo[] | null | undefined): TagEntry[] {
  return list(tags).map((tag) => ({ name: tag.name, pages: list(tag.pages).map((page) => ({ ...page, snippets: list(page.snippets) })) }));
}

/** A #tag found in a run of text; `from`/`to` cover the # and the name (UTF-16 offsets). */
export interface TagMatch {
  name: string;
  from: number;
  to: number;
}

const TAG_START = /[\p{L}\p{N}_]/u;
const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;
const NOT_BEFORE = "_&#/\\=?:~@.'`";
export const TAG_MAX_LENGTH = 64;

function isTagStart(ch: string): boolean {
  return TAG_START.test(ch);
}

function isTagChar(ch: string): boolean {
  return isTagStart(ch) || ch === "-" || ch === "/";
}

/** Whether ch may sit right before a tag's # (not glued to a word or URL). */
function isBoundary(ch: string): boolean {
  if (TAG_START.test(ch) || MARK.test(ch)) return false;
  return !NOT_BEFORE.includes(ch);
}

/**
 * Every #tag in text. A tag is # then letters, digits, `_ - /` with at least
 * one letter, not glued to what comes before (C#, a/#b, &#39;); trailing `-`
 * and `/` are not part of it. `taggable(i)` can rule out offsets (code, links):
 * a tag never starts in or runs into them. Same rules as findTags in
 * internal/store/tags.go, which builds the Tags view.
 */
/** Whether a # typed right after `before` (the text before the cursor) starts a tag. */
export function canStartTag(before: string): boolean {
  const prev = Array.from(before).pop();
  return prev === undefined || isBoundary(prev);
}

/** Whether `query` (what follows a typed #) can still become a tag: only tag characters, not too long. */
export function isTagQuery(query: string): boolean {
  const chars = Array.from(query);
  if (chars.length > TAG_MAX_LENGTH) return false;
  if (chars.length && !isTagStart(chars[0])) return false;
  return chars.every(isTagChar);
}

export function findTags(text: string, taggable: (index: number) => boolean = () => true): TagMatch[] {
  const chars = Array.from(text);
  const offsets: number[] = [];
  let offset = 0;
  for (const ch of chars) {
    offsets.push(offset);
    offset += ch.length;
  }
  offsets.push(offset);
  const ok = (i: number) => i < chars.length && taggable(offsets[i]);
  const out: TagMatch[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "#" || !ok(i) || (i > 0 && ok(i - 1) && !isBoundary(chars[i - 1]))) continue;
    let end = i + 1;
    if (!ok(end) || !isTagStart(chars[end])) continue;
    while (ok(end) && isTagChar(chars[end])) end++;
    const next = end;
    while (end > i + 1 && (chars[end - 1] === "-" || chars[end - 1] === "/")) end--;
    const name = chars.slice(i + 1, end);
    if (name.length <= TAG_MAX_LENGTH && name.some((ch) => LETTER.test(ch))) {
      out.push({ name: name.join(""), from: offsets[i], to: offsets[end] });
    }
    i = next - 1;
  }
  return out;
}

/** Tags match regardless of case. */
export function tagKey(name: string): string {
  return name.toLowerCase();
}

/** A tag and its sub-tags ("project" covers "project/alpha"), pages merged, most recent first. */
export function pagesUnderTag(tags: readonly TagEntry[], name: string): TagPageEntry[] {
  const key = tagKey(name);
  const seen = new Map<string, TagPageEntry>();
  for (const tag of tags) {
    const other = tagKey(tag.name);
    if (other !== key && !other.startsWith(`${key}/`)) continue;
    for (const page of tag.pages) {
      const known = seen.get(page.page.id);
      if (!known) {
        seen.set(page.page.id, { ...page, snippets: [...(page.snippets)] });
        continue;
      }
      known.count += page.count;
      known.property = known.property || page.property;
      for (const snippet of page.snippets) if (known.snippets.length < 3) known.snippets.push(snippet);
    }
  }
  return [...seen.values()].sort((a, b) => b.page.updatedAt.localeCompare(a.page.updatedAt));
}

/** Sub-tags of name ("project/alpha" under "project"). */
export function childTags(tags: readonly TagEntry[], name: string): TagEntry[] {
  const prefix = `${tagKey(name)}/`;
  return tags.filter((tag) => tagKey(tag.name).startsWith(prefix));
}

/** A row of the Tags list: a tag, how deep it sits, and the pages it covers with its sub-tags. */
export interface TagRow {
  name: string;
  /** The part after the parent ("lisbon" for project/lisbon). */
  label: string;
  depth: number;
  /** Pages carrying the tag or any sub-tag. */
  pageCount: number;
  /** A parent nobody writes on its own (#project when only #project/x exists). */
  implied: boolean;
}

/**
 * The tags as a tree: top-level tags by how many pages they cover, each
 * followed by its sub-tags (likewise ordered). Parents that only exist
 * through their sub-tags get a row of their own.
 */
export function tagTree(tags: readonly TagEntry[]): TagRow[] {
  const names = new Map<string, string>();
  for (const tag of tags) {
    const parts = tag.name.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join("/");
      if (!names.has(tagKey(name))) names.set(tagKey(name), name);
    }
  }
  const real = new Set(tags.map((tag) => tagKey(tag.name)));
  const children = new Map<string, string[]>();
  for (const key of names.keys()) {
    const cut = key.lastIndexOf("/");
    const parent = cut < 0 ? "" : key.slice(0, cut);
    children.set(parent, [...(children.get(parent) ?? []), key]);
  }
  const counts = new Map([...names.keys()].map((key) => [key, pagesUnderTag(tags, names.get(key) ?? key).length]));
  const rows: TagRow[] = [];
  const walk = (parent: string, depth: number) => {
    const keys = [...(children.get(parent) ?? [])].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b));
    for (const key of keys) {
      const name = names.get(key) ?? key;
      rows.push({ name, label: name.slice(name.lastIndexOf("/") + 1), depth, pageCount: counts.get(key) ?? 0, implied: !real.has(key) });
      walk(key, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

/** Rows whose tag matches the filter, keeping their parents so the tree reads; no filter keeps all. */
export function filterTagRows(rows: readonly TagRow[], query: string): TagRow[] {
  const needle = tagKey(query.trim().replace(/^#+/, ""));
  if (!needle) return [...rows];
  const words = needle.split(/\s+/).filter(Boolean);
  const hits = rows.filter((row) => words.every((word) => tagKey(row.name).includes(word)));
  const keep = new Set<string>();
  for (const row of hits) {
    const parts = tagKey(row.name).split("/");
    for (let i = 1; i <= parts.length; i++) keep.add(parts.slice(0, i).join("/"));
  }
  return rows.filter((row) => keep.has(tagKey(row.name)));
}

export function tagsSummary(tags: readonly TagEntry[]): string {
  if (!tags.length) return "No tags yet";
  const pages = new Set<string>();
  for (const tag of tags) for (const page of tag.pages) pages.add(page.page.id);
  const tagWord = tags.length === 1 ? "tag" : "tags";
  const pageWord = pages.size === 1 ? "page" : "pages";
  return `${tags.length} ${tagWord} on ${pages.size} ${pageWord}`;
}

export interface TagRenamePlan {
  /** The new name without its #, as it will be written. */
  name: string;
  /** Why the name cannot be used, or "" when it can. */
  error: string;
  /** The new name is already a tag, so the two will become one. */
  merges: boolean;
  /** Nothing would change (same spelling). */
  unchanged: boolean;
  /** Pages that carry the tag or one of its sub-tags. */
  pages: number;
}

/** Checks a new name for #from before renaming, with the same rules as the backend. */
export function planTagRename(tags: readonly TagEntry[], from: string, input: string): TagRenamePlan {
  const name = input.trim().replace(/^#/, "");
  const plan: TagRenamePlan = { name, error: "", merges: false, unchanged: name === from, pages: pagesUnderTag(tags, from).length };
  if (!name) {
    plan.error = "Type a new name.";
    return plan;
  }
  const found = findTags(`#${name}`);
  if (found.length !== 1 || found[0].name !== name || found[0].to !== name.length + 1) {
    plan.error = Array.from(name).length > TAG_MAX_LENGTH ? `A tag is at most ${TAG_MAX_LENGTH} characters.` : "Use letters, digits, _ - and /, with at least one letter.";
    return plan;
  }
  const fromKey = tagKey(from);
  const toKey = tagKey(name);
  if (toKey !== fromKey && toKey.startsWith(`${fromKey}/`)) {
    plan.error = "A tag cannot be moved under itself.";
    return plan;
  }
  plan.merges = toKey !== fromKey && tags.some((tag) => tagKey(tag.name) === toKey || tagKey(tag.name).startsWith(`${toKey}/`));
  return plan;
}

/** The toast after a rename, e.g. "Renamed #idea to #ideas on 3 pages." */
export function tagRenameMessage(
  from: string,
  result: { name: string; pages: readonly string[] | null; merged: boolean; skipped?: readonly string[] | null },
): string {
  const count = result.pages?.length ?? 0;
  const where = count === 1 ? "1 page" : `${count} pages`;
  const done = result.merged ? `Merged #${from} into #${result.name} on ${where}.` : `Renamed #${from} to #${result.name} on ${where}.`;
  const skipped = result.skipped?.length ?? 0;
  if (!skipped) return done;
  const locked = skipped === 1 ? "1 locked page still uses" : `${skipped} locked pages still use`;
  return `${done} ${locked} #${from}.`;
}
