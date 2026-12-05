import { useEffect, useRef } from "react";
import { hasSelectableRows, rowsInBox, sameRows, type ClientBox } from "./rowSelection";

/**
 * Marquee (rubber-band) row selection inside a database view.
 *
 * A press on the view's own space — a table cell, a gallery card, a list row,
 * the gaps between cards, a board column — and a drag draws a box; every row
 * or card it touches is selected (Shift/⌘/Ctrl adds to the selection). A press
 * without a drag is left alone, so clicks keep opening cells and cards. The
 * page's own marquee (useBlockMarquee) covers boxes started outside.
 */

type Options = {
  /** Called with the rows the box covers (`base` included), as it changes. */
  onSelect: (ids: string[]) => void;
  /** The selection when the press began (kept when adding). */
  getSelected: () => ReadonlySet<string>;
  enabled: boolean;
};

/** What a press can't start a box on: controls, editors and things that drag themselves. */
const NOT_A_START = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "label",
  "[contenteditable='true']",
  "[role='switch']",
  "[draggable='true']",
  ".db-thead",
  ".db-tcalc",
  ".db-col-resize",
  ".db-cell-editor",
  ".db-card-editor-host",
  ".db-selection-bar",
  ".db-custom",
  "iframe",
].join(",");

const DRAG_THRESHOLD = 4;
const EDGE = 48;
const MAX_SPEED = 18;

function scrollParent(element: Element): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The document's own scroller reports scrolls on the window. */
function scrollTarget(scroller: HTMLElement): HTMLElement | Window {
  return scroller === document.scrollingElement || scroller === document.documentElement ? window : scroller;
}

/** Where a press may start a box: inside the view's body, not on a control. */
export function canStartRowMarquee(root: Element, target: Element | null): boolean {
  if (!target || !root.contains(target)) return false;
  if (target.closest(".db") !== root) return false;
  const body = target.closest(".db-body");
  if (!body || !root.contains(body)) return false;
  return !target.closest(NOT_A_START);
}

export function useRowMarquee(root: HTMLElement | null, { onSelect, getSelected, enabled }: Options) {
  const latest = useRef({ onSelect, getSelected, enabled });
  latest.current = { onSelect, getSelected, enabled };

  useEffect(() => {
    if (!root) return;
    let drag: {
      scroller: HTMLElement;
      startX: number;
      startY: number;
      startScroll: number;
      clientX: number;
      clientY: number;
      active: boolean;
      base: ReadonlySet<string>;
      last: string[];
      overlay: HTMLDivElement | null;
      frame: number;
    } | null = null;

    const box = (d: NonNullable<typeof drag>): ClientBox => {
      const startY = d.startY - (d.scroller.scrollTop - d.startScroll);
      return {
        left: Math.min(d.startX, d.clientX),
        right: Math.max(d.startX, d.clientX),
        top: Math.min(startY, d.clientY),
        bottom: Math.max(startY, d.clientY),
      };
    };

    const paint = (d: NonNullable<typeof drag>) => {
      const b = box(d);
      if (!d.overlay) {
        d.overlay = document.createElement("div");
        d.overlay.className = "block-marquee";
        d.overlay.setAttribute("aria-hidden", "true");
        document.body.appendChild(d.overlay);
      }
      Object.assign(d.overlay.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px` });
      const touched = rowsInBox(root, b);
      const ids = [...d.base, ...touched.filter((id) => !d.base.has(id))];
      if (ids.length === d.last.length && sameRows(new Set(d.last), ids)) return;
      d.last = ids;
      latest.current.onSelect(ids);
    };

    const autoscroll = () => {
      const d = drag;
      if (!d?.active) return;
      const { scroller } = d;
      const isPage = scroller === document.scrollingElement || scroller === document.documentElement;
      const rect = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      let speed = 0;
      if (d.clientY < rect.top + EDGE) speed = -Math.min(MAX_SPEED, ((rect.top + EDGE - d.clientY) / EDGE) * MAX_SPEED);
      else if (d.clientY > rect.bottom - EDGE) speed = Math.min(MAX_SPEED, ((d.clientY - (rect.bottom - EDGE)) / EDGE) * MAX_SPEED);
      if (speed) {
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== before) paint(d);
      }
      d.frame = requestAnimationFrame(autoscroll);
    };

    const swallowClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const finish = (commit: boolean) => {
      const d = drag;
      drag = null;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      if (!d) return;
      scrollTarget(d.scroller).removeEventListener("scroll", onScroll);
      cancelAnimationFrame(d.frame);
      d.overlay?.remove();
      if (!d.active) return;
      d.scroller.style.scrollBehavior = "";
      document.body.classList.remove("is-block-marquee");
      if (!commit) latest.current.onSelect([...d.base]);
      // The release ends the box: it isn't a click on the card or cell under it.
      window.addEventListener("click", swallowClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallowClick, true), 0);
    };

    const onMove = (event: MouseEvent) => {
      const d = drag;
      if (!d) return;
      d.clientX = event.clientX;
      d.clientY = event.clientY;
      if (!d.active) {
        if (Math.hypot(d.clientX - d.startX, d.clientY - d.startY) < DRAG_THRESHOLD) return;
        d.active = true;
        d.scroller.style.scrollBehavior = "auto";
        document.body.classList.add("is-block-marquee");
        window.getSelection()?.removeAllRanges();
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && root.contains(focused)) focused.blur();
        d.frame = requestAnimationFrame(autoscroll);
      }
      event.preventDefault();
      paint(d);
    };
    const onUp = () => finish(true);
    const onBlur = () => finish(false);
    const onScroll = () => {
      if (drag?.active) paint(drag);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag) return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    };

    const onDown = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented || !latest.current.enabled || drag) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!canStartRowMarquee(root, target) || !hasSelectableRows(root)) return;
      const scroller = scrollParent(root);
      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      drag = {
        scroller,
        startX: event.clientX,
        startY: event.clientY,
        startScroll: scroller.scrollTop,
        clientX: event.clientX,
        clientY: event.clientY,
        active: false,
        base: additive ? new Set(latest.current.getSelected()) : new Set(),
        last: [...latest.current.getSelected()],
        overlay: null,
        frame: 0,
      };
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("mouseup", onUp, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", onBlur);
      scrollTarget(scroller).addEventListener("scroll", onScroll);
    };

    root.addEventListener("mousedown", onDown);
    return () => {
      root.removeEventListener("mousedown", onDown);
      finish(false);
    };
  }, [root]);
}
