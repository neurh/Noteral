/**
 * Native page views (desktop app on Linux).
 *
 * WebKitGTK runs a page in an <iframe> on the app's own web process, so a
 * heavy site freezes the whole interface while it loads. There the app
 * shows each browser page in a native view of its own instead
 * (internal/desktop/pageview.go), laid over the place the page frame would
 * take. This module drives those views: it opens and loads them, keeps each
 * one over its placeholder element, and passes messages to and from the
 * page's bridge.
 *
 * A native view draws above the app's interface, so anything of the app
 * that comes over the page (a menu, a dialog) would be hidden under it. When
 * something covers the placeholder, the view is swapped for a picture of
 * itself until the page is clear again.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { Events } from "@wailsio/runtime";
import { getZoom, isNativeWebview } from "../lib/zoom";

const OP_EVENT = "noteral:page-op";
const PAGE_EVENT = "noteral:page";

export type PageViewMessage = Record<string, unknown> & { type?: unknown };
type Op = { op: string; id: string } & Record<string, unknown>;

let support: Promise<boolean> | null = null;
let supported: boolean | null = null;
const listeners = new Map<string, (message: PageViewMessage) => void>();
/** Views whose page has the keyboard focus. */
const focused = new Set<string>();

/** Whether this app shows browser pages in native views. */
export function pageViewsSupported(): Promise<boolean> {
  if (!support) {
    support = (isNativeWebview()
      ? fetch("/__page-views", { cache: "no-store" })
          .then((response) => (response.ok ? response.json() : null))
          .then((data: { native?: unknown } | null) => data?.native === true)
          .catch(() => false)
      : Promise.resolve(false)
    ).then((native) => {
      supported = native;
      if (native) start();
      return native;
    });
  }
  return support;
}

/** The answer of pageViewsSupported once known: null before. */
export function usePageViewsSupported(): boolean | null {
  const [value, setValue] = useState<boolean | null>(supported);
  useEffect(() => {
    if (value !== null) return;
    let live = true;
    void pageViewsSupported().then((native) => live && setValue(native));
    return () => {
      live = false;
    };
  }, [value]);
  return value;
}

function start() {
  // Views a previous load of the app opened are gone with it.
  send({ op: "reset", id: "" });
  Events.On(PAGE_EVENT, (event: { data?: unknown }) => {
    const data = event?.data as { id?: unknown; message?: unknown } | undefined;
    if (!data || typeof data.id !== "string" || !data.message || typeof data.message !== "object") return;
    const message = data.message as PageViewMessage;
    if (message.type === "focus") focused.add(data.id);
    else if (message.type === "blur") focused.delete(data.id);
    listeners.get(data.id)?.(message);
  });
  // The app took the focus back (a click in it, a shortcut that focuses a
  // field): the keyboard goes to the app's view again.
  document.addEventListener(
    "focusin",
    () => {
      if (focused.size) {
        focused.clear();
        send({ op: "app-focus", id: "" });
      }
    },
    true,
  );
}

/**
 * Tells sites in page views the app's theme: "light" or "dark", or anything
 * else to follow the system's, as the app then does too.
 */
export function setPageViewsTheme(theme: string) {
  if (supported) send({ op: "theme", id: "", theme: theme === "dark" || theme === "light" ? theme : "" });
}

// Each emit is its own call into the app and calls may arrive out of order,
// so they go one at a time. Placements waiting in line collapse to the latest.
const queue: Op[] = [];
let sending = false;

function send(op: Op) {
  if (op.op === "place") {
    const waiting = queue.findIndex((item) => item.op === "place" && item.id === op.id);
    if (waiting >= 0) {
      queue[waiting] = op;
      return;
    }
  }
  queue.push(op);
  if (!sending) void pump();
}

async function pump() {
  sending = true;
  while (queue.length) {
    const op = queue.shift()!;
    try {
      await Events.Emit(OP_EVENT, op);
    } catch {
      // The app is going away.
    }
  }
  sending = false;
}

let views = 0;

export interface PageView {
  /** The element the view lies over; render it where the page goes. */
  ref: RefObject<HTMLDivElement | null>;
  /**
   * A picture of the page, shown while something of the app covers it, with
   * its size in CSS pixels (the visible part of the page: no scrollbars).
   */
  snapshot: { url: string; width: number; height: number } | null;
  /** Hands a message to the page's bridge. */
  post: (message: Record<string, unknown>) => void;
  /** Gives the page the keyboard focus. */
  focus: () => void;
}

/**
 * A native page view showing src (an address on the app's origin, or a site
 * loaded directly when direct), over the returned ref's element. Changing
 * loadKey loads src again. Hidden keeps the page but takes it off screen.
 */
export function usePageView(options: { enabled: boolean; src: string; direct: boolean; loadKey: string; hidden: boolean; onMessage: (message: PageViewMessage) => void }): PageView {
  const { enabled, src, direct, loadKey, hidden } = options;
  const ref = useRef<HTMLDivElement | null>(null);
  const [id] = useState(() => `page-${++views}`);
  const [snapshot, setSnapshot] = useState<PageView["snapshot"]>(null);
  const onMessage = useRef(options.onMessage);
  onMessage.current = options.onMessage;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const tracker = useRef<Tracker | null>(null);

  useEffect(() => {
    if (!enabled) return;
    send({ op: "open", id });
    const placement = new Tracker(id, ref, () => hiddenRef.current, setSnapshot);
    tracker.current = placement;
    listeners.set(id, (message) => {
      if (message.type === "snapshot") {
        const zoom = getZoom();
        const url = typeof message.url === "string" ? message.url : "";
        placement.snapshotted(url ? { url, width: Number(message.width) / zoom || 0, height: Number(message.height) / zoom || 0 } : null);
      }
      else onMessage.current(message);
    });
    return () => {
      listeners.delete(id);
      focused.delete(id);
      placement.stop();
      tracker.current = null;
      setSnapshot(null);
      send({ op: "close", id });
    };
  }, [enabled, id]);

  useEffect(() => {
    if (!enabled || !src) return;
    send({ op: "load", id, url: new URL(src, window.location.href).href, direct });
  }, [direct, enabled, id, loadKey, src]);

  useEffect(() => {
    tracker.current?.schedule();
  }, [hidden]);

  return {
    ref,
    snapshot,
    post: (message) => {
      if (enabled) send({ op: "post", id, message });
    },
    focus: () => {
      if (enabled) send({ op: "focus", id });
    },
  };
}

