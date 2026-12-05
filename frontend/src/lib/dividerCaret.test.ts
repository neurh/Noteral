// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import { insertOrUpdateBlockForSlashMenu } from "@blocknote/core/extensions";
import { NodeSelection, TextSelection } from "prosemirror-state";
import { dividerCaretExtension } from "./dividerCaret";

const editors: BlockNoteEditor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.unmount());
  document.body.innerHTML = "";
});

function setup(initialContent: PartialBlock[]) {
  const editor = BlockNoteEditor.create({ initialContent, extensions: [dividerCaretExtension] });
  const host = document.createElement("div");
  document.body.append(host);
  editor.mount(host);
  editors.push(editor);
  return editor;
}

/** Types text the way the browser does: through handleTextInput, then the default insert. */
function type(editor: BlockNoteEditor, text: string) {
  const view = editor.prosemirrorView!;
  for (const char of text) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(char, from, to);
    const handled = view.someProp("handleTextInput", (f) => f(view, from, to, char, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

function caretBlock(editor: BlockNoteEditor) {
  return editor.getTextCursorPosition().block;
}

describe("--- shortcut", () => {
  it("turns the line into a divider and puts the caret on a new line under it", () => {
    const editor = setup([
      { id: "a", type: "paragraph", content: "Alpha" },
      { id: "b", type: "paragraph", content: "" },
      { id: "c", type: "paragraph", content: "Gamma" },
    ]);
    editor.setTextCursorPosition("b", "start");
    type(editor, "---");
    const doc = editor.document;
    expect(doc.map((block) => block.type)).toEqual(["paragraph", "divider", "paragraph", "paragraph"]);
    expect(doc[1].id).toBe("b");
    const selection = editor.prosemirrorView!.state.selection;
    expect(selection).toBeInstanceOf(TextSelection);
    expect(selection.empty).toBe(true);
    expect(caretBlock(editor).id).toBe(doc[2].id);
    expect(doc[2].content).toEqual([]);
    expect(doc[3].id).toBe("c");
    // The caret is on a real line: what is typed next lands there.
    type(editor, "x");
    expect(editor.document[2].content).toMatchObject([{ type: "text", text: "x" }]);
  });

  it("reuses an empty line already under the divider", () => {
    const editor = setup([
      { id: "a", type: "paragraph", content: "" },
      { id: "b", type: "paragraph", content: "" },
    ]);
    editor.setTextCursorPosition("a", "start");
    type(editor, "---");
    expect(editor.document.map((block) => block.type)).toEqual(["divider", "paragraph"]);
    expect(caretBlock(editor).id).toBe("b");
  });

  it("adds a line when the divider is the last block", () => {
    const editor = setup([{ id: "a", type: "paragraph", content: "Alpha" }, { id: "b", type: "paragraph", content: "" }]);
    editor.setTextCursorPosition("b", "start");
    type(editor, "---");
    const doc = editor.document;
    expect(doc.map((block) => block.type)).toEqual(["paragraph", "divider", "paragraph"]);
    expect(caretBlock(editor).id).toBe(doc[2].id);
  });

  it("undoes the divider and the new line in one step", () => {
    const editor = setup([{ id: "a", type: "paragraph", content: "" }]);
    editor.setTextCursorPosition("a", "start");
    type(editor, "---");
    editor.undo();
    expect(editor.document[0]).toMatchObject({ id: "a", type: "paragraph", content: [{ type: "text", text: "---" }] });
  });

  it("does not change the \"/\" menu, which already moves the caret on", () => {
    const editor = setup([
      { id: "a", type: "paragraph", content: "/" },
      { id: "c", type: "paragraph", content: "Gamma" },
    ]);
    editor.setTextCursorPosition("a", "end");
    insertOrUpdateBlockForSlashMenu(editor, { type: "divider" });
    expect(editor.document.map((block) => block.type)).toEqual(["divider", "paragraph"]);
    expect(caretBlock(editor).id).toBe("c");
    expect(editor.prosemirrorView!.state.selection).toBeInstanceOf(TextSelection);
  });

  it("leaves a divider selected with the keyboard alone", () => {
    const editor = setup([
      { id: "a", type: "paragraph", content: "Alpha" },
      { id: "d", type: "divider" },
      { id: "c", type: "paragraph", content: "Gamma" },
    ]);
    const view = editor.prosemirrorView!;
    let dividerPos = -1;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "divider") dividerPos = pos;
    });
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, dividerPos)));
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    expect(editor.document).toHaveLength(3);
  });
});
