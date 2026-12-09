/**
 * The canvas document and everything about it that is not drawing: parsing and
 * saving, geometry, connection routing, snapping, alignment, grouping,
 * copy/paste, JSON Canvas import/export and the text the rest of the app reads.
 *
 * The stored body is {"type":"canvas","version":1,"nodes":[…],"edges":[…]}; the
 * Go side (internal/blocknote/canvas.go) reads the same shape for search,
 * backlinks and export.
 */

export type NodeType = "text" | "note" | "shape" | "page" | "image" | "link" | "embed" | "group" | "draw" | "custom" | "icon";
export type ShapeKind = "rect" | "rounded" | "ellipse" | "diamond" | "triangle" | "hexagon" | "parallelogram" | "cylinder";
export type Side = "top" | "right" | "bottom" | "left";
export type Tone = "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";
export type TextAlign = "left" | "center" | "right";
export type EdgeEnd = "none" | "arrow";
export type EdgeStyle = "solid" | "dashed" | "dotted";
export type EdgePathKind = "curve" | "straight" | "step";

export const TONES: Tone[] = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
/** A preset tone or a custom "#rrggbb" color. */
export type CardColor = Tone | `#${string}`;
export type CardFont = "ui" | "reading" | "mono" | "hand";
export type CardBorder = "solid" | "dashed" | "dotted" | "none";
export type CardFill = "solid" | "tint" | "none";
export type DatabaseLayout = "table" | "board" | "list" | "gallery";
export const FONTS: CardFont[] = ["ui", "reading", "mono", "hand"];
export const BORDERS: CardBorder[] = ["solid", "dashed", "dotted", "none"];
export const FILLS: CardFill[] = ["solid", "tint", "none"];

/** Board-wide look, saved with the canvas. */
export interface CanvasStyle {
  /** Board color: a tone, a custom color, or the app background. */
  background?: CardColor;
  pattern?: "dots" | "grid" | "lines" | "none";
  /** How cards sit on the board. */
  cards?: "soft" | "flat" | "raised" | "outline";
  corners?: "sharp" | "rounded" | "round";
  /** Default font for text cards. */
  font?: CardFont;
  /** How new links are drawn. */
  edgePath?: EdgePathKind;
  edgeStyle?: EdgeStyle;
  /** Line weight for links: 1 thin … 3 bold. */
  edgeWidth?: number;
  /** A picture behind the board. */
  backdrop?: CanvasBackdrop;
}
/** Kept under `url` so the store keeps uploaded pictures' addresses workspace-relative. */
export interface CanvasBackdrop {
  /** A built-in cover (/covers/…), an uploaded asset or a web image. */
  url: string;
  /** fill: covers the window; fit: whole picture; tile: repeats and moves with the board. */
  fit?: ImageFit;
  /** How much the board color washes over the picture, 0–90 (%). */
  dim?: number;
}
export type ImageFit = "fill" | "fit" | "tile";
export const IMAGE_FITS: ImageFit[] = ["fill", "fit", "tile"];
export const DEFAULT_IMAGE_DIM = 20;

export function cleanBackdrop(raw: unknown): CanvasBackdrop | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const v = raw as Record<string, unknown>;
  const url = cleanImageSource(v.url);
  if (!url) return undefined;
  const backdrop: CanvasBackdrop = { url };
  const fit = oneOf(v.fit, IMAGE_FITS);
  if (fit && fit !== "fill") backdrop.fit = fit;
  if (typeof v.dim === "number" && Number.isFinite(v.dim)) {
    const dim = Math.max(0, Math.min(90, Math.round(v.dim)));
    if (dim !== DEFAULT_IMAGE_DIM) backdrop.dim = dim;
  }
  return backdrop;
}

/** A picture address the board may show, or undefined. */
export function cleanImageSource(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /["\\\s<>()]/.test(raw)) return undefined;
  if (/^\/covers\/[\w-]+\.(?:webp|jpe?g|png)$/.test(raw)) return raw;
  if (/^\/__assets\/[^?#]+$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname && !url.username && !url.password) return url.href;
  } catch {
    return undefined;
  }
  return undefined;
}
export const PATTERNS = ["dots", "grid", "lines", "none"] as const;
export const CARD_STYLES = ["soft", "flat", "raised", "outline"] as const;
export const CORNERS = ["sharp", "rounded", "round"] as const;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export function isHexColor(value: unknown): value is `#${string}` {
  return typeof value === "string" && HEX.test(value);
}

/** A stored color, or undefined when it is not one. Short hex expands to six digits. */
export function cleanColor(value: unknown): CardColor | undefined {
  if (isHexColor(value)) {
    const v = value.toLowerCase();
    return (v.length === 4 ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v) as CardColor;
  }
  const tone = typeof value === "string" && (TONES as string[]).includes(value) ? (value as Tone) : undefined;
  return tone && tone !== "default" ? tone : undefined;
}

/** Class for a color: preset tones have their own, custom ones share tone-custom. */
export function toneClass(color: CardColor | undefined): string {
  if (!color) return "";
  return isHexColor(color) ? "tone-custom" : `tone-${color}`;
}

/** Inline variables for a custom color; the tone rules read them like a preset. */
export function toneVars(color: CardColor | undefined): Record<string, string> | undefined {
  if (!isHexColor(color)) return undefined;
  return {
    "--tone-fg": `color-mix(in srgb, ${color} 82%, var(--text))`,
    "--tone-bg": `color-mix(in srgb, ${color} 20%, var(--bg-raised))`,
    "--tone-solid": color,
  };
}

/** Embeds the canvas can play inline. */
export type EmbedProvider = "youtube" | "vimeo" | "loom" | "spotify" | "figma";
export interface EmbedInfo {
  provider: EmbedProvider;
  /** The player address (privacy-enhanced where the service has one). */
  src: string;
  /** A still to show before playing, when the service has a public one. */
  thumbnail?: string;
  /** Natural aspect ratio, width / height. */
  ratio: number;
  label: string;
}

/** The inline player for a link, or null when the link is not an embeddable video, track or file. */
export function embedOf(url: string | undefined): EmbedInfo | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    let id: string | null = null;
    if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      if (m) id = m[1];
    }
    const list = u.searchParams.get("list");
    if (!id && u.pathname === "/playlist" && list) {
      return { provider: "youtube", src: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(list)}`, ratio: 16 / 9, label: "YouTube playlist" };
    }
    if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
    const params = new URLSearchParams({ rel: "0", modestbranding: "1" });
    const start = timeParam(u.searchParams.get("t") ?? u.searchParams.get("start"));
    if (start) params.set("start", String(start));
    if (list) params.set("list", list);
    const short = u.pathname.startsWith("/shorts/");
    return {
      provider: "youtube",
      src: `https://www.youtube-nocookie.com/embed/${id}?${params}`,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      ratio: short ? 9 / 16 : 16 / 9,
      label: short ? "YouTube Short" : "YouTube",
    };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = u.pathname.match(/(?:^|\/)(\d{5,})(?:\/([\da-f]+))?/);
    if (!m) return null;
    const hash = m[2] ? `?h=${m[2]}` : "";
    return { provider: "vimeo", src: `https://player.vimeo.com/video/${m[1]}${hash}`, ratio: 16 / 9, label: "Vimeo" };
  }
  if (host === "loom.com") {
    const m = u.pathname.match(/^\/(?:share|embed)\/([\da-f]{16,})/);
    return m ? { provider: "loom", src: `https://www.loom.com/embed/${m[1]}`, ratio: 16 / 9, label: "Loom" } : null;
  }
  if (host === "open.spotify.com") {
    const m = u.pathname.match(/^\/(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]+)/);
    return m ? { provider: "spotify", src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, ratio: m[1] === "track" || m[1] === "episode" ? 2.6 : 1.1, label: "Spotify" } : null;
  }
  if (host === "figma.com" && /^\/(file|design|proto|board)\//.test(u.pathname)) {
    return { provider: "figma", src: `https://www.figma.com/embed?embed_host=noteral&url=${encodeURIComponent(u.toString())}`, ratio: 4 / 3, label: "Figma" };
  }
  return null;
}

