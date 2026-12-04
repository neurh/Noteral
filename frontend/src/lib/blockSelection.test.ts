import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { EditorState, TextSelection } from "prosemirror-state";
import {
  createBlockSelection,
  isBlockSelection,
  isSelectAllKey,
  moveBlockRange,
  nextSelectAll,
  rangeForBlocks,
  selectAllStep,
  selectEmbedNeighbor,
  selectedBlockIds,
} from "./blockSelection";

function setup() {
  const editor = BlockNoteEditor.create({
    initialContent: [
      { id: "a", type: "paragraph", content: "A" },
      {
        id: "b",
        type: "bulletListItem",
        content: "B",
        children: [
          { id: "b1", type: "paragraph", content: "B1" },
          { id: "b2", type: "paragraph", content: "B2" },
        ],
      },
      { id: "c", type: "paragraph", content: "C" },
    ],
  });
  return EditorState.create({ doc: editor.prosemirrorState.doc, plugins: editor.prosemirrorState.plugins });
}

function idsOf(state: EditorState, ids: string[]) {
  const range = rangeForBlocks(state.doc, ids);
  if (!range) return null;
  return selectedBlockIds(createBlockSelection(state.doc, range));
}

describe("block selection ranges", () => {
  it("selects a run of siblings", () => {
    const state = setup();
    expect(idsOf(state, ["a", "c"])).toEqual(["a", "b", "c"]);
    expect(idsOf(state, ["b1", "b2"])).toEqual(["b1", "b2"]);
  });

  it("lifts mixed depths to the level they share", () => {
    const state = setup();
    // A parent and its child select the parent.
    expect(idsOf(state, ["b", "b2"])).toEqual(["b"]);
    // A child and its parent's next sibling select the parent and that sibling.
    expect(idsOf(state, ["b2", "c"])).toEqual(["b", "c"]);
  });

  it("recognises its own selections", () => {
    const state = setup();
    const range = rangeForBlocks(state.doc, ["a"])!;
    expect(isBlockSelection(createBlockSelection(state.doc, range))).toBe(true);
    expect(isBlockSelection(state.selection)).toBe(false);
  });

  it("moves a selected run past its sibling and keeps it selected", () => {
    let state = setup();
    const range = rangeForBlocks(state.doc, ["a", "b"])!;
    state = state.apply(state.tr.setSelection(createBlockSelection(state.doc, range)));
    const tr = moveBlockRange(state, { from: state.selection.from, to: state.selection.to }, 1)!;
    state = state.apply(tr);
    const order: string[] = [];
    state.doc.firstChild!.forEach((node) => order.push(String(node.attrs.id)));
    expect(order).toEqual(["c", "a", "b"]);
    expect(selectedBlockIds(state.selection)).toEqual(["a", "b"]);
    // Nothing above the top block to move past.
    expect(moveBlockRange(state, rangeForBlocks(state.doc, ["c"])!, -1)).toBeNull();
  });
});

describe("keys next to a block without text", () => {
  function embedSetup() {
    const editor = BlockNoteEditor.create({
      initialContent: [
        { id: "top", type: "paragraph", content: "Top" },
        { id: "img", type: "image", props: { url: "" } },
        { id: "below", type: "paragraph", content: "Below" },
      ],
    });
    let state = EditorState.create({ doc: editor.prosemirrorState.doc });
    const view = {
      get state() {
        return state;
      },
      dispatch(tr: import("prosemirror-state").Transaction) {
        state = state.apply(tr);
      },
    };
    const textPos = (id: string, end: boolean) => {
      let found = -1;
      state.doc.descendants((node, pos) => {
        if (found >= 0) return false;
        if (node.type.name === "blockContainer" && node.attrs.id === id) {
          const content = node.firstChild!;
          found = pos + 2 + (end ? content.content.size : 0);
          return false;
        }
        return true;
      });
      return found;
    };
    const caret = (pos: number) => view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
    const press = (key: string) => selectEmbedNeighbor(view as never, ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false } as KeyboardEvent));
    return { view, textPos, caret, press, get state() { return state; } };
  }

  it("Backspace at the start of the line below selects the block", () => {
    const t = embedSetup();
    t.caret(t.textPos("below", false));
    expect(t.press("Backspace")).toBe(true);
    expect(selectedBlockIds(t.state.selection)).toEqual(["img"]);
    expect(t.state.doc.childCount).toBe(1);
  });

  it("Delete at the end of the line above selects the block", () => {
    const t = embedSetup();
    t.caret(t.textPos("top", true));
    expect(t.press("Delete")).toBe(true);
    expect(selectedBlockIds(t.state.selection)).toEqual(["img"]);
  });

  it("leaves ordinary Backspace alone", () => {
    const t = embedSetup();
    t.caret(t.textPos("below", true));
    expect(t.press("Backspace")).toBe(false);
    t.caret(t.textPos("top", false));
    expect(t.press("Backspace")).toBe(false);
  });
});

