import { describe, expect, it } from "vitest";
import { GRAPH_TAB_ID, isGraphTab } from "./graphTab";

describe("graph tab id", () => {
  it("recognises the graph tab and nothing else", () => {
    expect(isGraphTab(GRAPH_TAB_ID)).toBe(true);
    expect(isGraphTab("graph:other")).toBe(true);
    expect(isGraphTab("home:abc")).toBe(false);
    expect(isGraphTab("web:abc")).toBe(false);
    expect(isGraphTab("0193a1b2-page-id")).toBe(false);
    expect(isGraphTab("")).toBe(false);
  });
});
