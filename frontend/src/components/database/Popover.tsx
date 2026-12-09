import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type Anchor = HTMLElement | DOMRect | { x: number; y: number } | null;
export type Placement = "bottom-start" | "bottom-end" | "top-start" | "right-start" | "cover";

interface PopoverProps {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  placement?: Placement;
  width?: number;
  className?: string;
  /** Matching the anchor's width (cell editors). */
  matchWidth?: boolean;
  label?: string;
}

// Open popovers, oldest first. A click inside a newer popover (a submenu) must
// not close the older one that opened it.
const stack: HTMLElement[] = [];

/** Can `from` (or an ancestor up to `root`) scroll further in the wheel's direction? */
function canScroll(from: Element | null, root: HTMLElement, deltaY: number): boolean {
  for (let el = from; el; el = el.parentElement) {
    if (el instanceof HTMLElement) {
      const style = getComputedStyle(el);
      const scrollable = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (scrollable) {
        if (deltaY < 0 && el.scrollTop > 0) return true;
        if (deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      }
    }
    if (el === root) break;
  }
  return false;
}

/**
 * While a popover is open the page under it does not scroll (the menu would
 * slide away from its anchor). Wheel input inside a popover scrolls its own
 * lists and never chains to the page.
 */
function onLockedWheel(event: WheelEvent) {
  if (!stack.length || event.ctrlKey) return;
  const target = event.target instanceof Element ? event.target : null;
  const owner = target ? stack.find((item) => item.contains(target)) : undefined;
  if (owner && canScroll(target, owner, event.deltaY)) return;
  event.preventDefault();
}

function lockScroll() {
  if (stack.length === 1) window.addEventListener("wheel", onLockedWheel, { capture: true, passive: false });
}

function unlockScroll() {
  if (!stack.length) window.removeEventListener("wheel", onLockedWheel, { capture: true });
}

function rectOf(anchor: Anchor): DOMRect | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) return anchor.getBoundingClientRect();
  if (anchor instanceof DOMRect) return anchor;
  return new DOMRect(anchor.x, anchor.y, 0, 0);
}

/**
 * A floating panel anchored to an element or point, portalled to the body so
 * table overflow and editor node views never clip it.
 */
export function Popover({ anchor, onClose, children, placement = "bottom-start", width, className = "", matchWidth, label }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", left: 0, top: 0, opacity: 0, pointerEvents: "none" });
  const closeRef = useRef(onClose);
  const placeRef = useRef<(() => void) | null>(null);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    stack.push(node);
    lockScroll();
    return () => {
      const index = stack.indexOf(node);
      if (index >= 0) stack.splice(index, 1);
      unlockScroll();
    };
  }, []);

  useLayoutEffect(() => {
    const node = ref.current;
    const rect = rectOf(anchor);
    if (!node || !rect) return;
    const place = () => {
      const current = rectOf(anchor) ?? rect;
      const box = node.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // A fixed width is known before it is applied: the first measure is the unstyled box.
      const w = width ? Math.max(width, box.width) : box.width;
      const h = box.height;
      let left = current.left;
      let top = current.bottom + 4;
      if (placement === "bottom-end") left = current.right - w;
      if (placement === "right-start") {
        left = current.right + 4;
        top = current.top - 5;
        if (left + w > vw - 8) left = current.left - w - 4;
      }
      if (placement === "cover") {
        left = current.left;
        top = current.top;
      }
      // Above the anchor, falling back to below it when there is no room.
      if (placement === "top-start") top = current.top - h - 4 > 8 ? current.top - h - 4 : current.bottom + 4;
      if (placement !== "right-start" && placement !== "cover" && placement !== "top-start" && top + h > vh - 8 && current.top - h - 4 > 8) top = current.top - h - 4;
      left = Math.max(8, Math.min(left, vw - w - 8));
      top = Math.max(8, Math.min(top, vh - h - 8));
      setStyle({
        position: "fixed",
        left,
        top,
        ...(width ? { width } : {}),
        ...(matchWidth ? { minWidth: Math.max(current.width, width ?? 0) } : {}),
      });
    };
    place();
    placeRef.current = place;
    const observer = new ResizeObserver(place);
    observer.observe(node);
    return () => observer.disconnect();
  }, [anchor, placement, width, matchWidth]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    // A modal opened after this popover (an icon picker) sits above it: the popover steps aside
    // (hidden, not closed) and leaves the modal's clicks and keys alone. Modals already open, like
    // the one this popover may live in, don't count.
    const before = new Set(document.querySelectorAll(".modal-backdrop"));
    const underModal = () => [...document.querySelectorAll(".modal-backdrop")].some((modal) => !before.has(modal) && !modal.contains(node));
    const observer = new MutationObserver(() => node.classList.toggle("is-under-modal", underModal()));
    observer.observe(document.body, { childList: true });
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (underModal()) return;
      const index = stack.indexOf(node);
      if (!target || index < 0) return;
      if (stack.slice(index).some((item) => item.contains(target))) return;
      // A trigger that toggles this popover handles the click itself.
      if (anchor instanceof HTMLElement && anchor.contains(target)) return;
      closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (stack[stack.length - 1] !== node || underModal()) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    const onScroll = (event: Event) => {
      // Scrolling the page under a popover detaches it from its anchor.
      const target = event.target as Node | null;
      if (target && stack.some((item) => item.contains(target))) return;
      // Follow the anchor when something under it scrolls (a cell scrolled
      // into view on click, the page scrolled by the wheel).
      placeRef.current?.();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, placement]);

  return createPortal(
    <div
      ref={ref}
      className={`db-popover ${className}`}
      style={style}
      role="dialog"
      aria-label={label}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Small helper for anchored menus driven by a button. */
export function useAnchor<T extends HTMLElement = HTMLElement>() {
  const [anchor, setAnchor] = useState<T | null>(null);
  return {
    anchor,
    open: (element: T) => setAnchor(element),
    toggle: (element: T) => setAnchor((current) => (current ? null : element)),
    close: () => setAnchor(null),
  };
}
