// Canvas renderer for the page graph. React owns the props; everything that
// moves (layout, camera, hover fades) lives in refs and is drawn from a
// requestAnimationFrame loop that only runs while something is changing.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useAppStore } from "../../store";
import { CANVAS_TONE_NAMES, buildGraph, nodeRadius, type GraphDirection, type GraphFilter, type GraphModel, type GraphPage } from "./graphData";
import { templatePageIds, withoutTemplates } from "../../lib/databaseTemplates";
import { useLinkGraph } from "./graphState";
import { Simulation, type SimLinkInput, type SimNodeInput } from "./simulation";
import "../../styles/graph.css";

export interface GraphCanvasHandle {
  /** Frames every node shown. */
  fit: (animate?: boolean) => void;
  /** Zooms around the centre of the canvas. */
  zoomBy: (factor: number) => void;
  /** Pans (and zooms in a little when far out) so this page is centred. */
  centerOn: (pageId: string) => void;
  /** Warms the layout up again so it re-settles; `shake` also nudges every node first. */
  reheat: (shake?: boolean) => void;
  /** Where a node is now, in world space (undefined when it is not shown). */
  positionOf: (pageId: string) => { x: number; y: number } | undefined;
}

export interface GraphCanvasProps {
  /** A prebuilt model. Without one the canvas builds it from the workspace, using the props below. */
  model?: GraphModel;
  /** Show only this page and its neighbours within `depth` hops (a local graph). */
  focusPageId?: string;
  depth?: number;
  showOrphans?: boolean;
  showFolders?: boolean;
  showCollections?: boolean;
  /** With a focus: which links to follow (built model only). */
  direction?: GraphDirection;
  /** Only this folder and what is under it (built model only). */
  scopeId?: string;
  /** Node id -> tone index (see GRAPH_TONES); other nodes use the neutral colour. */
  tones?: ReadonlyMap<string, number>;
  /** "auto" fades labels in with zoom; "all" labels every node that fits; "none" only the hovered and selected. */
  labels?: "auto" | "all" | "none";
  /** Arrowheads on page links, pointing at the page linked to. */
  arrows?: boolean;
  /** Link distance and repulsion as a multiple of the default. */
  spacing?: number;
  /** Stops the layout; dragged nodes stay where they are dropped. */
  frozen?: boolean;
  /** When given, a click selects a node (and a background click clears with ""), a double click opens it. */
  onSelect?: (pageId: string) => void;
  /** Keep the selected node's neighbourhood lit and the rest faded, like a sticky hover. */
  emphasizeSelected?: boolean;
  /** Pages to call out, e.g. search matches. The rest are dimmed. */
  highlightIds?: ReadonlySet<string>;
  /** Drawn with a ring, e.g. the current search result. */
  selectedId?: string;
  /** Called on a click on a node. Defaults to opening the page. */
  onOpen?: (pageId: string) => void;
  /** Called on a right click on a node. */
  onContext?: (pageId: string) => void;
  /** Called on a click on empty canvas (not a drag). */
  onBackgroundClick?: () => void;
  /** Called when the pointer moves onto a node (its id) or off every node (""). */
  onHover?: (pageId: string) => void;
  /** "zoom": the wheel zooms. "modifier": only Ctrl/Cmd + wheel (and pinch) zooms, so a sidebar still scrolls. */
  wheel?: "zoom" | "modifier";
  /** Tighter fit padding and smaller labels, for the sidebar. */
  compact?: boolean;
  /** Changing it frames the graph again, e.g. a new focus. */
  fitKey?: string;
  className?: string;
  "aria-label"?: string;
}

