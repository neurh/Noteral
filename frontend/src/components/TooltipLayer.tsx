import { arrow, autoUpdate, computePosition, flip, offset, shift, type Placement } from "@floating-ui/react";
import { useEffect, useRef } from "react";
import { parseTooltip } from "../lib/tooltipText";
import "../styles/tooltip.css";

// One tooltip for the whole app. Every element that has a `title` gets the
// app's tooltip instead of the browser's plain one: on hover (after a short
// delay, then instantly while moving along a toolbar) and on keyboard focus.
// The title moves to a data attribute while the tooltip is up, so the native
// one never shows on top, and comes back when it hides.
//
// Elements opt out with `data-tip="off"`, pick a side with
// `data-tip-side="right|left|top|bottom"`, and can set the text with
// `data-tip="…"` instead of a title.

const OPEN_DELAY = 480;
/** After a tooltip hides, the next one opens at once for this long. */
const WARM_WINDOW = 450;
const STASH = "data-tip-title";
const ARIA_MARK = "data-tip-aria";

function tipTarget(node: EventTarget | null): HTMLElement | SVGElement | null {
  let el = node instanceof Element ? node : null;
  while (el && el !== document.body) {
    if (el.getAttribute("data-tip") === "off") return null;
    if ((el.hasAttribute("title") && el.getAttribute("title")) || el.hasAttribute(STASH) || (el.getAttribute("data-tip") ?? "") !== "") {
      // An SVG <title> child is not an attribute, and iframes keep their own.
      if (el.tagName === "IFRAME") return null;
      return el as HTMLElement | SVGElement;
    }
    el = el.parentElement;
  }
  return null;
}

function tipText(el: Element): string {
  return el.getAttribute(STASH) ?? el.getAttribute("data-tip") ?? el.getAttribute("title") ?? "";
}

/** Moves the title aside so the browser's own tooltip stays hidden. */
function stash(el: Element) {
  const title = el.getAttribute("title");
  if (!title) return;
  el.setAttribute(STASH, title);
  el.removeAttribute("title");
  // Icon buttons named only by their title keep that name meanwhile.
  if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && !(el.textContent ?? "").trim()) {
    el.setAttribute("aria-label", title);
    el.setAttribute(ARIA_MARK, "");
  }
}

function unstash(el: Element) {
  const title = el.getAttribute(STASH);
  if (title === null) return;
  el.removeAttribute(STASH);
  // React may have set a new title meanwhile; that one wins.
  if (!el.hasAttribute("title")) el.setAttribute("title", title);
  if (el.hasAttribute(ARIA_MARK)) {
    el.removeAttribute(ARIA_MARK);
    if (el.getAttribute("aria-label") === title) el.removeAttribute("aria-label");
  }
}

function preferredSide(el: Element): Placement {
  const side = el.closest("[data-tip-side]")?.getAttribute("data-tip-side");
  if (side === "right" || side === "left" || side === "top" || side === "bottom") return side;
  if (el.closest(".rail")) return "right";
  const rect = el.getBoundingClientRect();
  // Chrome near the top of the window reads best with the tip below it.
  return rect.top < 140 ? "bottom" : "top";
}

function render(box: HTMLElement, text: string) {
  const parts = parseTooltip(text);
  box.replaceChildren();
  const head = document.createElement("div");
  head.className = "app-tip-head";
  const label = document.createElement("span");
  label.className = "app-tip-label";
  label.textContent = parts.label;
  head.append(label);
  if (parts.keys.length) {
    const keys = document.createElement("span");
    keys.className = "app-tip-keys";
    parts.keys.forEach((combo, index) => {
      if (index) {
        const or = document.createElement("span");
        or.className = "app-tip-or";
        or.textContent = "or";
        keys.append(or);
      }
      for (const key of combo) {
        const kbd = document.createElement("kbd");
        kbd.textContent = key;
        keys.append(kbd);
      }
    });
    head.append(keys);
  }
  box.append(head);
  for (const line of parts.details) {
    const detail = document.createElement("div");
    detail.className = "app-tip-detail";
    detail.textContent = line;
    box.append(detail);
  }
  const tail = document.createElement("div");
  tail.className = "app-tip-arrow";
  box.append(tail);
  return tail;
}

