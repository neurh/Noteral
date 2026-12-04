import { useCallback } from "react";
import type { Block } from "@blocknote/core";
import { SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import { useBlockNoteEditor, useExtension, useExtensionState } from "@blocknote/react";
import { Plus } from "lucide-react";

type AnyBlock = Block<any, any, any>;
export type InsertSide = "before" | "after";

/**
 * Where the insert lines and their guide go, in px from the side menu's
 * floating element. The side menu's positioning middleware writes these as
 * CSS variables on that element (see `insertLineGeometry` in BlockHandleMenu),
 * so the lines follow the block through every reposition without a render.
 */
export type InsertGeometry = { top: number; bottom: number; blockLeft: number; blockWidth: number };

export function writeInsertGeometry(element: HTMLElement, geometry: InsertGeometry) {
  const style = element.style;
  style.setProperty("--insert-top", `${Math.round(geometry.top * 2) / 2}px`);
  style.setProperty("--insert-bottom", `${Math.round(geometry.bottom * 2) / 2}px`);
  style.setProperty("--insert-block-left", `${Math.round(geometry.blockLeft)}px`);
  style.setProperty("--insert-block-width", `${Math.round(geometry.blockWidth)}px`);
}

/**
 * The block an insert line adds: the hovered block itself when it is already
 * an empty paragraph (no point stacking empty lines), else a new paragraph on
 * the line's side.
 */
export function insertTarget(editor: { insertBlocks: (blocks: any[], ref: AnyBlock, side: InsertSide) => AnyBlock[] }, block: AnyBlock, side: InsertSide): AnyBlock {
  const empty = block.type === "paragraph" && Array.isArray(block.content) && block.content.length === 0;
  return empty ? block : editor.insertBlocks([{ type: "paragraph" }], block, side)[0];
}

/**
 * Two short lines on the hovered block's top and bottom edges, in the gutter
 * under the handle. Hovering one turns it into a "+" and draws a guide across
 * the block where the new block will land; clicking adds an empty line there
 * and opens the "/" menu on it. They live inside the side menu, so moving the
 * pointer from the block to the handle to a line never changes the block.
 */
export function BlockInsertLines() {
  const editor = useBlockNoteEditor<any, any, any>();
  const suggestionMenu = useExtension(SuggestionMenu);
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => (state?.show ? state.block : undefined) }) as AnyBlock | undefined;

  const insert = useCallback(
    (side: InsertSide) => {
      if (!block) return;
      const current = editor.getBlock(block.id);
      if (!current) return;
      const target = insertTarget(editor, current, side);
      editor.setTextCursorPosition(target, "start");
      editor.focus();
      suggestionMenu.openSuggestionMenu("/");
    },
    [block, editor, suggestionMenu],
  );

  if (!block) return null;
  return (
    <>
      <InsertLine side="before" onInsert={insert} />
      <InsertLine side="after" onInsert={insert} />
    </>
  );
}

function InsertLine({ side, onInsert }: { side: InsertSide; onInsert: (side: InsertSide) => void }) {
  const label = side === "before" ? "Add a block above" : "Add a block below";
  return (
    <button
      type="button"
      className="block-insert"
      data-side={side}
      aria-label={label}
      title={label}
      data-tip-side="left"
      // Keep the editor's selection: the click decides where the caret goes.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onInsert(side)}
    >
      <span className="block-insert-guide" aria-hidden="true" />
      <span className="block-insert-mark" aria-hidden="true">
        <Plus size={11} strokeWidth={2.4} />
      </span>
    </button>
  );
}
