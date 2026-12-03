import { afterEach, describe, expect, it, vi } from "vitest";
import { editorBridge } from "./editorBridge";
import type { PageMeta } from "./api";
import { mentionTotal, moreMentionsLabel, openPageAtBlock, openPageOrExplain, scrollToBlockWhenReady, snippetKey } from "./mentions";
import { useAppStore, type ToastAction } from "../store";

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

  it("says when the block a link names is gone", async () => {
    const notify = vi.fn();
    useAppStore.setState({ pages: [meta("p2", "Trip")], notify } as never);
    vi.spyOn(editorBridge, "get").mockReturnValue({ scrollToBlock: () => false } as never);
    await openPageAtBlock(vi.fn(), "p2", "gone");
    expect(notify).toHaveBeenCalledWith("That block is no longer on “Trip”.", "info");
  });

  it("stays quiet when there is no editor to look in", async () => {
    const notify = vi.fn();
    useAppStore.setState({ pages: [meta("p2", "Trip")], notify } as never);
    vi.spyOn(editorBridge, "get").mockReturnValue(undefined);
    vi.useFakeTimers();
    const opening = openPageAtBlock(vi.fn(), "p2", "b1");
    await vi.advanceTimersByTimeAsync(3000);
    await opening;
    vi.useRealTimers();
    expect(notify).not.toHaveBeenCalled();
  });
});

function meta(id: string, title: string): PageMeta {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

describe("following a link to a page", () => {
  it("opens a page that exists", async () => {
    const selectPage = vi.fn(async () => undefined);
    const notify = vi.fn();
    useAppStore.setState({ pages: [meta("p1", "Plans")], trash: [], selectPage, notify } as never);
    openPageOrExplain("p1");
    await vi.waitFor(() => expect(selectPage).toHaveBeenCalledWith("p1"));
    expect(notify).not.toHaveBeenCalled();
  });

  it("offers to restore a page in the trash", async () => {
    const restorePage = vi.fn(async () => true);
    const calls: [string, string | undefined, ToastAction | undefined][] = [];
    useAppStore.setState({
      pages: [],
      trash: [meta("p1", "Plans")],
      restorePage,
      notify: (message: string, kind?: string, action?: ToastAction) => void calls.push([message, kind, action]),
    } as never);
    openPageOrExplain("p1", "b2");
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("“Plans” is in the trash.");
    expect(calls[0][2]?.label).toBe("Restore");
    calls[0][2]!.run();
    expect(restorePage).toHaveBeenCalledWith("p1");
  });

  it("explains a page that is gone for good", () => {
    const notify = vi.fn();
    useAppStore.setState({ pages: [], trash: [], notify } as never);
    openPageOrExplain("nope");
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/no longer exists/), "error");
  });
});
