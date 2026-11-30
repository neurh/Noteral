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

/** Viewport coordinates: the button and line are fixed, outside the side menu, so they never lag behind it. */
type Placement = { side: InsertSide; y: number; left: number; width: number; buttonLeft: number };

/** The visible part of the page's scroll area, so the fixed "+" never floats over the tab bar. */
function visibleBounds(element: HTMLElement): { top: number; bottom: number } {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

/** How far left of the block the "+" sits (left of the six dots). */
const BUTTON_OFFSET = 46;

/**
 * The "+" beside a hovered block. It sits on the block's top or bottom edge,
 * whichever the pointer is nearer, and while hovered draws a line across the
 * page where the new block will land. Clicking adds an empty line there and
 * opens the "/" menu on it.
 */
export function BlockInsertButton() {
  const editor = useBlockNoteEditor<any, any, any>();
  const suggestionMenu = useExtension(SuggestionMenu);
  // The "+" lives outside the side menu (in a portal), so hold the menu on its
  // block while the pointer is on the button.
  const sideMenu = useExtension(SideMenuExtension);
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => (state?.show ? state.block : undefined) }) as AnyBlock | undefined;
  const pointerY = useRef<number | null>(null);
  const hovering = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  // Set when the hovered block changes, so the side is worked out afresh once.
  const fresh = useRef(true);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [active, setActive] = useState(false);

  const measure = useCallback(() => {
    if (!block) return;
    const outer = blockElement(editor.domElement, block.id);
    if (!outer) return setPlacement(null);
    const row = contentElement(outer).getBoundingClientRect();
    const whole = outer.getBoundingClientRect();
    const y = pointerY.current ?? row.top + row.height;
    const bounds = visibleBounds(outer);
    setPlacement((current) => {
      // Keep the side under the pointer while it's on the button itself.
      const side = hovering.current && current && !fresh.current ? current.side : insertSideFor(y, row);
      fresh.current = false;
      const edge = side === "before" ? whole.top : whole.bottom;
      if (edge < bounds.top + 4 || edge > bounds.bottom - 4) return null;
      const left = row.left;
      const next = { side, y: edge, left, width: Math.max(40, whole.right - left), buttonLeft: left - BUTTON_OFFSET };
      return current && current.side === next.side && Math.abs(current.y - next.y) < 0.5 && current.left === next.left && current.width === next.width && current.buttonLeft === next.buttonLeft
        ? current
        : next;
    });
  }, [block, editor]);

  useLayoutEffect(() => {
    // The pointer can sit on the "+" while the hovered block changes under it
    // (it rides the edge between two blocks): keep the line showing then.
    const over = Boolean(button.current?.matches(":hover"));
    hovering.current = over;
    setActive(over);
    fresh.current = true;
    measure();
  }, [measure]);

  useEffect(() => () => {
    if (hovering.current) sideMenu.unfreezeMenu();
  }, [sideMenu]);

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

  const insert = useCallback(() => {
    if (!block || !placement) return;
    const current = editor.getBlock(block.id);
    if (!current) return;
    const empty = Array.isArray(current.content) && current.content.length === 0 && current.type === "paragraph";
    const target = empty
      ? current
      : editor.insertBlocks([{ type: "paragraph" }], current, placement.side)[0];
    hovering.current = false;
    setActive(false);
    sideMenu.unfreezeMenu();
    editor.setTextCursorPosition(target, "start");
    editor.focus();
    suggestionMenu.openSuggestionMenu("/");
  }, [block, editor, placement, sideMenu, suggestionMenu]);

  if (!block || !placement) return null;
  return createPortal(
    <span className="block-insert-anchor">
      {(
        <>
          {active ? (
            <span
              className="block-insert-line"
              style={{ top: placement.y, left: placement.left, width: placement.width }}
              aria-hidden="true"
            />
          ) : null}
          <button
            ref={button}
            type="button"
            className="block-insert-button"
            data-side={placement.side}
            style={{ top: placement.y, left: placement.buttonLeft }}
            aria-label={placement.side === "before" ? "Add a block above" : "Add a block below"}
            title={placement.side === "before" ? "Add a block above" : "Add a block below"}
            onPointerEnter={() => {
              hovering.current = true;
              setActive(true);
              sideMenu.freezeMenu();
            }}
            onPointerLeave={() => {
              hovering.current = false;
              setActive(false);
              sideMenu.unfreezeMenu();
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={insert}
          >
            <Plus size={13} strokeWidth={2.25} />
          </button>
        </>
      )}
    </span>,
    document.body,
  );
}