interface Palette {
  tones: string[];
  bg: string;
  node: string;
  nodeStrong: string;
  edge: string;
  accent: string;
  accentSoft: string;
  label: string;
  labelStrong: string;
  font: string;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 4;

const TONE_TOKENS = CANVAS_TONE_NAMES.map((name) => `--tone-${name}-fg`);

const tokenMap: Record<Exclude<keyof Palette, "font" | "tones">, string> = {
  bg: "--bg",
  node: "--text-muted",
  nodeStrong: "--text-soft",
  edge: "--border-strong",
  accent: "--accent",
  accentSoft: "--accent-soft",
  label: "--text-soft",
  labelStrong: "--text",
};

/** Resolves the theme tokens to concrete colours through a probe element, so color-mix() and var() chains work on canvas too. */
function readPalette(probe: HTMLElement): Palette {
  const out = {} as Palette;
  for (const [key, token] of Object.entries(tokenMap) as [keyof typeof tokenMap, string][]) {
    probe.style.color = `var(${token})`;
    out[key] = getComputedStyle(probe).color || "#888";
  }
  out.tones = TONE_TOKENS.map((token) => {
    probe.style.color = `var(${token}, var(--text-muted))`;
    return getComputedStyle(probe).color || out.node;
  });
  probe.style.color = "";
  out.font = getComputedStyle(probe).fontFamily || "sans-serif";
  return out;
}

function prefersReducedMotion(): boolean {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function clamp(value: number, min: number, max: number) {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** On-screen size of a node: it grows with zoom, but slower (much slower past 1×), so zooming in opens room for labels. */
function screenRadius(radius: number, k: number) {
  return Math.max(1.4, radius * (k < 1 ? Math.pow(k, 0.75) : Math.pow(k, 0.3)));
}

/** Builds the graph for the active workspace from the store and the link table. */
export function useGraphModel(filter: GraphFilter, enabled = true): { model: GraphModel; loaded: boolean; error: string } {
  const pages = useAppStore((s) => s.pages);
  const { edges, loaded, error } = useLinkGraph(enabled);
  // Saving a page bumps its updatedAt; only rebuild when something drawn changed.
  const structure = useMemo(() => pages.map((p) => `${p.id}\u0001${p.title}\u0001${p.kind}\u0001${p.parentId}\u0001${p.deletedAt ? 1 : 0}`).join("\u0002") + `\u0003${[...templatePageIds(pages)].join(",")}`, [pages]);
  // Database templates are not part of the workspace's content.
  const graphPages = useMemo<GraphPage[]>(
    () => withoutTemplates(pages).filter((p) => !p.deletedAt).map((p) => ({ id: p.id, title: p.title, kind: p.kind, parentId: p.parentId, icon: p.icon })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structure],
  );
  const { showOrphans, showFolders, showCollections, focusId, depth, direction, scopeId } = filter;
  const model = useMemo(
    () => buildGraph(graphPages, edges, { showOrphans, showFolders, showCollections, focusId, depth, direction, scopeId }),
    [graphPages, edges, showOrphans, showFolders, showCollections, focusId, depth, direction, scopeId],
  );
  return { model, loaded, error };
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(props, ref) {
  const {
    model: givenModel,
    focusPageId,
    depth = 1,
    showOrphans = true,
    showFolders = false,
    showCollections = true,
    direction,
    scopeId,
    tones,
    labels = "auto",
    arrows = false,
    spacing = 1,
    frozen = false,
    onSelect,
    emphasizeSelected = false,
    highlightIds,
    selectedId,
    onOpen,
    onContext,
    onBackgroundClick,
    onHover,
    wheel = "zoom",
    compact = false,
    fitKey = "",
    className,
  } = props;

  const built = useGraphModel(
    { showOrphans, showFolders, showCollections, focusId: focusPageId || undefined, depth, direction, scopeId: scopeId || undefined },
    !givenModel,
  );
  const model = givenModel ?? built.model;
  const activePageId = useAppStore((s) => s.activePageId);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const selectPage = useAppStore((s) => s.selectPage);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [cursor, setCursor] = useState<"grab" | "pointer" | "grabbing">("grab");

  // Everything the frame loop reads. Kept in one ref so callbacks never go stale.
  const s = useRef({
    model,
    sim: null as Simulation | null,
    index: new Map<string, number>(),
    /** Links as node index pairs, parallel to model.links. */
    pairs: [] as [number, number][],
    radius: new Float64Array(0),
    camera: { x: 0, y: 0, k: 1 } as Camera,
    target: null as Camera | null,
    width: 0,
    height: 0,
    dpr: 1,
    palette: null as Palette | null,
    hover: -1,
    /** The node whose highlight is fading out. */
    fading: -1,
    fade: 0,
    autoFit: true,
    frame: 0,
    lastTime: 0,
    reduced: false,
    highlight: undefined as ReadonlySet<string> | undefined,
    selected: "",
    active: "",
    focus: "",
    compact,
    tones: undefined as ReadonlyMap<string, number> | undefined,
    labels: "auto" as "auto" | "all" | "none",
    arrows: false,
    frozen: false,
    emphasize: false,
    /** Animated 0..1 strength of the selected node's emphasis. */
    selFade: 0,
    /** The node the emphasis belongs to while it fades. */
    selNode: -1,
    spacing: 1,
    /** Not on screen: the frame loop stops until it is shown again. */
    hidden: false,
  });
  s.current.model = model;
  s.current.highlight = highlightIds && highlightIds.size > 0 ? highlightIds : undefined;
  s.current.selected = selectedId ?? "";
  s.current.active = activePageId;
  s.current.focus = focusPageId ?? "";
  s.current.compact = compact;
  s.current.tones = tones && tones.size > 0 ? tones : undefined;
  s.current.labels = labels;
  s.current.arrows = arrows;
  s.current.frozen = frozen;
  s.current.emphasize = emphasizeSelected;

  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onContextRef = useRef(onContext);
  onContextRef.current = onContext;
  const onBackgroundRef = useRef(onBackgroundClick);
  onBackgroundRef.current = onBackgroundClick;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;

  const fitCamera = useCallback((): Camera => {
    const st = s.current;
    const sim = st.sim;
    if (!sim || sim.size === 0 || st.width === 0) return { x: 0, y: 0, k: 1 };
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < sim.size; i++) {
      const r = st.radius[i] + 14;
      // Labels are centred under their node and wider than it.
      const side = st.compact ? r + 16 : r + 30;
      x0 = Math.min(x0, sim.x[i] - side);
      x1 = Math.max(x1, sim.x[i] + side);
      y0 = Math.min(y0, sim.y[i] - r);
      // Room for the label under the lowest node.
      y1 = Math.max(y1, sim.y[i] + r + 10);
    }
    const pad = st.compact ? 14 : st.width < 520 ? 22 : 56;
    const w = Math.max(1, st.width - pad * 2);
    const h = Math.max(1, st.height - pad * 2);
    const k = clamp(Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, y1 - y0)), MIN_ZOOM, st.compact ? 1.5 : 1.8);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k };
  }, []);

