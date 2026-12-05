/**
 * Mentions in a page title ("Notes on @Project X").
 *
 * The title itself stays a plain string, so the sidebar, tabs, search, the
 * window title and the backend read it as before: a mention is written into
 * it as the mentioned page's title. Which spans are mentions is kept next to
 * it in the page's `data`, under `titleMentions`:
 *
 *   { "titleMentions": [{ "pageId": "p2", "start": 9, "text": "Project X" }] }
 *
 * A span only counts while the title still holds its text, so a rename from
 * the sidebar or a plugin that rewrites the words around it moves the chip
 * along (found again after the span before it), and one that rewrites the
 * mentioned words turns the chip back into plain text, never into the wrong
 * words. When the mentioned page is renamed, the store rewrites the titles
 * that mention it (retitleMentions).
 */

export const TITLE_MENTIONS_KEY = "titleMentions";

export interface TitleMention {
  pageId: string;
  /** Offset of the mention's text in the title (UTF-16 code units). */
  start: number;
  /** The mentioned page's title as written into this title. */
  text: string;
}

/** A title as text runs and mention chips, in order. */
export type TitlePart = { text: string } | { pageId: string; text: string };

export interface TitleValue {
  text: string;
  mentions: TitleMention[];
}

function rawObject(raw: string | undefined | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function storedMentions(base: Record<string, unknown>): TitleMention[] {
  const list = base[TITLE_MENTIONS_KEY];
  if (!Array.isArray(list)) return [];
  const out: TitleMention[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { pageId, start, text } = item as Record<string, unknown>;
    if (typeof pageId !== "string" || !pageId || typeof text !== "string" || !text) continue;
    out.push({ pageId, start: typeof start === "number" && Number.isFinite(start) ? Math.max(0, Math.floor(start)) : 0, text });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The mentions of `title` stored in `raw`, checked against the title: each is
 * kept where its text still stands, else at the next place after the one
 * before it that holds its text, else dropped. Never overlapping, in order.
 */
export function titleMentionsOf(title: string, raw: string | undefined | null): TitleMention[] {
  if (!raw || !raw.includes(TITLE_MENTIONS_KEY)) return [];
  const stored = storedMentions(rawObject(raw));
  const out: TitleMention[] = [];
  let cursor = 0;
  for (const mention of stored) {
    let start = mention.start >= cursor && title.startsWith(mention.text, mention.start) ? mention.start : title.indexOf(mention.text, cursor);
    if (start < 0) continue;
    out.push({ pageId: mention.pageId, start, text: mention.text });
    cursor = start + mention.text.length;
  }
  return out;
}

/** True when the page's data carries title mentions (worth parsing). */
export function hasTitleMentions(raw: string | undefined | null): boolean {
  return !!raw && raw.includes(TITLE_MENTIONS_KEY) && storedMentions(rawObject(raw)).length > 0;
}

/**
 * `raw` with its title mentions replaced, keeping every other key. Clearing
 * mentions a page had leaves an empty list, so the store's "keep the title
 * mentions" rule (see keepTitleMentions) does not bring the old ones back;
 * the next write without any drops the key.
 */
export function withTitleMentions(raw: string | undefined | null, mentions: TitleMention[]): string {
  const base = rawObject(raw);
  const had = storedMentions(base).length > 0;
  if (mentions.length) base[TITLE_MENTIONS_KEY] = mentions.map(({ pageId, start, text }) => ({ pageId, start, text }));
  else if (had) base[TITLE_MENTIONS_KEY] = [];
  else delete base[TITLE_MENTIONS_KEY];
  return Object.keys(base).length ? JSON.stringify(base) : "";
}

/**
 * Many writers rebuild a page's `data` from what they own (a row's values,
 * a collection's schema) and would drop the title's mentions with the rest.
 * Written data without the key keeps the mentions `previous` had.
 */
export function keepTitleMentions(previous: string | undefined | null, next: string): string {
  if (!previous || !previous.includes(TITLE_MENTIONS_KEY)) return next;
  const before = rawObject(previous)[TITLE_MENTIONS_KEY];
  if (!Array.isArray(before) || !before.length) return next;
  if (next && !next.trim().startsWith("{")) return next;
  const after = rawObject(next);
  if (TITLE_MENTIONS_KEY in after) return next;
  return JSON.stringify({ ...after, [TITLE_MENTIONS_KEY]: before });
}

/** Splits a title into text runs and its mentions (which must be valid for it). */
export function titleParts(title: string, mentions: TitleMention[]): TitlePart[] {
  const parts: TitlePart[] = [];
  let at = 0;
  for (const mention of mentions) {
    if (mention.start < at || title.slice(mention.start, mention.start + mention.text.length) !== mention.text) continue;
    if (mention.start > at) parts.push({ text: title.slice(at, mention.start) });
    parts.push({ pageId: mention.pageId, text: mention.text });
    at = mention.start + mention.text.length;
  }
  if (at < title.length) parts.push({ text: title.slice(at) });
  return parts;
}

/**
 * Joins parts into the title as it is saved: one line, runs of white space
 * made one space, trimmed, at most 300 characters, "Untitled" when empty
 * (the same rule as the title field's cleanTitle). Mentions cut by the limit
 * become plain text.
 */
export function joinTitleParts(parts: TitlePart[], limit = 300): TitleValue {
  let text = "";
  const mentions: TitleMention[] = [];
  const append = (chunk: string) => {
    for (const char of chunk) {
      if (/\s/.test(char)) {
        if (text && !text.endsWith(" ")) text += " ";
      } else {
        text += char;
      }
    }
  };
  for (const part of parts) {
    if ("pageId" in part) {
      const name = part.text.replace(/\s+/g, " ").trim() || "Untitled";
      const start = text.length;
      append(name);
      mentions.push({ pageId: part.pageId, start, text: text.slice(start) });
    } else {
      append(part.text);
    }
  }
  text = text.trimEnd();
  if (text.length > limit) text = text.slice(0, limit).trimEnd();
  const kept = mentions.filter((mention) => mention.text && mention.start + mention.text.length <= text.length);
  if (!text) return { text: "Untitled", mentions: [] };
  return { text, mentions: kept };
}

/** Same mentions, same places. */
export function sameTitleMentions(a: TitleMention[], b: TitleMention[]): boolean {
  return a.length === b.length && a.every((mention, index) => mention.pageId === b[index].pageId && mention.start === b[index].start && mention.text === b[index].text);
}

/**
 * The title of a page that mentions `renamedId`, with each of those mentions
 * written as `newTitle`; null when it has none of them. The mentions are
 * moved to match.
 */
export function retitleMentions(title: string, raw: string | undefined | null, renamedId: string, newTitle: string): TitleValue | null {
  const mentions = titleMentionsOf(title, raw);
  if (!mentions.some((mention) => mention.pageId === renamedId)) return null;
  const parts = titleParts(title, mentions).map((part) => ("pageId" in part && part.pageId === renamedId ? { pageId: part.pageId, text: newTitle } : part));
  const next = joinTitleParts(parts);
  if (next.text === title && sameTitleMentions(next.mentions, mentions)) return null;
  return next;
}
