import type { PageTasks, TaskItem } from "./api";
import { dailyNoteTitle } from "./dailyNotes";

/**
 * Due dates for checklist items. A task is due on the first date written in
 * it: an ISO date (2026-12-03, also what a daily-note mention shows) or a date
 * as the "@" menu writes it ("Dec 3, 2026" in the app's locale; English
 * spellings are always understood too). Nothing is stored — the date is the
 * text on the page, so editing it there moves the task.
 */

interface DatePattern {
  re: RegExp;
  order: ("day" | "month" | "year")[];
  months: Map<string, number> | null;
}

const patternCache = new Map<string, DatePattern | null>();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fold = (text: string) => text.toLowerCase().replace(/\.$/, "");

/** A regex for the medium date style of a locale (what formatMentionDate writes). */
function mediumDatePattern(locale: string | undefined): DatePattern | null {
  const cacheKey = locale ?? "";
  if (patternCache.has(cacheKey)) return patternCache.get(cacheKey) ?? null;
  let pattern: DatePattern | null = null;
  try {
    const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const parts = format.formatToParts(new Date(2026, 10, 23));
    const monthPart = parts.find((part) => part.type === "month");
    const numericMonth = !monthPart || /^\d+$/.test(monthPart.value);
    let months: Map<string, number> | null = null;
    if (!numericMonth) {
      months = new Map();
      for (let month = 0; month < 12; month++) {
        const name = format.formatToParts(new Date(2026, month, 23)).find((part) => part.type === "month")?.value;
        if (name) months.set(fold(name), month);
      }
    }
    const order: DatePattern["order"] = [];
    let source = "";
    for (const part of parts) {
      if (part.type === "day") {
        order.push("day");
        source += "(\\d{1,2})";
      } else if (part.type === "year") {
        order.push("year");
        source += "(\\d{4})";
      } else if (part.type === "month") {
        order.push("month");
        source += months
          ? `(${[...months.keys()]
              .sort((a, b) => b.length - a.length)
              .map((name) => `${escape(name)}\\.?`)
              .join("|")})`
          : "(\\d{1,2})";
      } else if (part.type === "literal") {
        // Spaces may be ordinary or non-breaking; punctuation stays as written.
        source += part.value
          .split(/\s+/)
          .map(escape)
          .join("\\s+")
          .replace(/(\\s\+)+/g, "\\s+");
      } else {
        // Era, weekday or anything else this parser does not read.
        throw new Error("unsupported part");
      }
    }
    if (order.length === 3) pattern = { re: new RegExp(`(^|[^\\p{L}\\p{N}])${source}(?![\\p{L}\\p{N}])`, "iu"), order, months };
  } catch {
    pattern = null;
  }
  patternCache.set(cacheKey, pattern);
  return pattern;
}

const ISO = /(^|[^\p{L}\p{N}])(\d{4})-(\d{2})-(\d{2})(?![\p{L}\p{N}])/u;

function validDate(year: number, month: number, day: number): string {
  if (month < 0 || month > 11 || day < 1 || day > 31) return "";
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return "";
  return dailyNoteTitle(date);
}

interface Found {
  index: number;
  end: number;
  date: string;
}

function matchPattern(text: string, pattern: DatePattern): Found | null {
  const match = pattern.re.exec(text);
  if (!match) return null;
  const values: Record<string, string> = {};
  pattern.order.forEach((key, i) => (values[key] = match[i + 2]));
  const month = pattern.months ? pattern.months.get(fold(values.month)) : Number(values.month) - 1;
  if (month === undefined) return null;
  const date = validDate(Number(values.year), month, Number(values.day));
  return date ? { index: match.index + match[1].length, end: match.index + match[0].length, date } : null;
}

/**
 * Where the task's due date is written: `text.slice(start, end)` is the date as typed
 * ("2026-12-03", "Dec 3, 2026") and `date` is it as YYYY-MM-DD. Null when there is none.
 */