  const draw = useCallback(() => {
    const st = s.current;
    const canvas = canvasRef.current;
    const sim = st.sim;
    const palette = st.palette;
    if (!canvas || !palette) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height, dpr, camera } = st;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!sim || sim.size === 0) return;

    const { k } = camera;
    const ox = width / 2 - camera.x * k;
    const oy = height / 2 - camera.y * k;
    const sx = (i: number) => sim.x[i] * k + ox;
    const sy = (i: number) => sim.y[i] * k + oy;
    const nodes = st.model.nodes;
    const neighbors = st.model.neighbors;

    const lit = st.hover >= 0 ? st.hover : st.fading;
    const fade = lit >= 0 ? st.fade : 0;
    const litId = lit >= 0 ? nodes[lit]?.id : undefined;
    const litSet = litId ? neighbors.get(litId) : undefined;
    const highlight = st.highlight;
    const sel = st.selNode;
    const selFade = sel >= 0 ? st.selFade : 0;
    const selId = sel >= 0 ? nodes[sel]?.id : undefined;
    const selSet = selId ? neighbors.get(selId) : undefined;
    const tones = st.tones;

    const nodeAlpha = (i: number) => {
      const node = nodes[i];
      let a = 1;
      if (highlight && !highlight.has(node.id)) a *= 0.22;
      if (fade > 0 && i !== lit && !litSet?.has(node.id)) a *= 1 - 0.8 * fade;
      if (selFade > 0 && i !== sel && !selSet?.has(node.id)) a *= 1 - 0.7 * selFade * (1 - fade);
      if (node.hops >= 2) a *= 0.72;
      return a;
    };