/** Card size for a player: the header strip plus the player at its natural ratio. */
export function embedSize(info: EmbedInfo): { width: number; height: number } {
  const width = info.ratio < 1 ? 300 : info.provider === "spotify" ? 400 : 480;
  return { width, height: Math.round(width / info.ratio) + EMBED_HEAD };
}
/** Height of the strip above a player (icon, title, open). */
export const EMBED_HEAD = 40;

/** "1h2m3s", "90" or "1:30" as seconds. */
function timeParam(value: string | null): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value);
  const hms = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (hms && hms[0]) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  return 0;
}
export const SHAPES: ShapeKind[] = ["rect", "rounded", "ellipse", "diamond", "triangle", "hexagon", "parallelogram", "cylinder"];

export interface CanvasNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Markdown: text, note and shape cards. */
  text?: string;
  color?: CardColor;
  shape?: ShapeKind;
  align?: TextAlign;
  /** Text size step for text, note and shape cards: 1 small … 4 huge. */
  size?: number;
  pageId?: string;
  url?: string;
  name?: string;
  title?: string;
  /** A group's label; an icon sticker's caption. */
  label?: string;
  /** Icon stickers: the icon, as a page icon value ("emoji:🚀", "lucide:rocket:#hex", "upload:/__assets/…"). */
  icon?: string;
  /** Freehand stroke, relative to the node's top-left. */
  points?: [number, number][];
  stroke?: number;
  locked?: boolean;
  /** Font for text, note and shape cards; the board's font when unset. */
  font?: CardFont;
  border?: CardBorder;
  fill?: CardFill;
  /** Database page cards: which view to show, and how to lay it out. */
  viewId?: string;
  layout?: DatabaseLayout;
  /** Page cards: show the cover image on top. */
  cover?: boolean;
  /** Plugin cards: the registered card type ("pluginId/name") and its saved data. */
  cardType?: string;
  data?: Record<string, unknown>;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: Side;
  toSide?: Side;
  label?: string;
  color?: CardColor;
  style?: EdgeStyle;
  path?: EdgePathKind;
  fromEnd?: EdgeEnd;
  toEnd?: EdgeEnd;
}

export interface CanvasDoc {
  type: "canvas";
  version: 1;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  style?: CanvasStyle;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
export const GRID = 20;

/** Default sizes per kind, in world units. */
export const DEFAULT_SIZE: Record<NodeType, { width: number; height: number }> = {
  text: { width: 260, height: 120 },
  note: { width: 200, height: 200 },
  shape: { width: 180, height: 120 },
  page: { width: 300, height: 200 },
  image: { width: 320, height: 220 },
  link: { width: 300, height: 108 },
  embed: { width: 480, height: 310 },
  group: { width: 560, height: 400 },
  draw: { width: 1, height: 1 },
  custom: { width: 320, height: 220 },
  icon: { width: 96, height: 96 },
};

export const MIN_SIZE: Record<NodeType, { width: number; height: number }> = {
  text: { width: 80, height: 40 },
  note: { width: 100, height: 80 },
  shape: { width: 40, height: 40 },
  page: { width: 180, height: 64 },
  image: { width: 40, height: 40 },
  link: { width: 180, height: 64 },
  embed: { width: 200, height: 120 },
  group: { width: 120, height: 80 },
  draw: { width: 8, height: 8 },
  custom: { width: 80, height: 60 },
  icon: { width: 24, height: 24 },
};

export function emptyCanvas(): CanvasDoc {
  return { type: "canvas", version: 1, nodes: [], edges: [] };
}

let counter = 0;
export function newId(prefix = "n"): string {
  counter = (counter + 1) % 1296;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

// ---------------------------------------------------------------------------
// Parsing and saving

const NODE_TYPES = new Set<NodeType>(["text", "note", "shape", "page", "image", "link", "embed", "group", "draw", "custom", "icon"]);
const SIDES = new Set<Side>(["top", "right", "bottom", "left"]);

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

function cleanNode(raw: unknown): CanvasNode | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const type = v.type as NodeType;
  const id = str(v.id);
  if (!id || !NODE_TYPES.has(type)) return null;
  const size = DEFAULT_SIZE[type];
  const node: CanvasNode = {
    id,
    type,
    x: finite(v.x, 0),
    y: finite(v.y, 0),
    width: Math.max(1, finite(v.width, size.width)),
    height: Math.max(1, finite(v.height, size.height)),
  };
  const text = str(v.text);
  if (text !== undefined) node.text = text;
  const color = cleanColor(v.color);
  if (color) node.color = color;
  const shape = oneOf(v.shape, SHAPES);
  if (shape) node.shape = shape;
  const align = oneOf(v.align, ["left", "center", "right"] as const);
  if (align) node.align = align;
  if (typeof v.size === "number" && v.size >= 1 && v.size <= 4) node.size = Math.round(v.size);
  for (const key of ["pageId", "url", "name", "title", "label", "icon"] as const) {
    const value = str(v[key]);
    if (value !== undefined) node[key] = value;
  }
  if (Array.isArray(v.points)) {
    node.points = v.points
      .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map((p) => [p[0], p[1]]);
  }
  if (typeof v.stroke === "number" && v.stroke > 0) node.stroke = v.stroke;
  if (v.locked === true) node.locked = true;
  const font = oneOf(v.font, FONTS);
  if (font) node.font = font;
  const border = oneOf(v.border, BORDERS);
  if (border && border !== "solid") node.border = border;
  const fill = oneOf(v.fill, FILLS);
  if (fill && fill !== "solid") node.fill = fill;
  const viewId = str(v.viewId);
  if (viewId) node.viewId = viewId;
  const layout = oneOf(v.layout, ["table", "board", "list", "gallery"] as const);
  if (layout) node.layout = layout;
  if (v.cover === false || v.cover === true) node.cover = v.cover;
  const cardType = str(v.cardType);
  if (cardType) node.cardType = cardType;
  if (v.data && typeof v.data === "object" && !Array.isArray(v.data)) node.data = v.data as Record<string, unknown>;
  return node;
}

function cleanEdge(raw: unknown, ids: Set<string>): CanvasEdge | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const id = str(v.id);
  const fromNode = str(v.fromNode);
  const toNode = str(v.toNode);
  if (!id || !fromNode || !toNode || !ids.has(fromNode) || !ids.has(toNode)) return null;
  const edge: CanvasEdge = { id, fromNode, toNode };
  if (SIDES.has(v.fromSide as Side)) edge.fromSide = v.fromSide as Side;
  if (SIDES.has(v.toSide as Side)) edge.toSide = v.toSide as Side;
  const label = str(v.label);
  if (label) edge.label = label;
  const color = cleanColor(v.color);
  if (color) edge.color = color;
  const style = oneOf(v.style, ["solid", "dashed", "dotted"] as const);
  if (style && style !== "solid") edge.style = style;
  const path = oneOf(v.path, ["curve", "straight", "step"] as const);
  if (path && path !== "curve") edge.path = path;
  const fromEnd = oneOf(v.fromEnd, ["none", "arrow"] as const);
  if (fromEnd === "arrow") edge.fromEnd = "arrow";
  const toEnd = oneOf(v.toEnd, ["none", "arrow"] as const);
  if (toEnd === "none") edge.toEnd = "none";
  return edge;
}

