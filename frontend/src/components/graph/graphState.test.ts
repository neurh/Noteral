import { describe, expect, it } from "vitest";
import { sameEdges } from "./graphState";

describe("sameEdges", () => {
  it("matches the same links in the same order", () => {
    const a = [{ source: "a", target: "b" }, { source: "b", target: "c" }];
    expect(sameEdges(a, a)).toBe(true);
    expect(sameEdges(a, a.map((edge) => ({ ...edge })))).toBe(true);
  });

  it("sees a link added, removed or changed", () => {
    const a = [{ source: "a", target: "b" }];
    expect(sameEdges(a, [])).toBe(false);
    expect(sameEdges(a, [...a, { source: "b", target: "c" }])).toBe(false);
    expect(sameEdges(a, [{ source: "a", target: "c" }])).toBe(false);
    expect(sameEdges(a, [{ source: "b", target: "b" }])).toBe(false);
  });
});
