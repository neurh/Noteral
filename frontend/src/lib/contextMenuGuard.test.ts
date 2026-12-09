// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const menu = vi.fn((_request: unknown) => Promise.resolve(null));
vi.mock("./popups", () => ({ popups: { menu: (request: unknown) => menu(request) } }));
// The Wails runtime (imported for the clipboard) has a right-click listener of its own.
vi.mock("./editorMenuActions", () => ({ readClipboardText: () => Promise.resolve(""), writeClipboardText: () => Promise.resolve(true) }));
vi.mock("../store", () => ({ useAppStore: { getState: () => ({ bootstrap: { platform: "linux" } }) } }));

const { editMenuItems, startContextMenuGuard } = await import("./contextMenuGuard");

const frames = () => new Promise((resolve) => setTimeout(resolve, 100));

function rightClick(target: Element, init: MouseEventInit = {}) {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 20, ...init });
  target.dispatchEvent(event);
  return event;
}

describe("context menu guard", () => {
  let stop: () => void;
  beforeEach(() => {
    menu.mockClear();
    document.body.innerHTML = `<p id="text">Some words</p><input id="field" value="hello"><textarea id="area"></textarea><div id="native" data-native-contextmenu><span id="inside">x</span></div><div id="own"></div>`;
    stop = startContextMenuGuard(false);
  });
  afterEach(() => stop());

  it("keeps the webview's menu away where nothing is to edit or copy", () => {
    const event = rightClick(document.getElementById("text")!);
    expect(event.defaultPrevented).toBe(true);
    expect(menu).not.toHaveBeenCalled();
  });

  it("opens the app's edit menu on text fields", async () => {
    const event = rightClick(document.getElementById("field")!);
    expect(event.defaultPrevented).toBe(true);
    await frames();
    expect(menu).toHaveBeenCalledTimes(1);
    const request = menu.mock.calls[0][0] as { items: { id?: string }[]; x: number; y: number };
    expect(request.items.map((item) => item.id).filter(Boolean)).toEqual(["undo", "redo", "cut", "copy", "paste", "select-all"]);
    expect([request.x, request.y]).toEqual([10, 20]);
  });

  it("reads an unfocused field's selection once focusing it has selected its text", async () => {
    const field = document.getElementById("field") as HTMLInputElement;
    field.addEventListener("focus", () => requestAnimationFrame(() => field.select()));
    // Pressing the button focuses the field before the menu event.
    field.focus();
    rightClick(field);
    expect(menu).not.toHaveBeenCalled();
    await frames();
    const request = menu.mock.calls[0][0] as { items: { id?: string; disabled?: boolean }[] };
    expect(request.items.find((item) => item.id === "copy")?.disabled).toBe(false);
  });

  it("offers Copy for selected text", () => {
    const text = document.getElementById("text")!;
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    rightClick(text);
    const request = menu.mock.calls[0][0] as { items: { id?: string }[] };
    expect(request.items.map((item) => item.id)).toEqual(["copy"]);
    window.getSelection()!.removeAllRanges();
  });

  it("leaves Shift+right-click on a text field to the webview (spelling)", () => {
    const event = rightClick(document.getElementById("area")!, { shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(menu).not.toHaveBeenCalled();
  });

  it("keeps Shift+right-click elsewhere away in release builds", () => {
    expect(rightClick(document.getElementById("text")!, { shiftKey: true }).defaultPrevented).toBe(true);
  });

  it("lets marked elements keep the webview's menu", () => {
    expect(rightClick(document.getElementById("inside")!).defaultPrevented).toBe(false);
  });

  it("leaves menus the app already opened alone", () => {
    const own = document.getElementById("own")!;
    own.addEventListener("contextmenu", (event) => event.preventDefault());
    rightClick(own);
    expect(menu).not.toHaveBeenCalled();
  });
});

describe("edit menu items", () => {
  it("can't cut or copy a password", () => {
    const field = document.createElement("input");
    field.type = "password";
    field.value = "secret";
    const items = editMenuItems(field, "secret", "Ctrl");
    expect(items.find((item) => item.id === "cut")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "copy")?.disabled).toBe(true);
  });

  it("can't change a read-only field", () => {
    const field = document.createElement("textarea");
    field.readOnly = true;
    field.value = "text";
    const items = editMenuItems(field, "te", "Ctrl");
    expect(items.find((item) => item.id === "paste")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "copy")?.disabled).toBe(false);
  });
});
