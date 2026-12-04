// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { REPLAY_DELAY_MS, handleNativeEditKey, pageSawKey, replayEditKey, watchEditKeys } from "./nativeEditKeys";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*", toDOM: () => ["p", 0], parseDOM: [{ tag: "p" }] },
    text: {},
  },
});

/** A ProseMirror editor with the same key bindings as the page editor. */
function mountEditor(): EditorView {
  const place = document.createElement("div");
  document.body.append(place);
  const state = EditorState.create({
    schema,
    plugins: [history(), keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo })],
  });
  return new EditorView(place, { state });
}

function type(view: EditorView, text: string) {
  view.dispatch(view.state.tr.insertText(text, view.state.selection.from));
}

let views: EditorView[] = [];

beforeEach(() => {
  // prosemirror-keymap reads the platform once: make "Mod" mean Ctrl here.
  Object.defineProperty(navigator, "platform", { value: "Linux x86_64", configurable: true });
  // jsdom has no layout: an undo scrolls the selection into view.
  const rects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
  const box = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  for (const proto of [Element.prototype, Range.prototype, Text.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
    proto.getClientRects ??= rects;
    proto.getBoundingClientRect ??= box;
  }
});

afterEach(() => {
  for (const view of views) view.destroy();
  views = [];
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("replaying undo and redo the window took", () => {
  it("undoes and redoes typing in the focused editor", () => {
    const view = mountEditor();
    views.push(view);
    view.focus();
    type(view, "hello");
    expect(view.state.doc.textContent).toBe("hello");

    expect(replayEditKey("undo")).toBe(true);
    expect(view.state.doc.textContent).toBe("");
    expect(replayEditKey("redo")).toBe(true);
    expect(view.state.doc.textContent).toBe("hello");
  });

  it("only touches the editor that has the focus", () => {
    const first = mountEditor();
    const second = mountEditor();
    views.push(first, second);
    type(first, "one");
    type(second, "two");
    second.focus();
    replayEditKey("undo");
    expect(first.state.doc.textContent).toBe("one");
    expect(second.state.doc.textContent).toBe("");
  });

  it("lets a key handler outside an editor take the key", () => {
    const seen: string[] = [];
    const onKey = (event: KeyboardEvent) => {
      seen.push(`${event.ctrlKey ? "ctrl+" : ""}${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`);
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    try {
      expect(replayEditKey("undo")).toBe(true);
      expect(replayEditKey("redo")).toBe(true);
    } finally {
      window.removeEventListener("keydown", onKey);
    }
    expect(seen).toEqual(["ctrl+z", "ctrl+shift+z"]);
  });

  it("falls back to the field's own undo in a plain text field", () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    replayEditKey("undo");
    expect(execCommand).toHaveBeenCalledWith("undo");
    replayEditKey("redo");
    expect(execCommand).toHaveBeenLastCalledWith("redo");
  });

  it("does not undo twice when the page got the key as well", () => {
    vi.useFakeTimers();
    const view = mountEditor();
    views.push(view);
    view.focus();
    type(view, "a");
    const stop = watchEditKeys();
    try {
      // A window that passes the key through: the page sees a real press...
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, bubbles: true, cancelable: true }));
      expect(pageSawKey("undo")).toBe(true);
      expect(pageSawKey("redo")).toBe(false);
      // ...and the native notice that follows is dropped.
      type(view, "b");
      handleNativeEditKey("undo");
      vi.advanceTimersByTime(REPLAY_DELAY_MS + 1);
      expect(view.state.doc.textContent).toBe("ab");
    } finally {
      stop();
    }
  });

  it("replays a native notice when the page never saw the key", () => {
    vi.useFakeTimers();
    const view = mountEditor();
    views.push(view);
    view.focus();
    type(view, "typed");
    vi.advanceTimersByTime(10_000);
    handleNativeEditKey("undo");
    expect(view.state.doc.textContent).toBe("typed");
    vi.advanceTimersByTime(REPLAY_DELAY_MS + 1);
    expect(view.state.doc.textContent).toBe("");
    handleNativeEditKey("bogus");
    vi.advanceTimersByTime(REPLAY_DELAY_MS + 1);
    expect(view.state.doc.textContent).toBe("");
  });
});