describe("Ctrl+A steps", () => {
  function selectAllSetup() {
    const editor = BlockNoteEditor.create({
      initialContent: [
        { id: "p", type: "paragraph", content: "Hello world" },
        { id: "empty", type: "paragraph" },
        { id: "code", type: "codeBlock", content: "const a = 1;\nconst b = 2;" },
        {
          id: "list",
          type: "bulletListItem",
          content: "Parent",
          children: [{ id: "child", type: "paragraph", content: "Child" }],
        },
      ],
    });
    let state = EditorState.create({ doc: editor.prosemirrorState.doc });
    const view = {
      get state() {
        return state;
      },
      dispatch(tr: import("prosemirror-state").Transaction) {
        state = state.apply(tr);
      },
    };
    const textOf = (id: string) => {
      let range: { start: number; end: number } | null = null;
      state.doc.descendants((node, pos) => {
        if (range) return false;
        if (node.type.name === "blockContainer" && node.attrs.id === id) {
          const content = node.firstChild!;
          range = { start: pos + 2, end: pos + 2 + content.content.size };
          return false;
        }
        return true;
      });
      return range!;
    };
    const select = (from: number, to = from) => view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    const press = () => selectAllStep(view as never);
    return { view, textOf, select, press, get state() { return state; } };
  }

  const topLevel = ["p", "empty", "code", "list"];

  it("selects the block's text first, then every block", () => {
    const t = selectAllSetup();
    const { start, end } = t.textOf("p");
    t.select(start + 2);
    expect(t.press()).toBe(true);
    expect(t.state.selection.from).toBe(start);
    expect(t.state.selection.to).toBe(end);
    expect(isBlockSelection(t.state.selection)).toBe(false);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("goes straight to every block from an empty block", () => {
    const t = selectAllSetup();
    t.select(t.textOf("empty").start);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("goes straight to every block when the block's text is already selected", () => {
    const t = selectAllSetup();
    const { start, end } = t.textOf("p");
    t.select(start, end);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("selects all of a code block, then every block", () => {
    const t = selectAllSetup();
    const { start, end } = t.textOf("code");
    t.select(start + 3, start + 5);
    t.press();
    expect([t.state.selection.from, t.state.selection.to]).toEqual([start, end]);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("selects a nested block's own text, then every top-level block", () => {
    const t = selectAllSetup();
    const { start, end } = t.textOf("child");
    t.select(start);
    t.press();
    expect([t.state.selection.from, t.state.selection.to]).toEqual([start, end]);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("widens a text selection across blocks to every block", () => {
    const t = selectAllSetup();
    t.select(t.textOf("p").start + 1, t.textOf("code").start + 2);
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
  });

  it("widens a partial block selection and keeps a full one", () => {
    const t = selectAllSetup();
    t.view.dispatch(t.state.tr.setSelection(createBlockSelection(t.state.doc, rangeForBlocks(t.state.doc, ["empty"])!)));
    t.press();
    expect(selectedBlockIds(t.state.selection)).toEqual(topLevel);
    const before = t.state;
    expect(nextSelectAll(before)).toBeNull();
    expect(t.press()).toBe(true);
    expect(t.state).toBe(before);
  });

  it("matches Ctrl+A and ⌘+A on any keyboard layout, and nothing else", () => {
    const key = (init: Partial<KeyboardEvent>) => isSelectAllKey({ key: "a", code: "KeyA", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init });
    expect(key({ ctrlKey: true })).toBe(true);
    expect(key({ metaKey: true })).toBe(true);
    expect(key({ ctrlKey: true, key: "ش" })).toBe(true);
    expect(key({ ctrlKey: true, key: "A" })).toBe(true);
    expect(key({})).toBe(false);
    expect(key({ ctrlKey: true, shiftKey: true })).toBe(false);
    expect(key({ ctrlKey: true, altKey: true })).toBe(false);
    expect(key({ ctrlKey: true, key: "b", code: "KeyB" })).toBe(false);
  });
});
