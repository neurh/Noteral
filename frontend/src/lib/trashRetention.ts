/** The automatic-emptying choices the app offers, in days. 0 is never. */
export const TRASH_RETENTION_CHOICES = [
  { days: 0, label: "Never" },
  { days: 30, label: "After 30 days" },
  { days: 90, label: "After 90 days" },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a trashed page is due to go, for the "removed in 27 days" hint. Empty
 * when nothing is removed automatically or the deletion time is unknown.
 */
export function trashRemovalHint(deletedAt: string | undefined, retentionDays: number, now: number = Date.now()): string {
  if (retentionDays <= 0 || !deletedAt) return "";
  const deleted = Date.parse(deletedAt);
  if (Number.isNaN(deleted)) return "";
  const left = deleted + retentionDays * DAY_MS - now;
  if (left <= 0) return "removed soon";
  const days = Math.ceil(left / DAY_MS);
  if (days <= 1) return "removed within a day";
  return `removed in ${days} days`;
}
