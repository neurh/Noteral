import { describe, expect, it } from "vitest";
import type { ReplacePreview } from "./api";
import { chosenPages, matchSummary, replaceButtonLabel, replaceMessage, skippedLockedMessage } from "./replace";

function preview(pageId: string, count: number, locked = false): ReplacePreview {
  return { pageId, title: pageId, kind: "page", count, snippets: [], locked };
}

describe("find and replace text", () => {
  const previews = [preview("a", 3), preview("b", 1), preview("c", 2)];

  it("keeps the ticked pages", () => {
    expect(chosenPages(previews, new Set(["b"])).map((p) => p.pageId)).toEqual(["a", "c"]);
    expect(chosenPages(previews, new Set())).toHaveLength(3);
  });

  it("never chooses a locked page", () => {
    const withLocked = [...previews, preview("d", 4, true)];
    expect(chosenPages(withLocked, new Set()).map((p) => p.pageId)).toEqual(["a", "b", "c"]);
    expect(replaceButtonLabel(chosenPages(withLocked, new Set()))).toBe("Replace 6 matches on 3 pages");
  });

  it("sums matches", () => {
    expect(matchSummary(previews)).toBe("6 matches on 3 pages");
    expect(matchSummary([preview("a", 1)])).toBe("1 match on 1 page");
  });

  it("labels the button", () => {
    expect(replaceButtonLabel([])).toBe("Replace");
    expect(replaceButtonLabel([preview("a", 1)])).toBe("Replace 1 match");
    expect(replaceButtonLabel([preview("a", 4)])).toBe("Replace 4 matches");
    expect(replaceButtonLabel(previews)).toBe("Replace 6 matches on 3 pages");
  });

  it("reports the result", () => {
    expect(replaceMessage({ pages: ["a", "b"], places: 5, skipped: [] })).toBe("Replaced 5 matches on 2 pages. Each page's history has the old text.");
    expect(replaceMessage({ pages: ["a"], places: 1, skipped: null })).toBe("Replaced 1 match on 1 page. Each page's history has the old text.");
    expect(replaceMessage({ pages: [], places: 0, skipped: [] })).toMatch(/Nothing to replace/);
    expect(replaceMessage({ pages: null, places: 0, skipped: null })).toMatch(/Nothing to replace/);
  });

  it("says which locked pages were left alone", () => {
    expect(replaceMessage({ pages: ["a"], places: 2, skipped: ["l1", "l2"] })).toBe(
      "Replaced 2 matches on 1 page. Skipped 2 locked pages. Each page's history has the old text.",
    );
    expect(replaceMessage({ pages: [], places: 0, skipped: ["l1"] })).toBe("Nothing replaced. Skipped 1 locked page. Unlock them to replace there.");
    expect(skippedLockedMessage(undefined)).toBe("");
  });
});
