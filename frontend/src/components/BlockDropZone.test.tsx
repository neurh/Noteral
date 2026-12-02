// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCK_MENU_MIME, PAGE_MIME, PAGES_MIME, editorBridge, type EditorHandle } from "../lib/editorBridge";
import { BlockDropZone, draggedPageIds, kindOf } from "./BlockDropZone";

/** A DataTransfer stand-in: jsdom has none. */
function transfer(data: Record<string, string>): DataTransfer {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? "",
    dropEffect: "none",
  } as unknown as DataTransfer;
}

function dropEvent(type: string, data: Record<string, string>, target: EventTarget) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", { value: transfer(data) });
  Object.defineProperty(event, "clientY", { value: 10 });
  target.dispatchEvent(event);
  return event;
}

function Zone({ readOnly = false }: { readOnly?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} data-testid="root">
      <div className="bn-editor">
        <div className="bn-block-group">
          <div className="bn-block-outer" data-id="b1">
            <p className="bn-block-content">first</p>
          </div>
        </div>
      </div>
      <BlockDropZone containerRef={ref} pageId="host" readOnly={readOnly} />
    </div>
  );
}

let unregister: (() => void) | undefined;
beforeEach(() => {
  // jsdom has no layout: give every element a 40px-tall box at the top.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 40, left: 0, right: 600, height: 40, width: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
});
afterEach(() => {
  unregister?.();
  cleanup();
  vi.restoreAllMocks();
});

describe("kindOf", () => {
  it("recognizes each drag type", () => {
    expect(kindOf(transfer({ [BLOCK_MENU_MIME]: "heading" }))).toBe("block");
    expect(kindOf(transfer({ [PAGE_MIME]: "p1" }))).toBe("pages");
    expect(kindOf(transfer({ [PAGES_MIME]: "[\"p1\"]", [PAGE_MIME]: "p1" }))).toBe("pages");
    expect(kindOf(transfer({ "text/plain": "hello" }))).toBeNull();
    expect(kindOf(transfer({ Files: "" }))).toBeNull();
    expect(kindOf(null)).toBeNull();
  });
});

describe("draggedPageIds", () => {
  it("reads the whole selection, falling back to the one page", () => {
    expect(draggedPageIds(transfer({ [PAGES_MIME]: JSON.stringify(["a", "b"]), [PAGE_MIME]: "a" }))).toEqual(["a", "b"]);
    expect(draggedPageIds(transfer({ [PAGES_MIME]: "broken", [PAGE_MIME]: "a" }))).toEqual(["a"]);
    expect(draggedPageIds(transfer({ [PAGE_MIME]: "a" }))).toEqual(["a"]);
    expect(draggedPageIds(transfer({}))).toEqual([]);
  });
});

describe("BlockDropZone", () => {
  it("links the dropped pages next to the block under the pointer", () => {
    const insertPageLinks = vi.fn();
    const insertMenuBlock = vi.fn();
    unregister = editorBridge.register("host", { getJSON: () => "[]", insertPageLinks, insertMenuBlock } as unknown as EditorHandle);
    const { getByText } = render(<Zone />);
    const event = dropEvent("drop", { [PAGES_MIME]: JSON.stringify(["p1", "p2"]), [PAGE_MIME]: "p1", "text/plain": "noteral://page/p1" }, getByText("first"));
    expect(event.defaultPrevented).toBe(true);
    expect(insertPageLinks).toHaveBeenCalledWith(["p1", "p2"], { blockId: "b1", placement: "before" });
    expect(insertMenuBlock).not.toHaveBeenCalled();
  });

  it("still inserts Blocks-tab tiles", () => {
    const insertMenuBlock = vi.fn();
    unregister = editorBridge.register("host", { getJSON: () => "[]", insertMenuBlock } as unknown as EditorHandle);
    const { getByText } = render(<Zone />);
    dropEvent("drop", { [BLOCK_MENU_MIME]: "heading" }, getByText("first"));
    expect(insertMenuBlock).toHaveBeenCalledWith("heading", { blockId: "b1", placement: "before" });
  });

  it("swallows page drops on a locked page without inserting", () => {
    const insertPageLinks = vi.fn();
    unregister = editorBridge.register("host", { getJSON: () => "[]", insertPageLinks } as unknown as EditorHandle);
    const { getByText } = render(<Zone readOnly />);
    const event = dropEvent("drop", { [PAGE_MIME]: "p1", "text/plain": "noteral://page/p1" }, getByText("first"));
    expect(event.defaultPrevented).toBe(true);
    expect(insertPageLinks).not.toHaveBeenCalled();
  });

  it("leaves other drags to the editor", () => {
    const insertPageLinks = vi.fn();
    unregister = editorBridge.register("host", { getJSON: () => "[]", insertPageLinks } as unknown as EditorHandle);
    const { getByText } = render(<Zone />);
    const event = dropEvent("drop", { "text/plain": "hello" }, getByText("first"));
    expect(event.defaultPrevented).toBe(false);
    expect(insertPageLinks).not.toHaveBeenCalled();
  });
});
