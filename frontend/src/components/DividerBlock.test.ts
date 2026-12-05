// @vitest-environment jsdom
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { afterEach, describe, expect, it } from "vitest";
import { editorStyleSpecs } from "../lib/editorStyleSpecs";
import { blocksToReadableMarkdown } from "../lib/markdownDoc";
import { allDividers, dividerBlockSpec, dividerStyleOf } from "./DividerBlock";

const schema = BlockNoteSchema.create({
  blockSpecs: { ...defaultBlockSpecs, divider: dividerBlockSpec() },
  styleSpecs: editorStyleSpecs,
});

const mounted: BlockNoteEditor<any, any, any>[] = [];

// Unmount every editor so ProseMirror's DOM observer timers don't fire after jsdom is torn down.
afterEach(() => {
  for (const editor of mounted.splice(0)) editor.unmount();
});

function make(initialContent: unknown) {
  const editor = BlockNoteEditor.create({ schema, initialContent: initialContent as never });
  editor.mount(document.createElement("div"));
  mounted.push(editor as never);
  return editor;
}

describe("divider colour", () => {
  it("keeps the colour in the document and on the block", () => {
    const editor = make([{ type: "divider", props: { textColor: "red" } }, { type: "paragraph" }]);
    const [divider] = editor.document;
    expect(divider.type).toBe("divider");
    expect(divider.props).toEqual({ textColor: "red", lineStyle: "line" });
    const content = editor.domElement?.querySelector('[data-content-type="divider"]');
    expect(content?.getAttribute("data-text-color")).toBe("red");
    expect(content?.querySelector("hr")).toBeTruthy();
    editor.updateBlock(divider, { props: { textColor: "default" } } as never);
    expect(editor.domElement?.querySelector('[data-content-type="divider"]')?.hasAttribute("data-text-color")).toBe(false);
  });

  it("loads old dividers without props", () => {
    const editor = make([{ type: "divider", props: {} }]);
    expect(editor.document[0].props).toEqual({ textColor: "default", lineStyle: "line" });
  });

  it("exports as a plain rule", () => {
    const editor = make([{ type: "divider", props: { textColor: "blue" } }]);
    expect(editor.blocksToMarkdownLossy(editor.document).trim()).toBe("***");
    expect(editor.blocksToHTMLLossy(editor.document)).toContain("<hr");
    // Closed pages convert with the default schema, which has no colour prop.
    const markdown = blocksToReadableMarkdown([
      { id: "a", type: "paragraph", props: {}, content: [{ type: "text", text: "Above", styles: {} }], children: [] },
      { id: "b", type: "divider", props: { textColor: "blue" }, children: [] },
    ] as never);
    expect(markdown).toBe("Above\n\n***");
  });

  it("has the --- shortcut (see below)", () => {
    expect(dividerBlockSpec().extensions?.length).toBe(1);
  });

  it("tells a divider-only selection apart", () => {
    expect(allDividers([{ type: "divider" }, { type: "divider" }])).toBe(true);
    expect(allDividers([{ type: "divider" }, { type: "paragraph" }])).toBe(false);
    expect(allDividers([])).toBe(false);
  });
});

describe("inline highlight", () => {
  it("wraps bold text inside one highlight run", () => {
    const editor = make([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "one ", styles: { backgroundColor: "yellow" } },
          { type: "text", text: "two", styles: { backgroundColor: "yellow", bold: true } },
          { type: "text", text: " three", styles: { backgroundColor: "yellow" } },
        ],
      },
    ]);
    const runs = editor.domElement?.querySelectorAll('[data-style-type="backgroundColor"]') ?? [];
    expect(runs.length).toBe(1);
    expect(runs[0].textContent).toBe("one two three");
  });
});

describe("divider style", () => {
  it("stores the style and writes it on the block", () => {
    const editor = make([{ type: "divider", id: "d" }, { type: "paragraph" }]);
    const content = () => editor.domElement?.querySelector('[data-content-type="divider"]');
    expect(content()?.hasAttribute("data-line-style")).toBe(false);
    editor.updateBlock("d", { props: { lineStyle: "wave" } } as never);
    expect(editor.document[0].props).toMatchObject({ lineStyle: "wave" });
    expect(content()?.getAttribute("data-line-style")).toBe("wave");
  });

  it("reads unknown styles as the default line", () => {
    expect(dividerStyleOf("dashed")).toBe("dashed");
    expect(dividerStyleOf("zigzag")).toBe("line");
    expect(dividerStyleOf(undefined)).toBe("line");
  });
});

describe("--- shortcut", () => {
  /** Types `-` three times at the caret the way the browser does (through the input rules). */
  function typeDashes(editor: BlockNoteEditor<any, any, any>) {
    const view = editor.prosemirrorView!;
    for (let i = 0; i < 3; i++) {
      const { from, to } = view.state.selection;
      const handled = view.someProp("handleTextInput", (f) => f(view, from, to, "-", () => view.state.tr.insertText("-", from, to)));
      if (!handled) view.dispatch(view.state.tr.insertText("-", from, to));
    }
  }

  it("turns an empty line into a divider", () => {
    const editor = make([{ type: "paragraph", id: "a" }]);
    editor.setTextCursorPosition("a", "start");
    typeDashes(editor);
    expect(editor.document[0].type).toBe("divider");
  });

  it("keeps the text when the line has text after the caret", () => {
    const editor = make([{ type: "paragraph", id: "a", content: "keep me" }]);
    editor.setTextCursorPosition("a", "start");
    typeDashes(editor);
    expect(editor.document[0].type).toBe("paragraph");
    expect((editor.document[0].content as { text: string }[]).map((c) => c.text).join("")).toBe("---keep me");
  });
});
