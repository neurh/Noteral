import type { PageMeta } from "./api";
import { addDays, dailyNoteTitle, findDailyNote, findJournalFolder } from "./dailyNotes";
import { newBlockId } from "./markdownDoc";
import { taskDueDate } from "./taskDates";
import { formatDue, setTaskDueInDoc, taskLabel, TASK_GONE, type TaskDueOptions } from "./taskDue";

/**
 * Recurring tasks. A checklist item repeats when its text says so ("every
 * week", "every 2 days", "every monday and thursday", "monthly", …). Ticking
 * it keeps the ticked one and adds an unticked copy right below, with the due
 * date written in it moved to the next occurrence. Like due dates, nothing is
 * stored: the rule is the text on the page.
 */

export type RecurrenceRule =
  | { unit: "day" | "week" | "month" | "year"; interval: number }
  /** Days of the week, 0 = Sunday … 6 = Saturday, sorted. */
  | { unit: "weekdays"; days: number[] };

type Json = Record<string, unknown>;

const DAY_NAMES: [RegExp, number][] = [
  [/^sun(?:day)?$/, 0],
  [/^mon(?:day)?$/, 1],
  [/^tue(?:s|sday)?$/, 2],
  [/^wed(?:nesday)?$/, 3],
  [/^thu(?:r|rs|rsday)?$/, 4],
  [/^fri(?:day)?$/, 5],
  [/^sat(?:urday)?$/, 6],
];
const DAY = "(?:sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)";
// "every monday", "every mon, wed and fri", "every tue & thu".
const WEEKDAY_LIST = new RegExp(`(?:^|[^\\p{L}\\p{N}])every\\s+(${DAY}(?:\\s*(?:,\\s*(?:and\\s+)?|&\\s*|and\\s+)${DAY})*)(?![\\p{L}\\p{N}])`, "iu");
const WORKDAYS = /(?:^|[^\p{L}\p{N}])every\s+(?:work|week)days?(?![\p{L}\p{N}])/iu;
// "every day", "every 3 weeks", "every other month".
const EVERY_UNIT = /(?:^|[^\p{L}\p{N}])every\s+(?:(\d{1,3})\s+|(other)\s+)?(day|week|month|year)(s?)(?![\p{L}\p{N}])/iu;
const ADVERB = /(?:^|[^\p{L}\p{N}])(daily|weekly|monthly|yearly|annually)(?![\p{L}\p{N}])/iu;

const ADVERB_UNITS: Record<string, "day" | "week" | "month" | "year"> = { daily: "day", weekly: "week", monthly: "month", yearly: "year", annually: "year" };

function dayNumber(name: string): number | undefined {
  const lower = name.toLowerCase();
  return DAY_NAMES.find(([re]) => re.test(lower))?.[1];
}

/**
 * The repeat rule written in a task, or null. Only these phrases count (any
 * case, an optional 🔁 before them): every day / daily / every N days, every
 * week / weekly / every N weeks, every month / monthly / every N months,
 * every year / yearly / annually, every other day|week|month|year, every
 * weekday (Mon–Fri), and every monday[, wednesday and friday] with English
 * day names or their 3-letter forms. "Every time…" or "everyone" do not.
 */
export function parseRecurrence(text: string): RecurrenceRule | null {
  if (!text) return null;
  if (WORKDAYS.test(text)) return { unit: "weekdays", days: [1, 2, 3, 4, 5] };
  const list = WEEKDAY_LIST.exec(text);
  if (list) {
    const days = new Set<number>();
    for (const name of list[1].split(/[^a-z]+/i)) {
      const day = name && name.toLowerCase() !== "and" ? dayNumber(name) : undefined;
      if (day !== undefined) days.add(day);
    }
    if (days.size) return { unit: "weekdays", days: [...days].sort((a, b) => a - b) };
  }
  const every = EVERY_UNIT.exec(text);
  if (every) {
    const count = every[1] ? Number(every[1]) : every[2] ? 2 : 1;
    // "every 0 days" is not a rule.
    if (count >= 1) return { unit: every[3].toLowerCase() as "day" | "week" | "month" | "year", interval: count };
  }
  const adverb = ADVERB.exec(text);
  if (adverb) return { unit: ADVERB_UNITS[adverb[1].toLowerCase()], interval: 1 };
  return null;
}

const WEEKDAY_WORDS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Repeats every week", "Repeats every 2 days", "Repeats every weekday", "Repeats every Monday and Thursday". */
export function describeRecurrence(rule: RecurrenceRule): string {
  if (rule.unit === "weekdays") {
    if (rule.days.join() === "1,2,3,4,5") return "Repeats every weekday";
    const names = rule.days.map((day) => WEEKDAY_WORDS[day]);
    const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
    return `Repeats every ${joined}`;
  }
  return rule.interval === 1 ? `Repeats every ${rule.unit}` : `Repeats every ${rule.interval} ${rule.unit}s`;
}