export function findTaskDate(text: string, locale?: string): { start: number; end: number; date: string } | null {
  if (!text || !/\d/.test(text)) return null;
  const found: Found[] = [];
  const iso = ISO.exec(text);
  if (iso) {
    const date = validDate(Number(iso[2]), Number(iso[3]) - 1, Number(iso[4]));
    if (date) found.push({ index: iso.index + iso[1].length, end: iso.index + iso[0].length, date });
  }
  const locales = [locale, "en-US", "en-GB"];
  for (const name of locales) {
    const pattern = mediumDatePattern(name);
    const hit = pattern ? matchPattern(text, pattern) : null;
    if (hit) found.push(hit);
  }
  if (!found.length) return null;
  found.sort((a, b) => a.index - b.index);
  return { start: found[0].index, end: found[0].end, date: found[0].date };
}

/** The task's due date as YYYY-MM-DD, or "" when the text has no date. */
export function taskDueDate(text: string, locale?: string): string {
  return findTaskDate(text, locale)?.date ?? "";
}

export type DueBucket = "overdue" | "today" | "upcoming";

/** Whole days from today to the date (negative when past). */
export function daysUntil(due: string, today: Date = new Date()): number {
  const [year, month, day] = due.split("-").map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(year, month - 1, day).getTime() - start.getTime()) / 86_400_000);
}

export function dueBucket(due: string, today: Date = new Date()): DueBucket {
  const days = daysUntil(due, today);
  return days < 0 ? "overdue" : days === 0 ? "today" : "upcoming";
}

/** The chip on a dated task: "Today", "Tomorrow", "Yesterday", "Fri", "Dec 15", "Jan 4, 2027". */
export function dueLabel(due: string, today: Date = new Date(), locale?: string): string {
  const days = daysUntil(due, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  const [year, month, day] = due.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (days > 1 && days < 7) return date.toLocaleDateString(locale, { weekday: "short" });
  return date.toLocaleDateString(locale, year === today.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** Screen-reader wording for the chip. */
export function dueDescription(due: string, today: Date = new Date(), locale?: string): string {
  const label = dueLabel(due, today, locale);
  const days = daysUntil(due, today);
  if (days < 0) return `Overdue, was due ${days === -1 ? "yesterday" : label}`;
  return days <= 1 ? `Due ${label.toLowerCase()}` : `Due ${label}`;
}

export interface DatedTask {
  page: PageTasks["page"];
  task: TaskItem;
  due: string;
}

export interface DueSection {
  bucket: DueBucket;
  title: string;
  tasks: DatedTask[];
}

const SECTION_TITLES: Record<DueBucket, string> = { overdue: "Overdue", today: "Today", upcoming: "Upcoming" };

/**
 * Splits visible page groups into date sections (open dated tasks, soonest
 * first; ties keep page order) and the groups that are left with undated ones.
 * Ticked tasks kept on the list stay where they were so a slip can be undone.
 */
export function splitByDue<G extends { page: PageTasks["page"]; tasks: TaskItem[] | null }>(
  groups: readonly G[],
  today: Date = new Date(),
  locale?: string,
): { sections: DueSection[]; rest: G[] } {
  const dated: DatedTask[] = [];
  const rest: G[] = [];
  for (const group of groups) {
    const undated: TaskItem[] = [];
    const tasks = group.tasks ?? [];
    for (const task of tasks) {
      const due = taskDueDate(task.text, locale);
      if (due) dated.push({ page: group.page, task, due });
      else undated.push(task);
    }
    if (undated.length) rest.push(undated.length === tasks.length ? group : { ...group, tasks: undated });
  }
  dated.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  const sections: DueSection[] = [];
  for (const bucket of ["overdue", "today", "upcoming"] as const) {
    const tasks = dated.filter((item) => dueBucket(item.due, today) === bucket);
    if (tasks.length) sections.push({ bucket, title: SECTION_TITLES[bucket], tasks });
  }
  return { sections, rest };
}

/** Open tasks whose date has passed, across every page. */
export function overdueCount(pages: readonly PageTasks[], today: Date = new Date(), locale?: string): number {
  let count = 0;
  for (const page of pages) {
    for (const task of page.tasks ?? []) {
      if (task.checked) continue;
      const due = taskDueDate(task.text, locale);
      if (due && daysUntil(due, today) < 0) count += 1;
    }
  }
  return count;
}
