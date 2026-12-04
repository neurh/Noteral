// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { cellIndexOf, editTable, isSimpleTable, linkRangeAt, type TableData } from "./editorMenuActions";

function docWithLink() {
  const editor = BlockNoteEditor.create({
    initialContent: [
      {
        id: "a",
        type: "paragraph",
        content: [
          { type: "text", text: "see ", styles: {} },
          { type: "link", href: "https://example.com", content: [{ type: "text", text: "the ", styles: {} }, { type: "text", text: "site", styles: { bold: true } }] },
          { type: "text", text: " now", styles: {} },
        ],
      },
    ],
  });
  return editor.prosemirrorState.doc;
}

/** Document position of the `index`-th character of the first paragraph. */
function charPos(doc: ReturnType<typeof docWithLink>, index: number) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === "paragraph") found = pos + 1;
    return found < 0;
  });
  return found + index;
}

describe("linkRangeAt", () => {
  it("covers the whole link, across differently styled pieces", () => {
    const doc = docWithLink();
    const range = linkRangeAt(doc, charPos(doc, 6));
    expect(range).toEqual({ from: charPos(doc, 4), to: charPos(doc, 12), href: "https://example.com" });
    expect(doc.textBetween(range!.from, range!.to)).toBe("the site");
  });

  it("is null off the link and outside the document", () => {
    const doc = docWithLink();
    expect(linkRangeAt(doc, charPos(doc, 1))).toBeNull();
    expect(linkRangeAt(doc, -1)).toBeNull();
    expect(linkRangeAt(doc, doc.content.size + 5)).toBeNull();
  });

  it("finds the link from its edges", () => {
    const doc = docWithLink();
    expect(linkRangeAt(doc, charPos(doc, 4))?.href).toBe("https://example.com");
    expect(linkRangeAt(doc, charPos(doc, 12))?.href).toBe("https://example.com");
  });
});

function table(rows: number, cols: number, extra: Partial<TableData> = {}): TableData {
  return {
    type: "tableContent",
    columnWidths: Array.from({ length: cols }, (_, i) => 100 + i),
    rows: Array.from({ length: rows }, (_, r) => ({
      cells: Array.from({ length: cols }, (_, c) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: `${r}${c}`, styles: {} }] })),
    })),
    ...extra,
  };
}

const text = (data: TableData) => data.rows.map((row) => row.cells.map((cell) => ((cell as { content: { text: string }[] }).content[0]?.text ?? "_")).join(" "));

describe("editTable", () => {
  it("inserts rows above and below", () => {
    expect(text(editTable(table(2, 2), "rowAbove", 1, 0)!)).toEqual(["00 01", "_ _", "10 11"]);
    expect(text(editTable(table(2, 2), "rowBelow", 1, 0)!)).toEqual(["00 01", "10 11", "_ _"]);
  });

  it("inserts columns and keeps the widths lined up", () => {
    const left = editTable(table(2, 2), "columnLeft", 0, 1)!;
    expect(text(left)).toEqual(["00 _ 01", "10 _ 11"]);
    expect(left.columnWidths).toEqual([100, undefined, 101]);
    const right = editTable(table(2, 2), "columnRight", 0, 1)!;
    expect(text(right)).toEqual(["00 01 _", "10 11 _"]);
  });

  it("deletes rows and columns but never the last one", () => {
    expect(text(editTable(table(3, 2), "deleteRow", 1, 0)!)).toEqual(["00 01", "20 21"]);
    const narrower = editTable(table(2, 3), "deleteColumn", 0, 0)!;
    expect(text(narrower)).toEqual(["01 02", "11 12"]);
    expect(narrower.columnWidths).toEqual([101, 102]);
    expect(editTable(table(1, 2), "deleteRow", 0, 0)).toBeNull();
    expect(editTable(table(2, 1), "deleteColumn", 0, 0)).toBeNull();
  });

  it("keeps header rows and columns in step", () => {
    expect(editTable(table(3, 2, { headerRows: 1 }), "rowAbove", 0, 0)!.headerRows).toBe(2);
    expect(editTable(table(3, 2, { headerRows: 1 }), "rowBelow", 0, 0)!.headerRows).toBe(1);
    expect(editTable(table(3, 2, { headerRows: 1 }), "deleteRow", 0, 0)!.headerRows).toBe(0);
    expect(editTable(table(2, 3, { headerCols: 1 }), "columnLeft", 0, 0)!.headerCols).toBe(2);
    expect(editTable(table(2, 2), "rowAbove", 0, 0)!.headerRows).toBeUndefined();
  });

  it("refuses merged cells and indexes outside the table", () => {
    const merged = table(2, 2);
    (merged.rows[0].cells[0] as { props: Record<string, unknown> }).props.colspan = 2;
    expect(isSimpleTable(merged)).toBe(false);
    expect(editTable(merged, "rowAbove", 0, 0)).toBeNull();
    expect(editTable(table(2, 2), "rowAbove", 2, 0)).toBeNull();
    expect(editTable(table(2, 2), "columnLeft", 0, -1)).toBeNull();
  });

  it("does not change the table it was given", () => {
    const original = table(2, 2);
    const before = JSON.stringify(original);
    editTable(original, "deleteColumn", 0, 0);
    editTable(original, "rowAbove", 0, 0);
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe("cellIndexOf", () => {
  it("counts the row and column in the DOM", () => {
    document.body.innerHTML = "<table><tbody><tr><th>a</th><th>b</th></tr><tr><td>c</td><td id='d'>d</td></tr></tbody></table>";
    expect(cellIndexOf(document.getElementById("d")!)).toEqual({ row: 1, col: 1 });
    expect(cellIndexOf(document.querySelector("th")!)).toEqual({ row: 0, col: 0 });
  });
});
