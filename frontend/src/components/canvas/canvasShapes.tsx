/**
 * Shape geometry shared by the canvas, its template previews and exports: the outline of
 * each shape kind at a given size, and the box inside it that holds the text.
 */
import type { ShapeKind } from "./canvasModel";

/** The outline as an SVG path for a w×h shape, inset by `pad` so the stroke is not clipped. */
export function shapePath(kind: ShapeKind, w: number, h: number, pad = 1): string {
  const l = pad;
  const t = pad;
  const r = w - pad;
  const b = h - pad;
  const cx = w / 2;
  const cy = h / 2;
  switch (kind) {
    case "ellipse":
      return `M${cx},${t} A${cx - pad},${cy - pad} 0 1 1 ${cx - 0.01},${t} Z`;
    case "diamond":
      return `M${cx},${t} L${r},${cy} L${cx},${b} L${l},${cy} Z`;
    case "triangle":
      return `M${cx},${t} L${r},${b} L${l},${b} Z`;
    case "hexagon": {
      const k = Math.min((w - pad * 2) * 0.25, (h - pad * 2) * 0.58);
      return `M${l + k},${t} L${r - k},${t} L${r},${cy} L${r - k},${b} L${l + k},${b} L${l},${cy} Z`;
    }
    case "parallelogram": {
      const k = Math.min((w - pad * 2) * 0.2, (h - pad * 2) * 0.6);
      return `M${l + k},${t} L${r},${t} L${r - k},${b} L${l},${b} Z`;
    }
    case "cylinder": {
      const ry = Math.min((h - pad * 2) * 0.14, 22);
      const rx = (w - pad * 2) / 2;
      return `M${l},${t + ry} A${rx},${ry} 0 0 1 ${r},${t + ry} L${r},${b - ry} A${rx},${ry} 0 0 1 ${l},${b - ry} Z M${r},${t + ry} A${rx},${ry} 0 0 1 ${l},${t + ry}`;
    }
    case "rect":
    case "rounded":
    default: {
      const rad = kind === "rect" ? 2 : Math.min(18, w / 4, h / 4);
      return `M${l + rad},${t} H${r - rad} Q${r},${t} ${r},${t + rad} V${b - rad} Q${r},${b} ${r - rad},${b} H${l + rad} Q${l},${b} ${l},${b - rad} V${t + rad} Q${l},${t} ${l + rad},${t} Z`;
    }
  }
}

/** Display names, in menu order. */
export const SHAPE_NAMES: Record<ShapeKind, string> = {
  rect: "Rectangle",
  rounded: "Rounded",
  ellipse: "Ellipse",
  diamond: "Diamond",
  triangle: "Triangle",
  hexagon: "Hexagon",
  parallelogram: "Parallelogram",
  cylinder: "Cylinder",
};

/** What each shape usually stands for in a diagram (palette search and the assistant). */
export const SHAPE_USES: Record<ShapeKind, string[]> = {
  rect: ["box", "step"],
  rounded: ["box", "step", "process"],
  ellipse: ["circle", "oval", "start", "end", "terminal"],
  diamond: ["decision", "condition", "if"],
  triangle: ["warning", "pyramid"],
  hexagon: ["preparation", "hex"],
  parallelogram: ["input", "output", "data"],
  cylinder: ["database", "storage", "db"],
};

/** A menu icon drawn from the shape's own outline, sized and stroked like the Lucide icons beside it. */
export function ShapeIcon({ kind, size = 16 }: { kind: ShapeKind; size?: number }) {
  const box: Record<ShapeKind, [number, number]> = { rect: [18, 18], rounded: [20, 14], ellipse: [18, 18], diamond: [19, 19], triangle: [19, 17], hexagon: [20, 17], parallelogram: [20, 14], cylinder: [16, 19] };
  const [w, h] = box[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path transform={`translate(${(24 - w) / 2} ${(24 - h) / 2})`} d={shapePath(kind, w, h, 0)} />
    </svg>
  );
}
