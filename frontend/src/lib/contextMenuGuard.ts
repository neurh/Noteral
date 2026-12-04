/**
 * Hides the browser's own right-click menu wherever the app has no menu of its
 * own. Text fields, the editor and selected text keep it (spelling, cut, copy,
 * paste). The page editor opens its own menu and stops here before this runs;
 * Shift+right-click in it skips that menu and lands here, so the browser's
 * menu (spelling suggestions) stays one modifier away. In development builds
 * Shift+right-click anywhere still opens it, for "Inspect".
 */

export function allowsNativeMenu(target: EventTarget | null, selection: string): boolean {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!element) return false;
  if (element.closest("[data-native-contextmenu]")) return true;
  if (element instanceof HTMLTextAreaElement) return !element.disabled;
  if (element instanceof HTMLInputElement) {
    const textual = ["text", "search", "url", "email", "tel", "password", "number", ""].includes(element.type);
    return textual && !element.disabled;
  }
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  // Selected text under the pointer: let people copy it.
  return selection.trim().length > 0;
}

export function startContextMenuGuard(dev = false): () => void {
  const onContextMenu = (event: MouseEvent) => {
    // An app menu already handled it.
    if (event.defaultPrevented) return;
    if (dev && event.shiftKey) return;
    const selection = window.getSelection();
    const selected = selection && !selection.isCollapsed && selection.containsNode(event.target as Node, true) ? selection.toString() : "";
    if (allowsNativeMenu(event.target, selected)) return;
    event.preventDefault();
  };
  window.addEventListener("contextmenu", onContextMenu);
  return () => window.removeEventListener("contextmenu", onContextMenu);
}
