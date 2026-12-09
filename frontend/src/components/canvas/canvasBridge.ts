/**
 * Open canvases register here so code outside the editor (plugin SDK calls,
 * the assistant) can read and change them through the same history the user's
 * own edits go through: every change is one undo step and saves like a drag.
 */
import type { CanvasDoc, CanvasNode } from "./canvasModel";

/** dataTransfer type for an item dragged from the canvas Blocks tab; the value is the item key (see canvasPalette). */
export const CANVAS_PALETTE_MIME = "application/x-noteral-canvas-item";

export type CanvasCommand = "style" | "present" | "toggle-ui" | "template" | "copy-markdown" | "export" | "import" | "fit";

export interface CanvasHost {
  pageId: string;
  /** The current document, including unsaved edits. */
  read: () => CanvasDoc;
  /** Replaces the document with `change(doc)` as one undoable step. */
  apply: (change: (doc: CanvasDoc) => CanvasDoc) => void;
  /** The ids of the selected cards. */
  selection: () => string[];
  /** Selects these cards and moves the view to them. */
  reveal: (ids: string[]) => void;
  /** Where a new card of this size fits near the middle of the view, in world units. */
  freeSpot: (width: number, height: number) => { x: number; y: number };
  /** Runs one of the canvas's own commands (the page actions menu uses these). `anchor` places a panel it opens. */
  command?: (name: CanvasCommand, anchor?: { x: number; y: number }) => void;
  /** Whether the toolbars are hidden (Ctrl+.). */
  uiHidden?: () => boolean;
  /** Builds a card with the editor's defaults (id, size, position). */
  makeNode: (type: CanvasNode["type"], at: { x: number; y: number }, extra?: Partial<CanvasNode>) => CanvasNode;
  /** Adds an item from the Blocks tab (a canvas palette key) near the middle of the view. */
  insertItem?: (key: string) => void;
  /** Drops a template (built-in or saved) at `at` (its centre, world units) or in free space near the middle. The new card ids, or null when there is no such template. */
  insertTemplate?: (id: string, at?: { x: number; y: number }) => Promise<string[] | null>;
}

const hosts = new Map<string, CanvasHost>();
/** Most recently focused canvas first. */
const order: string[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function registerCanvasHost(host: CanvasHost): () => void {
  hosts.set(host.pageId, host);
  touchCanvasHost(host.pageId);
  return () => {
    if (hosts.get(host.pageId) !== host) return;
    hosts.delete(host.pageId);
    const at = order.indexOf(host.pageId);
    if (at >= 0) order.splice(at, 1);
    notify();
  };
}

/** Marks a canvas as the one most recently used. */
export function touchCanvasHost(pageId: string) {
  const at = order.indexOf(pageId);
  if (at === 0) return;
  if (at > 0) order.splice(at, 1);
  order.unshift(pageId);
  notify();
}

/** The open canvas for a page, or the most recently used one when no page is given. */
export function canvasHost(pageId?: string): CanvasHost | null {
  if (pageId) return hosts.get(pageId) ?? null;
  for (const id of order) {
    const host = hosts.get(id);
    if (host) return host;
  }
  return null;
}

/** Waits for a canvas to open (after asking the app to open it), up to `ms`. */
export function waitForCanvasHost(pageId: string, ms = 4000): Promise<CanvasHost | null> {
  const ready = hosts.get(pageId);
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      listeners.delete(check);
      resolve(hosts.get(pageId) ?? null);
    }, ms);
    function check() {
      const host = hosts.get(pageId);
      if (!host) return;
      clearTimeout(timer);
      listeners.delete(check);
      resolve(host);
    }
    listeners.add(check);
  });
}