export function TooltipLayer() {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let current: Element | null = null;
    let openTimer = 0;
    let closedAt = 0;
    let stopUpdate: (() => void) | null = null;
    let pointerDown = false;

    // When the hovered element goes away (a menu closes, a row is removed),
    // its tooltip goes too.
    const observer = new MutationObserver(() => {
      if (current && !current.isConnected) hide();
      else if (current && current.hasAttribute("title")) {
        // React re-rendered a new title: show that one.
        const title = current.getAttribute("title") ?? "";
        current.setAttribute(STASH, title);
        current.removeAttribute("title");
        if (box.dataset.open === "true") show(current);
      }
    });

    const hide = () => {
      window.clearTimeout(openTimer);
      openTimer = 0;
      if (current) {
        unstash(current);
        if (box.dataset.open === "true") closedAt = performance.now();
      }
      current = null;
      observer.disconnect();
      stopUpdate?.();
      stopUpdate = null;
      box.dataset.open = "false";
      box.removeAttribute("data-side");
    };

    const show = (el: Element) => {
      const text = tipText(el);
      if (!text.trim() || !el.isConnected) return hide();
      const tail = render(box, text);
      const placement = preferredSide(el);
      stopUpdate?.();
      stopUpdate = autoUpdate(el, box, () => {
        void computePosition(el, box, {
          placement,
          strategy: "fixed",
          middleware: [offset(7), flip({ padding: 8 }), shift({ padding: 8 }), arrow({ element: tail, padding: 8 })],
        }).then(({ x, y, placement: final, middlewareData }) => {
          if (current !== el) return;
          box.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
          const side = final.split("-")[0];
          box.dataset.side = side;
          const a = middlewareData.arrow;
          tail.style.left = a?.x != null ? `${a.x}px` : "";
          tail.style.top = a?.y != null ? `${a.y}px` : "";
          box.dataset.open = "true";
        });
      }, { ancestorScroll: true, elementResize: true, layoutShift: false, animationFrame: false });
    };

    const arm = (el: Element, immediate: boolean) => {
      if (current === el) return;
      if (current) hide();
      current = el;
      stash(el);
      // Only watched while a tooltip is up: typing elsewhere costs nothing.
      observer.observe(document.body, { childList: true, subtree: true });
      observer.observe(el, { attributes: true, attributeFilter: ["title"] });
      window.clearTimeout(openTimer);
      const warm = performance.now() - closedAt < WARM_WINDOW;
      if (immediate || warm) show(el);
      else openTimer = window.setTimeout(() => current === el && show(el), OPEN_DELAY);
    };

    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch" || pointerDown) return;
      const el = tipTarget(event.target);
      if (!el) {
        if (current) hide();
        return;
      }
      arm(el, false);
    };
    const onOut = (event: PointerEvent) => {
      if (!current) return;
      const next = event.relatedTarget;
      if (next instanceof Node && current.contains(next)) return;
      // Moving onto another tipped element is handled by its pointerover.
      if (!tipTarget(next)) hide();
    };
    const onFocus = (event: FocusEvent) => {
      const el = event.target instanceof Element ? event.target : null;
      if (!el || !el.matches(":focus-visible")) return;
      const tipped = tipTarget(el);
      if (tipped === el) arm(el, false);
    };
    const onBlur = (event: FocusEvent) => {
      if (current && event.target === current) hide();
    };
    const onDown = () => {
      pointerDown = true;
      hide();
      closedAt = 0;
    };
    const onUp = () => {
      pointerDown = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (current && event.key !== "Shift" && event.key !== "Tab") hide();
    };
    const onLeaveWindow = (event: PointerEvent) => {
      if (!event.relatedTarget) hide();
    };


    document.addEventListener("pointerover", onOver, { passive: true });
    document.addEventListener("pointerout", onOut, { passive: true });
    document.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    document.addEventListener("pointerup", onUp, { capture: true, passive: true });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("wheel", hide, { passive: true, capture: true });
    document.documentElement.addEventListener("pointerleave", onLeaveWindow);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      observer.disconnect();
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("wheel", hide, true);
      document.documentElement.removeEventListener("pointerleave", onLeaveWindow);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return <div ref={boxRef} className="app-tip" role="tooltip" aria-hidden="true" data-open="false" />;
}
