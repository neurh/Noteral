/**
 * Shows focus rings only while the keyboard is moving focus.
 *
 * Browsers decide on their own when focus "looks keyboard-driven": after
 * switching to another window and back, or after a click on some controls,
 * Chromium and WebKit mark the focused button as :focus-visible and draw a ring
 * the user never asked for. Instead, the stylesheet hides every ring unless
 * <html data-focus-ring> is set, which happens only when Tab (or F6) moves
 * focus, and is cleared by the next pointer press or when the window loses focus.
 */
export function installFocusRing(root: HTMLElement = document.documentElement): () => void {
  const show = () => {
    if (!root.hasAttribute("data-focus-ring")) root.setAttribute("data-focus-ring", "");
  };
  const hide = () => {
    if (root.hasAttribute("data-focus-ring")) root.removeAttribute("data-focus-ring");
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Tab" && event.key !== "F6") return;
    // Tab indents in the page editor and in canvas cards: that is writing, not moving focus.
    const target = event.target as HTMLElement | null;
    if (event.key === "Tab" && (target?.isContentEditable || target?.tagName === "TEXTAREA")) return;
    show();
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", hide, true);
  window.addEventListener("blur", hide);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", hide, true);
    window.removeEventListener("blur", hide);
  };
}
