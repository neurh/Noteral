import { useLayoutEffect, useRef, useState, type RefObject } from "react";

const OPEN_MS = 210;
const CLOSE_MS = 180;
// Fast start, long gentle settle: the panel arrives quickly and eases in.
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Slides a sidebar open and closed instead of popping it in and out.
 *
 * The aside's width animates between 0 and its width, while its content keeps
 * that full width (pinned to the edge that moves) and is only clipped, so
 * nothing inside re-wraps or squishes mid-animation. Where the panel floats as a drawer
 * (position: fixed on narrow windows) it slides in with a transform instead.
 * There is no animation on first mount, during a drag resize, under
 * prefers-reduced-motion, or where the panel is hidden.
 *
 * Returns whether the sidebar should be rendered: it stays mounted until its
 * closing animation has finished.
 */
export function useSidebarMotion(open: boolean, ref: RefObject<HTMLElement | null>, side: "left" | "right"): boolean {
  const [rendered, setRendered] = useState(open);
  if (open && !rendered) setRendered(true);
  const mounted = useRef(false);
  const running = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const el = ref.current;
    // Mid-flight size, so a toggle reversed halfway carries on from where it is.
    const margin = side === "right" ? "marginLeft" : "marginRight";
    const midway = el && running.current.length ? { width: el.getBoundingClientRect().width, margin: getComputedStyle(el)[margin] } : null;
    for (const animation of running.current) animation.cancel();
    running.current = [];
    const finish = () => {
      if (el) {
        el.classList.remove("is-sliding");
        el.inert = false;
      }
      if (!open) setRendered(false);
    };
    if (!el || typeof el.animate !== "function" || reducedMotion() || document.body.classList.contains("resizing")) {
      finish();
      return;
    }
    const style = getComputedStyle(el);
    if (style.display === "none") {
      finish();
      return;
    }
    const options: KeyframeAnimationOptions = { duration: open ? OPEN_MS : CLOSE_MS, easing: EASE, fill: open ? "none" : "forwards" };
    let shut: Keyframe;
    const shown: Keyframe = { opacity: 1 };
    if (style.position === "fixed") {
      // A floating drawer slides over the page rather than pushing it.
      shut = { opacity: 0.4, transform: `translateX(${side === "left" ? "-" : ""}calc(100% + 12px))` };
      shown.transform = "none";
    } else {
      // Collapse to nothing, borders and the gap beside the panel included, so
      // the page does not jump when the panel finally unmounts.
      const borders = el.offsetWidth - el.clientWidth;
      const gap = side === "right" && el.parentElement ? parseFloat(getComputedStyle(el.parentElement).columnGap) || 0 : 0;
      el.style.setProperty("--sidebar-slide-w", `${el.clientWidth}px`);
      shut = { opacity: 0, width: "0px", [margin]: `${-(borders + gap)}px` };
      shown.width = `${el.offsetWidth}px`;
      shown[margin] = "0px";
    }
    el.classList.add("is-sliding");
    el.inert = !open;
    // Fade only over the first (or last) stretch, so the panel reads solid while it moves.
    const from: Keyframe = midway && style.position !== "fixed" ? { opacity: 1, width: `${midway.width}px`, [margin]: midway.margin } : open ? shut : shown;
    const to = open ? shown : shut;
    const frames: Keyframe[] = open ? [from, { opacity: 1, offset: 0.45 }, to] : [from, { opacity: 1, offset: 0.55 }, to];
    const animation = el.animate(frames, options);
    running.current = [animation];
    void animation.finished.then(
      () => {
        if (running.current[0] !== animation) return;
        running.current = [];
        finish();
        if (!open) animation.cancel();
      },
      () => undefined,
    );
    // ref is a stable object and side never changes for a given sidebar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return rendered || open;
}
