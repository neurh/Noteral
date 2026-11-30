import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Block } from "@blocknote/core";
import { SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import { useBlockNoteEditor, useExtension, useExtensionState } from "@blocknote/react";
import { Plus } from "lucide-react";

type AnyBlock = Block<any, any, any>;
export type InsertSide = "before" | "after";

/** Which edge of a block a pointer at `y` is nearer to. */
export function insertSideFor(y: number, rect: { top: number; height: number }): InsertSide {
  return y < rect.top + rect.height / 2 ? "before" : "after";
}

/** The DOM of a block, children included. */
function blockElement(root: Element | undefined | null, id: string): HTMLElement | null {
  if (!root) return null;
  return root.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(id)}"]`);
}

/** The block's own row (its content, without nested children). */
function contentElement(outer: HTMLElement): HTMLElement {
  return outer.querySelector<HTMLElement>(":scope > .bn-block > .bn-block-content") ?? outer;
}

/** Where the line goes, in viewport coordinates (it is fixed, outside the side menu). */
type Placement = { side: InsertSide; y: number; left: number; width: number };

/**
 * The "+" beside the six dots of a hovered block. The pointer's half of the
 * block picks the side: upper half adds above, lower half adds below. While the
 * "+" is hovered a line across the page shows where the new block will land.
 * Clicking adds an empty line there and opens the "/" menu on it; Alt+click
 * uses the other side.
 */
export function BlockInsertButton() {
  const editor = useBlockNoteEditor<any, any, any>();
  const suggestionMenu = useExtension(SuggestionMenu);
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => (state?.show ? state.block : undefined) }) as AnyBlock | undefined;
  const pointerY = useRef<number | null>(null);
  const hovering = useRef(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [active, setActive] = useState(false);

  const measure = useCallback(() => {
    if (!block) return setPlacement(null);
    const outer = blockElement(editor.domElement, block.id);
    if (!outer) return setPlacement(null);
    const row = contentElement(outer).getBoundingClientRect();
    const whole = outer.getBoundingClientRect();
    setPlacement((current) => {
      // On the "+" itself the pointer no longer says which half: keep the side.
      const side = hovering.current && current ? current.side : insertSideFor(pointerY.current ?? row.top + row.height, row);
      const next = { side, y: side === "before" ? whole.top : whole.bottom, left: row.left, width: Math.max(40, whole.right - row.left) };
      return current && current.side === next.side && Math.abs(current.y - next.y) < 0.5 && current.left === next.left && current.width === next.width ? current : next;
    });
  }, [block, editor]);

  useLayoutEffect(() => {
    hovering.current = false;
    setActive(false);
    measure();
  }, [measure]);

  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const onMove = (event: PointerEvent) => {
      pointerY.current = event.clientY;
      schedule();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("scroll", schedule, { capture: true });
    };
  }, [measure]);

  const insert = useCallback(
    (flip: boolean) => {
      if (!block || !placement) return;
      const current = editor.getBlock(block.id);
      if (!current) return;
      const side: InsertSide = flip ? (placement.side === "before" ? "after" : "before") : placement.side;
      const empty = Array.isArray(current.content) && current.content.length === 0 && current.type === "paragraph";
      const target = empty ? current : editor.insertBlocks([{ type: "paragraph" }], current, side)[0];
      hovering.current = false;
      setActive(false);
      editor.setTextCursorPosition(target, "start");
      editor.focus();
      suggestionMenu.openSuggestionMenu("/");
    },
    [block, editor, placement, suggestionMenu],
  );

  if (!block) return null;
  const side = placement?.side ?? "after";
  const label = side === "before" ? "Add a block above" : "Add a block below";
  return (
    <>
      {active && placement
        ? createPortal(<span className="block-insert-line" data-side={side} style={{ top: placement.y, left: placement.left, width: placement.width }} aria-hidden="true" />, document.body)
        : null}
      <button
        type="button"
        className="bn-button block-insert-button"
        data-side={side}
        aria-label={label}
        title={`${label} · Alt+click for ${side === "before" ? "below" : "above"}`}
        onPointerEnter={() => {
          hovering.current = true;
          setActive(true);
        }}
        onPointerLeave={() => {
          hovering.current = false;
          setActive(false);
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => insert(event.altKey)}
      >
        <Plus size={15} strokeWidth={2} />
      </button>
    </>
  );
}
