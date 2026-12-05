// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { TYPING_ATTR, hideHandlesWhileTyping } from "./handlesWhileTyping";

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
});

function setup() {
  const root = document.createElement("div");
  const editable = document.createElement("div");
  editable.className = "ProseMirror";
  editable.contentEditable = "true";
  const layer = document.createElement("div");
  const button = document.createElement("button");
  root.append(editable, layer, button);
  document.body.append(root);
  cleanup = hideHandlesWhileTyping(layer, root);
  return { editable, layer, button };
}

const key = (target: Element, value: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
const move = (x: number, y: number) => window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y }));

describe("handles while typing", () => {
  it("hides on a keystroke in the editor and comes back when the pointer moves", () => {
    const { editable, layer } = setup();
    move(100, 100);
    key(editable, "a");
    expect(layer.hasAttribute(TYPING_ATTR)).toBe(true);
    move(140, 100);
    expect(layer.hasAttribute(TYPING_ATTR)).toBe(false);
  });

  it("stays hidden for the mousemove a scroll or layout change sends at the same position", () => {
    const { editable, layer } = setup();
    move(100, 100);
    key(editable, "Backspace");
    move(100, 100);
    move(100, 100);
    expect(layer.hasAttribute(TYPING_ATTR)).toBe(true);
    window.dispatchEvent(new MouseEvent("mousedown", { clientX: 100, clientY: 100 }));
    expect(layer.hasAttribute(TYPING_ATTR)).toBe(false);
  });

  it("ignores modifiers and keys outside the editor", () => {
    const { editable, layer, button } = setup();
    key(editable, "Shift");
    key(button, "ArrowDown");
    expect(layer.hasAttribute(TYPING_ATTR)).toBe(false);
  });
});
