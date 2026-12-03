// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Modal } from "./Modal";

afterEach(cleanup);

beforeAll(() => {
  // jsdom has no layout; the focus trap skips elements without client rects.
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => [{}] as unknown as DOMRectList);
});

function Nested({ onOuter, onInner }: { onOuter: () => void; onInner: () => void }) {
  const [inner, setInner] = useState(true);
  return (
    <Modal open title="Settings" onClose={onOuter} footer={<button className="secondary-button">Outer action</button>}>
      <button>Outer first</button>
      <Modal
        open={inner}
        title="Delete files?"
        onClose={() => {
          onInner();
          setInner(false);
        }}
        footer={
          <>
            <button className="secondary-button">Cancel</button>
            <button className="primary-button">Delete</button>
          </>
        }
      >
        <p>Two files will be removed.</p>
      </Modal>
    </Modal>
  );
}

describe("Modal stacking", () => {
  it("Escape closes only the newest modal, then the one below", () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    render(<Nested onOuter={onOuter} onInner={onInner} />);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(onOuter).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Delete files?" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOuter).toHaveBeenCalledTimes(1);
  });

  it("Tab moves through the top modal instead of bouncing to the one below", () => {
    render(<Nested onOuter={vi.fn()} onInner={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Delete files?" });
    const close = dialog.querySelector<HTMLButtonElement>(".modal-header .icon-button")!;
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const remove = screen.getByRole("button", { name: "Delete" });

    close.focus();
    // Not at an edge: the browser's own Tab moves on, nothing pulls focus away.
    const notPrevented = fireEvent.keyDown(close, { key: "Tab" });
    expect(notPrevented).toBe(true);
    expect(document.activeElement).toBe(close);

    cancel.focus();
    expect(fireEvent.keyDown(cancel, { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(cancel);

    // At the last control, Tab wraps inside the top modal.
    remove.focus();
    expect(fireEvent.keyDown(remove, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(close);
  });

  it("only the top modal's backdrop closes it", () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    render(<Nested onOuter={onOuter} onInner={onInner} />);
    const backdrops = document.querySelectorAll(".modal-backdrop");
    expect(backdrops).toHaveLength(2);
    fireEvent.mouseDown(backdrops[0]);
    expect(onOuter).not.toHaveBeenCalled();
    fireEvent.mouseDown(backdrops[1]);
    expect(onInner).toHaveBeenCalledTimes(1);
  });

  it("gives focus back inside the modal below when the top one closes", () => {
    vi.useFakeTimers();
    try {
      function Opener() {
        const [confirming, setConfirming] = useState(false);
        return (
          <Modal open title="Settings" onClose={() => undefined}>
            <button onClick={() => setConfirming(true)}>Delete unused</button>
            <Modal open={confirming} title="Confirm" onClose={() => setConfirming(false)}>
              <button>Yes</button>
            </Modal>
          </Modal>
        );
      }
      render(<Opener />);
      const trigger = screen.getByRole("button", { name: "Delete unused" });
      trigger.focus();
      fireEvent.click(trigger);
      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Yes" }));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(document.activeElement).toBe(trigger);
    } finally {
      vi.useRealTimers();
    }
  });
});
