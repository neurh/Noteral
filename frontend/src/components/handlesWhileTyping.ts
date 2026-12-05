import { useEffect } from "react";

/** Set on the handle layer from a keystroke in the editor until the pointer really moves. */
export const TYPING_ATTR = "data-typing";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "OS"]);

/**
 * Keeps the block handles (the six-dot grip, the insert lines, table handles)
 * out of sight while typing, until the pointer moves.
 *
 * BlockNote hides the side menu on each keystroke but shows it again on the
 * next `mousemove`. Browsers send a mousemove with the pointer's unchanged
 * position whenever the page scrolls or the layout under a resting pointer
 * changes, which typing and Backspace do all the time (the caret is kept in
 * view, a line wraps or unwraps), so the grip flashed up beside the block
 * under the mouse and vanished on the next key. A mousemove at the last seen
 * position is not the user moving the mouse, so it does not bring them back.
 */
export function hideHandlesWhileTyping(layer: HTMLElement, editorRoot: HTMLElement): () => void {
  const win = layer.ownerDocument.defaultView ?? window;
  let last: { x: number; y: number } | null = null;
  const show = () => layer.removeAttribute(TYPING_ATTR);
  const onKeyDown = (event: KeyboardEvent) => {
    if (MODIFIER_KEYS.has(event.key)) return;
    const target = event.target instanceof Element ? event.target : null;
    // Keys in the block menu or another control are not typing.
    if (!target?.closest(".ProseMirror")) return;
    layer.setAttribute(TYPING_ATTR, "");
  };
  const onMouseMove = (event: MouseEvent) => {
    const moved = !last || Math.abs(event.clientX - last.x) + Math.abs(event.clientY - last.y) >= 1;
    last = { x: event.clientX, y: event.clientY };
    if (moved) show();
  };
  editorRoot.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("mousemove", onMouseMove, true);
  win.addEventListener("mousedown", show, true);
  return () => {
    editorRoot.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("mousemove", onMouseMove, true);
    win.removeEventListener("mousedown", show, true);
    show();
  };
}

/** React wrapper: the layer is the handle layer, the editor root the BlockNote container around it. */
export function useHideHandlesWhileTyping(layer: HTMLElement | null) {
  useEffect(() => {
    const root = layer?.closest<HTMLElement>(".bn-container") ?? layer?.parentElement;
    if (!layer || !root) return;
    return hideHandlesWhileTyping(layer, root);
  }, [layer]);
}
