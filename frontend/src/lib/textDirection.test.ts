// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import { textDirectionExtension } from "./textDirection";

const editors: BlockNoteEditor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.unmount());
  document.body.innerHTML = "";
});

function setup(initialContent: PartialBlock[]) {
  const editor = BlockNoteEditor.create({ initialContent, extensions: [textDirectionExtension] });
  const host = document.createElement("div");
  document.body.append(host);
  editor.mount(host);
  editors.push(editor);
  return { editor, host };
}

const dirOf = (host: HTMLElement, type: string) =>
  Array.from(host.querySelectorAll<HTMLElement>(`.bn-block-content[data-content-type="${type}"]`)).map((el) => el.getAttribute("dir"));

describe("text direction", () => {
  it("lets text blocks take their direction from their own text", () => {
    const { host } = setup([
      { type: "paragraph", content: "مرحبا بالعالم" },
      { type: "heading", content: "English heading" },
      { type: "bulletListItem", content: "عنصر" },
      { type: "checkListItem", content: "مهمة" },
    ]);
    expect(dirOf(host, "paragraph")).toContain("auto");
    expect(dirOf(host, "heading")).toEqual(["auto"]);
    expect(dirOf(host, "bulletListItem")).toEqual(["auto"]);
    expect(dirOf(host, "checkListItem")).toEqual(["auto"]);
  });

  it("keeps code blocks left to right", () => {
    const { host } = setup([{ type: "codeBlock", content: "const x = 1;" }]);
    expect(dirOf(host, "codeBlock")).toEqual([null]);
  });

  it("marks blocks added after the editor opens", () => {
    const { editor, host } = setup([{ type: "paragraph", content: "first" }]);
    editor.insertBlocks([{ type: "quote", content: "اقتباس" }], editor.document[0], "after");
    expect(dirOf(host, "quote")).toEqual(["auto"]);
  });
});