function parseIso(iso: string | null): Date | null {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `start` moved by whole months, the day clamped to the month's length (Jan 31 + 1 → Feb 28/29). */
function addMonths(start: Date, months: number): Date {
  const first = new Date(start.getFullYear(), start.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(start.getDate(), last));
}

const MAX_STEPS = 50_000;

/**
 * The next due day (YYYY-MM-DD) after `fromIso` (the task's current due date,
 * or today when it has none). It is always after today: completing a task
 * that was due long ago skips the missed ones rather than adding an overdue
 * copy. Month and year steps count from the original day, so Jan 31 monthly
 * goes Feb 28, Mar 31, Apr 30.
 */
export function nextDue(rule: RecurrenceRule, fromIso: string | null, today: Date = new Date()): string {
  const start = parseIso(fromIso) ?? new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (rule.unit === "weekdays") {
    const days = new Set(rule.days.length ? rule.days : [start.getDay()]);
    let day = start;
    for (let step = 0; step < MAX_STEPS; step++) {
      day = addDays(day, 1);
      if (days.has(day.getDay()) && day.getTime() > floor) return dailyNoteTitle(day);
    }
    return dailyNoteTitle(day);
  }
  const interval = Math.max(1, Math.floor(rule.interval) || 1);
  let next = start;
  for (let step = 1; step <= MAX_STEPS; step++) {
    if (rule.unit === "day") next = addDays(start, step * interval);
    else if (rule.unit === "week") next = addDays(start, step * interval * 7);
    else next = addMonths(start, step * interval * (rule.unit === "year" ? 12 : 1));
    if (next.getTime() > floor) break;
  }
  return dailyNoteTitle(next);
}

/** Options for rewriting a task's date: page titles, and the daily note for a day. */
export function taskOptionsFor(pages: readonly PageMeta[]): TaskDueOptions {
  const titles = new Map(pages.filter((page) => !page.deletedAt).map((page) => [page.id, page.title]));
  const journal = findJournalFolder(pages);
  return {
    titleOf: (id) => titles.get(id),
    dailyNoteFor: (iso) => (journal ? findDailyNote(pages, journal.id, iso)?.id : undefined),
  };
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function labelOf(block: Json, opts: TaskDueOptions): string {
  return taskLabel(block.content, opts.titleOf);
}

/**
 * The unticked copy of a recurring checklist item, with its date moved to the
 * next occurrence (appended when it has none; a daily-note mention stays a
 * mention, an ISO date stays ISO). Its children are not copied. Null when the
 * block is not a recurring task, or when its date cannot be rewritten (a date
 * inside a link): then nothing is added.
 */
export function recurringCopy(block: Json, opts: TaskDueOptions, today: Date = new Date()): { block: Json; due: string } | null {
  if (!isObject(block) || block.type !== "checkListItem") return null;
  const label = labelOf(block, opts);
  const rule = parseRecurrence(label);
  if (!rule) return null;
  const due = nextDue(rule, taskDueDate(label, opts.locale) || null, today);
  const clone = JSON.parse(JSON.stringify({ ...block, children: [] })) as Json;
  clone.id = newBlockId();
  clone.props = { ...(isObject(clone.props) ? clone.props : {}), checked: false };
  const result = setTaskDueInDoc(JSON.stringify([clone]), String(clone.id), due, opts);
  if (result.problem) return null;
  const [moved] = JSON.parse(result.docJson) as Json[];
  return { block: moved, due };
}

/**
 * True when `next` is already the copy `copy` would make: an unticked task
 * with the same label. Unticking and ticking again must not add a second one.
 */
export function isSameOpenTask(next: unknown, copy: Json, opts: TaskDueOptions): boolean {
  if (!isObject(next) || next.type !== "checkListItem") return false;
  const props = isObject(next.props) ? next.props : {};
  return !props.checked && labelOf(next, opts) === labelOf(copy, opts);
}

/** "Next one due Dec 8, 2026." */
export function nextDueMessage(due: string, locale?: string): string {
  return `Next one due ${formatDue(due, locale)}.`;
}

function findSiblings(blocks: unknown, id: string, depth = 0): { list: unknown[]; index: number } | null {
  if (!Array.isArray(blocks) || depth > 80) return null;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (!isObject(block)) continue;
    if (block.id === id) return { list: blocks, index };
    const inner = findSiblings(block.children, id, depth + 1);
    if (inner) return inner;
  }
  return null;
}

/**
 * Ticks the checklist item `blockId` in a page's BlockNote JSON and, when it
 * repeats, inserts its next copy as the following sibling. For pages that are
 * not open; an open editor does the same through PageView's change hook.
 */
export function completeRecurringInDoc(
  docJson: string,
  blockId: string,
  opts: TaskDueOptions,
  today: Date = new Date(),
): { docJson: string; changed: boolean; nextDue?: string; problem?: string } {
  let blocks: unknown;
  try {
    blocks = JSON.parse(docJson || "[]");
  } catch {
    return { docJson, changed: false, problem: TASK_GONE };
  }
  const found = findSiblings(blocks, blockId);
  const block = found ? found.list[found.index] : null;
  if (!found || !isObject(block) || block.type !== "checkListItem") return { docJson, changed: false, problem: TASK_GONE };
  const props = isObject(block.props) ? block.props : {};
  if (props.checked) return { docJson, changed: false };
  const copy = recurringCopy(block, opts, today);
  block.props = { ...props, checked: true };
  if (!copy) return { docJson: JSON.stringify(blocks), changed: true };
  if (!isSameOpenTask(found.list[found.index + 1], copy.block, opts)) found.list.splice(found.index + 1, 0, copy.block);
  return { docJson: JSON.stringify(blocks), changed: true, nextDue: copy.due };
}
