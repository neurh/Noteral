import { describe, expect, it } from "vitest";
import { isMoveKey, moveCell } from "./tableKeys";

const rows = ["r1", "r2", "r3"];
const cols = ["title", "status", "due"];
const at = (rowId: string, propertyId: string) => ({ rowId, propertyId });

describe("moving between table cells", () => {
  it("steps one cell with the arrows", () => {
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowUp")).toEqual(at("r1", "status"));
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowDown")).toEqual(at("r3", "status"));
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowLeft")).toEqual(at("r2", "title"));
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowRight")).toEqual(at("r2", "due"));
  });

  it("stays put at the edges", () => {
    expect(moveCell(rows, cols, at("r1", "title"), "ArrowUp")).toBeNull();
    expect(moveCell(rows, cols, at("r1", "title"), "ArrowLeft")).toBeNull();
    expect(moveCell(rows, cols, at("r3", "due"), "ArrowDown")).toBeNull();
    expect(moveCell(rows, cols, at("r3", "due"), "ArrowRight")).toBeNull();
    expect(moveCell(rows, cols, at("r1", "title"), "Home")).toBeNull();
  });

  it("goes to the ends of the row, or of the table with Ctrl", () => {
    expect(moveCell(rows, cols, at("r2", "status"), "Home")).toEqual(at("r2", "title"));
    expect(moveCell(rows, cols, at("r2", "status"), "End")).toEqual(at("r2", "due"));
    expect(moveCell(rows, cols, at("r2", "status"), "Home", true)).toEqual(at("r1", "title"));
    expect(moveCell(rows, cols, at("r2", "status"), "End", true)).toEqual(at("r3", "due"));
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowDown", true)).toEqual(at("r3", "status"));
    expect(moveCell(rows, cols, at("r2", "status"), "ArrowLeft", true)).toEqual(at("r2", "title"));
  });

  it("pages by ten rows without running off", () => {
    const many = Array.from({ length: 25 }, (_, i) => `r${i}`);
    expect(moveCell(many, cols, at("r3", "due"), "PageDown")).toEqual(at("r13", "due"));
    expect(moveCell(many, cols, at("r20", "due"), "PageDown")).toEqual(at("r24", "due"));
    expect(moveCell(many, cols, at("r3", "due"), "PageUp")).toEqual(at("r0", "due"));
  });

  it("starts at the first cell when the old one is gone", () => {
    expect(moveCell(rows, cols, null, "ArrowDown")).toEqual(at("r1", "title"));
    expect(moveCell(rows, cols, at("deleted", "status"), "End")).toEqual(at("r1", "title"));
    expect(moveCell(rows, cols, null, "Enter")).toBeNull();
    expect(moveCell([], cols, null, "ArrowDown")).toBeNull();
  });

  it("ignores keys it does not handle", () => {
    expect(moveCell(rows, cols, at("r2", "status"), "a")).toBeNull();
    expect(isMoveKey("ArrowUp")).toBe(true);
    expect(isMoveKey("Enter")).toBe(false);
  });
});
