import type { BackupInfo, ExternalBackup } from "./api";

/** 1536 → "1.5 KB". Uses decimal-ish steps people expect in a file manager. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.max(0.1, Math.round((value / 1024) * 10) / 10)} KB`;
  return `${value >= 100 || unit === 1 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** When a backup was taken, phrased for a list row: "Today, 10:15", "Yesterday", "Sun, Nov 29". */
export function backupWhen(backup: Pick<BackupInfo, "createdAt" | "manual">, now = new Date()): string {
  const date = new Date(backup.createdAt);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, now)) return `Today, ${time}`;
  if (sameDay(date, yesterday)) return backup.manual ? `Yesterday, ${time}` : "Yesterday";
  const day = date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return backup.manual ? `${day}, ${time}` : day;
}

/** "Daily backup · 2 workspaces · 1.4 MB" */
export function backupSummary(backup: Pick<BackupInfo, "manual" | "sizeBytes" | "workspaces">): string {
  const kind = backup.manual ? "Manual backup" : "Daily backup";
  const count = backup.workspaces?.length ?? 0;
  return `${kind} · ${count} workspace${count === 1 ? "" : "s"} · ${formatBytes(backup.sizeBytes)}`;
}

/** "12 pages", "1 page", or "" when the count is unknown (-1). */
export function pageCountLabel(count: number): string {
  if (count < 0) return "";
  return `${count} page${count === 1 ? "" : "s"}`;
}

/**
 * "3 attachments", "1 attachment", "" for none, and "" for backups written
 * before attachments were included (-1 / missing), which borrow them from the
 * live workspace on restore.
 */
export function attachmentCountLabel(count: number | undefined): string {
  if (count === undefined || count <= 0) return "";
  return `${count} attachment${count === 1 ? "" : "s"}`;
}

/** "2 workspaces · 14 pages · 3 attachments · 4.1 MB" for a saved library copy. */
export function externalBackupSummary(copy: Pick<ExternalBackup, "workspaces" | "pages" | "attachments" | "sizeBytes">): string {
  const workspaces = `${copy.workspaces} workspace${copy.workspaces === 1 ? "" : "s"}`;
  return [workspaces, pageCountLabel(copy.pages), attachmentCountLabel(copy.attachments), formatBytes(copy.sizeBytes)]
    .filter(Boolean)
    .join(" · ");
}

/**
 * "14 pages · 3 attachments" for a Markdown export, plus "· 1 attachment
 * missing" when a page referred to a file that was no longer on disk.
 */
export function markdownExportSummary(result: { pages: number; attachments: number; missing: number }): string {
  const missing = result.missing > 0 ? `${result.missing} attachment${result.missing === 1 ? "" : "s"} missing` : "";
  return [pageCountLabel(result.pages), attachmentCountLabel(result.attachments), missing].filter(Boolean).join(" · ");
}
