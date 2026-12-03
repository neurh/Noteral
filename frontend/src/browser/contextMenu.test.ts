import { describe, expect, it, vi } from "vitest";
import { pageMenuItems, quoteSelection, type PageMenuActions } from "./contextMenu";

function actions(patch: Partial<PageMenuActions> = {}): PageMenuActions {
  return {
    mod: "Ctrl",
    engineName: "DuckDuckGo",
    reader: false,
    bookmarked: false,
    canBack: true,
    canForward: false,
    location: "https://example.com/a",
    openTab: vi.fn(),
    openExternal: vi.fn(),
    copy: vi.fn(),
    search: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    toggleBookmark: vi.fn(),
    setReader: vi.fn(),
    clipPage: vi.fn(),
    clipLink: vi.fn(),
    edit: vi.fn(),
    selectAll: vi.fn(),
    ...patch,
  };
}

const ids = (items: ReturnType<typeof pageMenuItems>) => items.map((item) => item.id ?? item.type);

describe("browser context menu", () => {
  it("shows page navigation on empty space", () => {
    const items = pageMenuItems({}, actions());
    expect(ids(items)).toEqual(["back", "forward", "reload", "separator", "bookmark", "clip-page", "reader", "separator", "copy-address", "external", "separator", "select-all"]);
    expect(items.find((item) => item.id === "forward")?.disabled).toBe(true);
  });

  it("offers link actions without page navigation", () => {
    const a = actions();
    const items = pageMenuItems({ link: { url: "https://example.com/b", text: "Bee" } }, a);
    expect(ids(items)).not.toContain("back");
    items.find((item) => item.id === "link-background")?.run?.();
    expect(a.openTab).toHaveBeenCalledWith("https://example.com/b", true);
    items.find((item) => item.id === "link-copy-text")?.run?.();
    expect(a.copy).toHaveBeenCalledWith("Bee");
  });

  it("copies and searches selected text", () => {
    const a = actions();
    const items = pageMenuItems({ selection: "  local first   notes " }, a);
    expect(items.find((item) => item.id === "search")?.label).toBe("Search DuckDuckGo for “local first notes”");
    items.find((item) => item.id === "copy")?.run?.();
    expect(a.copy).toHaveBeenCalledWith("local first   notes");
    expect(ids(items)).not.toContain("select-all");
  });

  it("gives text fields editing commands", () => {
    const a = actions();
    const items = pageMenuItems({ editable: { empty: false }, selection: "abc" }, a);
    expect(ids(items).slice(0, 8)).toEqual(["undo", "redo", "separator", "cut", "copy", "paste", "separator", "select-all"]);
    items.find((item) => item.id === "cut")?.run?.();
    expect(a.copy).toHaveBeenCalledWith("abc");
    expect(a.edit).toHaveBeenCalledWith("cut");
  });

  it("never copies from password fields", () => {
    const items = pageMenuItems({ editable: { password: true }, selection: "secret" }, actions());
    expect(items.find((item) => item.id === "copy")?.disabled).toBe(true);
    expect(ids(items)).not.toContain("search");
  });

  it("shortens long selections for the label", () => {
    expect(quoteSelection("a".repeat(40), 10)).toBe("aaaaaaaaa…");
  });
});
