/**
 * Undo/redo keys the desktop window took before the page saw them.
 *
 * On Linux the Wails GTK window keeps Ctrl+Z and Ctrl+Shift+Z from WebKit, so
 * the editor's own history (ProseMirror) never got them and undo did nothing
 * in pages. The window now sends `noteral:edit-key` instead (internal/desktop/edit_keys_linux.go)
 * and this replays the key where the focus is, so every handler that owns
 * Ctrl+Z (the page editor, the home layout editor, formula fields, toast
 * Undo) runs as if the key had arrived. A plain text field with no handler
 * gets the browser's own undo.
 */

export const EDIT_KEY_EVENT = "noteral:edit-key";

export type EditKey = "undo" | "redo";

/** How long after a key the page saw itself a native notice of it is a duplicate. */
const SEEN_WINDOW_MS = 600;
/** The window's notice can overtake the page's own keydown: wait this long first. */
export const REPLAY_DELAY_MS = 60;

let lastSeen: { kind: EditKey; at: number } | null = null;
/** Key presses this module made, which are not the person pressing a key. */
const replayed = new WeakSet<Event>();

function keyKind(event: KeyboardEvent): EditKey | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (key !== "z") return null;
  return event.shiftKey ? "redo" : "undo";
}

/**
 * Watches real key presses, so a window that does pass the key through (GTK4,
 * a future Wails) is not undone twice. Returns a cleanup function.
 */
export function watchEditKeys(target: Window = window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (replayed.has(event)) return;
    const kind = keyKind(event);
    if (kind) lastSeen = { kind, at: performance.now() };
  };
  target.addEventListener("keydown", onKeyDown, true);
  return () => target.removeEventListener("keydown", onKeyDown, true);
}

/** True when the page already got this key itself just now. */
export function pageSawKey(kind: EditKey, now = performance.now()): boolean {
  return !!lastSeen && lastSeen.kind === kind && now - lastSeen.at <= SEEN_WINDOW_MS;
}

function isTextField(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
  if (!element) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  if (!(element instanceof HTMLInputElement)) return false;
  return !element.readOnly && !element.disabled && /^(text|search|url|email|tel|password|number|)$/.test(element.type);
}

/**
 * Sends Ctrl+Z (undo) or Ctrl+Shift+Z (redo) to the focused element as a key
 * press. Returns true when a handler took it (or the field undid its text).
 */
export function replayEditKey(kind: EditKey, doc: Document = document): boolean {
  const focused = doc.activeElement;
  const target = focused && focused !== doc.documentElement ? focused : doc.body;
  const event = new KeyboardEvent("keydown", {
    key: kind === "redo" ? "Z" : "z",
    code: "KeyZ",
    // ProseMirror's keymap finds Shift+Mod+z from the key code when key is "Z".
    keyCode: 90,
    ctrlKey: true,
    shiftKey: kind === "redo",
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  replayed.add(event);
  const notHandled = target.dispatchEvent(event);
  if (!notHandled) return true;
  // Nobody owns the key: a plain input still undoes its own typing.
  if (isTextField(target) && typeof doc.execCommand === "function") return doc.execCommand(kind);
  return false;
}

/** Replays a key the window took, unless the page saw it too. */
export function handleNativeEditKey(kind: unknown, doc: Document = document): void {
  if (kind !== "undo" && kind !== "redo") return;
  setTimeout(() => {
    if (pageSawKey(kind)) return;
    replayEditKey(kind, doc);
  }, REPLAY_DELAY_MS);
}
