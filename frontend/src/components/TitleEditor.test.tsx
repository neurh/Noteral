// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

vi.mock("@wailsio/runtime", () => ({ Window: {}, Events: { On: () => () => undefined }, Browser: {} }));

import { useAppStore } from "../store";
import { TitleEditor, titleViews } from "./TitleEditor";
import type { TitleValue } from "../lib/titleMentions";

function meta(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "2026-12-01T00:00:00Z", kind: "page", data: "", createdAt: "", ...extra };
}

const selectPage = vi.fn();

beforeAll(() => {
  // jsdom has no layout: ProseMirror measures the caret to keep it in view.
  const rect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
  Range.prototype.getBoundingClientRect = rect;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Element.prototype.scrollIntoView = () => undefined;
  document.elementFromPoint = () => null;
});

beforeEach(() => {
  selectPage.mockClear();
  useAppStore.setState({
    workspace: { id: "ws" } as never,
    pages: [meta("self", "This page"), meta("px", "Project X"), meta("road", "Roadmap")] as never,
    trash: [],
    recent: [],
    selectPage,
  } as never);
});

afterEach(() => cleanup());

interface Handlers {
  onChange: ReturnType<typeof vi.fn>;
  onEnter: ReturnType<typeof vi.fn>;
  onEscape: ReturnType<typeof vi.fn>;
  onBlur: ReturnType<typeof vi.fn>;
}

function setup(value: TitleValue = { text: "", mentions: [] }, props: Record<string, unknown> = {}) {
  const handlers: Handlers = { onChange: vi.fn(), onEnter: vi.fn(), onEscape: vi.fn(), onBlur: vi.fn() };
  render(
    <TitleEditor
      pageId="self"
      value={value}
      ariaLabel="Page title"
      onArrowDownAtEnd={() => false}
      onTab={() => false}
      {...handlers}
      {...props}
    />,
  );
  const box = screen.getByRole("textbox", { name: "Page title" });
  const view = titleViews.get(box) as EditorView;
  return { box, view, ...handlers };
}

/** Types like a keyboard: each character goes through handleTextInput first. */
function type(view: EditorView, text: string) {
  for (const char of text) {
    act(() => {
      const { from, to } = view.state.selection;
      const deflt = () => view.state.tr.insertText(char, from, to);
      const handled = view.someProp("handleTextInput", (f) => f(view, from, to, char, deflt));
      if (!handled) view.dispatch(deflt());
    });
  }
}

function key(box: HTMLElement, name: string, init: KeyboardEventInit = {}) {
  act(() => {
    fireEvent.keyDown(box, { key: name, ...init });
  });
}

const lastValue = (onChange: Handlers["onChange"]) => onChange.mock.calls[onChange.mock.calls.length - 1]?.[0] as TitleValue;

describe("TitleEditor", () => {
  it("shows the saved title with its mention as a page chip", () => {
    setup({ text: "Notes on Project X", mentions: [{ pageId: "px", start: 9, text: "Project X" }] });
    expect(screen.getByRole("textbox", { name: "Page title" }).textContent).toContain("Notes on");
    expect(screen.getByRole("button", { name: "Open Project X" })).toBeTruthy();
  });

  it("opens the mention menu on @ and inserts the chosen page as a chip", () => {
    const { box, view, onChange } = setup();
    type(view, "Notes on @proj");
    const menu = screen.getByRole("listbox", { name: "Mention" });
    expect(menu.textContent).toContain("Project X");
    // The page itself is not offered.
    expect(menu.textContent).not.toContain("This page");
    key(box, "Enter");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lastValue(onChange)).toEqual({ text: "Notes on Project X ", mentions: [{ pageId: "px", start: 9, text: "Project X" }] });
    expect(screen.getByRole("button", { name: "Open Project X" })).toBeTruthy();
  });

  it("moves through the menu with the arrows and picks with a click", () => {
    const { box, view, onChange } = setup();
    type(view, "@");
    const options = () => screen.getAllByRole("option");
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    key(box, "ArrowDown");
    expect(options()[1].getAttribute("aria-selected")).toBe("true");
    key(box, "ArrowUp");
    key(box, "ArrowUp");
    expect(options()[options().length - 1].getAttribute("aria-selected")).toBe("true");
    const roadmap = options().find((option) => option.textContent?.includes("Roadmap"));
    act(() => {
      fireEvent.click(roadmap!);
    });
    expect(lastValue(onChange).mentions).toEqual([{ pageId: "road", start: 0, text: "Roadmap" }]);
  });

  it("offers dates and writes a chosen one as text", () => {
    const { view, onChange } = setup();
    type(view, "Due @tomorrow");
    expect(screen.getByRole("listbox").textContent).toContain("Dates");
    const date = screen.getAllByRole("option").find((option) => option.textContent?.toLowerCase().includes("tomorrow"));
    expect(date).toBeTruthy();
    act(() => {
      fireEvent.click(date!);
    });
    const value = lastValue(onChange);
    expect(value.mentions).toEqual([]);
    expect(value.text.startsWith("Due ")).toBe(true);
    expect(value.text).not.toContain("@");
  });

  it("Escape closes the menu first, then Escape and Enter reach the page", () => {
    const { box, view, onEnter, onEscape } = setup();
    type(view, "@pro");
    key(box, "Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onEscape).not.toHaveBeenCalled();
    key(box, "Escape");
    expect(onEscape).toHaveBeenCalledTimes(1);
    key(box, "Enter");
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it("does not open the menu for an @ inside a word (an email address)", () => {
    const { view } = setup();
    type(view, "mail me@pro");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Backspace removes a chip whole", () => {
    const { box, view, onChange } = setup({ text: "See Project X", mentions: [{ pageId: "px", start: 4, text: "Project X" }] });
    act(() => {
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    });
    key(box, "Backspace");
    expect(lastValue(onChange)).toEqual({ text: "See ", mentions: [] });
    expect(screen.queryByRole("button", { name: "Open Project X" })).toBeNull();
  });

  it("leaves Enter alone while composing", () => {
    const { box, onEnter } = setup({ text: "かな", mentions: [] });
    key(box, "Enter", { isComposing: true });
    expect(onEnter).not.toHaveBeenCalled();
  });

  it("pastes plain text on one line", () => {
    const { view, onChange } = setup();
    act(() => {
      const event = { clipboardData: { getData: (type: string) => (type === "text/plain" ? "two\nlines" : "<b>rich</b>") } } as unknown as ClipboardEvent;
      view.someProp("handlePaste", (f) => f(view, event, view.state.doc.slice(0, 0)));
    });
    expect(lastValue(onChange)).toEqual({ text: "two lines", mentions: [] });
  });

  it("opens the mentioned page when the chip is clicked", () => {
    setup({ text: "Project X", mentions: [{ pageId: "px", start: 0, text: "Project X" }] });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Open Project X" }));
    });
    expect(selectPage).toHaveBeenCalledWith("px");
  });

  it("follows a rename of the mentioned page", () => {
    setup({ text: "Project X", mentions: [{ pageId: "px", start: 0, text: "Project X" }] });
    act(() => {
      useAppStore.setState({ pages: [meta("self", "This page"), meta("px", "Project Y")] as never });
    });
    expect(screen.getByRole("button", { name: "Open Project Y" })).toBeTruthy();
  });

  it("types no menu when mentions are off", () => {
    const { view } = setup(undefined, { allowMentions: false });
    type(view, "@pro");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("cannot be edited when read-only", () => {
    const { box } = setup({ text: "Locked", mentions: [] }, { readOnly: true });
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(box.getAttribute("aria-readonly")).toBe("true");
  });
});
