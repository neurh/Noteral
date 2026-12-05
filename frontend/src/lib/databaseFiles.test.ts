import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import {
  canGroupBy,
  cellAlign,
  cellText,
  convertValue,
  defaultSchema,
  fileNameOf,
  fileValues,
  isImageFile,
  matchesFilter,
  newView,
  type DatabaseRow,
  type Property,
} from "./database";

const A = "/__assets/ws/assets/2026/12/0123456789abcdef-Holiday%20photo.png";
const B = "/__assets/ws/assets/2026/12/fedcba9876543210-report.pdf";

function row(values: Record<string, unknown>): DatabaseRow {
  const meta = { id: "r1", title: "Row", parentId: "db", position: 0, icon: "", cover: "", kind: "page", data: "", createdAt: "", updatedAt: "" } as PageMeta;
  return { id: "r1", meta, values };
}

describe("file values", () => {
  it("reads uploads, bare URLs and drops junk and repeats", () => {
    expect(fileValues([{ url: A, name: "Holiday.png", size: 10 }, B, { url: A, name: "again" }, { name: "no url" }, 3, null])).toEqual([
      { url: A, name: "Holiday.png", size: 10 },
      { url: B, name: "report.pdf" },
    ]);
    expect(fileValues(undefined)).toEqual([]);
    expect(fileValues(A)).toEqual([{ url: A, name: "Holiday photo.png" }]);
  });

  it("names a file from its URL without the upload key", () => {
    expect(fileNameOf(A)).toBe("Holiday photo.png");
    expect(fileNameOf(B + "?v=1")).toBe("report.pdf");
  });

  it("tells images by extension", () => {
    expect(isImageFile(A)).toBe(true);
    expect(isImageFile("photo.JPEG")).toBe(true);
    expect(isImageFile(B)).toBe(false);
  });
});

describe("images and files properties", () => {
  const files: Property = { id: "p_files", name: "Files", type: "files" };
  const images: Property = { id: "p_img", name: "Images", type: "images" };
  const text: Property = { id: "p_text", name: "Notes", type: "text" };
  const value = [{ url: A, name: "Holiday.png" }, { url: B, name: "report.pdf" }];

  it("shows as the file names", () => {
    expect(cellText(row({ p_files: value }), files)).toBe("Holiday.png, report.pdf");
  });

  it("filters by file name and emptiness", () => {
    const r = row({ p_files: value });
    expect(matchesFilter(r, files, { id: "f", propertyId: files.id, op: "contains", value: "report" })).toBe(true);
    expect(matchesFilter(r, files, { id: "f", propertyId: files.id, op: "contains", value: "budget" })).toBe(false);
    expect(matchesFilter(r, files, { id: "f", propertyId: files.id, op: "notContains", value: "budget" })).toBe(true);
    expect(matchesFilter(row({}), files, { id: "f", propertyId: files.id, op: "isEmpty" })).toBe(true);
    expect(matchesFilter(r, files, { id: "f", propertyId: files.id, op: "isNotEmpty" })).toBe(true);
  });

  it("converts to text as names, keeps only images for an images property", () => {
    expect(convertValue(value, files, text)).toBe("Holiday.png, report.pdf");
    expect(convertValue(value, files, images)).toEqual([{ url: A, name: "Holiday.png" }]);
    expect(convertValue("some text", text, files)).toBeUndefined();
  });

  it("can't be grouped by", () => {
    expect(canGroupBy(files)).toBe(false);
    expect(canGroupBy(images)).toBe(false);
  });
});

describe("cell alignment", () => {
  const schema = defaultSchema();
  const view = newView("table", schema);
  const number: Property = { id: "p_num", name: "Estimate", type: "number" };
  const text: Property = { id: "p_text", name: "Notes", type: "text" };

  it("defaults numbers right and the rest left", () => {
    expect(cellAlign(view, number)).toBe("right");
    expect(cellAlign(view, text)).toBe("left");
  });

  it("follows the view's choice and ignores junk", () => {
    expect(cellAlign({ ...view, align: { p_text: "center", p_num: "left" } }, text)).toBe("center");
    expect(cellAlign({ ...view, align: { p_num: "left" } }, number)).toBe("left");
    expect(cellAlign({ ...view, align: { p_text: "middle" as never } }, text)).toBe("left");
  });
});
