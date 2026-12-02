// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageViewer, collectImages, type ViewerImage } from "./ImageViewer";

afterEach(cleanup);

const images: ViewerImage[] = [
  { src: "https://example.test/a.png", caption: "First", blockId: "a" },
  { src: "https://example.test/b.png", caption: "", blockId: "b" },
  { src: "https://example.test/c.png", caption: "Third", blockId: "c" },
];

function Harness({ start = 0, onClose = () => {} }: { start?: number; onClose?: () => void }) {
  const [index, setIndex] = useState(start);
  return <ImageViewer images={images} index={index} onIndex={setIndex} onClose={onClose} />;
}

describe("ImageViewer", () => {
  it("shows the image, its caption and where it is in the page", () => {
    render(<Harness />);
    const img = screen.getByRole("dialog").querySelector("img")!;
    expect(img.getAttribute("src")).toBe(images[0].src);
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("1 / 3")).toBeTruthy();
  });

  it("steps with the arrow keys and wraps at both ends", () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("3 / 3")).toBeTruthy();
    expect(screen.getByText("Third")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(screen.getByText("3 / 3")).toBeTruthy();
  });

  it("closes on Escape and on the backdrop, and gives focus back", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const onClose = vi.fn();
    const { unmount } = render(<Harness onClose={onClose} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    window.dispatchEvent(escape);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(escape.defaultPrevented).toBe(true);
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("zooms with + and back to fit with 0", () => {
    render(<Harness />);
    const img = screen.getByRole("dialog").querySelector("img")!;
    fireEvent.keyDown(window, { key: "+" });
    expect(img.style.transform).toContain("scale(1.5)");
    fireEvent.keyDown(window, { key: "0" });
    expect(img.style.transform).toContain("scale(1)");
  });

  it("says so when the image doesn't load", () => {
    render(<Harness />);
    fireEvent.error(screen.getByRole("dialog").querySelector("img")!);
    expect(screen.getByText("Couldn't load this image")).toBeTruthy();
  });
});

describe("collectImages", () => {
  it("lists the page's image blocks in order with captions, skipping embeds and broken images", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div class="bn-block-outer" data-id="one"><div data-content-type="image"><img class="bn-visual-media" src="https://example.test/1.png"></div></div>
      <div class="bn-block-outer" data-id="para"><p>text <img src="https://example.test/inline.png"></p></div>
      <div class="block-embed"><div class="bn-block-outer" data-id="embedded"><div data-content-type="image"><img class="bn-visual-media" src="https://example.test/e.png"></div></div></div>
      <div class="bn-block-outer" data-id="broken"><div data-content-type="image"><img class="bn-visual-media" src="https://example.test/broken.png"></div></div>
      <div class="bn-block-outer" data-id="two"><div data-content-type="image"><img class="bn-visual-media" src="https://example.test/2.png"></div></div>`;
    const broken = root.querySelector<HTMLImageElement>('[data-id="broken"] img')!;
    Object.defineProperty(broken, "complete", { value: true });
    Object.defineProperty(broken, "naturalWidth", { value: 0 });
    for (const img of root.querySelectorAll<HTMLImageElement>('[data-id="one"] img, [data-id="two"] img')) {
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
    }
    const found = collectImages(root, (id) => (id === "two" ? "Second" : ""));
    expect(found).toEqual([
      { src: "https://example.test/1.png", caption: "", blockId: "one" },
      { src: "https://example.test/2.png", caption: "Second", blockId: "two" },
    ]);
    expect(collectImages(null)).toEqual([]);
  });
});
