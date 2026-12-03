import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { pageTrail, pageTrailLabel } from "./pagePath";

function page(id: string, parentId = "", title = id): PageMeta {
  return { id, parentId, title, icon: "", cover: "", position: 1024, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

describe("pageTrail", () => {
  it("lists ancestors outermost first, without the page", () => {
    const pages = [page("a", "", "Projects"), page("b", "a", "Q3"), page("c", "b", "Launch")];
    expect(pageTrail(pages, "c").map((item) => item.id)).toEqual(["a", "b"]);
    expect(pageTrailLabel(pageTrail(pages, "c"))).toBe("Projects / Q3");
    expect(pageTrail(pages, "a")).toEqual([]);
    expect(pageTrailLabel([])).toBe("");
  });

  it("accepts an index as well as a list", () => {
    const pages = [page("a"), page("b", "a")];
    const index = new Map(pages.map((item) => [item.id, item]));
    expect(pageTrail(index, "b")).toEqual([pages[0]]);
  });

  it("stops at a cycle", () => {
    const pages = [page("a", "c"), page("b", "a"), page("c", "b")];
    const trail = pageTrail(pages, "c");
    expect(trail.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("keeps only the closest ancestors past the depth cap", () => {
    const pages = Array.from({ length: 10 }, (_, index) => page(`p${index}`, index ? `p${index - 1}` : ""));
    const trail = pageTrail(pages, "p9", 3);
    expect(trail.map((item) => item.id)).toEqual(["p6", "p7", "p8"]);
    expect(pageTrail(pages, "p9")).toHaveLength(6);
  });

  it("stops at a missing parent and names untitled pages", () => {
    const pages = [page("b", "gone", " "), page("c", "b")];
    expect(pageTrailLabel(pageTrail(pages, "c"))).toBe("Untitled");
  });
});