    const radii = new Float64Array(sim.size);
    for (let i = 0; i < sim.size; i++) radii[i] = screenRadius(st.radius[i], k);
    const arrowSize = clamp(2.6 + k * 1.6, 3.2, 6);
    /** Adds an arrowhead at b's edge, on the segment a -> b, to the current path. */
    const arrowHead = (a: number, b: number) => {
      const x1 = sx(a);
      const y1 = sy(a);
      const x2 = sx(b);
      const y2 = sy(b);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length = Math.hypot(dx, dy);
      const inset = radii[b] + 1.5;
      if (length < inset + radii[a] + arrowSize * 2.2) return;
      const ux = dx / length;
      const uy = dy / length;
      const tipX = x2 - ux * inset;
      const tipY = y2 - uy * inset;
      const baseX = tipX - ux * arrowSize * 1.6;
      const baseY = tipY - uy * arrowSize * 1.6;
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX - uy * arrowSize * 0.75, baseY + ux * arrowSize * 0.75);
      ctx.lineTo(baseX + uy * arrowSize * 0.75, baseY - ux * arrowSize * 0.75);
      ctx.closePath();
    };
    const arrowsFor = (e: number) => {
      const link = st.model.links[e];
      if (link.kind !== "link") return;
      const [a, b] = st.pairs[e];
      arrowHead(a, b);
      if (link.mutual) arrowHead(b, a);
    };

    // Edges: quiet lines, dashed for containment, accent for the hovered node's.
    ctx.lineCap = "round";
    const edgeWidth = clamp(0.6 + k * 0.45, 0.75, 1.6);
    const baseAlpha = (highlight ? 0.35 : 0.85) * (1 - 0.7 * fade) * (1 - 0.6 * selFade * (1 - fade));
    const skipped = (a: number, b: number) => (fade > 0 && (a === lit || b === lit)) || (selFade > 0 && (a === sel || b === sel));
    ctx.strokeStyle = palette.edge;
    ctx.lineWidth = edgeWidth;
    for (const dashed of [false, true]) {
      ctx.beginPath();
      ctx.setLineDash(dashed ? [3, 3] : []);
      ctx.globalAlpha = dashed ? baseAlpha * 0.8 : baseAlpha;
      for (let e = 0; e < st.pairs.length; e++) {
        const link = st.model.links[e];
        if ((link.kind === "contains") !== dashed) continue;
        const [a, b] = st.pairs[e];
        if (skipped(a, b)) continue;
        ctx.moveTo(sx(a), sy(a));
        ctx.lineTo(sx(b), sy(b));
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (st.arrows) {
      ctx.beginPath();
      ctx.fillStyle = palette.node;
      ctx.globalAlpha = baseAlpha * 0.9;
      for (let e = 0; e < st.pairs.length; e++) {
        const [a, b] = st.pairs[e];
        if (!skipped(a, b)) arrowsFor(e);
      }
      ctx.fill();
    }
    // Accent edges: the hovered node's, then the selected node's.
    const accentEdges = (who: number, alpha: number) => {
      ctx.beginPath();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = edgeWidth + 0.4;
      ctx.globalAlpha = alpha;
      for (let e = 0; e < st.pairs.length; e++) {
        const [a, b] = st.pairs[e];
        if (a !== who && b !== who) continue;
        if (who === sel && fade > 0 && (a === lit || b === lit)) continue;
        ctx.moveTo(sx(a), sy(a));
        ctx.lineTo(sx(b), sy(b));
      }
      ctx.stroke();
      if (!st.arrows) return;
      ctx.beginPath();
      ctx.fillStyle = palette.accent;
      for (let e = 0; e < st.pairs.length; e++) {
        const [a, b] = st.pairs[e];
        if (a === who || b === who) arrowsFor(e);
      }
      ctx.fill();
    };
    if (sel >= 0 && selFade > 0 && sel !== lit) accentEdges(sel, (0.2 + 0.5 * selFade) * (1 - 0.6 * fade));
    if (lit >= 0 && fade > 0) accentEdges(lit, 0.25 + 0.5 * fade);

    // Nodes.
    for (let i = 0; i < sim.size; i++) {
      const node = nodes[i];
      const r = radii[i];
      const x = sx(i);
      const y = sy(i);
      if (x < -r - 4 || y < -r - 4 || x > width + r + 4 || y > height + r + 4) continue;
      const isAccent =
        node.id === st.focus ||
        node.id === st.active ||
        (highlight?.has(node.id) ?? false) ||
        (i === lit && fade > 0.5) ||
        (i === sel && selFade > 0.5);
      const isNear = !isAccent && ((fade > 0 && litSet?.has(node.id)) || (selFade > 0 && selSet?.has(node.id)));
      const tone = tones?.get(node.id);
      const toned = tone !== undefined && tone >= 0 ? palette.tones[tone % palette.tones.length] : undefined;
      const color = isAccent ? palette.accent : (toned ?? (isNear ? palette.nodeStrong : palette.node));
      ctx.globalAlpha = nodeAlpha(i);
      if (node.id === st.selected || (node.id === st.focus && !st.compact) || i === lit) {
        ctx.beginPath();
        ctx.fillStyle = palette.accentSoft;
        ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      if (node.kind === "database") {
        const side = r * 1.7;
        const corner = Math.min(3, side * 0.28);
        ctx.fillStyle = color;
        if (ctx.roundRect) ctx.roundRect(x - side / 2, y - side / 2, side, side, corner);
        else ctx.rect(x - side / 2, y - side / 2, side, side);
        ctx.fill();
      } else if (node.kind === "folder") {
        const ring = clamp(r * 0.32, 1.1, 2.4);
        ctx.arc(x, y, Math.max(1, r - ring / 2), 0, Math.PI * 2);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        ctx.lineWidth = ring;
        ctx.strokeStyle = color;
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Labels: fade in with zoom (bigger nodes first), always for the hovered
    // node, its neighbours, matches and the focus; placed greedily without overlap.
    const fontSize = st.compact ? 11 : 12;
    ctx.font = `500 ${fontSize}px ${palette.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const order: { i: number; priority: number; alpha: number }[] = [];
    for (let i = 0; i < sim.size; i++) {
      const node = nodes[i];
      const x = sx(i);
      const y = sy(i);
      if (x < -80 || y < -40 || x > width + 80 || y > height + 20) continue;
      const pinned = i === lit || node.id === st.selected || node.id === st.focus || node.id === st.active;
      const near = fade > 0 && (litSet?.has(node.id) ?? false);
      const selNear = selFade > 0 && (selSet?.has(node.id) ?? false);
      const matched = highlight?.has(node.id) ?? false;
      let alpha = st.labels === "none" ? 0 : smoothstep(3.6, 6, radii[i]) * smoothstep(0.3, 0.7, k);
      if (st.labels === "all") alpha = Math.max(alpha, smoothstep(0.12, 0.3, k) * 0.95);
      if (pinned) alpha = 1;
      else if (near) alpha = Math.max(alpha, fade);
      else if (selNear) alpha = Math.max(alpha, selFade * 0.95);
      else if (matched) alpha = Math.max(alpha, 0.95);
      // A small graph (a local one, a tight focus) can label every page.
      if (sim.size <= 24 && st.labels !== "none") alpha = Math.max(alpha, 0.95);
      if (selFade > 0 && !pinned && !selNear && !near) alpha *= 1 - 0.75 * selFade * (1 - fade);
      if (fade > 0 && !pinned && !near) alpha *= 1 - 0.85 * fade;
      if (highlight && !matched && !pinned) alpha *= 0.4;
      if (alpha < 0.04) continue;
      const priority = (pinned ? 4000 : 0) + (near ? 2000 : 0) + (selNear ? 1500 : 0) + (matched ? 1000 : 0) + radii[i];
      order.push({ i, priority, alpha });
    }
    order.sort((a, b) => b.priority - a.priority);
    const placed: [number, number, number, number][] = [];
    /** The node a box belongs to: its own dot never blocks its label. */
    const owner: number[] = [];
    const cell = 80;
    const grid = new Map<number, number[]>();
    const key = (cx: number, cy: number) => cx * 73856093 + cy;
    const insert = (box: [number, number, number, number], who: number) => {
      const at = placed.length;
      placed.push(box);
      owner.push(who);
      for (let cx = Math.floor(box[0] / cell); cx <= Math.floor(box[2] / cell); cx++) {
        for (let cy = Math.floor(box[1] / cell); cy <= Math.floor(box[3] / cell); cy++) {
          const list = grid.get(key(cx, cy));
          if (list) list.push(at);
          else grid.set(key(cx, cy), [at]);
        }
      }
    };
    // Dots are obstacles too, so a label never sits on another page's dot.
    for (let i = 0; i < sim.size; i++) {
      const x = sx(i);
      const y = sy(i);
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
      const r = radii[i] + 1;
      insert([x - r, y - r, x + r, y + r], i);
    }
    let labels = 0;
    const limit = st.compact ? 60 : st.labels === "all" ? 900 : 320;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.bg;
    for (const item of order) {
      if (labels >= limit) break;
      const node = nodes[item.i];
      const text = truncate(node.title, st.compact ? 22 : 30);
      const w = ctx.measureText(text).width;
      // Keep labels inside the canvas: near an edge they slide in rather than clip.
      const nx = sx(item.i);
      const x = w + 8 < width && nx >= 0 && nx <= width ? clamp(nx, w / 2 + 4, width - w / 2 - 4) : nx;
      const blocked = (box: [number, number, number, number]) => {
        for (let cx = Math.floor(box[0] / cell); cx <= Math.floor(box[2] / cell); cx++) {
          for (let cy = Math.floor(box[1] / cell); cy <= Math.floor(box[3] / cell); cy++) {
            for (const p of grid.get(key(cx, cy)) ?? []) {
              if (owner[p] === item.i) continue;
              const o = placed[p];
              if (box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]) return true;
            }
          }
        }
        return false;
      };
      // Under the dot first, above it when that spot is taken.
      const below = sy(item.i) + radii[item.i] + 4;
      const above = sy(item.i) - radii[item.i] - 4 - fontSize;
      let y = below;
      let box: [number, number, number, number] = [x - w / 2 - 2, y - 1, x + w / 2 + 2, y + fontSize + 2];
      if (blocked(box)) {
        const up: [number, number, number, number] = [x - w / 2 - 2, above - 1, x + w / 2 + 2, above + fontSize + 2];
        if (!blocked(up)) {
          y = above;
          box = up;
        } else if (item.priority < 4000) continue;
      }
      insert(box, item.i);
      labels++;
      const strong = item.i === lit || node.id === st.selected || node.id === st.focus;
      ctx.globalAlpha = item.alpha;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = strong ? palette.labelStrong : palette.label;
      ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;
  }, []);

  const loop = useCallback(
    (time: number) => {
      const st = s.current;
      st.frame = 0;
      // Off screen (scrolled away, a hidden tab, a background window): stop; showing again kicks the loop.
      if (st.hidden) {
        st.lastTime = 0;
        return;
      }
      const dt = st.lastTime ? Math.min(64, time - st.lastTime) : 16;
      st.lastTime = time;
      let busy = false;

      const sim = st.sim;
      if (sim?.running && !st.frozen) {
        // Small graphs can afford a couple of steps per frame and settle sooner.
        const steps = sim.size < 300 ? 2 : 1;
        for (let n = 0; n < steps; n++) sim.tick();
        // Recentring moves every node at once (most after a node is let go); move the
        // camera with it so nothing on screen jumps.
        const shift = sim.takeShift();
        if (shift.x || shift.y) {
          st.camera.x -= shift.x;
          st.camera.y -= shift.y;
          if (st.target) st.target = { ...st.target, x: st.target.x - shift.x, y: st.target.y - shift.y };
        }
        busy = sim.running;
        if (st.autoFit) st.target = fitCamera();
      }

      const selected = st.emphasize && st.selected ? (st.index.get(st.selected) ?? -1) : -1;
      if (selected >= 0 && selected !== st.selNode) {
        // Another node: restart the emphasis from a soft level so it doesn't jump.
        st.selFade = st.selNode >= 0 ? Math.min(st.selFade, 0.4) : 0;
        st.selNode = selected;
      }
      const selGoal = selected >= 0 ? 1 : 0;
      if (st.selFade !== selGoal) {
        const step = st.reduced ? 1 : dt / 180;
        st.selFade = selGoal > st.selFade ? Math.min(1, st.selFade + step) : Math.max(0, st.selFade - step);
        if (st.selFade === 0) st.selNode = -1;
        busy = busy || st.selFade !== selGoal;
      }

      const goal = st.hover >= 0 ? 1 : 0;
      if (st.fade !== goal) {
        const step = st.reduced ? 1 : dt / 140;
        st.fade = goal > st.fade ? Math.min(1, st.fade + step) : Math.max(0, st.fade - step);
        if (st.fade === 0) st.fading = -1;
        busy = busy || st.fade !== goal;
      }

      if (st.target) {
        const c = st.camera;
        const t = st.target;
        const ease = st.reduced ? 1 : 1 - Math.pow(0.001, dt / 450);
        c.x += (t.x - c.x) * ease;
        c.y += (t.y - c.y) * ease;
        c.k *= Math.pow(t.k / c.k, ease);
        if (Math.abs(t.x - c.x) * c.k < 0.3 && Math.abs(t.y - c.y) * c.k < 0.3 && Math.abs(t.k / c.k - 1) < 0.002) {
          st.camera = { ...t };
          if (!sim?.running) st.target = null;
        } else busy = true;
      }

      draw();
      st.lastTime = busy ? time : 0;
      if (busy) st.frame = requestAnimationFrame(loop);
    },
    [draw, fitCamera],
  );

  const kick = useCallback(() => {
    const st = s.current;
    if (!st.frame) st.frame = requestAnimationFrame(loop);
  }, [loop]);

  // Rebuild the layout when the graph changes, keeping every node that stays where it was.
  const structure = useMemo(
    () => `${spacing}|${model.nodes.map((n) => `${n.id}:${n.kind}:${n.links}:${n.degree}:${n.radius ?? ""}`).join(",")}|${model.links.map((l) => `${l.source}>${l.target}`).join(",")}`,
    [model, spacing],
  );
  useEffect(() => {
    const st = s.current;
    st.reduced = prefersReducedMotion();
    const old = st.sim;
    const oldIndex = st.index;
    const index = new Map<string, number>();
    model.nodes.forEach((node, i) => index.set(node.id, i));
    const radius = new Float64Array(model.nodes.length);
    let kept = 0;
    const inputs: SimNodeInput[] = model.nodes.map((node, i) => {
      radius[i] = nodeRadius(node);
      const was = oldIndex.get(node.id);
      if (old && was !== undefined && was < old.size) {
        kept++;
        return { radius: radius[i], x: old.x[was], y: old.y[was], gravity: node.degree === 0 ? 4 : 1 };
      }
      // A new node starts beside a neighbour that already has a place.
      let anchor: number | undefined;
      for (const other of model.neighbors.get(node.id) ?? []) {
        const at = index.get(other);
        const otherWas = oldIndex.get(other);
        if (at !== undefined && otherWas !== undefined) {
          anchor = at;
          break;
        }
      }
      // Unlinked pages are pulled in harder, so they ring the graph instead of drifting off.
      return { radius: radius[i], anchor, gravity: node.degree === 0 ? 4 : 1 };
    });
    const pairs: [number, number][] = [];
    const links: SimLinkInput[] = [];
    for (const link of model.links) {
      const a = index.get(link.source) ?? -1;
      const b = index.get(link.target) ?? -1;
      pairs.push([a, b]);
      links.push({ source: a, target: b, strength: link.kind === "contains" ? 0.5 : 1, distance: link.kind === "contains" ? 30 : undefined });
    }
    // Pin the focus at the centre so a local graph grows around it.
    const spread = clamp(spacing, 0.5, 2.5);
    const sim = new Simulation(inputs, links, { linkDistance: 46 * spread, charge: -150 * spread }, 7);
    if (st.width > 0 && st.height > 0) sim.aspect = st.width / st.height;
    const focusIndex = focusPageId ? index.get(focusPageId) : undefined;
    if (focusIndex !== undefined && !old) {
      sim.x[focusIndex] = 0;
      sim.y[focusIndex] = 0;
    }
    sim.alpha = old && kept > 0 ? clamp(0.25 + 0.75 * (1 - kept / Math.max(1, model.nodes.length)), 0.25, 1) : 1;
    // A new spacing re-spreads what is there.
    if (old && st.spacing !== spread) sim.alpha = Math.max(sim.alpha, 0.7);
    st.spacing = spread;
    if (st.reduced) sim.settle(Math.min(600, Math.max(80, Math.round(120000 / Math.max(1, model.nodes.length)))));
    else if (!old && model.nodes.length <= 400) sim.settle(60);
    st.sim = sim;
    st.index = index;
    st.pairs = pairs;
    st.radius = radius;
    st.hover = -1;
    st.fading = -1;
    st.fade = 0;
    st.selNode = -1;
    st.selFade = 0;
    if (!old || kept === 0) {
      st.camera = fitCamera();
      st.autoFit = true;
    }
    if (st.autoFit) st.target = fitCamera();
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure]);

  // A new focus (or the parent asking) frames the graph again.
  useEffect(() => {
    const st = s.current;
    st.autoFit = true;
    if (st.sim) st.target = fitCamera();
    kick();
  }, [fitKey, focusPageId, depth, fitCamera, kick]);

  // Props that only change the drawing.
  useEffect(() => kick(), [highlightIds, selectedId, activePageId, model, tones, labels, arrows, frozen, emphasizeSelected, kick]);

  // Theme: re-read the tokens when the theme or the root's style changes.
  useEffect(() => {
    const read = () => {
      if (!probeRef.current) return;
      s.current.palette = readPalette(probeRef.current);
      s.current.reduced = prefersReducedMotion();
      kick();
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class", "data-reduce-motion"] });
    let media: MediaQueryList | null = null;
    try {
      media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener("change", read);
    } catch {
      media = null;
    }
    // Fonts load late; labels measured before would be off.
    void document.fonts?.ready.then(read);
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", read);
    };
  }, [kick, resolvedTheme]);

  // Size: follow the container, sharp on HiDPI screens.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      // A hidden tab or a collapsed panel measures 0: keep the last size instead of fitting to nothing.
      if (rect.width < 2 || rect.height < 2) return;
      const st = s.current;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      if (width === st.width && height === st.height && dpr === st.dpr) return;
      const first = st.width === 0;
      st.width = width;
      st.height = height;
      st.dpr = dpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const sim = st.sim;
      if (sim) {
        const aspect = width / height;
        // A big change of shape (sidebar to overlay, phone rotation) reflows the layout.
        if (Math.abs(Math.log(aspect / (sim.aspect || 1))) > 0.35) sim.reheat(first ? 0.8 : 0.3);
        sim.aspect = aspect;
      }
      if (first || st.autoFit) {
        st.camera = fitCamera();
        st.target = null;
      }
      draw();
      kick();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [draw, fitCamera, kick]);

  // Pause while off screen: an inline graph scrolled out of view, a background tab or a hidden window.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let inView = true;
    const update = () => {
      const st = s.current;
      const hidden = !inView || document.visibilityState === "hidden";
      if (hidden === st.hidden) return;
      st.hidden = hidden;
      if (!hidden) kick();
    };
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        inView = entry.isIntersecting;
        update();
      });
      observer.observe(wrap);
    }
    document.addEventListener("visibilitychange", update);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [kick]);

  // Stop the loop on unmount.
  useEffect(
    () => () => {
      const st = s.current;
      if (st.frame) cancelAnimationFrame(st.frame);
      st.frame = 0;
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      fit: (animate = true) => {
        const st = s.current;
        st.autoFit = true;
        const camera = fitCamera();
        if (animate && !st.reduced) st.target = camera;
        else {
          st.camera = camera;
          st.target = null;
        }
        kick();
      },
      zoomBy: (factor: number) => {
        const st = s.current;
        st.autoFit = false;
        const from = st.target ?? st.camera;
        const k = clamp(from.k * factor, MIN_ZOOM, MAX_ZOOM);
        st.target = { ...from, k };
        kick();
      },
      centerOn: (pageId: string) => {
        const st = s.current;
        const i = st.index.get(pageId);
        if (!st.sim || i === undefined) return;
        st.autoFit = false;
        st.target = { x: st.sim.x[i], y: st.sim.y[i], k: Math.max(st.camera.k, 1.1) };
        kick();
      },
      reheat: (shake = false) => {
        const st = s.current;
        const sim = st.sim;
        if (!sim) return;
        if (shake) {
          let seed = sim.size * 7 + 1;
          const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
          for (let i = 0; i < sim.size; i++) {
            sim.vx[i] += (random() - 0.5) * 24;
            sim.vy[i] += (random() - 0.5) * 24;
          }
        }
        sim.reheat(shake ? 1 : 0.7);
        st.autoFit = true;
        kick();
      },
      positionOf: (pageId: string) => {
        const st = s.current;
        const i = st.index.get(pageId);
        if (!st.sim || i === undefined || i >= st.sim.size) return undefined;
        return { x: st.sim.x[i], y: st.sim.y[i] };
      },
    }),
    [fitCamera, kick],
  );

  // Pointer interaction: pan the background, drag nodes, click to open, pinch to zoom.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { mode: "pan" | "node"; node: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean; id: number } | null = null;
    let pinch: { distance: number; k: number } | null = null;

    const local = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const toWorld = (x: number, y: number) => {
      const { camera, width, height } = s.current;
      return { x: (x - width / 2) / camera.k + camera.x, y: (y - height / 2) / camera.k + camera.y };
    };
    const hitTest = (x: number, y: number): number => {
      const st = s.current;
      const sim = st.sim;
      if (!sim) return -1;
      const { camera, width, height } = st;
      let best = -1;
      let bestDistance = Infinity;
      for (let i = 0; i < sim.size; i++) {
        const nx = (sim.x[i] - camera.x) * camera.k + width / 2;
        const ny = (sim.y[i] - camera.y) * camera.k + height / 2;
        const reach = Math.max(screenRadius(st.radius[i], camera.k) + 3, 7);
        const d = Math.hypot(nx - x, ny - y);
        if (d <= reach && d < bestDistance) {
          best = i;
          bestDistance = d;
        }
      }
      return best;
    };
    const setHover = (i: number) => {
      const st = s.current;
      if (st.hover === i) return;
      if (st.hover >= 0) st.fading = st.hover;
      if (i >= 0 && st.hover >= 0) st.fade = Math.min(st.fade, 0.6);
      st.hover = i;
      onHoverRef.current?.(i >= 0 ? (st.model.nodes[i]?.id ?? "") : "");
      kick();
    };
    const zoomAt = (x: number, y: number, k: number) => {
      const st = s.current;
      const next = clamp(k, MIN_ZOOM, MAX_ZOOM);
      const before = toWorld(x, y);
      st.camera.k = next;
      const after = toWorld(x, y);
      st.camera.x += before.x - after.x;
      st.camera.y += before.y - after.y;
      st.target = null;
      st.autoFit = false;
      kick();
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const p = local(event);
      pointers.set(event.pointerId, p);
      canvas.setPointerCapture(event.pointerId);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), k: s.current.camera.k };
        if (drag?.mode === "node") s.current.sim?.release(drag.node);
        drag = null;
        return;
      }
      const node = hitTest(p.x, p.y);
      drag = { mode: node >= 0 ? "node" : "pan", node, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, moved: false, id: event.pointerId };
      setCursor(node >= 0 ? "pointer" : "grabbing");
    };

    const onMove = (event: PointerEvent) => {
      const p = local(event);
      const st = s.current;
      if (pointers.has(event.pointerId)) pointers.set(event.pointerId, p);
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (pinch.k * distance) / pinch.distance);
        return;
      }
      if (drag && drag.id === event.pointerId) {
        if (!drag.moved && Math.hypot(p.x - drag.startX, p.y - drag.startY) < 4) return;
        if (!drag.moved) {
          drag.moved = true;
          st.autoFit = false;
          st.target = null;
          if (drag.mode === "node" && st.sim) {
            // Neighbours follow the held node gently rather than whipping around.
            st.sim.alphaTarget = 0.16;
            st.sim.reheat(0.2);
            setCursor("grabbing");
          }
        }
        if (drag.mode === "pan") {
          st.camera.x -= (p.x - drag.lastX) / st.camera.k;
          st.camera.y -= (p.y - drag.lastY) / st.camera.k;
        } else if (st.sim) {
          const w = toWorld(p.x, p.y);
          st.sim.fix(drag.node, w.x, w.y);
          if (st.frozen) {
            st.sim.x[drag.node] = w.x;
            st.sim.y[drag.node] = w.y;
          }
          setHover(drag.node);
        }
        drag.lastX = p.x;
        drag.lastY = p.y;
        kick();
        return;
      }
      if (event.pointerType === "mouse") {
        const node = hitTest(p.x, p.y);
        setHover(node);
        setCursor(node >= 0 ? "pointer" : "grab");
      }
    };

    const finish = (event: PointerEvent, cancelled: boolean) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!drag || drag.id !== event.pointerId) return;
      const st = s.current;
      const ended = drag;
      drag = null;
      if (ended.mode === "node" && st.sim) {
        st.sim.release(ended.node);
        st.sim.alphaTarget = 0;
        if (ended.moved) {
          st.sim.alpha = Math.min(st.sim.alpha, 0.18);
          st.sim.calmDown();
        }
        kick();
      }
      setCursor(event.pointerType === "mouse" && ended.mode === "node" && !cancelled ? "pointer" : "grab");
      if (cancelled || ended.moved) return;
      if (ended.mode !== "node") {
        onSelectRef.current?.("");
        onBackgroundRef.current?.();
        return;
      }
      const id = st.model.nodes[ended.node]?.id;
      if (!id) return;
      if (onSelectRef.current) onSelectRef.current(id);
      else if (onOpenRef.current) onOpenRef.current(id);
      else void selectPage(id);
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (!onSelectRef.current) return;
      const p = local(event);
      const node = hitTest(p.x, p.y);
      const id = node >= 0 ? s.current.model.nodes[node]?.id : undefined;
      if (!id) return;
      event.preventDefault();
      if (onOpenRef.current) onOpenRef.current(id);
      else void selectPage(id);
    };
    const onUp = (event: PointerEvent) => finish(event, false);
    const onCancel = (event: PointerEvent) => finish(event, true);
    const onLeave = () => {
      if (!drag) setHover(-1);
    };

    const onWheel = (event: WheelEvent) => {
      const zooming = wheel === "zoom" || event.ctrlKey || event.metaKey;
      if (!zooming) return;
      event.preventDefault();
      const p = local(event);
      // Trackpad pinches arrive as ctrl+wheel with small deltas.
      const scale = event.ctrlKey ? 0.01 : event.deltaMode === 1 ? 0.04 : 0.0012;
      zoomAt(p.x, p.y, s.current.camera.k * Math.exp(-event.deltaY * scale));
    };

    const onContextMenu = (event: MouseEvent) => {
      const p = local(event);
      const node = hitTest(p.x, p.y);
      const id = node >= 0 ? s.current.model.nodes[node]?.id : undefined;
      if (!id || !onContextRef.current) return;
      event.preventDefault();
      onContextRef.current(id);
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("dblclick", onDoubleClick);
    return () => {
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
    };
  }, [kick, selectPage, wheel]);

  const label =
    props["aria-label"] ??
    `Graph of ${model.nodes.length.toLocaleString()} ${model.nodes.length === 1 ? "page" : "pages"} and ${model.linkCount.toLocaleString()} ${model.linkCount === 1 ? "link" : "links"}`;

  return (
    <div ref={wrapRef} className={`graph-canvas ${className ?? ""}`} data-cursor={cursor}>
      <canvas ref={canvasRef} role="img" aria-label={label} />
      <span ref={probeRef} className="graph-canvas-probe" aria-hidden="true" />
    </div>
  );
});
