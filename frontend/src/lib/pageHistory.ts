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

const REASON_BADGES: Record<string, string> = {
  deletion: "Before deletion",
  "tag-rename": "Tag rename",
  replace: "Find & replace",
  restore: "Before restore",
  conflict: "Conflict",
  "conflict-mine": "Your conflict edits",
};

/** A compact label for the timeline badge. */
export function versionReasonBadge(reason: string): string {
  return REASON_BADGES[reason] ?? versionReasonLabel(reason);
}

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

/** Snapshots kept on purpose (not by the timer) carry a badge in the list. */
export function isNotableReason(reason: string): boolean {
  return reason !== "auto" && reason !== "";
}

/** "+12 words", "−40 words" or "" when the count didn't move. */
export function wordDeltaLabel(delta: number): string {
  if (!delta) return "";
  const size = Math.abs(delta);
  return `${delta > 0 ? "+" : "−"}${size.toLocaleString()} ${size === 1 ? "word" : "words"}`;
}

/**
 * How many words each version added compared with the one before it (versions
 * are newest first, so "before" is the next item). The oldest version has no
 * predecessor and gets null.
 */
export function versionWordDeltas(versions: { id: number; wordCount: number }[]): Map<number, number | null> {
  const deltas = new Map<number, number | null>();
  versions.forEach((version, index) => {
    const older = versions[index + 1];
    deltas.set(version.id, older ? version.wordCount - older.wordCount : null);
  });
  return deltas;
}

/** What a Markdown line is, so the diff can draw it as a block instead of raw syntax. */
export type DiffLineLook =
  | "h1" | "h2" | "h3" | "quote" | "bullet" | "number" | "todo" | "done" | "fence" | "table" | "rule" | "image" | "text";

const LINE_LOOKS: { look: DiffLineLook; pattern: RegExp }[] = [
  { look: "h1", pattern: /^\s{0,3}#\s+/ },
  { look: "h2", pattern: /^\s{0,3}##\s+/ },
  { look: "h3", pattern: /^\s{0,3}#{3,6}\s+/ },
  { look: "fence", pattern: /^\s{0,3}(```|~~~)/ },
  { look: "rule", pattern: /^\s{0,3}([-*_])(\s*\1){2,}\s*$/ },
  { look: "done", pattern: /^\s*[-*+]\s+\[[xX]\]\s+/ },
  { look: "todo", pattern: /^\s*[-*+]\s+\[ \]\s+/ },
  { look: "bullet", pattern: /^\s*[-*+]\s+/ },
  { look: "number", pattern: /^\s*\d+[.)]\s+/ },
  { look: "quote", pattern: /^\s{0,3}(>\s?)+/ },
  { look: "table", pattern: /^\s*\|/ },
  { look: "image", pattern: /^\s*!\[[^\]]*\]\([^)]*\)\s*$/ },
];

export interface CleanDiffLine {
  look: DiffLineLook;
  /** Nesting depth of list items (two spaces per level). */
  depth: number;
  segments: { kind: "same" | "added" | "removed"; text: string }[];
}

function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => alt || "Image")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?(u|mark|span|sup|sub|br)[^>]*>/gi, "")
    .replace(/(\*\*|__|~~|==)/g, "")
    .replace(/(^|[\s(])[*_]([^\s*_])/g, "$1$2")
    .replace(/([^\s*_])[*_](?=$|[\s).,;:!?])/g, "$1")
    .replace(/`+/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1");
}

/**
 * Turns one line of the Markdown diff into something readable: the block kind
 * (heading, list item, quote…) is lifted out of the text and the inline syntax
 * (`**`, backticks, link targets) is dropped, keeping the word-level marks.
 */
export function cleanDiffLine(line: { kind: "same" | "added" | "removed"; text: string; segments?: { kind: "same" | "added" | "removed"; text: string }[] }): CleanDiffLine {
  const match = LINE_LOOKS.find((entry) => entry.pattern.test(line.text));
  const look: DiffLineLook = match?.look ?? "text";
  const depth = look === "bullet" || look === "number" || look === "todo" || look === "done" ? Math.floor((/^\s*/.exec(line.text)?.[0].length ?? 0) / 2) : 0;
  let cut = 0;
  if (match && look !== "table" && look !== "image" && look !== "rule") cut = match.pattern.exec(line.text)?.[0].length ?? 0;
  if (look === "rule") cut = line.text.length;
  const source = line.segments?.length ? line.segments : [{ kind: line.kind, text: line.text }];
  const segments: CleanDiffLine["segments"] = [];
  for (const segment of source) {
    let text = segment.text;
    if (cut > 0) {
      const drop = Math.min(cut, text.length);
      text = text.slice(drop);
      cut -= drop;
    }
    if (look === "table") text = text.replace(/^\s*\|\s*/, "").replace(/\s*\|\s*$/, "").replace(/\s*\|\s*/g, "   ·   ");
    if (look === "fence") text = text.replace(/^\s*(```|~~~)/, "");
    text = look === "fence" ? text : stripInline(text);
    if (!text) continue;
    const last = segments[segments.length - 1];
    if (last && last.kind === segment.kind) last.text += text;
    else segments.push({ kind: segment.kind, text });
  }
  if (look === "table" && /^[\s:|·-]*$/.test(segments.map((segment) => segment.text).join(""))) return { look: "rule", depth: 0, segments: [] };
  return { look, depth, segments };
}