/** Reads a stored body. Anything unreadable becomes an empty canvas. */
export function parseCanvas(json: string | null | undefined): CanvasDoc {
  if (!json || !json.trim()) return emptyCanvas();
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return emptyCanvas();
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyCanvas();
  const v = raw as Record<string, unknown>;
  const nodes: CanvasNode[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(v.nodes) ? v.nodes : []) {
    const node = cleanNode(item);
    if (node && !seen.has(node.id)) {
      seen.add(node.id);
      nodes.push(node);
    }
  }
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  for (const item of Array.isArray(v.edges) ? v.edges : []) {
    const edge = cleanEdge(item, seen);
    if (edge && !edgeIds.has(edge.id)) {
      edgeIds.add(edge.id);
      edges.push(edge);
    }
  }
  const style = cleanStyle(v.style);
  return style ? { type: "canvas", version: 1, nodes, edges, style } : { type: "canvas", version: 1, nodes, edges };
}

export function cleanStyle(raw: unknown): CanvasStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const v = raw as Record<string, unknown>;
  const style: CanvasStyle = {};
  const background = cleanColor(v.background);
  if (background) style.background = background;
  const pattern = oneOf(v.pattern, PATTERNS);
  if (pattern && pattern !== "dots") style.pattern = pattern;
  const cards = oneOf(v.cards, CARD_STYLES);
  if (cards && cards !== "soft") style.cards = cards;
  const corners = oneOf(v.corners, CORNERS);
  if (corners && corners !== "rounded") style.corners = corners;
  const font = oneOf(v.font, FONTS);
  if (font && font !== "ui") style.font = font;
  const edgePath = oneOf(v.edgePath, ["curve", "straight", "step"] as const);
  if (edgePath && edgePath !== "curve") style.edgePath = edgePath;
  const edgeStyle = oneOf(v.edgeStyle, ["solid", "dashed", "dotted"] as const);
  if (edgeStyle && edgeStyle !== "solid") style.edgeStyle = edgeStyle;
  if (typeof v.edgeWidth === "number" && v.edgeWidth >= 1 && v.edgeWidth <= 3 && v.edgeWidth !== 2) style.edgeWidth = Math.round(v.edgeWidth);
  const backdrop = cleanBackdrop(v.backdrop);
  if (backdrop) style.backdrop = backdrop;
  return Object.keys(style).length ? style : undefined;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function serializeCanvas(doc: CanvasDoc): string {
  return JSON.stringify({
    type: "canvas",
    version: 1,
    nodes: doc.nodes.map((node) => ({
      ...node,
      x: round(node.x),
      y: round(node.y),
      width: round(node.width),
      height: round(node.height),
      ...(node.points ? { points: node.points.map(([px, py]) => [round(px), round(py)]) } : {}),
    })),
    edges: doc.edges,
    ...(doc.style && Object.keys(doc.style).length ? { style: doc.style } : {}),
  });
}

// ---------------------------------------------------------------------------
// Geometry

export function rectOf(node: Rect): Rect {
  return { x: node.x, y: node.y, width: node.width, height: node.height };
}

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

export function pointIn(rect: Rect, p: Point, pad = 0): boolean {
  return p.x >= rect.x - pad && p.x <= rect.x + rect.width + pad && p.y >= rect.y - pad && p.y <= rect.y + rect.height + pad;
}

