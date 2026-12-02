import { describe, expect, it } from "vitest";
import { captureBlocks } from "./quickCapture";

const texts = (blocks: ReturnType<typeof captureBlocks>) => blocks.map((block) => block.content.map((node) => node.text).join(""));

describe("captureBlocks", () => {
  it("turns each line into a paragraph", () => {
    const blocks = captureBlocks("Call the bank\nPick up keys", false);
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph"]);
    expect(texts(blocks)).toEqual(["Call the bank", "Pick up keys"]);
    expect(blocks[0].children).toEqual([]);
    expect(blocks[0].content[0]).toEqual({ type: "text", text: "Call the bank", styles: {} });
  });

  it("reads task prefixes", () => {
    const blocks = captureBlocks("[ ] one\n[] two\n- [ ] three\n[x] four\n- [X] five\nplain", false);
    expect(blocks.map((block) => block.type)).toEqual(["checkListItem", "checkListItem", "checkListItem", "checkListItem", "checkListItem", "paragraph"]);
    expect(blocks.map((block) => block.props.checked)).toEqual([false, false, false, true, true, undefined]);
    expect(texts(blocks)).toEqual(["one", "two", "three", "four", "five", "plain"]);
  });

  it("makes every non-blank line a task when asTask is set", () => {
    const blocks = captureBlocks("Buy milk\n\n[x] Done already", true);
    expect(blocks.map((block) => block.type)).toEqual(["checkListItem", "paragraph", "checkListItem"]);
    expect(blocks.map((block) => block.props.checked)).toEqual([false, undefined, true]);
    expect(texts(blocks)).toEqual(["Buy milk", "", "Done already"]);
  });

  it("trims blank lines at the start and end and keeps the ones between", () => {
    const blocks = captureBlocks("\n  \r\nfirst\r\n\r\nsecond  \n\n", false);
    expect(texts(blocks)).toEqual(["first", "", "second"]);
    expect(blocks[1].content).toEqual([]);
    expect(captureBlocks(" \n\n ", true)).toEqual([]);
  });

  it("gives every block a unique id", () => {
    const blocks = captureBlocks("a\nb\nc\n[ ] d", false);
    const ids = new Set(blocks.map((block) => block.id));
    expect(ids.size).toBe(4);
    for (const id of ids) expect(id).toMatch(/\S{8,}/);
  });
});