/** Background of the page while it loads, as in the page frame (browser.css). */
const PAGE_BACKGROUND = "#ffffff";

/**
 * Keeps a view over its element: placed where the element is, hidden when
 * the element is off screen, and swapped for a picture of the page while
 * something of the app covers it.
 */
class Tracker {
  private frame = 0;
  private timer: ReturnType<typeof setInterval>;
  private observer: MutationObserver;
  private resize: ResizeObserver;
  private last = "";
  /** The view is on screen (as far as the app has asked). */
  private shown = false;
  /** A picture was asked for, so the view can be hidden under it. */
  private waiting = false;
  private stopped = false;

  constructor(
    private id: string,
    private element: RefObject<HTMLDivElement | null>,
    private hidden: () => boolean,
    private setSnapshot: (snapshot: PageView["snapshot"]) => void,
  ) {
    this.schedule = this.schedule.bind(this);
    this.observer = new MutationObserver(this.schedule);
    this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden", "data-popup"] });
    this.resize = new ResizeObserver(this.schedule);
    window.addEventListener("resize", this.schedule);
    window.addEventListener("scroll", this.schedule, true);
    document.addEventListener("visibilitychange", this.schedule);
    // Movements nothing reports (transitions, a pane sliding).
    this.timer = setInterval(this.schedule, 300);
    this.schedule();
  }

  schedule() {
    if (this.frame || this.stopped) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.check();
    });
  }

  private observed: Element | null = null;

  private check() {
    const element = this.element.current;
    if (element !== this.observed) {
      if (this.observed) this.resize.unobserve(this.observed);
      if (element) this.resize.observe(element);
      this.observed = element;
    }
    const rect = element?.getBoundingClientRect();
    const onScreen = Boolean(element && rect && element.isConnected && !this.hidden() && document.visibilityState !== "hidden" && rect.width >= 1 && rect.height >= 1);
    if (!onScreen || !element || !rect) {
      this.place(rect, false);
      return;
    }
    if (covered(element, rect)) {
      if (this.shown && !this.waiting) {
        // Hide it under a picture of itself, once the picture is there.
        this.waiting = true;
        send({ op: "snapshot", id: this.id });
      }
      return;
    }
    this.waiting = false;
    this.place(rect, true);
  }

  snapshotted(snapshot: PageView["snapshot"]) {
    if (!this.waiting || this.stopped) return;
    this.waiting = false;
    this.setSnapshot(snapshot);
    const element = this.element.current;
    // Still covered? Then off it goes; if not, the next check shows it again.
    if (element && covered(element, element.getBoundingClientRect())) this.place(element.getBoundingClientRect(), false);
    this.schedule();
  }

  private place(rect: DOMRect | undefined, visible: boolean) {
    const zoom = getZoom();
    const box = visible && rect ? [rect.left, rect.top, rect.width, rect.height].map((value) => Math.round(value * 100) / 100) : [0, 0, 0, 0];
    const key = `${visible}:${box.join(",")}:${zoom}`;
    if (key === this.last) return;
    this.last = key;
    send({ op: "place", id: this.id, x: box[0], y: box[1], width: box[2], height: box[3], zoom, visible, background: PAGE_BACKGROUND });
    if (visible && !this.shown) {
      // The view is back over the picture; drop the picture a moment later so
      // nothing flashes in between.
      setTimeout(() => !this.stopped && this.shown && this.setSnapshot(null), 120);
    }
    this.shown = visible;
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    clearInterval(this.timer);
    this.observer.disconnect();
    this.resize.disconnect();
    window.removeEventListener("resize", this.schedule);
    window.removeEventListener("scroll", this.schedule, true);
    document.removeEventListener("visibilitychange", this.schedule);
  }
}

/**
 * Whether anything of the app lies over element: it samples a grid of points
 * across the element and asks what is on top at each. Things that don't take
 * the pointer (tooltips) don't count.
 */
function covered(element: Element, rect: DOMRect): boolean {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(window.innerWidth, rect.right);
  const bottom = Math.min(window.innerHeight, rect.bottom);
  if (right - left < 1 || bottom - top < 1) return false;
  // Menus and dialogs are far bigger than the grid's step.
  const columns = Math.min(16, Math.max(2, Math.ceil((right - left) / 64)));
  const rows = Math.min(12, Math.max(2, Math.ceil((bottom - top) / 64)));
  for (let row = 0; row <= rows; row++) {
    const y = Math.min(bottom - 1, top + 1 + ((bottom - top - 2) * row) / rows);
    for (let column = 0; column <= columns; column++) {
      const x = Math.min(right - 1, left + 1 + ((right - left - 2) * column) / columns);
      const hit = document.elementFromPoint(x, y);
      if (hit && hit !== element && !element.contains(hit)) return true;
    }
  }
  return false;
}
