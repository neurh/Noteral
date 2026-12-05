import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { createPageStructureSelector, pageFromState, sameStructureList, selectActiveKind, selectPageIndex, selectTrashIndex, trashedFromState } from "./pageSelectors";

function page(id: string, overrides: Partial<PageMeta> = {}): PageMeta {
  return { id, parentId: "", title: id, icon: "", cover: "", position: 1024, updatedAt: "t1", createdAt: "t0", kind: "page", data: "", ...overrides } as PageMeta;
}

describe("selectPageStructure", () => {
  it("keeps the previous array when only updatedAt changes", () => {
    const select = createPageStructureSelector();
    const first = [page("a"), page("b", { parentId: "a" })];
    const out = select({ pages: first });
    expect(out).toBe(first);
    const saved = [first[0], { ...first[1], updatedAt: "t2" }];
    expect(select({ pages: saved })).toBe(first);
  });

  it("returns the new array when structure changes", () => {
    const cases: Partial<PageMeta>[] = [{ title: "Renamed" }, { parentId: "x" }, { position: 2048 }, { icon: "📌" }, { deletedAt: "now" }, { data: "{}" }, { kind: "folder" }];
    for (const change of cases) {
      const select = createPageStructureSelector();
      const first = [page("a"), page("b")];
      select({ pages: first });
      const next = [first[0], { ...first[1], ...change, updatedAt: "t2" }];
      expect(select({ pages: next })).toBe(next);
    }
    const select = createPageStructureSelector();
    const first = [page("a")];
    select({ pages: first });
    const added = [...first, page("c")];
    expect(select({ pages: added })).toBe(added);
    const reordered = [page("c"), page("a")];
    expect(sameStructureList(added, reordered)).toBe(false);
  });
});

describe("selectPageIndex", () => {
  it("returns the same Map for the same pages array", () => {
    const pages = [page("a"), page("b")];
    const first = selectPageIndex({ pages });
    expect(selectPageIndex({ pages })).toBe(first);
  });

  it("builds a new Map when the array changes, with the same entries", () => {
    const pages = [page("a"), page("b")];
    const first = selectPageIndex({ pages });
    const next = [...pages, page("c")];
    const second = selectPageIndex({ pages: next });
    expect(second).not.toBe(first);
    expect(second.get("a")).toBe(pages[0]);
    expect(second.get("c")).toBe(next[2]);
  });

  it("lookups match pages.find", () => {
    const pages = [page("a"), page("b", { parentId: "a" }), page("c", { parentId: "b" })];
    for (const id of ["a", "b", "c", "missing"]) {
      expect(pageFromState({ pages }, id)).toBe(pages.find((item) => item.id === id));
    }
    expect(pageFromState({ pages }, "")).toBeUndefined();
    expect(pageFromState({ pages }, null)).toBeUndefined();
  });

  it("keeps a separate index for the trash", () => {
    const pages = [page("a")];
    const trash = [page("t", { deletedAt: "now" })];
    expect(selectTrashIndex({ trash }).get("t")).toBe(trash[0]);
    expect(trashedFromState({ trash }, "a")).toBeUndefined();
    expect(selectPageIndex({ pages }).get("t")).toBeUndefined();
  });
});

describe("selectActiveKind", () => {
  const pages = [page("a"), page("c", { kind: "canvas" }), page("d", { kind: "database" })];

  it("knows the kind of a page that is still loading, from the page list", () => {
    // Opening a page (or the tab picked after a close) leaves it unloaded for a moment; the
    // inspector's Blocks and Graph tabs must not drop out and come back meanwhile.
    expect(selectActiveKind({ activePageId: "a", pages, documents: {} })).toBe("page");
    expect(selectActiveKind({ activePageId: "c", pages, documents: {} })).toBe("canvas");
    expect(selectActiveKind({ activePageId: "d", pages, documents: {} })).toBe("database");
  });

  it("prefers the loaded document and treats a missing kind as a page", () => {
    expect(selectActiveKind({ activePageId: "a", pages, documents: { a: { kind: "canvas" } } })).toBe("canvas");
    expect(selectActiveKind({ activePageId: "x", pages, documents: { x: {} } })).toBe("page");
  });

  it("is empty with no page active (a Home, web or graph tab) or an unknown id", () => {
    expect(selectActiveKind({ activePageId: "", pages, documents: {} })).toBe("");
    expect(selectActiveKind({ activePageId: "gone", pages, documents: {} })).toBe("");
  });
});
