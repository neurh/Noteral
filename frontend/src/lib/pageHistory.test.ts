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
