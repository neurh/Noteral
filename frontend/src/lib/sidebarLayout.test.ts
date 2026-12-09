import { beforeEach, describe, expect, it } from "vitest";
import { customizations, normalizeCustomizations } from "./customizations";
import {
  LEFT_SIDEBAR_TABS,
  activateSidebarTab,
  hiddenSidebarTabs,
  hideSidebarTab,
  moveSidebarTab,
  resetSidebar,
  resolveSidebar,
  showSidebarTab,
  splitSidebarTab,
  storedSidebar,
  transferSidebarTab,
} from "./sidebarLayout";

const RIGHT = ["outline", "blocks", "backlinks", "graph", "info", "assistant"];
const left = () => resolveSidebar(storedSidebar(customizations.get(), "left"), LEFT_SIDEBAR_TABS, "left");
const right = () => resolveSidebar(storedSidebar(customizations.get(), "right"), RIGHT);

beforeEach(() => {
  customizations.set(normalizeCustomizations({}));
});

describe("sidebar layout", () => {
  it("starts with every tab in one panel", () => {
    expect(left()).toHaveLength(1);
    expect(left()[0].tabs).toEqual([...LEFT_SIDEBAR_TABS]);
    expect(right()[0].tabs).toEqual(RIGHT);
  });

  it("keeps the left and right layouts apart", () => {
    moveSidebarTab("trash", 0, 0, LEFT_SIDEBAR_TABS, "left");
    expect(left()[0].tabs[0]).toBe("trash");
    expect(right()[0].tabs[0]).toBe("outline");
  });

  it("splits a tab into a new panel above or below", () => {
    splitSidebarTab("recent", 1, LEFT_SIDEBAR_TABS, "left");
    expect(left().map((group) => group.tabs)).toEqual([["tree", "collections", "favorites", "calendar", "trash"], ["recent"]]);
    splitSidebarTab("trash", 0, LEFT_SIDEBAR_TABS, "left");
    expect(left().map((group) => group.tabs)).toEqual([["trash"], ["tree", "collections", "favorites", "calendar"], ["recent"]]);
    expect(left()[0].active).toBe("trash");
  });

  it("hides and shows tabs, and never hides the last one", () => {
    hideSidebarTab("graph", RIGHT);
    expect(right()[0].tabs).not.toContain("graph");
    expect(hiddenSidebarTabs(storedSidebar(customizations.get()), RIGHT)).toEqual(["graph"]);
    showSidebarTab("graph", RIGHT);
    expect(right()[0].tabs).toContain("graph");
    for (const key of ["tree", "collections", "favorites", "recent", "calendar"]) hideSidebarTab(key, LEFT_SIDEBAR_TABS, "left");
    expect(() => hideSidebarTab("trash", LEFT_SIDEBAR_TABS, "left")).toThrow(/at least one/);
  });

  it("asking for a hidden tab shows and activates it", () => {
    hideSidebarTab("assistant", RIGHT);
    activateSidebarTab("assistant", RIGHT);
    const group = right().find((entry) => entry.tabs.includes("assistant"));
    expect(group?.active).toBe("assistant");
    expect(hiddenSidebarTabs(storedSidebar(customizations.get()), RIGHT)).toEqual([]);
  });

  it("resets one side only", () => {
    splitSidebarTab("recent", 1, LEFT_SIDEBAR_TABS, "left");
    hideSidebarTab("info", RIGHT);
    resetSidebar("left");
    expect(left()).toHaveLength(1);
    expect(right()[0].tabs).not.toContain("info");
  });

  describe("across both sidebars", () => {
    const ALL = [...LEFT_SIDEBAR_TABS, ...RIGHT, "plugin:x"];
    const on = (side: "left" | "right", available: readonly string[] = ALL) =>
      resolveSidebar(storedSidebar(customizations.get(), side), available, side).flatMap((group) => group.tabs);

    it("starts each side with its own tabs and lists the rest", () => {
      expect(on("left")).toEqual([...LEFT_SIDEBAR_TABS]);
      expect(on("right")).toEqual([...RIGHT, "plugin:x"]);
      expect(hiddenSidebarTabs(storedSidebar(customizations.get(), "left"), ALL, "left")).toEqual([...RIGHT, "plugin:x"]);
    });

    it("moves a tab to the other sidebar", () => {
      transferSidebarTab("graph", "right", { group: 0, index: 1 }, ALL);
      expect(on("left")).toEqual(["tree", "graph", "collections", "favorites", "recent", "calendar", "trash"]);
      expect(on("right")).not.toContain("graph");
      transferSidebarTab("trash", "left", { split: 1 }, ALL);
      const rightGroups = resolveSidebar(storedSidebar(customizations.get(), "right"), ALL, "right");
      expect(rightGroups[rightGroups.length - 1].tabs).toEqual(["trash"]);
      expect(on("left")).not.toContain("trash");
    });

    it("can show a built-in tab in both sidebars", () => {
      showSidebarTab("graph", ALL, "left");
      expect(on("left")).toContain("graph");
      expect(on("right")).toContain("graph");
    });

    it("keeps a plugin tab in one sidebar", () => {
      showSidebarTab("plugin:x", ALL, "left");
      expect(on("left")).toContain("plugin:x");
      expect(on("right")).not.toContain("plugin:x");
      showSidebarTab("plugin:x", ALL, "right");
      expect(on("left")).not.toContain("plugin:x");
    });

    it("leaves the last tab of a side behind as a copy", () => {
      for (const key of ["collections", "favorites", "recent", "calendar", "trash"]) hideSidebarTab(key, ALL, "left");
      transferSidebarTab("tree", "left", { group: 0 }, ALL);
      expect(on("left")).toEqual(["tree"]);
      expect(on("right")).toContain("tree");
    });

    it("keeps tabs placed in a side while they are not available", () => {
      transferSidebarTab("graph", "right", { group: 0 }, ALL);
      const noPage = ALL.filter((key) => key !== "graph" && key !== "blocks");
      moveSidebarTab("trash", 0, 0, noPage, "left");
      expect(on("left", noPage)[0]).toBe("trash");
      expect(on("left")).toContain("graph");
    });
  });
});
