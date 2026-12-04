// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdownView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Markdown while a reply streams", () => {
  it("keeps finished blocks and renders the growing one", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<Markdown source={"# Title\n\nFirst **bold** paragraph.\n\nSecond"} />));
    const heading = host.querySelector("h2");
    const first = host.querySelectorAll("p")[0];
    expect(heading?.textContent).toBe("Title");
    act(() => root.render(<Markdown source={"# Title\n\nFirst **bold** paragraph.\n\nSecond paragraph, longer.\n\n- one\n- two"} />));
    // Same elements, not rebuilt.
    expect(host.querySelector("h2")).toBe(heading);
    expect(host.querySelectorAll("p")[0]).toBe(first);
    expect(host.querySelectorAll("p")[1].textContent).toBe("Second paragraph, longer.");
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["one", "two"]);
    // A changed earlier block is rendered again.
    act(() => root.render(<Markdown source={"# Renamed\n\nFirst **bold** paragraph."} />));
    expect(host.querySelector("h2")?.textContent).toBe("Renamed");
    expect(host.querySelectorAll("p")).toHaveLength(1);
    act(() => root.unmount());
  });

  it("renders the same markup as one pass", () => {
    const source = "## A\n\n> quote *x*\n\n1. a\n2. b\n\n| h | i |\n|---|:-:|\n| 1 | 2 |\n\n```js\nlet x\n```\n\n---\n\n- [x] done";
    const once = document.createElement("div");
    const r1 = createRoot(once);
    act(() => r1.render(<Markdown source={source} />));
    const grown = document.createElement("div");
    const r2 = createRoot(grown);
    for (let i = 1; i <= source.length; i += 7) act(() => r2.render(<Markdown source={source.slice(0, i)} />));
    act(() => r2.render(<Markdown source={source} />));
    expect(grown.innerHTML).toBe(once.innerHTML);
    act(() => {
      r1.unmount();
      r2.unmount();
    });
  });
});
