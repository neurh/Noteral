/**
 * The Calendar view: a month grid of days, marking the days that have a daily note and the
 * days that open tasks are due. Pure helpers; CalendarDialog and the Calendar sidebar tab draw them.
 */
import type { PageMeta, PageTasks, TaskItem } from "./api";
import { addDays, dailyNoteTitle, findDailyNote, findJournalFolder, parseDailyNoteTitle } from "./dailyNotes";
import { mentionDates } from "./mentionSearch";
import { findTaskDate, taskDueDate } from "./taskDates";

/** 0 = Sunday … 6 = Saturday: the first column of the grid for a locale. */
export function firstDayOfWeek(locale?: string): number {
  try {
    const info = new Intl.Locale(locale ?? Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const week = info.getWeekInfo?.() ?? info.weekInfo;
    // Intl numbers weekdays 1 (Monday) … 7 (Sunday).
    if (week && week.firstDay >= 1 && week.firstDay <= 7) return week.firstDay % 7;
    const region = info.maximize().region ?? "";
    return SUNDAY_REGIONS.has(region) ? 0 : 1;
  } catch {
    return 1;
  }
}

// Where Intl.Locale has no week info (older engines): regions whose weeks start on Sunday.
const SUNDAY_REGIONS = new Set(["US", "CA", "MX", "BR", "JP", "KR", "TW", "HK", "IL", "PH", "IN", "ZA", "AU", "SA", "PE", "CO", "VE", "GT", "PA"]);

/** First of the month `date` falls in. */
export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** The same day `months` months on, clamped to the month's last day (Jan 31 + 1 → Feb 28). */
export function addMonths(date: Date, months: number): Date {
  const first = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), last));
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The weeks shown for a month: whole weeks from the one holding the 1st to the one holding the last day. */
export function monthGrid(month: Date, weekStart = 1): Date[][] {
  const first = startOfMonth(month);
  const start = addDays(first, -((first.getDay() - weekStart + 7) % 7));
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const weeks: Date[][] = [];
  for (let day = start; day <= lastDay || weeks.length === 0; ) {
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** Weekday headings in grid order ("Mon", "Tue" …, or the locale's). */
export function weekdayNames(weekStart = 1, locale?: string, width: "short" | "narrow" = "short"): string[] {
  const format = new Intl.DateTimeFormat(locale, { weekday: width });
  // 2026-11-29 is a Sunday.
  return Array.from({ length: 7 }, (_, i) => format.format(new Date(2026, 10, 29 + ((weekStart + i) % 7))));
}

/** Daily notes by date title (YYYY-MM-DD), the oldest page when a day has duplicates. */
export function dailyNotesByDay(pages: readonly PageMeta[]): Map<string, PageMeta> {
  const notes = new Map<string, PageMeta>();
  const folder = findJournalFolder(pages);
  if (!folder) return notes;
  for (const page of pages) {
    if (page.parentId !== folder.id || page.kind !== "page") continue;
    const title = page.title.trim();
    if (!parseDailyNoteTitle(title) || notes.has(title)) continue;
    const note = findDailyNote(pages, folder.id, title);
    if (note) notes.set(title, note);
  }
  return notes;
}

export interface DayTask {
  page: PageTasks["page"];
  task: TaskItem;
}

/** Open tasks by the day they are due (YYYY-MM-DD), in page order. */
export function tasksByDay(pages: readonly PageTasks[], locale?: string): Map<string, DayTask[]> {
  const days = new Map<string, DayTask[]>();
  for (const page of pages) {
    for (const task of page.tasks ?? []) {
      if (task.checked) continue;
      const due = taskDueDate(task.text, locale);
      if (!due) continue;
      const list = days.get(due);
      if (list) list.push({ page: page.page, task });
      else days.set(due, [{ page: page.page, task }]);
    }
  }
  return days;
}

/** "December 2026" */
export function monthTitle(month: Date, locale?: string): string {
  return month.toLocaleDateString(locale, { month: "long", year: "numeric" });
}

/** "Tuesday, December 1" (with the year when it isn't this year). */
export function dayTitle(day: Date, today: Date = new Date(), locale?: string): string {
  const options: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };
  if (day.getFullYear() !== today.getFullYear()) options.year = "numeric";
  return day.toLocaleDateString(locale, options);
}

/** The key a day is stored under: its daily-note title. */
export const dayKey = dailyNoteTitle;

/** Screen-reader name for a grid cell: "Tuesday, December 1, today, daily note, 2 tasks due". */
export function dayLabel(day: Date, today: Date, hasNote: boolean, due: number, locale?: string): string {
  const parts = [day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" })];
  if (sameDay(day, today)) parts.push("today");
  if (hasNote) parts.push("daily note");
  if (due) parts.push(`${due} ${due === 1 ? "task" : "tasks"} due`);
  return parts.join(", ");
}

/** Where arrow / page keys move the selected day in the grid, or null for other keys. */
export function moveSelection(day: Date, key: string, weekStart = 1): Date | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(day, -1);
    case "ArrowRight":
      return addDays(day, 1);
    case "ArrowUp":
      return addDays(day, -7);
    case "ArrowDown":
      return addDays(day, 7);
    case "Home":
      return addDays(day, -((day.getDay() - weekStart + 7) % 7));
    case "End":
      return addDays(day, 6 - ((day.getDay() - weekStart + 7) % 7));
    case "PageUp":
      return addMonths(day, -1);
    case "PageDown":
      return addMonths(day, 1);
    default:
      return null;
  }
}

/** Pages (not folders) created on the local day, newest first, leaving out `skip` (the daily notes, which the grid already marks). */
export function pagesCreatedOn(pages: readonly PageMeta[], day: Date, skip?: ReadonlySet<string>, limit = 8): { pages: PageMeta[]; total: number } {
  const matching = pages
    .filter((page) => page.kind !== "folder" && !skip?.has(page.id) && page.createdAt && sameDay(new Date(page.createdAt), day))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return { pages: matching.slice(0, limit), total: matching.length };
}

/** Pages (not folders) last edited on the local day but started earlier, newest first, leaving out `skip`. */
export function pagesEditedOn(pages: readonly PageMeta[], day: Date, skip?: ReadonlySet<string>, limit = 8): { pages: PageMeta[]; total: number } {
  const matching = pages
    .filter(
      (page) =>
        page.kind !== "folder" &&
        !skip?.has(page.id) &&
        page.updatedAt &&
        sameDay(new Date(page.updatedAt), day) &&
        !(page.createdAt && sameDay(new Date(page.createdAt), day)),
    )
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  return { pages: matching.slice(0, limit), total: matching.length };
}

/** Open tasks due before `today`, oldest first. */
export function overdueTasks(due: ReadonlyMap<string, DayTask[]>, today: Date): DayTask[] {
  const todayKey = dayKey(today);
  return [...due.keys()]
    .filter((key) => key < todayKey)
    .sort()
    .flatMap((key) => due.get(key) ?? []);
}

export interface AgendaDay {
  key: string;
  day: Date;
  tasks: DayTask[];
}

/** The days after `from` (up to `days` of them) that have open tasks due, in order. */
export function upcomingDays(due: ReadonlyMap<string, DayTask[]>, from: Date, days = 7): AgendaDay[] {
  const out: AgendaDay[] = [];
  for (let i = 1; i <= days; i++) {
    const day = addDays(from, i);
    const key = dayKey(day);
    const tasks = due.get(key);
    if (tasks?.length) out.push({ key, day, tasks });
  }
  return out;
}

/** How busy each day of the grid was: pages started or edited, by day key. */
export function activityByDay(pages: readonly PageMeta[]): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (iso: string | undefined, seen: Set<string>) => {
    if (!iso) return;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return;
    const key = dayKey(date);
    if (seen.has(key)) return;
    seen.add(key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const page of pages) {
    if (page.kind === "folder") continue;
    const seen = new Set<string>();
    bump(page.createdAt, seen);
    bump(page.updatedAt, seen);
  }
  return counts;
}

/** "Today", "Tomorrow", "Yesterday", or a short weekday + date ("Fri, Dec 11"). */
export function relativeDayName(day: Date, today: Date = new Date(), locale?: string): string {
  const diff = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
  if (day.getFullYear() !== today.getFullYear()) options.year = "numeric";
  return day.toLocaleDateString(locale, options);
}

/**
 * Reads a typed "@date" from quick-add text, as the editor's @ menu would resolve it:
 * "Call Sam @tomorrow", "Pay rent @fri", "Review @in 3 days", "@2026-12-24 Launch".
 * Returns the text without the @ part and the day, or null when nothing names a date.
 */
export function typedTaskDate(text: string, now = new Date()): { text: string; day: Date } | null {
  const at = /(^|\s)@([^\s@]+(?:\s+[^\s@]+){0,2})/g;
  for (const match of text.matchAll(at)) {
    const words = match[2].split(/\s+/);
    // Try the longest phrase first ("in 3 days" before "in").
    for (let count = words.length; count >= 1; count--) {
      const phrase = words.slice(0, count).join(" ");
      const hit = mentionDates(phrase, now).find((item) => !item.withTime);
      if (!hit || phrase.length < 2) continue;
      const start = (match.index ?? 0) + match[1].length;
      const end = start + 1 + phrase.length;
      const rest = `${text.slice(0, start)}${text.slice(end)}`.replace(/\s{2,}/g, " ").trim();
      return { text: rest, day: hit.date };
    }
  }
  return null;
}

/** A task's line without its written date ("Call Sam Dec 10, 2026" → "Call Sam"). */
export function taskTitle(text: string): string {
  const found = findTaskDate(text);
  if (!found) return text;
  // An "@" left in front of the date ("Plan @2026-12-15") goes with it.
  const before = text.slice(0, found.start).replace(/(^|\s)@$/, "$1");
  return `${before}${text.slice(found.end)}`.replace(/\s{2,}/g, " ").trim();
}

/**
 * The line a quick-added task is saved as, with its due date written the way the @ menu
 * writes it: a typed "@fri" wins over the picked day, a date already written out is kept, and
 * otherwise the picked day is added. `format` turns a day key into the written date.
 */
export function quickTaskText(text: string, day: Date, format: (key: string) => string, now = new Date()): string {
  const typed = typedTaskDate(text, now);
  if (typed) return `${typed.text || text} ${format(dailyNoteTitle(typed.day))}`;
  if (findTaskDate(text)) return text;
  return `${text} ${format(dailyNoteTitle(day))}`;
}
