import type { PageVersion } from "./api";

export interface VersionGroup {
  /** Stable key for the day, e.g. "2026-11-30". */
  key: string;
  label: string;
  versions: PageVersion[];
}

const REASON_LABELS: Record<string, string> = {
  auto: "Autosaved",
  deletion: "Before a large deletion",
  "tag-rename": "Before renaming a tag",
  replace: "Before find and replace",
  restore: "Before restoring an older version",
  conflict: "Replaced during a conflict",
  "conflict-mine": "Your edits from a conflict",
};

/** A short, human description of why a version was kept. */
export function versionReasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? "Saved";
}

function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(date: Date, now: Date): string {
  const today = dayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const key = dayKey(date);
  if (key === today) return "Today";
  if (key === dayKey(yesterday)) return "Yesterday";
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, sameYear
    ? { weekday: "long", month: "long", day: "numeric" }
    : { month: "long", day: "numeric", year: "numeric" });
}

/**
 * Groups versions (already newest first) by the local day they were saved,
 * keeping the input order inside each group. Versions with an unreadable
 * timestamp go into a trailing "Earlier" group rather than being dropped.
 */
export function groupVersionsByDay(versions: PageVersion[], now: Date = new Date()): VersionGroup[] {
  const groups: VersionGroup[] = [];
  const byKey = new Map<string, VersionGroup>();
  let unknown: VersionGroup | null = null;
  for (const version of versions) {
    const date = new Date(version.savedAt);
    if (Number.isNaN(date.getTime())) {
      if (!unknown) unknown = { key: "unknown", label: "Earlier", versions: [] };
      unknown.versions.push(version);
      continue;
    }
    const key = dayKey(date);
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: dayLabel(date, now), versions: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.versions.push(version);
  }
  if (unknown) groups.push(unknown);
  return groups;
}

/** Time of day for a version row, e.g. "3:42 PM". */
export function versionTime(savedAt: string): string {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function wordCountLabel(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`;
}
