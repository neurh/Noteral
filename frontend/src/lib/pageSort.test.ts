import { describe, expect, it } from "vitest";
import { sameOrder, siblingsInOrder, sortedSiblingIds } from "./pageSort";

type Page = { id: string; parentId: string; title: string; position: number; createdAt: string; updatedAt: string; deletedAt?: string };

let next = 0;
function page(title: string, extra: Partial<Page> = {}): Page {
  next += 1;
  return { id: `p${String(next).padStart(2, "0")}`, parentId: "f", title, position: next * 1024, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...extra };
}
const titles = (pages: Page[], ids: string[]) => ids.map((id) => pages.find((p) => p.id === id)!.title);

describe("sortedSiblingIds", () => {
  it("sorts names with numbers in reading order", () => {
    const pages = [page("Note 10"), page("Note 2"), page("Note 1"), page("Appendix")];
    expect(titles(pages, sortedSiblingIds(pages, "f", "name-asc"))).toEqual(["Appendix", "Note 1", "Note 2", "Note 10"]);
    expect(titles(pages, sortedSiblingIds(pages, "f", "name-desc"))).toEqual(["Note 10", "Note 2", "Note 1", "Appendix"]);
  });

  it("ignores case and accents", () => {
    const pages = [page("banana"), page("Apple"), page("éclair"), page("cherry")];
    expect(titles(pages, sortedSiblingIds(pages, "f", "name-asc"))).toEqual(["Apple", "banana", "cherry", "éclair"]);
  });

  it("sorts empty titles as Untitled", () => {
    const pages = [page("Zebra"), page("  "), page("Tea"), page("")];
    expect(titles(pages, sortedSiblingIds(pages, "f", "name-asc"))).toEqual(["Tea", "  ", "", "Zebra"]);
  });

  it("sorts by created and edited time, newest first", () => {
    const pages = [
      page("Old", { createdAt: "2025-01-01T00:00:00Z", updatedAt: "2026-11-30T10:00:00Z" }),
      page("New", { createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-02-01T00:00:00Z" }),
      page("Mid", { createdAt: "2026-05-01T00:00:00Z", updatedAt: "" }),
    ];
    expect(titles(pages, sortedSiblingIds(pages, "f", "created-desc"))).toEqual(["New", "Mid", "Old"]);
    expect(titles(pages, sortedSiblingIds(pages, "f", "edited-desc"))).toEqual(["Old", "New", "Mid"]);
  });

  it("keeps the current order for ties, so sorting again changes nothing", () => {
    const pages = [page("Same", { position: 3072 }), page("same", { position: 1024 }), page("Other", { position: 2048 })];
    const once = sortedSiblingIds(pages, "f", "name-asc");
    expect(once).toEqual([pages[2].id, pages[1].id, pages[0].id]);
    const resorted = pages.map((p) => ({ ...p, position: (once.indexOf(p.id) + 1) * 1024 }));
    expect(sameOrder(sortedSiblingIds(resorted, "f", "name-asc"), once)).toBe(true);
    const dated = sortedSiblingIds(pages, "f", "created-desc");
    expect(dated).toEqual(siblingsInOrder(pages, "f").map((p) => p.id));
  });

  it("only sorts the parent's live children", () => {
    const pages = [page("B"), page("A"), page("Gone", { deletedAt: "2026-11-01T00:00:00Z" }), page("Elsewhere", { parentId: "" })];
    expect(titles(pages, sortedSiblingIds(pages, "f", "name-asc"))).toEqual(["A", "B"]);
    expect(titles(pages, sortedSiblingIds(pages, "", "name-asc"))).toEqual(["Elsewhere"]);
  });
});
