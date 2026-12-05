import type { PointerEvent as ReactPointerEvent } from "react";

/**
 * Pointer-driven reordering for a row (tabs) or a column (menu items) of
 * elements marked with `data-reorder-id`. Works inside editor node views,
 * where native HTML drag and drop belongs to the editor.
 *
 * The drag starts after the pointer moves a few pixels, so a plain click
 * still selects. Returns true from `consumeClick()` right after a drag so the
 * caller can ignore the click that ends it.
 */
export interface ReorderOptions {
  axis: "x" | "y";
  /** The element that holds the items. */
  container: HTMLElement;
  id: string;
  onDrop: (id: string, targetId: string, after: boolean) => void;
  /** Scroll the container when the pointer nears its edge (lists taller than their menu). */
  autoScroll?: boolean;
}

let justDragged = 0;

export function consumeDragClick(): boolean {
  if (Date.now() - justDragged < 250) {
    justDragged = 0;
    return true;
  }
  return false;
}

export function startReorder(event: ReactPointerEvent<HTMLElement>, options: ReorderOptions) {
  if (event.button !== 0 || event.pointerType === "touch") return;
  const { axis, container, id, onDrop, autoScroll } = options;
  const source = event.currentTarget;
  const startX = event.clientX;
  const startY = event.clientY;
  const scrollOf = () => (axis === "x" ? container.scrollLeft : container.scrollTop);
  const startScroll = scrollOf();
  let last = { x: startX, y: startY };
  let frame = 0;
  let dragging = false;
  let target: { el: HTMLElement; id: string; after: boolean } | null = null;
  const pointerId = event.pointerId;

  const items = () => Array.from(container.querySelectorAll<HTMLElement>("[data-reorder-id]"));
  const clearMarks = () => {
    for (const item of items()) item.classList.remove("is-drop-before", "is-drop-after");
  };

  // Where the dragged item follows the pointer, and which item it would land beside.
  const track = () => {
    const dx = last.x - startX;
    const dy = last.y - startY;
    const scrolled = scrollOf() - startScroll;
    source.style.transform = axis === "x" ? `translateX(${dx + scrolled}px)` : `translateY(${dy + scrolled}px)`;
    let next: typeof target = null;
    let point = axis === "x" ? last.x : last.y;
    if (autoScroll) {
      // Past the list's edge the item at that edge is the target, never one scrolled out of sight.
      const rect = container.getBoundingClientRect();
      point = Math.min(Math.max(point, (axis === "x" ? rect.left : rect.top) + 1), (axis === "x" ? rect.right : rect.bottom) - 1);
    }
    for (const item of items()) {
      if (item === source) continue;
      const rect = item.getBoundingClientRect();
      const start = axis === "x" ? rect.left : rect.top;
      const end = axis === "x" ? rect.right : rect.bottom;
      if (point >= start && point <= end) {
        next = { el: item, id: item.dataset.reorderId ?? "", after: point > (start + end) / 2 };
        break;
      }
    }
    clearMarks();
    target = next;
    if (target) target.el.classList.add(target.after ? "is-drop-after" : "is-drop-before");
  };

  // Near the container's edge the list scrolls, faster the closer the pointer is.
  const scrollStep = () => {
    frame = 0;
    if (!dragging || !autoScroll) return;
    const rect = container.getBoundingClientRect();
    const point = axis === "x" ? last.x : last.y;
    const start = axis === "x" ? rect.left : rect.top;
    const end = axis === "x" ? rect.right : rect.bottom;
    const zone = Math.min(32, (end - start) / 4);
    const speed = point < start + zone ? -Math.ceil((start + zone - point) / 3) : point > end - zone ? Math.ceil((point - (end - zone)) / 3) : 0;
    if (!speed) return;
    const before = scrollOf();
    if (axis === "x") container.scrollLeft += speed;
    else container.scrollTop += speed;
    if (scrollOf() === before) return;
    track();
    frame = requestAnimationFrame(scrollStep);
  };

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      dragging = true;
      source.classList.add("is-dragging");
      container.classList.add("is-reordering");
      document.body.classList.add("db-reordering");
    }
    e.preventDefault();
    last = { x: e.clientX, y: e.clientY };
    track();
    if (autoScroll && !frame) frame = requestAnimationFrame(scrollStep);
  };

  const finish = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", finish, true);
    window.removeEventListener("pointercancel", finish, true);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    source.style.transform = "";
    source.classList.remove("is-dragging");
    container.classList.remove("is-reordering");
    document.body.classList.remove("db-reordering");
    clearMarks();
    if (!dragging) return;
    justDragged = Date.now();
    if (e.type === "pointerup" && target && target.id && target.id !== id) onDrop(id, target.id, target.after);
  };

  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", finish, true);
  window.addEventListener("pointercancel", finish, true);
}
