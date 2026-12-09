// Which keys a focused terminal keeps and which go to the app.
//
// A shell needs the plain Ctrl keys (Ctrl+C interrupts, Ctrl+W deletes a word,
// Ctrl+R searches history, Ctrl+L clears…), so those always reach it, even
// when the app or a plugin binds the same key elsewhere. The app keeps
// Ctrl+Shift combinations (palette, reopen tab, browser, today…), tab
// switching and its own terminal keys, the way VS Code and GNOME Terminal
// split them. On macOS the shell gets Ctrl and the app gets ⌘, so nothing
// collides.

export type TerminalKeyAction =
  /** Let the terminal send it to the shell. */
  | "shell"
  /** Not for the terminal: let it bubble to the app's shortcuts. */
  | "app"
  | "copy"
  | "paste"
  | "find"
  | "select-all"
  | "clear";

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export type TerminalPlatform = "mac" | "windows" | "linux";

export function detectPlatform(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): TerminalPlatform {
  if (/Mac|iPhone|iPad/.test(userAgent)) return "mac";
  if (/Windows/.test(userAgent)) return "windows";
  return "linux";
}

/**
 * What a key press in a focused terminal does. `hasSelection` turns Ctrl+C
 * into copy when text is selected (and only then), as in Windows Terminal.
 */
export function terminalKeyAction(event: KeyLike, platform: TerminalPlatform, hasSelection: boolean): TerminalKeyAction {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const backquote = event.code === "Backquote" || key === "`" || key === "~";

  if (platform === "mac") {
    if (!event.metaKey) return "shell";
    if (event.ctrlKey || event.altKey) return "app";
    if (key === "c" && !event.shiftKey) return hasSelection ? "copy" : "app";
    if (key === "v" && !event.shiftKey) return "paste";
    if (key === "f" && !event.shiftKey) return "find";
    if (key === "a" && !event.shiftKey) return "select-all";
    if (key === "k" && !event.shiftKey) return "clear";
    return "app";
  }

  if (event.metaKey) return "app";
  if (key === "Insert" && event.shiftKey && !event.ctrlKey && !event.altKey) return "paste";
  if (key === "Insert" && event.ctrlKey && !event.shiftKey && !event.altKey) return hasSelection ? "copy" : "shell";
  if (!event.ctrlKey || event.altKey) return "shell";
  if (backquote) return "app";
  if (key === "Tab" || key === "PageUp" || key === "PageDown") return "app";
  if (event.shiftKey) {
    if (key === "c") return "copy";
    if (key === "v") return "paste";
    if (key === "f") return "find";
    if (key === "a") return "select-all";
    // Ctrl+Shift+letter, digit or punctuation belongs to the app.
    if (key.length === 1) return "app";
    return "shell";
  }
  if (key === "c" && hasSelection) return "copy";
  if (key === "v" && platform === "windows") return "paste";
  // Ctrl+, (settings) and the zoom keys stay with the app; they mean nothing
  // to a shell.
  if (key === "," || key === "=" || key === "+" || key === "-" || key === "0") return "app";
  return "shell";
}

/**
 * True when a focused terminal takes this key for the shell, so the app's
 * and plugins' key bindings must leave it alone.
 */
export function terminalOwnsKey(event: KeyboardEvent, platform: TerminalPlatform = detectPlatform()): boolean {
  const target = event.target as Element | null;
  if (!target?.closest?.("[data-terminal]")) return false;
  return terminalKeyAction(event, platform, false) !== "app";
}
