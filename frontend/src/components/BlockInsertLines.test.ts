// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { insertTarget, writeInsertGeometry } from "./BlockInsertLines";

const block = (type: string, content: unknown[] = []) => ({ id: "b1", type, props: {}, content, children: [] }) as any;

describe("block insert lines", () => {
  it("adds a new paragraph on the line's side of the block", () => {
    const added = block("paragraph");
    const insertBlocks = vi.fn(() => [added]);
    const ref = block("heading", [{ type: "text", text: "Title", styles: {} }]);
    expect(insertTarget({ insertBlocks }, ref, "before")).toBe(added);
    expect(insertBlocks).toHaveBeenCalledWith([{ type: "paragraph" }], ref, "before");
    insertTarget({ insertBlocks }, ref, "after");
    expect(insertBlocks).toHaveBeenLastCalledWith([{ type: "paragraph" }], ref, "after");
  });

  it("reuses a block that is already an empty paragraph instead of stacking empty lines", () => {
    const insertBlocks = vi.fn();
    const empty = block("paragraph");
    expect(insertTarget({ insertBlocks }, empty, "after")).toBe(empty);
    expect(insertBlocks).not.toHaveBeenCalled();
  });

  it("does not treat empty non-paragraph blocks as reusable", () => {
    const added = block("paragraph");
    const insertBlocks = vi.fn(() => [added]);
    expect(insertTarget({ insertBlocks }, block("table", undefined as any), "after")).toBe(added);
    expect(insertTarget({ insertBlocks }, block("heading"), "before")).toBe(added);
  });

  it("writes the block's edges as CSS variables on the menu element", () => {
    const element = document.createElement("div");
    writeInsertGeometry(element, { top: -2.3, bottom: 89.6, blockLeft: 24.4, blockWidth: 523.7 });
    expect(element.style.getPropertyValue("--insert-top")).toBe("-2.5px");
    expect(element.style.getPropertyValue("--insert-bottom")).toBe("89.5px");
    expect(element.style.getPropertyValue("--insert-block-left")).toBe("24px");
    expect(element.style.getPropertyValue("--insert-block-width")).toBe("524px");
  });
});
