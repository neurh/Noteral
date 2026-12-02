/**
 * Lets blocks dragged from the Blocks sidebar tab, and pages dragged from the
 * page tree, land in a page: while one is over the editor, a line shows where
 * it will go (above or below the nearest top-level block), and dropping
 * inserts the block, or a paragraph of links to the pages, there. Other drags
 * (files, text, the six-dots handle) are left to BlockNote.
 */
import { useEffect, useState, type RefObject } from "react";
import { BLOCK_MENU_MIME, PAGE_MIME, PAGES_MIME, editorBridge } from "../lib/editorBridge";

interface DropTarget {
  blockId: string;
  placement: "before" | "after";
  top: number;
  left: number;
  width: number;
}

export type DragKind = "block" | "pages";

/** What a drag carries that this zone handles, or null for anything else. */
export function kindOf(transfer: DataTransfer | null | undefined): DragKind | null {
  if (!transfer) return null;
  const types = Array.from(transfer.types);
  if (types.includes(BLOCK_MENU_MIME)) return "block";
  if (types.includes(PAGES_MIME) || types.includes(PAGE_MIME)) return "pages";
  return null;
}

/** The dragged page ids: the whole tree selection when there is one, else the one page. */
export function draggedPageIds(transfer: DataTransfer): string[] {
  try {
    const parsed: unknown = JSON.parse(transfer.getData(PAGES_MIME) || "null");
    if (Array.isArray(parsed)) {
      const ids = parsed.filter((id): id is string => typeof id === "string" && id !== "");
      if (ids.length) return ids;
    }
  } catch {
    // Fall back to the single page.
  }
  const one = transfer.getData(PAGE_MIME);
  return one ? [one] : [];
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

export function BlockDropZone({ containerRef, pageId, readOnly = false }: { containerRef: RefObject<HTMLElement | null>; pageId: string; readOnly?: boolean }) {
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
    // A locked page takes neither: stop the drag here too, or the browser
    // would drop the drag's plain-text link into the page.
    const inside = (event: DragEvent) => event.target instanceof Node && root.contains(event.target);
    const over = (event: DragEvent) => {
      const kind = kindOf(event.dataTransfer);
      if (!kind) return;
      if (!inside(event)) {
        clear();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (readOnly) {
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        clear();
        return;
      }
      if (event.dataTransfer) event.dataTransfer.dropEffect = kind === "pages" ? "link" : "copy";
      const y = event.clientY;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTarget(dropTargetAt(root, y)));
    };
    const leave = (event: DragEvent) => {
      if (!kindOf(event.dataTransfer) || !inside(event)) return;
      event.stopImmediatePropagation();
      const next = event.relatedTarget as Node | null;
      if (!next || !root.contains(next)) clear();
    };
    const drop = (event: DragEvent) => {
      const kind = kindOf(event.dataTransfer);
      if (!kind || !inside(event) || !event.dataTransfer) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clear();
      if (readOnly) return;
      const at = dropTargetAt(root, event.clientY);
      const target = at ? { blockId: at.blockId, placement: at.placement } : undefined;
      const handle = editorBridge.get(pageId);
      if (kind === "block") {
        const key = event.dataTransfer.getData(BLOCK_MENU_MIME);
        if (key) handle?.insertMenuBlock?.(key, target);
        return;
      }
      const ids = draggedPageIds(event.dataTransfer);
      if (ids.length) handle?.insertPageLinks?.(ids, target);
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
  }, [containerRef, pageId, readOnly]);

  if (!target) return null;
  return <div className="block-drop-line" aria-hidden="true" style={{ top: target.top - 1, left: target.left, width: target.width }} />;
}
