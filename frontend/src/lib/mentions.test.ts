import { afterEach, describe, expect, it, vi } from "vitest";
import { editorBridge } from "./editorBridge";
import { mentionTotal, moreMentionsLabel, openPageAtBlock, scrollToBlockWhenReady, snippetKey } from "./mentions";

const snippet = { blockId: "b1", before: "See ", match: "Lisbon", after: " soon", linkable: true };

describe("mentions helpers", () => {
  afterEach(() => vi.restoreAllMocks());

  it("labels mentions beyond the listed snippets", () => {
    expect(moreMentionsLabel({ count: 3, snippets: [snippet, snippet, snippet] })).toBe("");
    expect(moreMentionsLabel({ count: 4, snippets: [snippet, snippet, snippet] })).toBe("1 more mention");
    expect(moreMentionsLabel({ count: 7, snippets: [snippet, snippet, snippet] })).toBe("4 more mentions");
  });

  it("counts every page at least once", () => {
    // A page linked only through a database block has no text snippet but still counts.
    expect(mentionTotal([{ count: 2 }, { count: 0 }, { count: 1 }])).toBe(4);
    expect(mentionTotal([])).toBe(0);
  });

  it("keys snippets by page, block and position", () => {
    expect(snippetKey("p1", snippet, 0)).toBe("p1:b1:0");
    expect(snippetKey("p1", snippet, 1)).not.toBe(snippetKey("p1", snippet, 0));
  });

  it("scrolls once the page's editor registers", async () => {
    const scrollToBlock = vi.fn();
    const get = vi.spyOn(editorBridge, "get").mockReturnValueOnce(undefined).mockReturnValue({ scrollToBlock } as never);
    await expect(scrollToBlockWhenReady("p1", "b9")).resolves.toBe(true);
    expect(get).toHaveBeenCalledWith("p1");
    expect(scrollToBlock).toHaveBeenCalledWith("b9");
  });

  it("gives up when the editor never shows", async () => {
    vi.spyOn(editorBridge, "get").mockReturnValue(undefined);
    await expect(scrollToBlockWhenReady("p1", "b9", 100)).resolves.toBe(false);
  });

  it("opens a page and scrolls to the hit's block, or just opens it", async () => {
    const scrollToBlock = vi.fn();
    vi.spyOn(editorBridge, "get").mockReturnValue({ scrollToBlock } as never);
    const selectPage = vi.fn(async () => undefined);
    await openPageAtBlock(selectPage, "p2", "b3");
    expect(selectPage).toHaveBeenCalledWith("p2");
    await vi.waitFor(() => expect(scrollToBlock).toHaveBeenCalledWith("b3"));
    scrollToBlock.mockClear();
    await openPageAtBlock(selectPage, "p4", "");
    expect(selectPage).toHaveBeenLastCalledWith("p4");
    expect(scrollToBlock).not.toHaveBeenCalled();
  });
});
