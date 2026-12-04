import { useLayoutEffect, useState } from "react";

/** Nearest ancestor that scrolls vertically (page databases live in .page-scroll). */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/** Height for a view that fills a page database: the rest of the visible pane, never below `min`. */
export function usePaneHeight(ref: React.RefObject<HTMLElement | null>, enabled: boolean, min = 280): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const pane = scrollParent(el);
    if (!pane) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
      const next = Math.max(min, Math.round(pane.clientHeight - top - 36));
      setHeight((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [ref, enabled, min]);
  return height;
}