/** A rect from two corners, in any order. */
export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function center(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function snap(value: number, grid = GRID): number {
  return Math.round(value / grid) * grid;
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToWorld(view: Viewport, p: Point): Point {
  return { x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom };
}

export function worldToScreen(view: Viewport, p: Point): Point {
  return { x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y };
}

/** Zooms about a screen point, keeping the world point under it in place. */
export function zoomAt(view: Viewport, zoom: number, at: Point): Viewport {
  const next = clampZoom(zoom);
  const world = screenToWorld(view, at);
  return { zoom: next, x: at.x - world.x * next, y: at.y - world.y * next };
}

/** The viewport that shows rect inside a screen of the given size, with padding. */
export function fitRect(rect: Rect, screen: { width: number; height: number }, padding = 80, maxZoom = 1): Viewport {
  const width = Math.max(rect.width, 1);
  const height = Math.max(rect.height, 1);
  const zoom = clampZoom(Math.min((screen.width - padding * 2) / width, (screen.height - padding * 2) / height, maxZoom));
  return {
    zoom,
    x: screen.width / 2 - (rect.x + width / 2) * zoom,
    y: screen.height / 2 - (rect.y + height / 2) * zoom,
  };
}

// ---------------------------------------------------------------------------
// Connections

export function anchor(rect: Rect, side: Side): Point {
  switch (side) {
    case "top":
      return { x: rect.x + rect.width / 2, y: rect.y };
    case "bottom":
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
    case "left":
      return { x: rect.x, y: rect.y + rect.height / 2 };
    case "right":
      return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
  }
}

const NORMAL: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** The side of rect facing point p. */
export function sideFacing(rect: Rect, p: Point): Side {
  const c = center(rect);
  const dx = (p.x - c.x) / Math.max(rect.width, 1);
  const dy = (p.y - c.y) / Math.max(rect.height, 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

/** The pair of sides that makes the shortest, least crossing connection. */
export function bestSides(a: Rect, b: Rect): [Side, Side] {
  const ca = center(a);
  const cb = center(b);
  const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  if (gapX >= gapY) return cb.x >= ca.x ? ["right", "left"] : ["left", "right"];
  return cb.y >= ca.y ? ["bottom", "top"] : ["top", "bottom"];
}

export interface EdgeGeometry {
  d: string;
  start: Point;
  end: Point;
  /** Where the label sits. */
  mid: Point;
  /** Angles of the path at each end, pointing out of the path (radians). */
  startAngle: number;
  endAngle: number;
}

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** The path between two anchors leaving and entering along their sides. */
export function routeEdge(start: Point, startSide: Side, end: Point, endSide: Side | null, kind: EdgePathKind = "curve"): EdgeGeometry {
  const n0 = NORMAL[startSide];
  const n1 = endSide ? NORMAL[endSide] : { x: -(end.x - start.x), y: -(end.y - start.y) };
  const n1len = Math.hypot(n1.x, n1.y) || 1;
  const n1u = { x: n1.x / n1len, y: n1.y / n1len };
  if (kind === "straight") {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    return {
      d: `M${start.x},${start.y} L${end.x},${end.y}`,
      start,
      end,
      mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      startAngle: angle + Math.PI,
      endAngle: angle,
    };
  }
  if (kind === "step") {
    const pad = 24;
    const a = { x: start.x + n0.x * pad, y: start.y + n0.y * pad };
    const b = { x: end.x + n1u.x * pad, y: end.y + n1u.y * pad };
    const horizontal = startSide === "left" || startSide === "right";
    const points = horizontal
      ? [start, a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b, end]
      : [start, a, { x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }, b, end];
    const d = points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
    const mid = { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 };
    return { d, start, end, mid, startAngle: Math.atan2(-n0.y, -n0.x), endAngle: Math.atan2(-n1u.y, -n1u.x) };
  }
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const pull = Math.min(Math.max(dist * 0.45, 40), 260);
  const c1 = { x: start.x + n0.x * pull, y: start.y + n0.y * pull };
  const c2 = { x: end.x + n1u.x * pull, y: end.y + n1u.y * pull };
  return {
    d: `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`,
    start,
    end,
    mid: cubicPoint(start, c1, c2, end, 0.5),
    startAngle: Math.atan2(start.y - c1.y, start.x - c1.x),
    endAngle: Math.atan2(end.y - c2.y, end.x - c2.x),
  };
}

export function edgeGeometry(edge: CanvasEdge, from: Rect, to: Rect): EdgeGeometry {
  const [autoFrom, autoTo] = bestSides(from, to);
  const fromSide = edge.fromSide ?? autoFrom;
  const toSide = edge.toSide ?? autoTo;
  return routeEdge(anchor(from, fromSide), fromSide, anchor(to, toSide), toSide, edge.path ?? "curve");
}

/** Distance from p to the sampled path of an edge (for hit tests and marquee). */
export function edgeSamples(geometry: EdgeGeometry, edge: CanvasEdge, from: Rect, to: Rect, count = 24): Point[] {
  const [autoFrom, autoTo] = bestSides(from, to);
  const fromSide = edge.fromSide ?? autoFrom;
  const toSide = edge.toSide ?? autoTo;
  const kind = edge.path ?? "curve";
  if (kind !== "curve") {
    const nums = geometry.d.match(/-?\d+(\.\d+)?(e-?\d+)?/g)?.map(Number) ?? [];
    const pts: Point[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
    const out: Point[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      for (let s = 0; s < 8; s++) {
        const t = s / 8;
        out.push({ x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t });
      }
    }
    out.push(pts[pts.length - 1] ?? geometry.end);
    return out;
  }
  const start = anchor(from, fromSide);
  const end = anchor(to, toSide);
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const pull = Math.min(Math.max(dist * 0.45, 40), 260);
  const c1 = { x: start.x + NORMAL[fromSide].x * pull, y: start.y + NORMAL[fromSide].y * pull };
  const c2 = { x: end.x + NORMAL[toSide].x * pull, y: end.y + NORMAL[toSide].y * pull };
  const out: Point[] = [];
  for (let i = 0; i <= count; i++) out.push(cubicPoint(start, c1, c2, end, i / count));
  return out;
}

export function distanceToSamples(samples: Point[], p: Point): number {
  let best = Infinity;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** An arrowhead triangle at a tip, pointing along angle. */
export function arrowHead(tip: Point, angle: number, size = 11): string {
  const spread = 0.42;
  const a = { x: tip.x - size * Math.cos(angle - spread), y: tip.y - size * Math.sin(angle - spread) };
  const b = { x: tip.x - size * Math.cos(angle + spread), y: tip.y - size * Math.sin(angle + spread) };
  return `M${a.x},${a.y} L${tip.x},${tip.y} L${b.x},${b.y} Z`;
}

// ---------------------------------------------------------------------------
// Snapping

export interface Guide {
  axis: "x" | "y";
  /** The guide's position on its axis. */
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/**
 * Snaps a moving box to the edges and centers of the others within threshold
 * (world units). Returns the correction to add and the guides to draw.
 */
export function snapToOthers(moving: Rect, others: Rect[], threshold: number): SnapResult {
  const xs = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const ys = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  let bestX: { delta: number; at: number } | null = null;
  let bestY: { delta: number; at: number } | null = null;
  for (const other of others) {
    const oxs = [other.x, other.x + other.width / 2, other.x + other.width];
    const oys = [other.y, other.y + other.height / 2, other.y + other.height];
    for (const mx of xs)
      for (const ox of oxs) {
        const delta = ox - mx;
        if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) bestX = { delta, at: ox };
      }
    for (const my of ys)
      for (const oy of oys) {
        const delta = oy - my;
        if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) bestY = { delta, at: oy };
      }
  }
  const dx = bestX?.delta ?? 0;
  const dy = bestY?.delta ?? 0;
  const snapped = { x: moving.x + dx, y: moving.y + dy, width: moving.width, height: moving.height };
  const guides: Guide[] = [];
  if (bestX) {
    const at = bestX.at;
    const matching = others.filter((o) => [o.x, o.x + o.width / 2, o.x + o.width].some((v) => Math.abs(v - at) < 0.5));
    const span = unionRect([snapped, ...matching])!;
    guides.push({ axis: "x", at, from: span.y, to: span.y + span.height });
  }
  if (bestY) {
    const at = bestY.at;
    const matching = others.filter((o) => [o.y, o.y + o.height / 2, o.y + o.height].some((v) => Math.abs(v - at) < 0.5));
    const span = unionRect([snapped, ...matching])!;
    guides.push({ axis: "y", at, from: span.x, to: span.x + span.width });
  }
  return { dx, dy, guides };
}

// ---------------------------------------------------------------------------
// Editing operations

export function nodeById(doc: CanvasDoc, id: string): CanvasNode | undefined {
  return doc.nodes.find((node) => node.id === id);
}

export function updateNodes(doc: CanvasDoc, ids: Iterable<string>, patch: Partial<CanvasNode> | ((node: CanvasNode) => Partial<CanvasNode>)): CanvasDoc {
  const set = new Set(ids);
  if (!set.size) return doc;
  return {
    ...doc,
    nodes: doc.nodes.map((node) => (set.has(node.id) ? { ...node, ...(typeof patch === "function" ? patch(node) : patch) } : node)),
  };
}

export function updateEdges(doc: CanvasDoc, ids: Iterable<string>, patch: Partial<CanvasEdge>): CanvasDoc {
  const set = new Set(ids);
  if (!set.size) return doc;
  return { ...doc, edges: doc.edges.map((edge) => (set.has(edge.id) ? { ...edge, ...patch } : edge)) };
}

export function removeItems(doc: CanvasDoc, nodeIds: Iterable<string>, edgeIds: Iterable<string> = []): CanvasDoc {
  const nodes = new Set(nodeIds);
  const edges = new Set(edgeIds);
  return {
    ...doc,
    nodes: doc.nodes.filter((node) => !nodes.has(node.id)),
    edges: doc.edges.filter((edge) => !edges.has(edge.id) && !nodes.has(edge.fromNode) && !nodes.has(edge.toNode)),
  };
}

/** Nodes lying wholly inside a group, nested groups included. */
export function groupContents(doc: CanvasDoc, groupId: string): string[] {
  const group = nodeById(doc, groupId);
  if (!group || group.type !== "group") return [];
  return doc.nodes.filter((node) => node.id !== groupId && contains(rectOf(group), rectOf(node))).map((node) => node.id);
}

/** Ids that move with a selection: the selection plus every group's contents. */
export function withGroupContents(doc: CanvasDoc, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (const id of [...out]) {
    const node = nodeById(doc, id);
    if (node?.type === "group") for (const inner of groupContents(doc, id)) out.add(inner);
  }
  return out;
}

export function moveNodes(doc: CanvasDoc, ids: Iterable<string>, dx: number, dy: number): CanvasDoc {
  if (!dx && !dy) return doc;
  return updateNodes(doc, ids, (node) => (node.locked ? {} : { x: node.x + dx, y: node.y + dy }));
}

/** Groups first so they sit behind, then everything else in stacking order. */
export function paintOrder(doc: CanvasDoc): CanvasNode[] {
  return [...doc.nodes.filter((n) => n.type === "group"), ...doc.nodes.filter((n) => n.type !== "group")];
}

export function bringToFront(doc: CanvasDoc, ids: Iterable<string>): CanvasDoc {
  const set = new Set(ids);
  return { ...doc, nodes: [...doc.nodes.filter((n) => !set.has(n.id)), ...doc.nodes.filter((n) => set.has(n.id))] };
}

export function sendToBack(doc: CanvasDoc, ids: Iterable<string>): CanvasDoc {
  const set = new Set(ids);
  return { ...doc, nodes: [...doc.nodes.filter((n) => set.has(n.id)), ...doc.nodes.filter((n) => !set.has(n.id))] };
}

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export function alignNodes(doc: CanvasDoc, ids: string[], mode: AlignMode): CanvasDoc {
  const nodes = doc.nodes.filter((n) => ids.includes(n.id) && !n.locked);
  const box = unionRect(nodes);
  if (!box || nodes.length < 2) return doc;
  return updateNodes(
    doc,
    nodes.map((n) => n.id),
    (n) => {
      switch (mode) {
        case "left":
          return { x: box.x };
        case "right":
          return { x: box.x + box.width - n.width };
        case "hcenter":
          return { x: box.x + box.width / 2 - n.width / 2 };
        case "top":
          return { y: box.y };
        case "bottom":
          return { y: box.y + box.height - n.height };
        case "vcenter":
          return { y: box.y + box.height / 2 - n.height / 2 };
      }
    },
  );
}

/** Spreads nodes so the gaps between them are equal along an axis. */
export function distributeNodes(doc: CanvasDoc, ids: string[], axis: "x" | "y"): CanvasDoc {
  const nodes = doc.nodes.filter((n) => ids.includes(n.id) && !n.locked);
  if (nodes.length < 3) return doc;
  const pos = (n: Rect) => (axis === "x" ? n.x : n.y);
  const len = (n: Rect) => (axis === "x" ? n.width : n.height);
  const sorted = [...nodes].sort((a, b) => pos(a) - pos(b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const total = sorted.reduce((sum, n) => sum + len(n), 0);
  const gap = (pos(last) + len(last) - pos(first) - total) / (sorted.length - 1);
  const placed = new Map<string, number>();
  let at = pos(first);
  for (const n of sorted) {
    placed.set(n.id, at);
    at += len(n) + gap;
  }
  return updateNodes(doc, placed.keys(), (n) => (axis === "x" ? { x: placed.get(n.id)! } : { y: placed.get(n.id)! }));
}

/** Lays nodes out in a tidy grid in their current reading order. */
export function tidyNodes(doc: CanvasDoc, ids: string[], gap = 40): CanvasDoc {
  const nodes = doc.nodes.filter((n) => ids.includes(n.id) && !n.locked && n.type !== "group");
  const box = unionRect(nodes);
  if (!box || nodes.length < 2) return doc;
  const sorted = readingOrder(nodes);
  const columns = Math.max(1, Math.round(Math.sqrt(sorted.length * 1.6)));
  const colWidth = Math.max(...sorted.map((n) => n.width));
  const rows: CanvasNode[][] = [];
  sorted.forEach((n, i) => {
    (rows[Math.floor(i / columns)] ??= []).push(n);
  });
  const placed = new Map<string, Point>();
  let y = box.y;
  for (const row of rows) {
    row.forEach((n, i) => placed.set(n.id, { x: box.x + i * (colWidth + gap), y }));
    y += Math.max(...row.map((n) => n.height)) + gap;
  }
  return updateNodes(doc, placed.keys(), (n) => placed.get(n.id)!);
}

/** A group framing the given nodes, placed behind them. */
export function groupAround(doc: CanvasDoc, ids: string[], label = "Group"): { doc: CanvasDoc; id: string } | null {
  const box = unionRect(doc.nodes.filter((n) => ids.includes(n.id)));
  if (!box) return null;
  const pad = 40;
  const group: CanvasNode = {
    id: newId("g"),
    type: "group",
    x: box.x - pad,
    y: box.y - pad - 24,
    width: box.width + pad * 2,
    height: box.height + pad * 2 + 24,
    label,
  };
  return { doc: { ...doc, nodes: [group, ...doc.nodes] }, id: group.id };
}

/** Reading order: rows top to bottom (by overlapping bands), then left to right. */
export function readingOrder<T extends Rect>(nodes: T[]): T[] {
  return [...nodes].sort((a, b) => {
    const overlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (overlap > Math.min(a.height, b.height) / 2) return a.x - b.x;
    return a.y - b.y || a.x - b.x;
  });
}

// ---------------------------------------------------------------------------
// Copy and paste

export const CANVAS_MIME = "application/x-noteral-canvas";

export interface Clip {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/** The selected nodes (groups bring their contents) and the edges between them. */
export function clipOf(doc: CanvasDoc, ids: Iterable<string>): Clip {
  const all = withGroupContents(doc, ids);
  return {
    nodes: doc.nodes.filter((n) => all.has(n.id)),
    edges: doc.edges.filter((e) => all.has(e.fromNode) && all.has(e.toNode)),
  };
}

/** New copies of a clip with fresh ids, placed so its box starts at `at` (or offset). */
export function placeClip(clip: Clip, offset: Point): Clip {
  const ids = new Map<string, string>();
  const nodes = clip.nodes.map((n) => {
    const id = newId(n.type === "group" ? "g" : "n");
    ids.set(n.id, id);
    return { ...n, id, x: n.x + offset.x, y: n.y + offset.y, locked: undefined };
  });
  const edges = clip.edges
    .filter((e) => ids.has(e.fromNode) && ids.has(e.toNode))
    .map((e) => ({ ...e, id: newId("e"), fromNode: ids.get(e.fromNode)!, toNode: ids.get(e.toNode)! }));
  return { nodes: nodes.map(stripUndefined), edges };
}

function stripUndefined<T extends object>(value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as T;
}

export function parseClip(json: string): Clip | null {
  try {
    const raw = JSON.parse(json) as { nodes?: unknown; edges?: unknown };
    const doc = parseCanvas(JSON.stringify({ type: "canvas", nodes: raw.nodes, edges: raw.edges }));
    return doc.nodes.length ? { nodes: doc.nodes, edges: doc.edges } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Text the rest of the app reads

export function nodeText(node: CanvasNode): string {
  switch (node.type) {
    case "text":
    case "note":
    case "shape":
      return node.text ?? "";
    case "group":
      return node.label ?? "";
    case "link":
    case "embed":
      return [node.title, node.url].filter(Boolean).join(" ");
    case "image":
      return node.name ?? "";
    case "custom":
      return typeof node.data?.text === "string" ? node.data.text : node.title ?? "";
    case "icon":
      return node.label ?? "";
    default:
      return "";
  }
}

export interface CanvasStats {
  wordCount: number;
  blockCount: number;
  text: string;
  outline: { id: string; text: string; level: number }[];
}

function words(text: string): number {
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu);
  return m ? m.length : 0;
}

/** Strips the Markdown that does not count as words. */
function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|-\s\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]/g, "");
}

export function canvasStats(doc: CanvasDoc, titleOf: (pageId: string) => string = () => ""): CanvasStats {
  const ordered = readingOrder(doc.nodes);
  const parts: string[] = [];
  const outline: CanvasStats["outline"] = [];
  for (const node of ordered) {
    const text = node.type === "page" ? titleOf(node.pageId ?? "") : nodeText(node);
    if (text.trim()) parts.push(plain(text));
    if (node.type === "group" && node.label?.trim()) outline.push({ id: node.id, text: node.label.trim(), level: 1 });
    if (node.type === "text" || node.type === "note" || node.type === "shape") {
      const heading = (node.text ?? "").match(/^\s{0,3}(#{1,3})\s+(.+)$/m);
      if (heading) outline.push({ id: node.id, text: heading[2].trim(), level: Math.min(3, heading[1].length + 1) });
    }
  }
  for (const edge of doc.edges) if (edge.label?.trim()) parts.push(edge.label);
  const text = parts.join("\n");
  return { wordCount: words(text), blockCount: doc.nodes.length, text, outline };
}

/** The canvas as a Markdown outline, for copy as Markdown and the assistant. */
export function canvasToMarkdown(doc: CanvasDoc, titleOf: (pageId: string) => string = () => ""): string {
  const out: string[] = [];
  const names = new Map<string, string>();
  for (const node of readingOrder(doc.nodes)) {
    switch (node.type) {
      case "group":
        if (node.label?.trim()) out.push(`## ${node.label.trim()}`);
        names.set(node.id, node.label?.trim() || "Group");
        break;
      case "text":
      case "note":
      case "shape":
        if (node.text?.trim()) out.push(node.text.trim());
        names.set(node.id, firstLine(node.text ?? ""));
        break;
      case "page": {
        const title = titleOf(node.pageId ?? "") || "Untitled";
        out.push(`[${title}](noteral://page/${node.pageId})`);
        names.set(node.id, title);
        break;
      }
      case "link":
      case "embed":
        if (node.url) out.push(`[${node.title?.trim() || node.url}](${node.url})`);
        names.set(node.id, node.title?.trim() || node.url || "Link");
        break;
      case "custom": {
        const text = nodeText(node);
        if (text.trim()) out.push(text.trim());
        names.set(node.id, firstLine(text) || node.title || "Card");
        break;
      }
      case "icon": {
        const glyph = node.icon?.startsWith("emoji:") ? node.icon.slice(6) : "";
        const line = [glyph, node.label?.trim()].filter(Boolean).join(" ");
        if (line) out.push(line);
        names.set(node.id, line || "Icon");
        break;
      }
      case "image":
        if (node.url) out.push(`![${node.name ?? ""}](${node.url})`);
        names.set(node.id, node.name || "Image");
        break;
    }
  }
  const links = doc.edges
    .filter((e) => names.get(e.fromNode) && names.get(e.toNode))
    .map((e) => `- ${names.get(e.fromNode)} → ${names.get(e.toNode)}${e.label ? ` (${e.label})` : ""}`);
  if (links.length) out.push("### Connections", links.join("\n"));
  return out.join("\n\n");
}

export function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return plain(line).trim().slice(0, 80);
}

/** Nodes whose text contains the query, in reading order. */
export function findNodes(doc: CanvasDoc, query: string, titleOf: (pageId: string) => string = () => ""): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return readingOrder(doc.nodes)
    .filter((n) => (n.type === "page" ? titleOf(n.pageId ?? "") : nodeText(n)).toLowerCase().includes(q))
    .map((n) => n.id);
}

/** Replaces text in cards and group labels; returns the new doc and the count. */
export function replaceInCanvas(doc: CanvasDoc, query: string, replacement: string, onlyId?: string): { doc: CanvasDoc; count: number } {
  const q = query.trim();
  if (!q) return { doc, count: 0 };
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let count = 0;
  const swap = (value: string | undefined) => {
    if (!value) return value;
    return value.replace(pattern, () => {
      count++;
      return replacement;
    });
  };
  const nodes = doc.nodes.map((n) => {
    if (onlyId && n.id !== onlyId) return n;
    if (n.type === "text" || n.type === "note" || n.type === "shape") return { ...n, text: swap(n.text) };
    if (n.type === "group") return { ...n, label: swap(n.label) };
    return n;
  });
  return { doc: count ? { ...doc, nodes } : doc, count };
}

// ---------------------------------------------------------------------------
// JSON Canvas (jsoncanvas.org) import and export

const JSON_CANVAS_COLORS: Partial<Record<Tone, string>> = { red: "1", orange: "2", yellow: "3", green: "4", blue: "5", purple: "6" };
const FROM_JSON_CANVAS: Record<string, Tone> = { "1": "red", "2": "orange", "3": "yellow", "4": "green", "5": "blue", "6": "purple" };

function jsonCanvasColor(color: CardColor | undefined): string | undefined {
  if (!color) return undefined;
  return isHexColor(color) ? color : JSON_CANVAS_COLORS[color];
}

function fromJsonCanvasColor(value: unknown): CardColor | undefined {
  if (typeof value !== "string") return undefined;
  return FROM_JSON_CANVAS[value] ?? (isHexColor(value) ? cleanColor(value) : undefined);
}

export function toJsonCanvas(doc: CanvasDoc, titleOf: (pageId: string) => string = () => ""): string {
  const nodes = doc.nodes
    .filter((n) => n.type !== "draw")
    .map((n): Record<string, unknown> => {
      const base: Record<string, unknown> = { id: n.id, x: Math.round(n.x), y: Math.round(n.y), width: Math.round(n.width), height: Math.round(n.height) };
      const color = jsonCanvasColor(n.color);
      if (color) base.color = color;
      switch (n.type) {
        case "group":
          return { ...base, type: "group", label: n.label ?? "" };
        case "link":
        case "embed":
          return { ...base, type: "link", url: n.url ?? "" };
        case "image":
          return { ...base, type: "file", file: n.url ?? n.name ?? "" };
        case "page":
          return { ...base, type: "file", file: `${titleOf(n.pageId ?? "") || "Untitled"}.md` };
        case "icon":
          return { ...base, type: "text", text: [n.icon?.startsWith("emoji:") ? n.icon.slice(6) : "", n.label ?? ""].filter(Boolean).join(" ") };
        default:
          return { ...base, type: "text", text: n.text ?? "" };
      }
    });
  const kept = new Set(doc.nodes.filter((n) => n.type !== "draw").map((n) => n.id));
  const edges = doc.edges
    .filter((e) => kept.has(e.fromNode) && kept.has(e.toNode))
    .map((e) => {
      const out: Record<string, unknown> = { id: e.id, fromNode: e.fromNode, toNode: e.toNode };
      if (e.fromSide) out.fromSide = e.fromSide;
      if (e.toSide) out.toSide = e.toSide;
      if (e.fromEnd === "arrow") out.fromEnd = "arrow";
      if (e.toEnd === "none") out.toEnd = "none";
      const color = jsonCanvasColor(e.color);
      if (color) out.color = color;
      if (e.label) out.label = e.label;
      return out;
    });
  return JSON.stringify({ nodes, edges }, null, "\t");
}

/** Reads a .canvas file. Null when it is not one. */
export function fromJsonCanvas(json: string): CanvasDoc | null {
  let raw: { nodes?: unknown; edges?: unknown };
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.nodes)) return null;
  const nodes: CanvasNode[] = [];
  for (const item of raw.nodes as Record<string, unknown>[]) {
    if (!item || typeof item !== "object" || typeof item.id !== "string") continue;
    const base = {
      id: item.id,
      x: finite(item.x, 0),
      y: finite(item.y, 0),
      width: finite(item.width, 250),
      height: finite(item.height, 140),
      ...(fromJsonCanvasColor(item.color) ? { color: fromJsonCanvasColor(item.color) } : {}),
    };
    switch (item.type) {
      case "group":
        nodes.push({ ...base, type: "group", label: str(item.label) ?? "" });
        break;
      case "link": {
        const url = str(item.url) ?? "";
        nodes.push({ ...base, type: embedOf(url) ? "embed" : "link", url });
        break;
      }
      case "file": {
        const file = str(item.file) ?? "";
        if (/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(file) && /^(https?:|data:|\/)/.test(file)) nodes.push({ ...base, type: "image", url: file, name: file.split("/").pop() });
        else nodes.push({ ...base, type: "text", text: `**${file.split("/").pop()?.replace(/\.md$/i, "") ?? file}**` });
        break;
      }
      default:
        nodes.push({ ...base, type: "text", text: str(item.text) ?? "" });
    }
  }
  const doc = parseCanvas(JSON.stringify({ type: "canvas", nodes, edges: raw.edges ?? [] }));
  // JSON Canvas colors edges with the same codes.
  const rawEdges = Array.isArray(raw.edges) ? (raw.edges as Record<string, unknown>[]) : [];
  doc.edges = doc.edges.map((edge) => {
    const source = rawEdges.find((e) => e && e.id === edge.id);
    const color = fromJsonCanvasColor(source?.color);
    return color ? { ...edge, color } : edge;
  });
  return doc;
}

// ---------------------------------------------------------------------------
// Freehand strokes

/** Drops points that add nothing (Ramer–Douglas–Peucker). */
export function simplifyStroke(points: [number, number][], tolerance = 1.2): [number, number][] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    const [ax, ay] = points[start];
    const [bx, by] = points[end];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let worst = -1;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = Math.abs(dy * points[i][0] - dx * points[i][1] + bx * ay - by * ax) / len;
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > tolerance && index > 0) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** A smooth SVG path through stroke points (quadratic curves through midpoints). */
export function strokePath(points: [number, number][]): string {
  if (!points.length) return "";
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${x},${y} L${x + 0.01},${y + 0.01}`;
  }
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += ` Q${x},${y} ${(x + nx) / 2},${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  d += ` L${last[0]},${last[1]}`;
  return d;
}

/** A stroke in world coordinates as a draw node that fits it. */
export function strokeNode(world: [number, number][], stroke: number, color?: CardColor): CanvasNode | null {
  if (!world.length) return null;
  const simple = simplifyStroke(world);
  const xs = simple.map((p) => p[0]);
  const ys = simple.map((p) => p[1]);
  const pad = stroke;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  const width = Math.max(...xs) - Math.min(...xs) + pad * 2;
  const height = Math.max(...ys) - Math.min(...ys) + pad * 2;
  return {
    id: newId("d"),
    type: "draw",
    x,
    y,
    width: Math.max(width, 2),
    height: Math.max(height, 2),
    points: simple.map(([px, py]) => [px - x, py - y]),
    stroke,
    ...(color && color !== "default" ? { color } : {}),
  };
}

/** Scales a stroke's points with its box when it is resized. */
export function scalePoints(node: CanvasNode, width: number, height: number): [number, number][] | undefined {
  if (!node.points) return undefined;
  const sx = width / Math.max(node.width, 1);
  const sy = height / Math.max(node.height, 1);
  return node.points.map(([x, y]) => [x * sx, y * sy]);
}

// ---------------------------------------------------------------------------
// Undo history

export class History {
  private past: string[] = [];
  private future: string[] = [];
  constructor(private readonly limit = 200) {}

  /** Records the state before a change. */
  push(before: string) {
    if (this.past[this.past.length - 1] === before) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(current: string): string | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: string): string | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    return next;
  }

  /** Forgets the last recorded change when it is the given state (a change that came to nothing). */
  discard(before: string) {
    if (this.past[this.past.length - 1] === before) this.past.pop();
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }
}

// ---------------------------------------------------------------------------
// Links

/** A web address in pasted or dropped text, when that is all the text is. */
export function urlIn(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    return new URL(t).toString();
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const TASK_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** Ticks or unticks the `index`th task (`- [ ]`) in Markdown, skipping code blocks. Null when there is no such task. */
export function toggleTask(text: string, index: number): string | null {
  if (index < 0) return null;
  const lines = text.split("\n");
  let fence: string | null = null;
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const fenceMark = /^\s*(```|~~~)/.exec(lines[i])?.[1];
    if (fenceMark) {
      if (fence === null) fence = fenceMark;
      else if (fence === fenceMark) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const match = TASK_LINE.exec(lines[i]);
    if (!match) continue;
    if (seen++ !== index) continue;
    lines[i] = lines[i].replace(TASK_LINE, (_all, open: string, mark: string, close: string) => `${open}${mark === " " ? "x" : " "}${close}`);
    return lines.join("\n");
  }
  return null;
}

/** A card that is only a to-do list: an optional title line, then task lines. */
export interface Checklist {
  title: string;
  items: { checked: boolean; text: string; indent: number }[];
}

const CHECKLIST_ITEM = /^( *)[-*+]\s+\[([ xX])\](?:\s(.*))?$/;

/**
 * Reads a card's Markdown as a checklist, or null when it holds anything else
 * (prose, other lists, code). The title may be plain, **bold** or a heading.
 */
export function parseChecklist(text: string): Checklist | null {
  const lines = text.replace(/\s+$/, "").split("\n");
  let title = "";
  let start = 0;
  if (lines.length && !CHECKLIST_ITEM.test(lines[0])) {
    const first = lines[0].trim();
    const bold = /^\*\*(.*)\*\*$/.exec(first) ?? /^#{1,4}\s+(.*)$/.exec(first);
    title = (bold ? bold[1] : first).trim();
    if (!title || /[*_`[\]<>|]/.test(title)) return null;
    start = 1;
  }
  const items: Checklist["items"] = [];
  for (let i = start; i < lines.length; i++) {
    const match = CHECKLIST_ITEM.exec(lines[i]);
    if (!match) return null;
    items.push({ checked: match[2] !== " ", text: match[3] ?? "", indent: Math.min(3, Math.floor(match[1].length / 2)) });
  }
  return items.length ? { title, items } : null;
}

/** Writes a checklist back as Markdown, the form parseChecklist reads. */
export function formatChecklist(list: Checklist): string {
  const head = list.title.trim() ? [`**${list.title.trim()}**`] : [];
  const rows = list.items.map((item) => `${"  ".repeat(item.indent)}- [${item.checked ? "x" : " "}] ${item.text}`);
  return [...head, ...rows].join("\n");
}

/** Done and total tasks in Markdown text. */
export function taskProgress(text: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const fenceMark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (fenceMark) {
      fence = fence === null ? fenceMark : fence === fenceMark ? null : fence;
      continue;
    }
    if (fence !== null) continue;
    const match = TASK_LINE.exec(line);
    if (!match) continue;
    total++;
    if (match[2] !== " ") done++;
  }
  return { done, total };
}
