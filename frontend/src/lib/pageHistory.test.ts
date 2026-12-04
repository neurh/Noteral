import { describe, expect, it } from "vitest";
import type { PageVersion } from "./api";
import { groupVersionsByDay, versionReasonLabel, versionTime, wordCountLabel } from "./pageHistory";

function version(id: number, savedAt: string, reason = "auto"): PageVersion {
  return { id, pageId: "p", revision: id, title: "Page", savedAt, createdAt: savedAt, wordCount: 3, reason };
}

describe("groupVersionsByDay", () => {
  const now = new Date(2026, 10, 30, 15, 0);

  it("groups newest-first versions into today, yesterday and older days", () => {
    const versions = [
      version(5, new Date(2026, 10, 30, 14, 0).toISOString()),
      version(4, new Date(2026, 10, 30, 9, 0).toISOString()),
      version(3, new Date(2026, 10, 29, 20, 0).toISOString()),
      version(2, new Date(2026, 10, 12, 8, 0).toISOString()),
      version(1, new Date(2025, 2, 1, 8, 0).toISOString()),
    ];
    const groups = groupVersionsByDay(versions, now);
    expect(groups.map((group) => group.label.slice(0, 9))).toEqual(["Today", "Yesterday", expect.any(String), expect.any(String)]);
    expect(groups.map((group) => group.versions.map((item) => item.id))).toEqual([[5, 4], [3], [2], [1]]);
    expect(groups[3].label).toContain("2025");
    expect(groups[2].label).not.toContain("2026");
  });

  it("keeps versions with unreadable timestamps in a trailing group", () => {
    const groups = groupVersionsByDay([version(2, "nonsense"), version(1, new Date(2026, 10, 30, 1, 0).toISOString())], now);
    expect(groups.map((group) => group.label)).toEqual(["Today", "Earlier"]);
    expect(groups[1].versions[0].id).toBe(2);
  });

  it("returns nothing for no versions", () => {
    expect(groupVersionsByDay([], now)).toEqual([]);
  });
});

describe("labels", () => {
  it("describes why a version was kept", () => {
    expect(versionReasonLabel("auto")).toBe("Autosaved");
    expect(versionReasonLabel("deletion")).toMatch(/deletion/);
    expect(versionReasonLabel("conflict")).toBe("Replaced during a conflict");
    expect(versionReasonLabel("conflict-mine")).toBe("Your edits from a conflict");
    expect(versionReasonLabel("replace")).toBe("Before find and replace");
    expect(versionReasonLabel("tag-rename")).toMatch(/renaming a tag/);
    expect(versionReasonLabel("restore")).toMatch(/restoring/);
    expect(versionReasonLabel("future-reason")).toBe("Saved");
  });

  it("formats times and word counts", () => {
    expect(versionTime("bad")).toBe("Unknown time");
    expect(versionTime(new Date(2026, 0, 1, 9, 5).toISOString())).toMatch(/9:05/);
    expect(wordCountLabel(1)).toBe("1 word");
    expect(wordCountLabel(1200)).toMatch(/^1.?200 words$/);
  });
});

describe("clean history lines", () => {
  it("lifts the block kind out of the Markdown and drops inline syntax", async () => {
    const { cleanDiffLine } = await import("./pageHistory");
    expect(cleanDiffLine({ kind: "same", text: "## Make **text** stand out" })).toEqual({ look: "h2", depth: 0, segments: [{ kind: "same", text: "Make text stand out" }] });
    expect(cleanDiffLine({ kind: "added", text: "> 💡 Hover a [block](https://x.dev) and `drag`" }).segments[0].text).toBe("💡 Hover a block and drag");
    expect(cleanDiffLine({ kind: "same", text: "    - nested" })).toMatchObject({ look: "bullet", depth: 2 });
    expect(cleanDiffLine({ kind: "same", text: "- [x] Ship it" })).toMatchObject({ look: "done", segments: [{ text: "Ship it" }] });
    expect(cleanDiffLine({ kind: "same", text: "| a | b |" }).segments[0].text).toBe("a   ·   b");
    expect(cleanDiffLine({ kind: "same", text: "| --- | :-: |" }).look).toBe("rule");
    expect(cleanDiffLine({ kind: "same", text: "Select it to make it <u>underlined</u>, ~~struck~~." }).segments[0].text).toBe("Select it to make it underlined, struck.");
  });

  it("keeps word marks while stripping the prefix", async () => {
    const { cleanDiffLine } = await import("./pageHistory");
    const line = cleanDiffLine({ kind: "removed", text: "## Old title", segments: [{ kind: "same", text: "## " }, { kind: "removed", text: "Old" }, { kind: "same", text: " title" }] });
    expect(line).toEqual({ look: "h2", depth: 0, segments: [{ kind: "removed", text: "Old" }, { kind: "same", text: " title" }] });
  });

  it("measures how many words each version added", async () => {
    const { versionWordDeltas, wordDeltaLabel } = await import("./pageHistory");
    const deltas = versionWordDeltas([{ id: 3, wordCount: 120 }, { id: 2, wordCount: 100 }, { id: 1, wordCount: 101 }]);
    expect([...deltas]).toEqual([[3, 20], [2, -1], [1, null]]);
    expect(wordDeltaLabel(20)).toBe("+20 words");
    expect(wordDeltaLabel(-1)).toBe("−1 word");
    expect(wordDeltaLabel(0)).toBe("");
  });
});
