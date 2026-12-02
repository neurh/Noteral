// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const print = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("@wailsio/runtime", () => ({ Window: { Print: print } }));

import { editorBridge, type EditorHandle } from "./editorBridge";
import { clearPrintRoot, PRINT_ROOT_ID, printDocumentHtml, printPage } from "./pagePrint";
import { useAppStore } from "../store";

describe("printDocumentHtml", () => {
  it("escapes the title and wraps the body", () => {
    expect(printDocumentHtml(`<b>"Q&A"</b> it's`, "<p>Hi</p>")).toBe(
      `<h1 class="print-title">&lt;b&gt;&quot;Q&amp;A&quot;&lt;/b&gt; it&#39;s</h1><div class="print-body"><p>Hi</p></div>`,
    );
  });

  it("names an untitled page", () => {
    expect(printDocumentHtml("  ", "")).toContain(">Untitled</h1>");
  });
});

describe("printPage", () => {
  afterEach(() => {
    clearPrintRoot();
    print.mockReset();
    vi.restoreAllMocks();
  });

  const openPage = (id: string, html: string) =>
    editorBridge.register(id, { getJSON: () => "[]", getHTML: () => html } as EditorHandle);

  it("asks for the page to be open when it has no editor", async () => {
    const notify = vi.fn();
    await printPage("nowhere", notify);
    expect(notify).toHaveBeenCalledWith("Open the page to print it.", "error");
    expect(print).not.toHaveBeenCalled();
  });

  const desktopShell = () => {
    const host = window as unknown as { webkit?: unknown };
    host.webkit = { messageHandlers: { external: { postMessage: () => undefined } } };
    return () => delete host.webkit;
  };

  it("prints one copy of the page through the desktop shell", async () => {
    const leaveShell = desktopShell();
    const dispose = openPage("p1", "<p>Body</p>");
    useAppStore.setState({ pages: [{ id: "p1", title: "Plan" }] as never });
    print.mockResolvedValue(undefined);
    await printPage("p1", vi.fn());
    await printPage("p1", vi.fn());
    expect(print).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll(`#${PRINT_ROOT_ID}`)).toHaveLength(1);
    expect(document.getElementById(PRINT_ROOT_ID)?.innerHTML).toContain("Plan</h1>");
    expect(document.title).toBe("Plan");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.getElementById(PRINT_ROOT_ID)).toBeNull();
    expect(document.title).not.toBe("Plan");
    dispose();
    leaveShell();
  });

  it("falls back to window.print when the desktop shell refuses", async () => {
    const leaveShell = desktopShell();
    const dispose = openPage("p2", "<p>Body</p>");
    print.mockRejectedValue(new Error("print not available"));
    const fallback = vi.spyOn(window, "print").mockImplementation(() => undefined);
    await printPage("p2", vi.fn());
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(document.getElementById(PRINT_ROOT_ID)?.textContent).toContain("Body");
    dispose();
    leaveShell();
  });

  it("uses window.print in a plain browser (server mode), where Wails answers without printing", async () => {
    const dispose = openPage("p3", "<p>Body</p>");
    print.mockResolvedValue(undefined);
    const fallback = vi.spyOn(window, "print").mockImplementation(() => undefined);
    await printPage("p3", vi.fn());
    expect(print).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledTimes(1);
    dispose();
  });
});
