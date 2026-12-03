// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toastDuration, useAppStore } from "../store";
import { Toasts } from "./Toasts";
import { undoFromKeyboard, undoableToast } from "../lib/toastUndo";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
  for (const toast of useAppStore.getState().toasts) useAppStore.getState().dismissToast(toast.id);
});

const messages = () => useAppStore.getState().toasts.map((toast) => toast.message);

describe("Toasts", () => {
  it("keeps both live regions in the page while there are no toasts", () => {
    render(<Toasts />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").getAttribute("aria-live")).toBe("assertive");
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
  });

  it("puts errors in the alert region and the rest in the status region", () => {
    render(<Toasts />);
    act(() => {
      useAppStore.getState().notify("Saved a copy", "success");
      useAppStore.getState().notify("Disk is full", "error");
    });
    expect(screen.getByRole("alert").textContent).toContain("Disk is full");
    expect(screen.getByRole("alert").textContent).not.toContain("Saved a copy");
    expect(screen.getByRole("status").textContent).toContain("Saved a copy");
  });

  it("gives errors longer than plain notices", () => {
    expect(toastDuration("error", false)).toBe(8000);
    expect(toastDuration("info", false)).toBeLessThan(8000);
    expect(toastDuration("info", true)).toBe(9000);
  });

  it("does not dismiss while hovered, and dismisses after the remaining time once left", () => {
    render(<Toasts />);
    const undo = vi.fn();
    act(() => useAppStore.getState().notify("Moved to trash", "info", { label: "Undo", run: undo }));
    act(() => vi.advanceTimersByTime(3000));
    const toast = screen.getByText("Moved to trash").closest(".toast")!;
    fireEvent.pointerEnter(toast);
    act(() => vi.advanceTimersByTime(15_000));
    expect(messages()).toEqual(["Moved to trash"]);
    fireEvent.pointerLeave(toast);
    act(() => vi.advanceTimersByTime(5900));
    expect(messages()).toEqual(["Moved to trash"]);
    act(() => vi.advanceTimersByTime(200));
    expect(messages()).toEqual([]);
    expect(undo).not.toHaveBeenCalled();
  });

  it("stays while focus is on its button", () => {
    render(<Toasts />);
    act(() => useAppStore.getState().notify("Moved to trash", "info", { label: "Undo", run: () => undefined }));
    const button = screen.getByRole("button", { name: "Undo" });
    fireEvent.focus(button);
    act(() => vi.advanceTimersByTime(20_000));
    expect(messages()).toEqual(["Moved to trash"]);
    fireEvent.blur(button);
    act(() => vi.advanceTimersByTime(9000));
    expect(messages()).toEqual([]);
  });

  it("gives a short grace when let go almost at the end", () => {
    render(<Toasts />);
    act(() => useAppStore.getState().notify("Copied"));
    act(() => vi.advanceTimersByTime(4500));
    const toast = screen.getByText("Copied").closest(".toast")!;
    fireEvent.pointerEnter(toast);
    fireEvent.pointerLeave(toast);
    act(() => vi.advanceTimersByTime(1000));
    expect(messages()).toEqual(["Copied"]);
    act(() => vi.advanceTimersByTime(600));
    expect(messages()).toEqual([]);
  });

  it("closes on Escape from inside the toast", () => {
    render(<Toasts />);
    act(() => useAppStore.getState().notify("Disk is full", "error"));
    const dismissButton = screen.getByRole("button", { name: "Dismiss notification" });
    dismissButton.focus();
    fireEvent.keyDown(dismissButton, { key: "Escape" });
    expect(messages()).toEqual([]);
  });

  it("drops the timers of toasts pushed out of the stack", () => {
    for (let i = 0; i < 6; i++) useAppStore.getState().notify(`n${i}`);
    expect(messages()).toEqual(["n2", "n3", "n4", "n5"]);
    vi.advanceTimersByTime(4600);
    expect(messages()).toEqual([]);
  });
});

describe("Undo from the keyboard", () => {
  const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true, ...init });
    Object.defineProperty(event, "target", { value: target });
    return { event, handled: undoFromKeyboard(event) };
  };

  it("shows the shortcut on an Undo button", () => {
    render(<Toasts />);
    act(() => useAppStore.getState().notify("“Plans” moved to trash.", "info", { label: "Undo", undo: true, run: () => {} }));
    const button = screen.getByRole("button", { name: /Undo/ });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+Z");
    expect(button.querySelector("kbd")?.textContent).toBe("Ctrl Z");
  });

  it("leaves other buttons without a shortcut", () => {
    render(<Toasts />);
    act(() => useAppStore.getState().notify("Update ready", "info", { label: "Restart", run: () => {} }));
    expect(screen.getByRole("button", { name: "Restart" }).getAttribute("aria-keyshortcuts")).toBeNull();
  });

  it("runs the newest toast's Undo when focus is on the page tree", () => {
    const run = vi.fn();
    act(() => useAppStore.getState().notify("2 pages moved to trash.", "info", { label: "Undo", undo: true, run }));
    const row = document.createElement("div");
    row.setAttribute("role", "treeitem");
    document.body.append(row);
    const { event, handled } = press(row);
    expect(handled).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
    row.remove();
  });

  it("leaves Ctrl+Z to text fields and the editor", () => {
    const run = vi.fn();
    act(() => useAppStore.getState().notify("Row moved to trash.", "info", { label: "Undo", undo: true, run }));
    const field = document.createElement("textarea");
    const editor = document.createElement("div");
    editor.className = "bn-editor";
    const inside = document.createElement("p");
    editor.append(inside);
    document.body.append(field, editor);
    expect(press(field).handled).toBe(false);
    expect(press(inside).handled).toBe(false);
    expect(press(document.body, { shiftKey: true }).handled).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(messages()).toEqual(["Row moved to trash."]);
    field.remove();
    editor.remove();
  });

  it("does nothing when the newest toast is not an undo", () => {
    const run = vi.fn();
    act(() => {
      useAppStore.getState().notify("Moved to trash.", "info", { label: "Undo", undo: true, run });
      useAppStore.getState().notify("Link copied.", "success");
    });
    expect(undoableToast(useAppStore.getState().toasts)).toBeUndefined();
    expect(press(document.body).handled).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
