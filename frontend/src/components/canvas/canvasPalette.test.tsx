// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasPaletteItems, parsePaletteKey } from "./canvasPalette";
import { doubleClickTarget } from "./CanvasNodes";
import { TEMPLATES } from "./canvasTemplates";
import type { CardTypeContribution } from "../../lib/contributions";
import { tabExistsFor } from "../RightSidebar";
import { resolveSidebar } from "../../lib/sidebarLayout";

const counter = {
  type: "acme.counter",
  title: "Counter",
  html: "<div></div>",
  key: "plugin:acme:counter",
  owner: { kind: "plugin", id: "acme", name: "Acme" },
  permissions: [],
} as unknown as CardTypeContribution;

describe("canvas Blocks tab", () => {
  it("lists every kind of card the canvas adds, plugin cards and templates", () => {
    const keys = canvasPaletteItems([counter]).map((item) => item.key);
    for (const key of ["card", "note", "todo", "group", "icon", "page", "image", "link", "shape:rect", "shape:ellipse", "custom:acme.counter"]) expect(keys).toContain(key);
    for (const template of TEMPLATES) expect(keys).toContain(`template:${template.id}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("reads back every key it offers", () => {
    for (const item of canvasPaletteItems([counter])) expect(parsePaletteKey(item.key)).not.toBeNull();
    expect(parsePaletteKey("shape:ellipse")).toEqual({ kind: "shape", shape: "ellipse" });
    expect(parsePaletteKey("custom:acme.counter")).toEqual({ kind: "custom", type: "acme.counter" });
    expect(parsePaletteKey("shape:star")).toBeNull();
    expect(parsePaletteKey("shape:cylinder")).toEqual({ kind: "shape", shape: "cylinder" });
    expect(parsePaletteKey("template:nope")).toBeNull();
    expect(parsePaletteKey("paragraph")).toBeNull();
    expect(parsePaletteKey("custom:")).toBeNull();
  });
});

describe("right sidebar on a canvas", () => {
  const RIGHT = ["outline", "blocks", "backlinks", "graph", "info", "assistant"];
  const forKind = (kind: string) => RIGHT.filter((key) => tabExistsFor(key, kind));

  it("swaps Outline and Links for the Blocks tab", () => {
    expect(forKind("canvas")).toEqual(["blocks", "info", "assistant"]);
    expect(forKind("page")).toEqual(RIGHT);
    expect(forKind("database")).toEqual(["outline", "backlinks", "info", "assistant"]);
  });

  it("shows Blocks in place of Outline or Links, and the page's tab again after", () => {
    const layout = { groups: [{ id: "g1", tabs: RIGHT, active: "outline", size: 1 }] };
    expect(resolveSidebar(layout, forKind("canvas"), "right")[0].active).toBe("blocks");
    expect(resolveSidebar({ groups: [{ id: "g1", tabs: RIGHT, active: "backlinks", size: 1 }] }, forKind("canvas"), "right")[0].active).toBe("blocks");
    expect(resolveSidebar(layout, forKind("page"), "right")[0].active).toBe("outline");
    // Off a canvas, a stored Blocks tab that is gone falls back to the first tab.
    expect(resolveSidebar({ groups: [{ id: "g1", tabs: RIGHT, active: "blocks", size: 1 }] }, forKind("database"), "right")[0].active).toBe("outline");
  });
});

describe("double-click on a card", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("finds the card under the pointer when the board captured the press", () => {
    document.body.innerHTML = `<div id="surface"><div data-node-id="n1"><p id="text">Hi</p></div></div>`;
    const surface = document.getElementById("surface")!;
    const text = document.getElementById("text")!;
    document.elementFromPoint = vi.fn(() => text);
    const hit = doubleClickTarget({ target: surface, currentTarget: surface, clientX: 10, clientY: 10 });
    expect(hit.closest("[data-node-id]")?.getAttribute("data-node-id")).toBe("n1");
  });

  it("keeps a target inside the board, and ignores hits outside it", () => {
    document.body.innerHTML = `<div id="surface"><span id="inner"></span></div><div id="outside"></div>`;
    const surface = document.getElementById("surface")!;
    const inner = document.getElementById("inner")!;
    expect(doubleClickTarget({ target: inner, currentTarget: surface, clientX: 0, clientY: 0 })).toBe(inner);
    document.elementFromPoint = vi.fn(() => document.getElementById("outside"));
    expect(doubleClickTarget({ target: surface, currentTarget: surface, clientX: 0, clientY: 0 })).toBe(surface);
  });
});
