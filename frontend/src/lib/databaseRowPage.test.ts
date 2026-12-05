import { describe, expect, it } from "vitest";
import { parseSchema, type DatabaseSchema, type Property } from "./database";
import {
  ALL_TAB,
  ALL_TAB_NAME,
  addTab,
  allTab,
  findTab,
  isRowValueEmpty,
  moveInTab,
  moveTab,
  parseRowPage,
  pruneRowPage,
  removeTab,
  renameTab,
  rowTabs,
  setInTab,
  setTabIcon,
  setVisibility,
  splitByVisibility,
  tabProperties,
  visibilityOf,
} from "./databaseRowPage";

function schema(): DatabaseSchema {
  return {
    version: 1,
    titleName: "Name",
    properties: [
      { id: "a", name: "Status", type: "status" },
      { id: "b", name: "Due", type: "date" },
      { id: "c", name: "Done", type: "checkbox" },
      { id: "d", name: "Notes", type: "text" },
    ],
    views: [],
  };
}
const ids = (properties: Property[]) => properties.map((p) => p.id);

describe("row page tabs", () => {
  it("lists every property on All, in saved order then schema order", () => {
    const s = schema();
    expect(ids(tabProperties(s, ALL_TAB))).toEqual(["a", "b", "c", "d"]);
    moveInTab(s, ALL_TAB, "d", "a", false);
    expect(ids(tabProperties(s, ALL_TAB))).toEqual(["d", "a", "b", "c"]);
    // New properties follow the saved order.
    s.properties.push({ id: "e", name: "New", type: "text" });
    expect(ids(tabProperties(s, ALL_TAB))).toEqual(["d", "a", "b", "c", "e"]);
  });

  it("adds, fills, reorders, renames and removes tabs", () => {
    const s = schema();
    const id = addTab(s, " Planning ", ["b", "a", "b"]);
    expect(rowTabs(s)).toEqual([{ id, name: "Planning", properties: ["b", "a"] }]);
    setInTab(s, id, "c", true);
    expect(ids(tabProperties(s, id))).toEqual(["b", "a", "c"]);
    moveInTab(s, id, "c", "b", false);
    expect(ids(tabProperties(s, id))).toEqual(["c", "b", "a"]);
    setInTab(s, id, "b", false);
    expect(ids(tabProperties(s, id))).toEqual(["c", "a"]);
    renameTab(s, id, "  ");
    expect(rowTabs(s)[0].name).toBe("Planning");
    renameTab(s, id, "Plan");
    expect(rowTabs(s)[0].name).toBe("Plan");
    const second = addTab(s, "");
    expect(rowTabs(s)[1].name).toBe("Untitled");
    moveTab(s, second, id);
    expect(rowTabs(s).map((t) => t.id)).toEqual([second, id]);
    removeTab(s, second);
    removeTab(s, id);
    expect(s.rowPage).toBeUndefined();
  });

  it("reads an unknown tab as All", () => {
    expect(ids(tabProperties(schema(), "gone"))).toEqual(["a", "b", "c", "d"]);
  });

  it("forgets deleted properties", () => {
    const s = schema();
    const id = addTab(s, "T", ["a", "b"]);
    setVisibility(s, "a", "hidden");
    moveInTab(s, ALL_TAB, "b", "a", false);
    pruneRowPage(s, "a");
    expect(rowTabs(s)[0].properties).toEqual(["b"]);
    expect(s.rowPage?.order).not.toContain("a");
    expect(s.rowPage?.visibility).toBeUndefined();
    expect(id).toBeTruthy();
  });
});

describe("row page visibility", () => {
  it("hides always or while empty", () => {
    const s = schema();
    setVisibility(s, "b", "empty");
    setVisibility(s, "d", "hidden");
    expect(visibilityOf(s, "b")).toBe("empty");
    const values: Record<string, unknown> = { a: "opt", b: { start: "" }, c: false, d: "text" };
    const { shown, tucked } = splitByVisibility(s, tabProperties(s, ALL_TAB), (p) => values[p.id]);
    expect(ids(shown)).toEqual(["a", "c"]);
    expect(ids(tucked)).toEqual(["b", "d"]);
    values.b = { start: "2026-01-01" };
    expect(ids(splitByVisibility(s, tabProperties(s, ALL_TAB), (p) => values[p.id]).shown)).toEqual(["a", "b", "c"]);
    setVisibility(s, "b", "always");
    setVisibility(s, "d", "always");
    expect(s.rowPage).toBeUndefined();
  });

  it("counts unchecked boxes as empty and buttons as never empty", () => {
    expect(isRowValueEmpty({ id: "c", name: "", type: "checkbox" }, false)).toBe(true);
    expect(isRowValueEmpty({ id: "x", name: "", type: "button" }, undefined)).toBe(false);
    expect(isRowValueEmpty({ id: "d", name: "", type: "text" }, "")).toBe(true);
  });
});

describe("parseRowPage", () => {
  it("keeps good parts and drops bad ones", () => {
    expect(parseRowPage(null)).toBeUndefined();
    expect(parseRowPage({ order: [1, "a", "a"], visibility: { a: "empty", b: "nope" }, tabs: [{ id: "t", name: "", properties: ["a", 3] }, { id: "t" }, { id: "all" }, "x"] })).toEqual({
      order: ["a"],
      visibility: { a: "empty" },
      tabs: [{ id: "t", name: "Untitled", properties: ["a"] }],
    });
  });

  it("survives a schema round trip", () => {
    const s = schema();
    const id = addTab(s, "Work", ["a"]);
    setVisibility(s, "c", "empty");
    const back = parseSchema(JSON.stringify(s));
    expect(back.rowPage).toEqual({ visibility: { c: "empty" }, tabs: [{ id, name: "Work", properties: ["a"] }] });
  });
});

describe("tab icons", () => {
  it("sets, keeps through a save and removes a tab's icon", () => {
    const s = schema();
    const id = addTab(s, "Work");
    setTabIcon(s, id, "🚀");
    expect(parseSchema(JSON.stringify(s)).rowPage?.tabs?.[0].icon).toBe("🚀");
    setTabIcon(s, id, "");
    expect(rowTabs(s)[0]).not.toHaveProperty("icon");
  });
});

describe("the All tab", () => {
  it("can be renamed and given an icon, and goes back to its default", () => {
    const s = schema();
    expect(allTab(s)).toMatchObject({ id: ALL_TAB, name: ALL_TAB_NAME });
    renameTab(s, ALL_TAB, "  Everything ");
    setTabIcon(s, ALL_TAB, "📋");
    const saved = parseSchema(JSON.stringify(s));
    expect(findTab(saved, ALL_TAB)).toMatchObject({ name: "Everything", icon: "📋" });
    renameTab(s, ALL_TAB, "");
    setTabIcon(s, ALL_TAB, "");
    expect(allTab(s).name).toBe(ALL_TAB_NAME);
    expect(s.rowPage).toBeUndefined();
  });
});
