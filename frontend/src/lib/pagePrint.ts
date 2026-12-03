import { Window } from "@wailsio/runtime";
import { editorBridge } from "./editorBridge";
import { useAppStore } from "../store";
import { pageFromState } from "./pageSelectors";

type Notify = (message: string, kind?: "info" | "success" | "error") => void;

export const PRINT_ROOT_ID = "print-root";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

/** The printed document: the page title, then the page body as the editor exports it. */
export function printDocumentHtml(title: string, body: string): string {
  const heading = title.trim() || "Untitled";
  return `<h1 class="print-title">${escapeHtml(heading)}</h1><div class="print-body">${body}</div>`;
}

let cleanup: (() => void) | null = null;

/** True inside the desktop shell's web view (WebView2, WKWebView, WebKitGTK), as Wails' runtime detects it. */
export function inDesktopShell(): boolean {
  const host = window as unknown as {
    chrome?: { webview?: { postMessage?: unknown } };
    webkit?: { messageHandlers?: { external?: { postMessage?: unknown } } };
  };
  return typeof host.chrome?.webview?.postMessage === "function" || typeof host.webkit?.messageHandlers?.external?.postMessage === "function";
}

/** Removes the hidden print copy, if one is left from an earlier print. */
export function clearPrintRoot(): void {
  cleanup?.();
  cleanup = null;
  document.getElementById(PRINT_ROOT_ID)?.remove();
}

/**
 * Prints one open page, or saves it as a PDF from the system print dialog.
 *
 * The page is copied into a `#print-root` element that is hidden on screen;
 * `styles/print.css` hides everything else when printing, so the sidebars,
 * tabs and other panes never reach the paper, and colours are always light.
 * The body is the editor's export HTML, like "Export HTML": database and
 * custom blocks print whatever their export view gives, which may be empty.
 *
 * Wails' `Window.Print()` is used first because plain `window.print()` does
 * nothing in the macOS webview. On Linux, Wails only queues `window.print()`,
 * so the copy cannot be removed when the call returns: it goes on
 * `afterprint`, or when the next print replaces it. Outside the desktop shell
 * (server mode, Vite dev) `window.print()` is used: there the Wails call
 * answers without printing, because the server build has no native window.
 */
export async function printPage(pageId: string, notify: Notify): Promise<void> {
  const handle = editorBridge.get(pageId);
  if (!handle?.getHTML) {
    notify("Open the page to print it.", "error");
    return;
  }
  const title = pageFromState(useAppStore.getState(), pageId)?.title ?? "";
  clearPrintRoot();
  const root = document.createElement("div");
  root.id = PRINT_ROOT_ID;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = printDocumentHtml(title, handle.getHTML());
  // Exported checkboxes keep their state but must not be clickable copies.
  root.querySelectorAll("input").forEach((input) => input.setAttribute("tabindex", "-1"));
  document.body.appendChild(root);
  const previousTitle = document.title;
  // The PDF's default file name comes from the document title.
  if (title.trim()) document.title = title.trim();
  const onAfterPrint = () => clearPrintRoot();
  window.addEventListener("afterprint", onAfterPrint, { once: true });
  cleanup = () => {
    window.removeEventListener("afterprint", onAfterPrint);
    document.title = previousTitle;
  };
  if (!inDesktopShell()) {
    window.print();
    return;
  }
  try {
    await Window.Print();
  } catch {
    window.print();
  }
}
