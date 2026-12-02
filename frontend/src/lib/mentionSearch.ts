/**
 * Ranking and date parsing behind the editor's "@" mention menu. Pure, so the
 * menu (components/MentionMenu.tsx) stays a thin layer over BlockNote.
 */

import { pageAliases } from "./pageProperties";

export interface MentionPage {
  id: string;
  parentId?: string;
  title: string;
  kind?: string;
  updatedAt?: string;
  /** Page data JSON; its "aliases" property gives other names to match. */
  data?: string;
}

/** How well `title` matches `query`: 0 = no match, higher is better. */
export function titleScore(title: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = (title || "Untitled").toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 80 - Math.min(20, t.length - q.length) / 2;
  const words = t.split(/[\s\-_/.,:;()[\]]+/);
  if (words.some((word) => word.startsWith(q))) return 60;
  const at = t.indexOf(q);
  if (at >= 0) return 40 - Math.min(20, at) / 2;
  // Initials and in-order letters ("mn" → "Meeting notes"), only for short queries.
  if (q.length <= 6) {
    let i = 0;
    for (const char of t) if (char === q[i]) i += 1;
    if (i === q.length) return 10;
  }
  return 0;
}

/**
 * The page's best-matching alias for `query`, scored one below the same match
 * on a title so a page with that title wins a tie. Null when none match.
 */
export function aliasMatch(data: string | undefined, query: string): { alias: string; score: number } | null {
  if (!query.trim()) return null;
  let best: { alias: string; score: number } | null = null;
  for (const alias of pageAliases(data)) {
    const score = titleScore(alias, query) - 1;
    if (score > 0 && (!best || score > best.score)) best = { alias, score };
  }
  return best;
}

/** A page's match on its title or any of its aliases. */
export function pageScore(page: MentionPage, query: string): number {
  return Math.max(titleScore(page.title, query), aliasMatch(page.data, query)?.score ?? 0);
}

/**
 * The pages to offer for `query`: recently visited first when nothing is typed,
 * best title (or alias) match otherwise. Folders and the current page are left out; rows of
 * a collection only show once something is typed.
 */
export function rankMentionPages<T extends MentionPage>(pages: readonly T[], recentIds: readonly string[], query: string, currentId: string, limit = 8): T[] {
  const q = query.trim();
  const candidates = pages.filter((page) => page.id !== currentId && page.kind !== "folder" && (q || page.kind !== "row"));
  if (!q) {
    const byId = new Map(candidates.map((page) => [page.id, page]));
    const recent = recentIds.map((id) => byId.get(id)).filter((page): page is T => Boolean(page));
    const rest = candidates
      .filter((page) => !recentIds.includes(page.id))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return [...recent, ...rest].slice(0, limit);
  }
  return candidates
    .map((page) => ({ page, score: pageScore(page, q) + (recentIds.includes(page.id) ? 5 : 0) }))
    .filter((entry) => entry.score > 5)
    .sort((a, b) => b.score - a.score || (a.page.title || "").localeCompare(b.page.title || ""))
    .slice(0, limit)
    .map((entry) => entry.page);
}

/**
 * The page name inside an Obsidian-style "[[" link as it is being typed: the
 * closing "]]" is dropped, and an alias ("|…") or a heading ref ("#…") is cut
 * off, so "[[Roadmap#Q3|plan]]" searches for "Roadmap".
 */
export function wikiLinkQuery(raw: string): string {
  let text = raw.replace(/\]+$/, "");
  for (const mark of ["|", "#"]) {
    const at = text.indexOf(mark);
    if (at >= 0) text = text.slice(0, at);
  }
  return text.trim();
}

export interface MentionDate {
  label: string;
  date: Date;
  /** Include the time of day. */
  withTime?: boolean;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

/** Dates to offer for `query` ("tod", "tomorrow", "fri", "in 3 days", "next week", "2026-12-01"). */
export function mentionDates(query: string, now = new Date()): MentionDate[] {
  const q = query.trim().toLowerCase();
  const base: MentionDate[] = [
    { label: "Today", date: addDays(now, 0) },
    { label: "Tomorrow", date: addDays(now, 1) },
    { label: "Yesterday", date: addDays(now, -1) },
    { label: "Now", date: now, withTime: true },
  ];
  if (!q) return base.slice(0, 2);
  const out = base.filter((item) => item.label.toLowerCase().startsWith(q));

  // "fri", "friday", "next friday": the coming one (1–7 days ahead).
  const dayQuery = q.replace(/^next\s+/, "");
  const weekday = dayQuery.length >= 2 ? WEEKDAYS.findIndex((day) => day.startsWith(dayQuery)) : -1;
  if (weekday >= 0) {
    const name = WEEKDAYS[weekday];
    out.push({ label: `${name[0].toUpperCase()}${name.slice(1)}`, date: addDays(now, (weekday - now.getDay() + 7) % 7 || 7) });
  }
  if ("next week".startsWith(q) && q.length >= 3) out.push({ label: "Next week", date: addDays(now, 7) });
  const inDays = /^in (\d{1,3}) (day|days|week|weeks)$/.exec(q);
  if (inDays) {
    const amount = Number(inDays[1]) * (inDays[2].startsWith("week") ? 7 : 1);
    out.push({ label: `In ${inDays[1]} ${inDays[2]}`, date: addDays(now, amount) });
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (iso) {
    const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (date.getMonth() === Number(iso[2]) - 1) out.push({ label: "Date", date });
  }
  return out.slice(0, 4);
}

/** The text a picked date inserts, e.g. "Nov 29, 2026" or "Nov 29, 2026, 14:05". */
export function formatMentionDate(item: MentionDate, locale?: string): string {
  return item.withTime
    ? item.date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
    : item.date.toLocaleDateString(locale, { dateStyle: "medium" });
}
