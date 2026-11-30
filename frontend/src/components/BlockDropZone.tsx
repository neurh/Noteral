/**
 * Lets blocks dragged from the Blocks sidebar tab land in a page: while one is
 * over the editor, a line shows where it will go (above or below the nearest
 * top-level block), and dropping inserts it there. Other drags (files, text,
 * the six-dots handle) are left to BlockNote.
 */
import { useEffect, useState, type RefObject } from "react";
import { BLOCK_MENU_MIME, editorBridge } from "../lib/editorBridge";

interface DropTarget {
  blockId: string;
  placement: "before" | "after";
  top: number;
  left: number;
  width: number;
}

function carriesBlock(event: DragEvent): boolean {
  return Boolean(event.dataTransfer && Array.from(event.dataTransfer.types).includes(BLOCK_MENU_MIME));
}

/** The top-level block nearest to `y` and which side of it the pointer is on. */
export function dropTargetAt(root: HTMLElement, y: number): DropTarget | null {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer[data-id]"));
  let best: { block: HTMLElement; rect: DOMRect; distance: number } | null = null;
  for (const block of blocks) {
    const rect = block.getBoundingClientRect();
    if (!rect.height) continue;
    const distance = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    if (!best || distance < best.distance) best = { block, rect, distance };
    if (distance === 0) break;
  }
  if (!best) return null;
  const content = best.block.querySelector<HTMLElement>(".bn-block-content")?.getBoundingClientRect() ?? best.rect;
  const placement = y < best.rect.top + best.rect.height / 2 ? "before" : "after";
  return {
    blockId: best.block.dataset.id ?? "",
    placement,
    top: placement === "before" ? best.rect.top : best.rect.bottom,
    left: content.left,
    width: Math.max(40, best.rect.right - content.left),
  };
}

export function BlockDropZone({ containerRef, pageId }: { containerRef: RefObject<HTMLElement | null>; pageId: string }) {
  const [target, setTarget] = useState<DropTarget | null>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    let frame = 0;
    const clear = () => {
      cancelAnimationFrame(frame);
      setTarget(null);
    };
    // Listen on window in the capture phase and stop the event there, so the
    // editor's own drag handling (side menu, block drag and drop) never sees a
    // palette tile: it expects one of its own blocks and throws otherwise.
    const inside = (event: DragEvent) => event.target instanceof Node && root.contains(event.target);
    const over = (event: DragEvent) => {
      if (!carriesBlock(event)) return;
      if (!inside(event)) {
        clear();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      const y = event.clientY;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTarget(dropTargetAt(root, y)));
    };
    const leave = (event: DragEvent) => {
      if (!carriesBlock(event) || !inside(event)) return;
      event.stopImmediatePropagation();
      const next = event.relatedTarget as Node | null;
      if (!next || !root.contains(next)) clear();
    };
    const drop = (event: DragEvent) => {
      if (!carriesBlock(event) || !inside(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const key = event.dataTransfer?.getData(BLOCK_MENU_MIME) ?? "";
      const at = dropTargetAt(root, event.clientY);
      clear();
      if (key) editorBridge.get(pageId)?.insertMenuBlock?.(key, at ? { blockId: at.blockId, placement: at.placement } : undefined);
    };
    window.addEventListener("dragenter", over, true);
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave, true);
    window.addEventListener("drop", drop, true);
    window.addEventListener("dragend", clear);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("dragenter", over, true);
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave, true);
      window.removeEventListener("drop", drop, true);
      window.removeEventListener("dragend", clear);
    };
  }, [containerRef, pageId]);

  if (!target) return null;
  return <div className="block-drop-line" aria-hidden="true" style={{ top: target.top - 1, left: target.left, width: target.width }} />;
}
