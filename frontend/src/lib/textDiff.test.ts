import { describe, expect, it } from "vitest";
import { collapseUnchanged, contentLines, diffLines, diffStats, diffSummary, diffWords } from "./textDiff";

const kinds = (before: string, after: string) => diffLines(before, after).map((line) => `${line.kind[0]}:${line.text}`);

describe("contentLines", () => {
  it("drops blank lines and trailing space", () => {
    expect(contentLines("# Title  \n\nfirst\r\n\n\nsecond\n")).toEqual(["# Title", "first", "second"]);
  });
});

describe("diffLines", () => {
  it("reports nothing for identical text, ignoring blank-line differences", () => {
    const lines = diffLines("a\n\nb\n", "a\nb");
    expect(lines.every((line) => line.kind === "same")).toBe(true);
    expect(diffSummary(diffStats(lines))).toBeNull();
  });

  it("finds lines added and removed in the middle", () => {
    expect(kinds("one\ntwo\nthree\nfour", "one\nthree\nnew\nfour")).toEqual(["s:one", "r:two", "s:three", "a:new", "s:four"]);
  });

  it("lists removals before additions inside a change", () => {
    expect(kinds("keep\nold a\nold b\nend", "keep\ntotally different\nend")).toEqual([
      "s:keep",
      "r:old a",
      "r:old b",
      "a:totally different",
      "s:end",
    ]);
  });

  it("marks the changed words of an edited line", () => {
    const lines = diffLines("The meeting is on Monday at noon", "The meeting is on Tuesday at noon");
    expect(lines.map((line) => line.kind)).toEqual(["removed", "added"]);
    const removed = lines[0].segments!.filter((segment) => segment.kind !== "same").map((segment) => segment.text);
    const added = lines[1].segments!.filter((segment) => segment.kind !== "same").map((segment) => segment.text);
    expect(diffStats(lines)).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(removed).toEqual(["Monday"]);
    expect(added).toEqual(["Tuesday"]);
    // Segments rebuild each side exactly.
    expect(lines[0].segments!.map((segment) => segment.text).join("")).toBe("The meeting is on Monday at noon");
    expect(lines[1].segments!.map((segment) => segment.text).join("")).toBe("The meeting is on Tuesday at noon");
  });

  it("does not pair lines that have little in common", () => {
    const lines = diffLines("alpha beta gamma", "something else entirely here");
    expect(lines.every((line) => line.segments === undefined)).toBe(true);
  });

  it("handles one side empty", () => {
    expect(kinds("", "a\nb")).toEqual(["a:a", "a:b"]);
    expect(kinds("a\nb", "")).toEqual(["r:a", "r:b"]);
  });

  it("falls back to replace-all for huge rewrites without hanging", () => {
    const before = Array.from({ length: 3000 }, (_, i) => `before ${i}`).join("\n");
    const after = Array.from({ length: 3000 }, (_, i) => `after ${i}`).join("\n");
    const started = performance.now();
    const stats = diffStats(diffLines(before, after));
    expect(stats.removed + stats.changed).toBe(3000);
    expect(stats.added + stats.changed).toBe(3000);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("diffWords", () => {
  it("keeps whitespace so text round-trips", () => {
    const segments = diffWords("a  b c", "a  x c", "added");
    expect(segments.map((segment) => segment.text).join("")).toBe("a  x c");
  });
});

describe("collapseUnchanged", () => {
  it("keeps context around changes and folds the rest", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = before.replace("line 10", "line ten");
    const hunks = collapseUnchanged(diffLines(before, after), 2);
    expect(hunks.map((hunk) => (hunk.kind === "skipped" ? `skip ${hunk.count}` : `lines ${hunk.lines.length}`))).toEqual([
      "skip 8",
      "lines 6",
      "skip 7",
    ]);
  });
});

describe("diffSummary", () => {
  it("reads naturally", () => {
    expect(diffSummary({ added: 1, removed: 0, changed: 0 })).toBe("1 line added");
    expect(diffSummary({ added: 0, removed: 3, changed: 0 })).toBe("3 lines removed");
    expect(diffSummary({ added: 2, removed: 1, changed: 0 })).toBe("2 lines added · 1 removed");
    expect(diffSummary({ added: 2, removed: 0, changed: 1 })).toBe("1 line changed · 2 added");
  });
});
