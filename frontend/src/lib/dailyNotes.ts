/**
 * Daily notes: one page per day, titled with the date (YYYY-MM-DD, the format Obsidian and
 * most journals use, which also sorts by date), kept in a top-level "Journal" folder.
 * Pure helpers; the store does the creating and opening.
 */
import type { PageMeta } from "./api";

export const JOURNAL_FOLDER_TITLE = "Journal";

const DAILY_TITLE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The daily-note title for a local calendar day. */
export function dailyNoteTitle(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** The local day a daily-note title names, or null when the title isn't a real date. */
export function parseDailyNoteTitle(title: string): Date | null {
  const match = DAILY_TITLE.exec(title.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

/** `date` moved by whole calendar days (safe across daylight-saving changes). */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** The top-level folder named `title` (any case; first by position when there are several), if any. */
export function findTopLevelFolder(pages: readonly PageMeta[], title: string): PageMeta | undefined {
  const wanted = title.toLowerCase();
  return pages
    .filter((page) => page.kind === "folder" && !page.parentId && !page.deletedAt && page.title.trim().toLowerCase() === wanted)
    .sort((a, b) => a.position - b.position)[0];
}

/** The top-level Journal folder, if any. */
export function findJournalFolder(pages: readonly PageMeta[]): PageMeta | undefined {
  return findTopLevelFolder(pages, JOURNAL_FOLDER_TITLE);
}

function dailyNotes(pages: readonly PageMeta[], folderId: string): PageMeta[] {
  return pages.filter((page) => page.parentId === folderId && page.kind === "page" && !page.deletedAt && parseDailyNoteTitle(page.title));
}

/** The daily note for `title` inside the Journal folder (oldest first when duplicated). */
export function findDailyNote(pages: readonly PageMeta[], folderId: string, title: string): PageMeta | undefined {
  return dailyNotes(pages, folderId)
    .filter((page) => page.title.trim() === title)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) || a.position - b.position)[0];
}

/** Whether a page is a daily note (a dated page directly inside the Journal folder). */
export function isDailyNote(pages: readonly PageMeta[], page: PageMeta | undefined): boolean {
  if (!page || page.kind !== "page" || !parseDailyNoteTitle(page.title)) return false;
  const folder = findJournalFolder(pages);
  return !!folder && page.parentId === folder.id;
}

/**
 * The nearest existing daily note before (`direction` -1) or after (+1) `title`, skipping days
 * without a note. Undefined at either end.
 */
export function adjacentDailyNote(
  pages: readonly PageMeta[],
  folderId: string,
  title: string,
  direction: -1 | 1,
): PageMeta | undefined {
  const notes = dailyNotes(pages, folderId);
  let best: PageMeta | undefined;
  for (const note of notes) {
    const t = note.title.trim();
    if (direction < 0 ? t >= title : t <= title) continue;
    if (!best || (direction < 0 ? t > best.title.trim() : t < best.title.trim())) best = note;
  }
  return best;
}

/**
 * Where a new daily note goes so the Journal stays newest first: before the first note (in
 * sidebar order) that is older than it. "" when it belongs at the end.
 */
export function dailyNoteInsertBefore(pages: readonly PageMeta[], folderId: string, title: string): string {
  const siblings = pages.filter((page) => page.parentId === folderId && !page.deletedAt).sort((a, b) => a.position - b.position);
  return siblings.find((page) => page.kind === "page" && parseDailyNoteTitle(page.title) && page.title.trim() < title)?.id ?? "";
}
