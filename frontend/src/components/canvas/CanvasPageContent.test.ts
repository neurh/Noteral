import { describe, expect, it } from "vitest";
import type { JsonBlock } from "../../lib/markdownDoc";
import { inlineText, listNumbers, tableRows } from "./CanvasPageContent";

const block = (type: string, props: Record<string, unknown> = {}): JsonBlock => ({ type, props, content: [], children: [] }) as unknown as JsonBlock;

describe("listNumbers", () => {
  it("numbers consecutive items and restarts after other blocks", () => {
    const blocks = [block("numberedListItem"), block("numberedListItem"), block("paragraph"), block("numberedListItem")];
    expect(listNumbers(blocks)).toEqual([1, 2, null, 1]);
  });

  it("honors a start at the head of a run only", () => {
    const blocks = [block("numberedListItem", { start: 4 }), block("numberedListItem", { start: 9 }), block("bulletListItem")];
    expect(listNumbers(blocks)).toEqual([4, 5, null]);
  });
});

describe("inlineText", () => {
  it("joins text and link content", () => {
    expect(inlineText([{ type: "text", text: "a " }, { type: "link", href: "x", content: [{ type: "text", text: "b" }] }])).toBe("a b");
    expect(inlineText("plain")).toBe("plain");
    expect(inlineText(null)).toBe("");
  });
});

describe("tableRows", () => {
  it("normalizes bare and full cells and marks header rows", () => {
    const { rows, total } = tableRows({
      type: "tableContent",
      headerRows: 1,
      rows: [
        { cells: [[{ type: "text", text: "Name" }], { type: "tableCell", content: [], props: { colspan: 2 } }] },
        { cells: [[{ type: "text", text: "Ada" }]] },
      ],
    });
    expect(total).toBe(2);
    expect(rows[0].map((c) => c.header)).toEqual([true, true]);
    expect(rows[0][1].colspan).toBe(2);
    expect(rows[1][0].header).toBe(false);
  });

  it("returns nothing for missing content", () => {
    expect(tableRows(undefined)).toEqual({ rows: [], total: 0 });
  });
});
