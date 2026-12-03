import { useAppStore, type Toast } from "../store";

/**
 * Where Ctrl/⌘+Z belongs to something else: text fields, the editor (its own
 * undo history) and the Home layout editor (its own history too).
 */
export const UNDO_KEY_OWNERS = 'input, textarea, select, [contenteditable="true"], [contenteditable=""], .bn-editor, .home-custom.editing';

/** The toast Ctrl/⌘+Z would undo: the newest one, when its button reverses what it reports. */
export function undoableToast(toasts: readonly Toast[]): Toast | undefined {
  const newest = toasts[toasts.length - 1];
  return newest?.action?.undo ? newest : undefined;
}

/** Whether a key press is a plain Ctrl/⌘+Z that no field or editor owns. */
export function isFreeUndoKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "defaultPrevented" | "target">): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented) return false;
  if (event.key.toLowerCase() !== "z") return false;
  const target = event.target;
  if (target instanceof Element && target.closest(UNDO_KEY_OWNERS)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return false;
  // A layout editor anywhere on screen keeps the key, whatever has focus.
  if (typeof document !== "undefined" && document.querySelector(".home-custom.editing")) return false;
  return true;
}

/**
 * Ctrl/⌘+Z outside the editor: runs the newest toast's Undo and closes the
 * toast. True when it did, so the caller stops the key there.
 */
export function undoFromKeyboard(event: KeyboardEvent): boolean {
  if (!isFreeUndoKey(event)) return false;
  const state = useAppStore.getState();
  const toast = undoableToast(state.toasts);
  if (!toast?.action) return false;
  event.preventDefault();
  state.dismissToast(toast.id);
  toast.action.run();
  return true;
}

/** "⌘" on macOS, "Ctrl" elsewhere. */
export function modKeyLabel(platform: string | undefined): string {
  return platform === "darwin" ? "⌘" : "Ctrl";
}
