// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { TextSelection } from "prosemirror-state";
import type { PopupMenuItem } from "../lib/popups";
import { buildEditorMenu, type PointerTarget } from "./EditorContextMenu";

const editors: BlockNoteEditor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.unmount());
  document.body.innerHTML = "";
});

function setup(editable = true) {
  const editor = BlockNoteEditor.create({
    initialContent: [
      { id: "a", type: "paragraph", content: "Alpha beta" },
      { id: "b", type: "heading", content: "Heading" },
      { id: "c", type: "image", props: { url: "https://example.com/x.png" } },
    ],
  });
  const host = document.createElement("div");
  document.body.append(host);
  editor.mount(host);
  editor.isEditable = editable;
  editors.push(editor);
  return editor;
}

const target = (over: Partial<PointerTarget> = {}): PointerTarget => ({ blockId: "a", link: null, pageLinkId: null, tag: null, cell: null, embedded: false, ...over });

/** Every item id in the menu, submenus flattened with a "parent/child" path. */
function ids(items: PopupMenuItem[], prefix = ""): string[] {
  return items.flatMap((item) => (item.id ? [prefix + item.id, ...(item.children ? ids(item.children, `${prefix}${item.id}/`) : [])] : []));
}
const labels = (items: PopupMenuItem[]) => items.filter((item) => item.type === "header").map((item) => item.label);

describe("buildEditorMenu", () => {
  it("offers the clipboard and the block for a caret", () => {
    const editor = setup();
    const menu = ids(buildEditorMenu({ editor, pageId: "p1", readOnly: false }, target(), "caret", ["a"], null));
    expect(menu).toEqual(expect.arrayContaining(["cut", "copy", "paste", "paste-plain", "select-all", "turn-into", "text-color", "duplicate", "block-link", "move", "move/move-up", "move/move-to", "delete"]));
    expect(menu).not.toContain("format");
  });

  it("adds format, link and Ask AI for selected text", () => {
    const editor = setup();
    const view = editor.prosemirrorView!;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3, 8)));
    const menu = ids(buildEditorMenu({ editor, pageId: "p1", readOnly: false }, target(), "text", ["a"], 4));
    expect(menu).toEqual(expect.arrayContaining(["format", "format/format-bold", "link-add", "ask-ai"]));
  });

  it("keeps only reading actions on a read-only page", () => {
    const editor = setup(false);
    const items = buildEditorMenu({ editor, pageId: "p1", readOnly: true }, target({ link: "https://example.com" }), "caret", ["a"], null);
    const menu = ids(items);
    expect(menu).toEqual(expect.arrayContaining(["link-open", "link-copy", "copy", "select-all", "block-link"]));
    for (const id of ["cut", "paste", "turn-into", "duplicate", "move", "delete", "link-edit", "link-remove"]) expect(menu).not.toContain(id);
  });

  it("names a block selection by its size", () => {
    const editor = setup();
    const items = buildEditorMenu({ editor, pageId: "p1", readOnly: false }, target(), "blocks", ["a", "b"], null);
    expect(labels(items)).toContain("2 blocks");
    expect(items.find((item) => item.id === "delete")?.label).toBe("Delete 2 blocks");
    expect(ids(items)).not.toContain("block-link");
  });

  it("offers View full size for an image and no Turn into", () => {
    const editor = setup();
    const menu = ids(buildEditorMenu({ editor, pageId: "p1", readOnly: false }, target({ blockId: "c" }), "blocks", ["c"], null));
    expect(menu).toContain("image-view");
    expect(menu).not.toContain("turn-into");
  });

  it("has page and tag items for chips", () => {
    const editor = setup();
    const menu = ids(buildEditorMenu({ editor, pageId: "p1", readOnly: false }, target({ pageLinkId: "p2", tag: "ideas" }), "caret", ["a"], null));
    expect(menu.slice(0, 3)).toEqual(["page-open", "page-copy-link", "tag-open"]);
  });
});
