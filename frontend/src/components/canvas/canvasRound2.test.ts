import { describe, expect, it } from "vitest";
import { cleanColor, cleanStyle, embedOf, parseCanvas, serializeCanvas, toneClass, toneVars } from "./canvasModel";
import { TEMPLATES, placeTemplate, templateSize } from "./canvasTemplates";

describe("custom colors", () => {
  it("keeps tones and normalizes hex", () => {
    expect(cleanColor("blue")).toBe("blue");
    expect(cleanColor("#ABC")).toBe("#aabbcc");
    expect(cleanColor("#12345G")).toBeUndefined();
    expect(cleanColor("default")).toBeUndefined();
    expect(toneClass("#aabbcc")).toBe("tone-custom");
    expect(toneVars("#aabbcc")).toHaveProperty("--tone-fg");
    expect(toneVars("blue")).toBeUndefined();
  });
  it("round-trips hex colors on cards", () => {
    const doc = parseCanvas(JSON.stringify({ nodes: [{ id: "a", type: "text", x: 0, y: 0, width: 100, height: 60, text: "hi", color: "#FF8800" }], edges: [] }));
    expect(doc.nodes[0].color).toBe("#ff8800");
    expect(parseCanvas(serializeCanvas(doc)).nodes[0].color).toBe("#ff8800");
  });
});

describe("embeds", () => {
  it("turns YouTube links into a privacy-friendly player", () => {
    const info = embedOf("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
    expect(info?.provider).toBe("youtube");
    expect(info?.src).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(info?.src).toContain("start=42");
    expect(info?.thumbnail).toContain("dQw4w9WgXcQ");
    expect(embedOf("https://youtu.be/dQw4w9WgXcQ")?.provider).toBe("youtube");
    expect(embedOf("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.provider).toBe("youtube");
  });
  it("ignores ordinary links", () => {
    expect(embedOf("https://example.com/watch?v=1")).toBeNull();
  });
});

describe("board style", () => {
  it("drops defaults and unknown values", () => {
    expect(cleanStyle({ pattern: "dots", cards: "soft", corners: "rounded", font: "ui", edgeWidth: 2 })).toBeUndefined();
    expect(cleanStyle({ pattern: "grid", cards: "nope", background: "#123456", edgeWidth: 3 })).toEqual({ pattern: "grid", background: "#123456", edgeWidth: 3 });
  });
  it("saves with the canvas", () => {
    const doc = parseCanvas(JSON.stringify({ nodes: [], edges: [], style: { pattern: "lines", font: "hand" } }));
    expect(parseCanvas(serializeCanvas(doc)).style).toEqual({ pattern: "lines", font: "hand" });
  });
});

describe("templates", () => {
  it("build valid, connected layouts that place at a point", () => {
    for (const template of TEMPLATES) {
      const built = template.build();
      expect(built.nodes.length).toBeGreaterThan(0);
      const ids = new Set(built.nodes.map((n) => n.id));
      for (const edge of built.edges) {
        expect(ids.has(edge.fromNode)).toBe(true);
        expect(ids.has(edge.toNode)).toBe(true);
      }
      const placed = placeTemplate(built, { x: 1000, y: 500 });
      expect(Math.min(...placed.nodes.map((n) => n.x))).toBe(1000);
      expect(Math.min(...placed.nodes.map((n) => n.y))).toBe(500);
      expect(templateSize(placed).width).toBeGreaterThan(0);
      const reparsed = parseCanvas(serializeCanvas({ type: "canvas", version: 1, nodes: placed.nodes, edges: placed.edges }));
      expect(reparsed.nodes.length).toBe(placed.nodes.length);
    }
  });
});
