/**
 * Small line/word diff used by page history to show what changed between a
 * saved version and the page as it is now. Plain LCS on the part that differs
 * (common head and tail are trimmed first), with a size cap so a huge rewrite
 * degrades to "all removed, all added" instead of freezing the dialog.
 */

export type DiffKind = "same" | "added" | "removed";

export interface DiffSegment {
  kind: DiffKind;
  text: string;
}

export interface DiffLine {
  kind: DiffKind;
  text: string;
  /** For a changed line paired with its counterpart: word-level segments. */
  segments?: DiffSegment[];
}

export type DiffHunk = { kind: "lines"; lines: DiffLine[] } | { kind: "skipped"; count: number };

/** Above this many DP cells the middle is treated as replaced wholesale. */
const MAX_CELLS = 4_000_000;

type Op = { kind: DiffKind; a?: number; b?: number };

function diffSequences<T>(a: T[], b: T[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ops: Op[] = [];
  for (let i = 0; i < start; i++) ops.push({ kind: "same", a: i, b: i });
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0 && (n + 1) * (m + 1) <= MAX_CELLS) {
    // table[i][j] = LCS length of a[start+i..endA) and b[start+j..endB).
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[start + i] === b[start + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        ops.push({ kind: "same", a: start + i, b: start + j });
        i++;
        j++;
      } else if (j < m && (i === n || table[i * width + j + 1] >= table[(i + 1) * width + j])) {
        ops.push({ kind: "added", b: start + j });
        j++;
      } else {
        ops.push({ kind: "removed", a: start + i });
        i++;
      }
    }
  } else {
    for (let i = start; i < endA; i++) ops.push({ kind: "removed", a: i });
    for (let j = start; j < endB; j++) ops.push({ kind: "added", b: j });
  }
  for (let k = 0; k < a.length - endA; k++) ops.push({ kind: "same", a: endA + k, b: endB + k });
  return normalizeRuns(ops);
}

/** Within each run of changes, list removals before additions. */
function normalizeRuns(ops: Op[]): Op[] {
  const out: Op[] = [];
  let removed: Op[] = [];
  let added: Op[] = [];
  const flush = () => {
    out.push(...removed, ...added);
    removed = [];
    added = [];
  };
  for (const op of ops) {
    if (op.kind === "same") {
      flush();
      out.push(op);
    } else if (op.kind === "removed") removed.push(op);
    else added.push(op);
  }
  flush();
  return out;
}

/** Content lines of a Markdown body: trailing space trimmed, blank lines dropped. */
export function contentLines(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.trim() !== "");
}

/** Word-level segments for one changed line (`side` picks which text to show). */
export function diffWords(before: string, after: string, side: "removed" | "added"): DiffSegment[] {
  const tokenize = (text: string) => text.split(/(\s+)/).filter((token) => token !== "");
  const a = tokenize(before);
  const b = tokenize(after);
  const segments: DiffSegment[] = [];
  const push = (kind: DiffKind, text: string) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === kind) last.text += text;
    else segments.push({ kind, text });
  };
  for (const op of diffSequences(a, b)) {
    if (op.kind === "same") push("same", a[op.a!]);
    else if (op.kind === side) push(side, side === "removed" ? a[op.a!] : b[op.b!]);
  }
  return segments;
}

/** Share of a line's words that survive, used to decide whether two lines are "the same line, edited". */
function similarity(before: string, after: string): number {
  const segments = diffWords(before, after, "added");
  const total = Math.max(before.length, after.length, 1);
  const same = segments.filter((segment) => segment.kind === "same").reduce((sum, segment) => sum + segment.text.length, 0);
  return same / total;
}

/**
 * Line diff from `before` (the saved version) to `after` (the page now).
 * When a run of removed lines is followed by added lines, lines that are
 * mostly the same get word-level segments so a one-word edit is visible.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = contentLines(before);
  const b = contentLines(after);
  const lines: DiffLine[] = [];
  const ops = diffSequences(a, b);
  for (let k = 0; k < ops.length; ) {
    const op = ops[k];
    if (op.kind === "same") {
      lines.push({ kind: "same", text: a[op.a!] });
      k++;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (k < ops.length && ops[k].kind === "removed") removed.push(a[ops[k++].a!]);
    while (k < ops.length && ops[k].kind === "added") added.push(b[ops[k++].b!]);
    const removedLines: DiffLine[] = removed.map((text) => ({ kind: "removed", text }));
    const addedLines: DiffLine[] = added.map((text) => ({ kind: "added", text }));
    const pairs = Math.min(removed.length, added.length);
    for (let p = 0; p < pairs; p++) {
      if (removed[p].length + added[p].length > 4000 || similarity(removed[p], added[p]) < 0.4) continue;
      removedLines[p].segments = diffWords(removed[p], added[p], "removed");
      addedLines[p].segments = diffWords(removed[p], added[p], "added");
    }
    lines.push(...removedLines, ...addedLines);
  }
  return lines;
}

export interface DiffStats {
  added: number;
  removed: number;
  /** Edited lines (a removed/added pair with word-level marks), counted once. */
  changed: number;
}

export function diffStats(lines: DiffLine[]): DiffStats {
  const stats: DiffStats = { added: 0, removed: 0, changed: 0 };
  for (const line of lines) {
    if (line.kind === "removed") {
      if (line.segments) stats.changed++;
      else stats.removed++;
    } else if (line.kind === "added" && !line.segments) stats.added++;
  }
  return stats;
}

/** Keeps `context` unchanged lines around each change and folds the rest. */
export function collapseUnchanged(lines: DiffLine[], context = 2): DiffHunk[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true;
  });
  const hunks: DiffHunk[] = [];
  for (let index = 0; index < lines.length; ) {
    if (keep[index]) {
      const run: DiffLine[] = [];
      while (index < lines.length && keep[index]) run.push(lines[index++]);
      hunks.push({ kind: "lines", lines: run });
    } else {
      let count = 0;
      while (index < lines.length && !keep[index]) {
        count++;
        index++;
      }
      hunks.push({ kind: "skipped", count });
    }
  }
  return hunks;
}

/** "1 line changed · 2 added · 1 removed", or null when nothing changed. */
export function diffSummary(stats: DiffStats): string | null {
  const parts: string[] = [];
  const add = (count: number, verb: string) => {
    if (!count) return;
    parts.push(parts.length ? `${count} ${verb}` : `${count} ${count === 1 ? "line" : "lines"} ${verb}`);
  };
  add(stats.changed, "changed");
  add(stats.added, "added");
  add(stats.removed, "removed");
  return parts.length ? parts.join(" · ") : null;
}
