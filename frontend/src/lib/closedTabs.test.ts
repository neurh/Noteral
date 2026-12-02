import { describe, expect, it } from "vitest";
import { hasReopenable, popReopenable, pushClosed, type ClosedTab } from "./closedTabs";

const tab = (pageId: string, paneId = "pane-1"): ClosedTab => ({ pageId, paneId });

describe("pushClosed", () => {
  it("adds the newest last and moves a repeated page to the end", () => {
    let list: ClosedTab[] = [];
    list = pushClosed(list, tab("a"));
    list = pushClosed(list, tab("b"));
    list = pushClosed(list, tab("a", "pane-2"));
    expect(list).toEqual([tab("b"), tab("a", "pane-2")]);
  });

  it("keeps only the newest entries past the cap", () => {
    let list: ClosedTab[] = [];
    for (let i = 0; i < 25; i += 1) list = pushClosed(list, tab(`p${i}`), 20);
    expect(list).toHaveLength(20);
    expect(list[0].pageId).toBe("p5");
    expect(list[19].pageId).toBe("p24");
  });
});

describe("popReopenable", () => {
  const pages = [{ id: "a" }, { id: "b" }, { id: "c", deletedAt: "2026-01-01" }, { id: "d" }];

  it("returns the newest closed tab", () => {
    const { entry, rest } = popReopenable([tab("a"), tab("b")], pages, new Set());
    expect(entry).toEqual(tab("b"));
    expect(rest).toEqual([tab("a")]);
  });

  it("skips and drops pages that are gone, trashed or already open", () => {
    const list = [tab("a"), tab("b"), tab("gone"), tab("c"), tab("d")];
    const { entry, rest } = popReopenable(list, pages, new Set(["d"]));
    expect(entry).toEqual(tab("b"));
    expect(rest).toEqual([tab("a")]);
  });

  it("reports nothing to reopen", () => {
    expect(popReopenable([tab("gone")], pages, new Set())).toEqual({ entry: null, rest: [] });
    expect(popReopenable([], pages, new Set())).toEqual({ entry: null, rest: [] });
    expect(hasReopenable([tab("a")], pages, new Set(["a"]))).toBe(false);
    expect(hasReopenable([tab("a")], pages, new Set())).toBe(true);
  });
});
