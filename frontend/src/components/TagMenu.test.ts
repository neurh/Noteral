import { beforeEach, describe, expect, it, vi } from "vitest";

const listTags = vi.fn();
vi.mock("../lib/api", () => ({ api: { listTags: (id: string) => listTags(id) }, list: <T,>(value: T[] | null | undefined) => value ?? [] }));
vi.mock("../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn() } }));
const { refreshTagSuggestions, tagItems } = await import("./TagMenu");

const tag = (name: string, pages: number) => ({ name, pages: Array.from({ length: pages }, (_, i) => ({ page: { id: `${name}${i}` }, count: 1, snippets: null, property: false })) });

function fakeEditor(query: string) {
  const closeMenu = vi.fn();
  const insertInlineContent = vi.fn();
  const editor = {
    getExtension: () => ({ store: { state: { triggerCharacter: "#", query } }, closeMenu }),
    insertInlineContent,
    getTextCursorPosition: () => ({ block: { id: "b1" } }),
  };
  return { editor: editor as never, closeMenu, insertInlineContent };
}

describe("the # tag menu", () => {
  beforeEach(async () => {
    listTags.mockReset();
    listTags.mockResolvedValue([tag("travel", 3), tag("project/lisbon", 1), tag("reading", 2)]);
    await refreshTagSuggestions("ws1", 0);
  });

  it("offers existing tags, most used first, and inserts the picked one with a space", async () => {
    const { editor, insertInlineContent, closeMenu } = fakeEditor("");
    const items = await tagItems(editor, "p1", "ws1", "", true);
    expect(items.map((item) => [item.title, item.subtext])).toEqual([
      ["#travel", "3 pages"],
      ["#reading", "2 pages"],
      ["#project/lisbon", "1 page"],
    ]);
    items[2].onItemClick();
    expect(insertInlineContent).toHaveBeenCalledWith([{ type: "text", text: "#project/lisbon", styles: {} }, " "]);
    expect(closeMenu).not.toHaveBeenCalled();
  });

  it("narrows as you type and closes when nothing matches", async () => {
    const one = fakeEditor("lis");
    expect((await tagItems(one.editor, "p1", "ws1", "lis", true)).map((item) => item.title)).toEqual(["#project/lisbon"]);
    const none = fakeEditor("zebra");
    expect(await tagItems(none.editor, "p1", "ws1", "zebra", true)).toEqual([]);
    expect(none.closeMenu).toHaveBeenCalled();
  });

  it("closes on a space (the tag is finished) and when the # was not a tag start", async () => {
    const spaced = fakeEditor("travel ");
    expect(await tagItems(spaced.editor, "p1", "ws1", "travel ", true)).toEqual([]);
    expect(spaced.closeMenu).toHaveBeenCalled();
    const glued = fakeEditor("");
    expect(await tagItems(glued.editor, "p1", "ws1", "", false)).toEqual([]);
    expect(glued.closeMenu).toHaveBeenCalled();
  });

  it("does not close a menu the user has already typed past", async () => {
    const { editor, closeMenu } = fakeEditor("zebras");
    await tagItems(editor, "p1", "ws1", "zebra", true);
    expect(closeMenu).not.toHaveBeenCalled();
  });

  it("reuses a fresh list and refetches a stale one", async () => {
    await refreshTagSuggestions("ws1");
    expect(listTags).toHaveBeenCalledTimes(1);
    await refreshTagSuggestions("ws1", 0);
    expect(listTags).toHaveBeenCalledTimes(2);
  });
});
