import {
  Clipboard,
  ClipboardCopy,
  Copy,
  Download,
  PencilLine,
  ExternalLink,
  FileText,
  Frame,
  Grid3x3,
  Image as ImageIcon,
  Link2,
  Lock,
  LockOpen,
  Magnet,
  Maximize,
  Ellipsis,
  Scissors,
  Shapes,
  PanelTopClose,
  PanelTopOpen,
  Sparkles,
  SquareDashedMousePointer,
  StickyNote,
  Trash2,
  Type,
  Ungroup,
  Upload,
  ArrowLeftRight,
  PlaySquare,
  Palette,
  Presentation,
  LayoutTemplate,
  ChevronLeft,
  ChevronRight,
  X,
  Puzzle,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "../../lib/api";
import { fileToBase64 } from "../../lib/base64";
import { editorBridge, PAGE_MIME, PAGES_MIME, type EditorHandle } from "../../lib/editorBridge";
import { openMarkdownLink } from "../../lib/links";
import { blocksToReadableMarkdown, type JsonBlock } from "../../lib/markdownDoc";
import { openPageOrExplain } from "../../lib/mentions";
import { parsePageHref } from "../../lib/pageHref";
import { useAppStore, type LoadedDocument } from "../../store";
import { CARD_SIZE, useContributions } from "../../lib/contributions";
import { Popover } from "../database/Popover";
import { KindIcon } from "../KindIcon";
import { PageIcon } from "../PageIcon";
import { PagePickerDialog } from "../PagePickerDialog";
import { FindBar, MenuItem, Minimap, SelectionBar, ToneSwatches, ToolBar, ZoomBar, type SelectionActions, type Tool } from "./CanvasChrome";
import { CANVAS_PALETTE_MIME, registerCanvasHost, touchCanvasHost, type CanvasCommand } from "./canvasBridge";
import { parsePaletteKey } from "./canvasPalette";
import { CANVAS_AI_ACTIONS, TEMPLATE_AI_PROMPT, type CanvasAiAction } from "./canvasAi";
import { AlignLeft, ChartGantt, CircleHelp, Grid2x2, Lightbulb, ListTodo, MessageSquare, Network, PenLine, Columns3, Smile, Waypoints, Workflow } from "lucide-react";
import { draftInAssistant, sendToAssistant } from "../../assistant/quickActions";
import { toggleAssistant } from "../../assistant/open";
import { NodeView, PROVIDER_NAMES, doubleClickTarget } from "./CanvasNodes";
import { templateSize } from "./canvasTemplates";
import { findTemplate, loadUserTemplates, userTemplates, type TemplateEntry } from "./canvasUserTemplates";
import { TemplateMenu } from "./CanvasTemplateMenu";
import { BoardBackdrop, CanvasStylePanel, canvasStyleProps } from "./CanvasStylePanel";
import {
  CANVAS_MIME,
  DEFAULT_SIZE,
  GRID,
  History,
  MIN_SIZE,
  alignNodes,
  anchor,
  arrowHead,
  bringToFront,
  canvasStats,
  canvasToMarkdown,
  clampZoom,
  clipOf,
  distributeNodes,
  edgeGeometry,
  edgeSamples,
  distanceToSamples,
  findNodes,
  fitRect,
  fromJsonCanvas,
  groupAround,
  hostOf,
  intersects,
  contains,
  newId,
  nodeById,
  paintOrder,
  parseCanvas,
  parseClip,
  placeClip,
  rectFromPoints,
  rectOf,
  removeItems,
  replaceInCanvas,
  routeEdge,
  scalePoints,
  screenToWorld,
  sendToBack,
  serializeCanvas,
  sideFacing,
  snap,
  snapToOthers,
  strokeNode,
  strokePath,
  tidyNodes,
  toJsonCanvas,
  unionRect,
  updateEdges,
  updateNodes,
  urlIn,
  withGroupContents,
  zoomAt,
  cleanStyle,
  type CanvasStyle,
  embedOf,
  embedSize,
  toneClass,
  toneVars,
  type CanvasDoc,
  type CanvasEdge,
  type CanvasNode,
  type Clip,
  type Guide,
  type NodeType,
  type Point,
  type Rect,
  type ShapeKind,
  type Side,
  type CardColor,
  type Viewport,
  toggleTask,
} from "./canvasModel";

// ---------------------------------------------------------------------------
// Preferences kept per person, in this browser

interface Prefs {
  grid: boolean;
  snap: boolean;
  minimap: boolean;
  /** Toolbars, zoom and header hidden: just the board. Ctrl+. toggles. */
  hideUi: boolean;
}

const PREFS_KEY = "noteral:canvas-prefs";
const VIEW_KEY = (pageId: string) => `noteral:canvas-view:${pageId}`;

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    return { grid: raw.grid !== false, snap: raw.snap === true, minimap: raw.minimap === true, hideUi: raw.hideUi === true };
  } catch {
    return { grid: true, snap: false, minimap: false, hideUi: false };
  }
}

function writePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private windows: the preference lasts for this session only.
  }
}

function readView(pageId: string): Viewport | null {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY(pageId)) ?? "null") as Viewport | null;
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.zoom)) return { x: raw.x, y: raw.y, zoom: clampZoom(raw.zoom) };
  } catch {
    // Unreadable: fit the content instead.
  }
  return null;
}

function writeView(pageId: string, view: Viewport) {
  try {
    localStorage.setItem(VIEW_KEY(pageId), JSON.stringify({ x: Math.round(view.x), y: Math.round(view.y), zoom: Math.round(view.zoom * 1000) / 1000 }));
  } catch {
    // Not kept; the canvas fits its content next time.
  }
}

// ---------------------------------------------------------------------------
// Gestures

type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

type Gesture =
  | { kind: "pan"; startX: number; startY: number; view: Viewport }
  | {
      kind: "move";
      start: Point;
      startScreen: Point;
      before: CanvasDoc;
      ids: string[];
      base: Map<string, Point>;
      box: Rect;
      moved: boolean;
      duplicate: boolean;
      clickedId: string;
      others: Rect[];
    }
  | { kind: "resize"; handle: Handle; start: Point; before: CanvasDoc; node: CanvasNode }
  | { kind: "marquee"; start: Point; additive: boolean; base: Set<string> }
  | { kind: "connect"; from: string; side: Side; before: CanvasDoc; startScreen: Point }
  | { kind: "create"; type: NodeType; start: Point }
  | { kind: "draw"; points: [number, number][] }
  | { kind: "erase"; before: CanvasDoc; removed: boolean };

interface ConnectDraft {
  from: string;
  side: Side;
  to: Point;
  target: string | null;
}

interface MenuState {
  x: number;
  y: number;
  world: Point;
  nodeId?: string;
  edgeId?: string;
}

interface FindState {
  open: boolean;
  query: string;
  replace: string | null;
  index: number;
  focusKey: number;
}

const TEXT_TYPES = new Set<NodeType>(["text", "note", "shape"]);
const CREATE_TOOLS: Partial<Record<Tool, NodeType>> = { text: "text", note: "note", shape: "shape", group: "group" };
const AI_ICONS: Record<string, typeof Sparkles> = {
  brainstorm: Lightbulb,
  mindmap: Network,
  flow: Workflow,
  kanban: Columns3,
  timeline: ChartGantt,
  swot: Grid2x2,
  "summarize-all": AlignLeft,
  "organize-all": Frame,
  "connect-all": Waypoints,
  "next-all": ListTodo,
  expand: Network,
  summarize: AlignLeft,
  organize: Frame,
  todo: ListTodo,
  rewrite: PenLine,
  connect: Waypoints,
  questions: CircleHelp,
};

function AiIcon({ id }: { id: string }) {
  const Icon = AI_ICONS[id] ?? Sparkles;
  return <Icon size={15} />;
}

/** A new to-do card's text: the caret lands after the first box. */
const TODO_STARTER = "**To do**\n- [ ] ";

const TOOL_KEYS: Record<string, Tool> = { v: "select", h: "hand", t: "text", n: "note", r: "shape", p: "draw", e: "eraser", f: "group", c: "connect" };

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

function modKey(event: { ctrlKey: boolean; metaKey: boolean }) {
  return event.ctrlKey || event.metaKey;
}

/** Image dimensions scaled to fit a card. */
function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 320;
      const h = img.naturalHeight || 220;
      const scale = Math.min(1, 420 / w, 420 / h);
      resolve({ width: Math.max(60, Math.round(w * scale)), height: Math.max(40, Math.round(h * scale)) });
    };
    img.onerror = () => resolve(DEFAULT_SIZE.image);
    img.src = url;
  });
}

/** Room around fitted content; less in narrow panes so the cards stay readable. */
function fitPad(screen: { width: number; height: number }, most = 96): number {
  return Math.round(Math.min(most, Math.max(20, Math.min(screen.width, screen.height) * 0.07)));
}

/** How a new link looks on this canvas. */
function edgeDefaults(doc: CanvasDoc): Partial<CanvasEdge> {
  const style = doc.style;
  return { ...(style?.edgePath && style.edgePath !== "curve" ? { path: style.edgePath } : {}), ...(style?.edgeStyle && style.edgeStyle !== "solid" ? { style: style.edgeStyle } : {}) };
}

/**
 * Slides for presenting: each top-level group (frame) in reading order, rows
 * first; the whole board when there are none.
 */
function presentationSlides(doc: CanvasDoc): { id: string; title: string; rect: Rect }[] {
  const groups = doc.nodes.filter((n) => n.type === "group");
  const top = groups.filter((g) => !groups.some((o) => o !== g && o.width * o.height > g.width * g.height && contains(rectOf(o), rectOf(g))));
  if (!top.length) {
    const nodes = doc.nodes;
    const all = unionRect(nodes.map(rectOf));
    return all ? [{ id: "all", title: "", rect: all }] : [];
  }
  const sorted = [...top].sort((a, b) => {
    const rowA = Math.round(a.y / 240);
    const rowB = Math.round(b.y / 240);
    return rowA - rowB || a.x - b.x;
  });
  return sorted.map((g) => ({ id: g.id, title: g.label?.trim() || "Untitled frame", rect: rectOf(g) }));
}

/** Collections open big enough for a few rows and columns; folders as a list. */
const DATABASE_CARD = { width: 560, height: 340 };
const FOLDER_CARD = { width: 300, height: 280 };

/** Drops keys a patch set to undefined, so saved cards stay small. */
function cleanPatched(node: CanvasNode): CanvasNode {
  const out = { ...node } as Record<string, unknown>;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as unknown as CanvasNode;
}

function nearStroke(node: CanvasNode, p: Point, slack: number): boolean {
  if (node.type !== "draw" || !node.points?.length) return false;
  if (!intersects(rectOf(node), { x: p.x - slack, y: p.y - slack, width: slack * 2, height: slack * 2 })) return false;
  const pts = node.points.map(([x, y]) => ({ x: x + node.x, y: y + node.y }));
  if (pts.length === 1) return Math.hypot(pts[0].x - p.x, pts[0].y - p.y) <= slack + (node.stroke ?? 4) / 2;
  return distanceToSamples(pts, p) <= slack + (node.stroke ?? 4) / 2;
}

const IconPickerDialog = lazy(() => import("../IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

// ---------------------------------------------------------------------------

interface CanvasViewProps {
  page: LoadedDocument;
  active: boolean;
}

export function CanvasView({ page, active }: CanvasViewProps) {
  const markDirty = useAppStore((state) => state.markDirty);
  const notify = useAppStore((state) => state.notify);
  const renamePage = useAppStore((state) => state.renamePage);
  const setPageAppearance = useAppStore((state) => state.setPageAppearance);
  const setLiveStats = useAppStore((state) => state.setLiveStats);
  const setOutline = useAppStore((state) => state.setOutline);
  const pages = useAppStore((state) => state.pages);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const meta = useMemo(() => pages.find((item) => item.id === page.id), [pages, page.id]);
  const titleOf = useCallback((pageId: string) => pages.find((item) => item.id === pageId)?.title ?? "", [pages]);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const titleOfRef = useRef(titleOf);
  titleOfRef.current = titleOf;

  // The document
  const [doc, setDocState] = useState<CanvasDoc>(() => parseCanvas(editorBridge.latestJSON(page.id, page.loadVersion) ?? page.docJson));
  const docRef = useRef(doc);
  const historyRef = useRef(new History());
  /** A card made to be typed into right away; it is dropped again if it is left empty. */
  const freshRef = useRef<{ id: string; before: string } | null>(null);
  const [, setHistoryTick] = useState(0);

  // The view
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState({ width: 0, height: 0 });
  const screenRef = useRef(screen);
  const [view, setViewState] = useState<Viewport>(() => readView(page.id) ?? { x: 0, y: 0, zoom: 1 });
  const viewRef = useRef(view);
  const placedView = useRef(readView(page.id) !== null);
  const [prefs, setPrefs] = useState(readPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Interaction
  const [tool, setTool] = useState<Tool>("select");
  const [shapeKind, setShapeKind] = useState<ShapeKind>("rounded");
  const [pen, setPen] = useState<{ color: CardColor; size: number }>({ color: "default", size: 4 });
  const [selection, setSelectionState] = useState<Set<string>>(() => new Set());
  const selectionRef = useRef(selection);
  const [selectedEdge, setSelectedEdgeState] = useState<string | null>(null);
  const selectedEdgeRef = useRef(selectedEdge);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const editBefore = useRef<CanvasDoc | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [connect, setConnect] = useState<ConnectDraft | null>(null);
  const [drawing, setDrawing] = useState<[number, number][] | null>(null);
  const [creating, setCreating] = useState<{ type: NodeType; rect: Rect } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const pointerWorld = useRef<Point | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [headerMenu, setHeaderMenu] = useState<HTMLElement | null>(null);
  const [stylePanel, setStylePanel] = useState<HTMLElement | Point | null>(null);
  /** The icon picker: for the canvas page itself, a new icon sticker, or a sticker's icon. */
  /** Editing an icon sticker's caption. */
  const [caption, setCaption] = useState<{ id: string; anchor: Point; draft: string } | null>(null);
  const [iconPicker, setIconPicker] = useState<null | { for: "page" } | { for: "add"; at: Point | null } | { for: "node"; id: string }>(null);
  const [templateMenu, setTemplateMenu] = useState<{ anchor: HTMLElement | Point; at: Point | null; save?: boolean } | null>(null);
  /** The AI menu (toolbar, selection bar, card menu or I): requests for the sidebar assistant. */
  const [aiMenu, setAiMenu] = useState<{ anchor: HTMLElement | DOMRect | Point; above?: boolean } | null>(null);
  /** Presenting: the slide on screen. Slides are the canvas's groups in reading order. */
  const [present, setPresent] = useState<number | null>(null);
  const presentRef = useRef<number | null>(null);
  presentRef.current = present;
  const [linkPrompt, setLinkPrompt] = useState<{ anchor: HTMLElement | DOMRect | Point; at: Point | null } | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [picker, setPicker] = useState<{ at: Point | null } | null>(null);
  const [find, setFind] = useState<FindState>({ open: false, query: "", replace: null, index: 0, focusKey: 0 });
  const fileInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const backdropInput = useRef<HTMLInputElement>(null);
  const setCanvasStyleRef = useRef<(style: CanvasStyle) => void>(() => {});
  const pendingImageAt = useRef<Point | null>(null);
  const [title, setTitle] = useState(page.title);

  useEffect(() => setTitle(meta?.title ?? page.title), [meta?.title, page.title]);

  // ---------------------------------------------------------------------------
  // State helpers

  const worldRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | null>(null);
  const setView = useCallback((next: Viewport | ((view: Viewport) => Viewport)) => {
    const value = typeof next === "function" ? next(viewRef.current) : next;
    const moved = value.zoom !== viewRef.current.zoom || value.x !== viewRef.current.x || value.y !== viewRef.current.y;
    viewRef.current = value;
    placedView.current = true;
    setViewState(value);
    // While the view moves the world is its own GPU layer, so panning and pinching stay
    // smooth. That layer is painted once at the scale it started at, which is why text
    // and lines went soft when zoomed in. Once the view has rested, the hint is dropped
    // and the browser paints the board again at the new scale: sharp at any zoom.
    if (!moved) return;
    worldRef.current?.classList.add("is-moving");
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      worldRef.current?.classList.remove("is-moving");
    }, 160);
  }, []);
  useEffect(() => () => {
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
  }, []);

  const setSelection = useCallback((ids: Iterable<string>) => {
    const next = new Set(ids);
    selectionRef.current = next;
    setSelectionState(next);
    if (next.size) {
      selectedEdgeRef.current = null;
      setSelectedEdgeState(null);
    }
  }, []);

  const setSelectedEdge = useCallback((id: string | null) => {
    selectedEdgeRef.current = id;
    setSelectedEdgeState(id);
    if (id) {
      selectionRef.current = new Set();
      setSelectionState(new Set());
    }
  }, []);

  /** Shows a document without recording it (live drags, typing). */
  const setLive = useCallback((next: CanvasDoc) => {
    docRef.current = next;
    setDocState(next);
  }, []);

  /** Records `before` in the history and shows and saves `next`. */
  const commit = useCallback(
    (next: CanvasDoc, before: CanvasDoc = docRef.current) => {
      if (next === before && next === docRef.current) return;
      const prior = serializeCanvas(before);
      if (prior === serializeCanvas(next)) {
        setLive(next);
        return;
      }
      historyRef.current.push(prior);
      setLive(next);
      setHistoryTick((tick) => tick + 1);
      markDirty(page.id);
    },
    [markDirty, page.id, setLive],
  );

  const prune = useCallback(
    (next: CanvasDoc) => {
      const ids = new Set(next.nodes.map((n) => n.id));
      const kept = [...selectionRef.current].filter((id) => ids.has(id));
      if (kept.length !== selectionRef.current.size) setSelection(kept);
      if (selectedEdgeRef.current && !next.edges.some((e) => e.id === selectedEdgeRef.current)) setSelectedEdge(null);
    },
    [setSelection, setSelectedEdge],
  );

  const undo = useCallback(() => {
    const prior = historyRef.current.undo(serializeCanvas(docRef.current));
    if (prior === null) return false;
    const next = parseCanvas(prior);
    setEditing(null);
    setEditingEdge(null);
    setLive(next);
    prune(next);
    setHistoryTick((tick) => tick + 1);
    markDirty(page.id);
    return true;
  }, [markDirty, page.id, prune, setLive]);

  const redo = useCallback(() => {
    const next = historyRef.current.redo(serializeCanvas(docRef.current));
    if (next === null) return false;
    const parsed = parseCanvas(next);
    setEditing(null);
    setEditingEdge(null);
    setLive(parsed);
    prune(parsed);
    setHistoryTick((tick) => tick + 1);
    markDirty(page.id);
    return true;
  }, [markDirty, page.id, prune, setLive]);

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writePrefs(next);
      return next;
    });
  }, []);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const box = surfaceRef.current?.getBoundingClientRect();
    return screenToWorld(viewRef.current, { x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
  }, []);

  const viewCenter = useCallback((): Point => {
    const s = screenRef.current;
    return screenToWorld(viewRef.current, { x: s.width / 2, y: s.height / 2 });
  }, []);

  /** A free spot for a new box near `at` (its center), spiraling out. */
  const freeSpot = useCallback((at: Point, size: { width: number; height: number }): Point => {
    const nodes = docRef.current.nodes.filter((n) => n.type !== "group" && n.type !== "draw");
    const fits = (x: number, y: number) => !nodes.some((n) => intersects(rectOf(n), { x: x - 12, y: y - 12, width: size.width + 24, height: size.height + 24 }));
    const x0 = at.x - size.width / 2;
    const y0 = at.y - size.height / 2;
    if (fits(x0, y0)) return { x: Math.round(x0), y: Math.round(y0) };
    for (let ring = 1; ring < 14; ring++) {
      const step = 40 * ring;
      for (const [dx, dy] of [
        [step, 0],
        [0, step],
        [-step, 0],
        [0, -step],
        [step, step],
        [-step, step],
        [step, -step],
        [-step, -step],
      ]) {
        if (fits(x0 + dx, y0 + dy)) return { x: Math.round(x0 + dx), y: Math.round(y0 + dy) };
      }
    }
    return { x: Math.round(x0), y: Math.round(y0) };
  }, []);

  /** Moves the view so a box is on screen; zooms out only when it must. */
  const reveal = useCallback(
    (rect: Rect, options: { center?: boolean } = {}) => {
      const s = screenRef.current;
      const v = viewRef.current;
      if (!s.width) return;
      const left = rect.x * v.zoom + v.x;
      const top = rect.y * v.zoom + v.y;
      const right = left + rect.width * v.zoom;
      const bottom = top + rect.height * v.zoom;
      const margin = 60;
      const fitsNow = rect.width * v.zoom < s.width - margin * 2 && rect.height * v.zoom < s.height - margin * 2;
      if (!fitsNow) {
        setView(fitRect(rect, s, fitPad(s, 80), Math.max(v.zoom, 1)));
        return;
      }
      if (options.center) {
        setView({ ...v, x: s.width / 2 - (rect.x + rect.width / 2) * v.zoom, y: s.height / 2 - (rect.y + rect.height / 2) * v.zoom });
        return;
      }
      let dx = 0;
      let dy = 0;
      if (left < margin) dx = margin - left;
      else if (right > s.width - margin) dx = s.width - margin - right;
      if (top < margin + 40) dy = margin + 40 - top;
      else if (bottom > s.height - margin - 40) dy = s.height - margin - 40 - bottom;
      if (dx || dy) setView({ ...v, x: v.x + dx, y: v.y + dy });
    },
    [setView],
  );

  const fitAll = useCallback(() => {
    const box = unionRect(docRef.current.nodes.map(rectOf));
    const s = screenRef.current;
    if (!s.width) return;
    if (!box) setView({ x: s.width / 2, y: s.height / 2, zoom: 1 });
    else setView(fitRect(box, s, fitPad(s), 1));
  }, [setView]);

  const fitSelection = useCallback(() => {
    const box = unionRect(docRef.current.nodes.filter((n) => selectionRef.current.has(n.id)).map(rectOf));
    if (box) setView(fitRect(box, screenRef.current, fitPad(screenRef.current, 120), 2));
    else fitAll();
  }, [fitAll, setView]);

  const zoomBy = useCallback(
    (factor: number, at?: Point) => {
      const s = screenRef.current;
      setView((v) => zoomAt(v, clampZoom(v.zoom * factor), at ?? { x: s.width / 2, y: s.height / 2 }));
    },
    [setView],
  );

  // ---------------------------------------------------------------------------
  // Size, first view and persistence

  useLayoutEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      if (!next.width || !next.height) return;
      screenRef.current = next;
      setScreen(next);
      // Going full screen (or rotating a tablet) while presenting: keep the slide framed.
      if (presentRef.current != null) {
        const slide = presentationSlides(docRef.current)[presentRef.current];
        if (slide) setView(fitRect(slide.rect, next, fitPad(next, 56), 3));
      } else if (!placedView.current) {
        const box = unionRect(docRef.current.nodes.map(rectOf));
        setView(box ? fitRect(box, next, fitPad(next), 1) : { x: next.width / 2, y: next.height / 2, zoom: 1 });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [setView]);

  useEffect(() => {
    if (!placedView.current) return;
    const timer = window.setTimeout(() => writeView(page.id, view), 400);
    return () => window.clearTimeout(timer);
  }, [page.id, view]);

  // Stats, outline and word count for the status bar and the outline panel. Also when this
  // canvas becomes the current page without `active` changing (its pane gets focus, or the
  // focused pane closes): the store clears the stats on that switch.
  const isCurrentPage = useAppStore((state) => active && state.activePageId === page.id);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      const stats = canvasStats(doc, titleOfRef.current);
      setLiveStats(page.id, stats.wordCount, stats.blockCount);
      setOutline(page.id, stats.outline);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [active, isCurrentPage, doc, page.id, setLiveStats, setOutline]);

  // ---------------------------------------------------------------------------
  // Creating things

  const addNodes = useCallback(
    (nodes: CanvasNode[], options: { select?: boolean; edit?: boolean; edges?: CanvasEdge[] } = {}) => {
      if (!nodes.length) return;
      const before = docRef.current;
      const next: CanvasDoc = { ...before, nodes: [...before.nodes, ...nodes], edges: [...before.edges, ...(options.edges ?? [])] };
      commit(next, before);
      if (options.select !== false) setSelection(nodes.map((n) => n.id));
      if (options.edit && nodes.length === 1) {
        freshRef.current = { id: nodes[0].id, before: serializeCanvas(before) };
        editBefore.current = docRef.current;
        setEditing(nodes[0].id);
      }
      const box = unionRect(nodes.map(rectOf));
      if (box) reveal(box);
    },
    [commit, reveal, setSelection],
  );

  const makeNode = useCallback(
    (type: NodeType, at: Point | null, extra: Partial<CanvasNode> = {}, size = DEFAULT_SIZE[type]): CanvasNode => {
      const where = at ?? viewCenter();
      const spot = at ? { x: Math.round(where.x - size.width / 2), y: Math.round(where.y - size.height / 2) } : freeSpot(where, size);
      const node: CanvasNode = { id: newId(type === "group" ? "g" : "n"), type, x: spot.x, y: spot.y, width: size.width, height: size.height, ...extra };
      if (type === "shape" && !node.shape) node.shape = shapeKind;
      if (type === "note" && !node.color) node.color = "yellow";
      if (type === "group" && node.label === undefined) node.label = "Group";
      if (prefs.snap) {
        node.x = snap(node.x);
        node.y = snap(node.y);
      }
      return node;
    },
    [freeSpot, prefs.snap, shapeKind, viewCenter],
  );

  const addPages = useCallback(
    (pageIds: string[], at: Point | null) => {
      const ids = pageIds.filter((id, index) => id && id !== page.id && pageIds.indexOf(id) === index);
      if (!ids.length) {
        if (pageIds.includes(page.id)) notify("A canvas can't hold itself.", "info");
        return;
      }
      const sizeOf = (pageId: string) => {
        const kind = pagesRef.current.find((item) => item.id === pageId)?.kind;
        return kind === "database" ? DATABASE_CARD : kind === "folder" ? FOLDER_CARD : DEFAULT_SIZE.page;
      };
      const size = ids.reduce((most, id) => {
        const s = sizeOf(id);
        return { width: Math.max(most.width, s.width), height: Math.max(most.height, s.height) };
      }, DEFAULT_SIZE.page);
      const start = at ?? null;
      const nodes = ids.map((pageId, index) => {
        if (!start) return makeNode("page", null, { pageId }, sizeOf(pageId));
        const col = index % 4;
        const row = Math.floor(index / 4);
        return makeNode("page", { x: start.x + col * (size.width + 40), y: start.y + row * (size.height + 40) }, { pageId }, sizeOf(pageId));
      });
      // Placed one at a time when there is no drop point, so they do not stack.
      if (!start && nodes.length > 1) {
        const base = nodes[0];
        nodes.forEach((node, index) => {
          node.x = base.x + (index % 4) * (size.width + 40);
          node.y = base.y + Math.floor(index / 4) * (size.height + 40);
        });
      }
      addNodes(nodes);
    },
    [addNodes, makeNode, notify, page.id],
  );

  /** Changes a card without its own undo step: details filled in after it was added. */
  const quietPatch = useCallback(
    (id: string, patch: Partial<CanvasNode>) => {
      const current = docRef.current;
      if (!current.nodes.some((n) => n.id === id)) return;
      setLive({ ...current, nodes: current.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
      markDirty(page.id);
    },
    [markDirty, page.id, setLive],
  );

  /** Reads the page title of a link card's address; keeps what is there when offline. */
  const fetchTitle = useCallback(
    async (id: string, url: string, placeholder: string) => {
      try {
        const fetched = await api.webFetch(url, 400);
        const title = (fetched.title || "").trim().slice(0, 300);
        const node = docRef.current.nodes.find((n) => n.id === id);
        if (!title || !node || node.url !== url || (node.title ?? "") !== placeholder) return;
        quietPatch(id, { title, ...(fetched.description ? { text: fetched.description.trim().slice(0, 400) } : {}) });
      } catch {
        // Offline or blocked: the card keeps the host name.
      }
    },
    [quietPatch],
  );

  const addLink = useCallback(
    (url: string, at: Point | null) => {
      const clean = url.trim();
      if (!/^https?:\/\//i.test(clean)) {
        notify("Links need to start with http:// or https://", "info");
        return;
      }
      const embed = embedOf(clean);
      const node = embed ? makeNode("embed", at, { url: clean, title: embed.label }, embedSize(embed)) : makeNode("link", at, { url: clean, title: hostOf(clean) });
      addNodes([node]);
      void fetchTitle(node.id, clean, node.title ?? "");
    },
    [addNodes, fetchTitle, makeNode, notify],
  );

  const uploadImages = useCallback(
    async (files: File[], at: Point | null) => {
      const images = files.filter((file) => file.type.startsWith("image/"));
      if (!images.length || !workspaceId) return;
      const nodes: CanvasNode[] = [];
      let offset = 0;
      for (const file of images) {
        try {
          const base64 = await fileToBase64(file);
          const asset = await api.saveAsset(workspaceId, page.id, file.name || "image.png", base64);
          if (!asset?.url) continue;
          const size = await imageSize(asset.url);
          const where = at ? { x: at.x + offset, y: at.y + offset } : null;
          nodes.push(makeNode("image", where, { url: asset.url, name: file.name || "Image" }, size));
          offset += 32;
        } catch (error) {
          notify(`Couldn't add ${file.name || "the image"}: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
      }
      addNodes(nodes);
    },
    [addNodes, makeNode, notify, page.id, workspaceId],
  );

  const uploadBackdrop = useCallback(
    async (file: File) => {
      if (!workspaceId || !file.type.startsWith("image/")) return;
      try {
        const asset = await api.saveAsset(workspaceId, page.id, file.name || "background.png", await fileToBase64(file));
        if (!asset?.url) return;
        const style = docRef.current.style ?? {};
        setCanvasStyleRef.current({ ...style, backdrop: { ...(style.backdrop ?? {}), url: asset.url } });
      } catch (error) {
        notify(`Couldn't use ${file.name || "the picture"}: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
    [notify, page.id, workspaceId],
  );

  const placeClipAt = useCallback(
    (clip: Clip, at: Point | null) => {
      const box = unionRect(clip.nodes.map(rectOf));
      if (!box) return;
      const target = at ?? viewCenter();
      const placed = placeClip(clip, { x: Math.round(target.x - box.x - box.width / 2), y: Math.round(target.y - box.y - box.height / 2) });
      const before = docRef.current;
      commit({ ...before, nodes: [...before.nodes, ...placed.nodes], edges: [...before.edges, ...placed.edges] }, before);
      setSelection(placed.nodes.map((n) => n.id));
      const placedBox = unionRect(placed.nodes.map(rectOf));
      if (placedBox) reveal(placedBox);
    },
    [commit, reveal, setSelection, viewCenter],
  );

  /** Text from the clipboard or a drop: a page link, a web link or a card. */
  const addText = useCallback(
    (text: string, at: Point | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const page = parsePageHref(trimmed);
      if (page && !/\s/.test(trimmed)) {
        addPages([page.pageId], at);
        return;
      }
      const url = urlIn(trimmed);
      if (url) {
        addLink(url, at);
        return;
      }
      const lines = trimmed.split("\n").length;
      const height = Math.min(480, Math.max(DEFAULT_SIZE.text.height, 40 + lines * 24));
      addNodes([makeNode("text", at, { text: trimmed }, { width: Math.min(420, Math.max(260, Math.min(trimmed.length * 7, 420))), height })]);
    },
    [addLink, addNodes, addPages, makeNode],
  );

  const importCanvas = useCallback(
    (json: string, at: Point | null) => {
      const imported = fromJsonCanvas(json);
      if (!imported || !imported.nodes.length) {
        notify("That file isn't a canvas this app can read.", "error");
        return;
      }
      placeClipAt({ nodes: imported.nodes, edges: imported.edges }, at);
      notify(`Imported ${imported.nodes.length} ${imported.nodes.length === 1 ? "card" : "cards"}.`, "info");
    },
    [notify, placeClipAt],
  );

  // ---------------------------------------------------------------------------
  // Editing text

  const startEdit = useCallback(
    (id: string) => {
      const node = nodeById(docRef.current, id);
      if (!node || node.locked) return;
      if (node.type === "custom") {
        // Opens a plugin card for use: its view takes the pointer. Its saves are undo steps of
        // their own, so there is no "before" to record.
        editBefore.current = null;
        setSelection([id]);
        setEditing(id);
        return;
      }
      if (!TEXT_TYPES.has(node.type) && node.type !== "group") return;
      editBefore.current = docRef.current;
      setSelection([id]);
      setEditing(id);
    },
    [setSelection],
  );

  const onTextChange = useCallback(
    (id: string, text: string, grow: number | null) => {
      const node = nodeById(docRef.current, id);
      if (!node) return;
      const patch: Partial<CanvasNode> = node.type === "group" ? { label: text } : { text };
      if (grow && grow > node.height) patch.height = prefs.snap ? Math.ceil(grow / GRID) * GRID : grow;
      setLive(updateNodes(docRef.current, [id], patch));
      markDirty(page.id);
    },
    [markDirty, page.id, prefs.snap, setLive],
  );

  const onEndEdit = useCallback(
    (id: string) => {
      setEditing((current) => (current === id ? null : current));
      const before = editBefore.current;
      editBefore.current = null;
      const fresh = freshRef.current?.id === id ? freshRef.current : null;
      freshRef.current = null;
      const node = nodeById(docRef.current, id);
      if (fresh && node?.type === "text" && !(node.text ?? "").trim()) {
        // A new card left empty was a misclick: take it (and its link) away without an undo step.
        historyRef.current.discard(fresh.before);
        setLive(removeItems(docRef.current, [id]));
        setSelection([]);
        setHistoryTick((tick) => tick + 1);
        markDirty(page.id);
      } else if (before) {
        const prior = serializeCanvas(before);
        if (prior !== serializeCanvas(docRef.current)) {
          historyRef.current.push(prior);
          setHistoryTick((tick) => tick + 1);
        }
      }
      // Keep keyboard shortcuts working after leaving the card.
      requestAnimationFrame(() => {
        if (!rootRef.current?.contains(document.activeElement) || document.activeElement === document.body) surfaceRef.current?.focus({ preventScroll: true });
      });
    },
    [markDirty, page.id, setLive, setSelection],
  );

  const startEdgeLabel = useCallback(
    (id: string) => {
      editBefore.current = docRef.current;
      setSelectedEdge(id);
      setEditingEdge(id);
    },
    [setSelectedEdge],
  );

  const endEdgeLabel = useCallback(() => {
    setEditingEdge(null);
    const before = editBefore.current;
    editBefore.current = null;
    if (before) {
      const prior = serializeCanvas(before);
      if (prior !== serializeCanvas(docRef.current)) {
        historyRef.current.push(prior);
        setHistoryTick((tick) => tick + 1);
      }
    }
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);

  // ---------------------------------------------------------------------------
  // Selection commands

  const selectedNodes = useMemo(() => doc.nodes.filter((n) => selection.has(n.id)), [doc, selection]);
  const edge = useMemo(() => (selectedEdge ? doc.edges.find((e) => e.id === selectedEdge) ?? null : null), [doc, selectedEdge]);

  const removeSelection = useCallback(() => {
    const ids = [...selectionRef.current];
    const before = docRef.current;
    if (selectedEdgeRef.current) {
      commit(removeItems(before, [], [selectedEdgeRef.current]), before);
      setSelectedEdge(null);
      return;
    }
    if (!ids.length) return;
    const unlocked = ids.filter((id) => !nodeById(before, id)?.locked);
    if (unlocked.length < ids.length) notify("Locked cards stay. Unlock them to delete.", "info");
    if (!unlocked.length) return;
    commit(removeItems(before, unlocked), before);
    setSelection(ids.filter((id) => !unlocked.includes(id)));
  }, [commit, notify, setSelectedEdge, setSelection]);

  const duplicateSelection = useCallback(() => {
    const ids = [...selectionRef.current];
    if (!ids.length) return;
    const before = docRef.current;
    const clip = clipOf(before, ids);
    const placed = placeClip(clip, { x: 40, y: 40 });
    commit({ ...before, nodes: [...before.nodes, ...placed.nodes], edges: [...before.edges, ...placed.edges] }, before);
    // Keep the copies of what was selected, not the group contents that came along.
    setSelection(placed.nodes.filter((_, index) => ids.includes(clip.nodes[index].id)).map((n) => n.id));
  }, [commit, setSelection]);

  const groupSelection = useCallback(() => {
    const ids = [...selectionRef.current];
    if (!ids.length) return;
    const result = groupAround(docRef.current, ids);
    if (!result) return;
    commit(result.doc);
    setSelection([result.id]);
    editBefore.current = docRef.current;
    setEditing(result.id);
  }, [commit, setSelection]);

  const ungroup = useCallback(
    (id: string) => {
      const before = docRef.current;
      const inner = withGroupContents(before, [id]);
      inner.delete(id);
      commit(removeItems(before, [id]), before);
      setSelection(inner);
    },
    [commit, setSelection],
  );

  const patchSelection = useCallback(
    (patch: Partial<CanvasNode> | ((node: CanvasNode) => Partial<CanvasNode>)) => {
      const ids = [...selectionRef.current];
      if (!ids.length) return;
      commit(updateNodes(docRef.current, ids, patch));
    },
    [commit],
  );

  const patchEdge = useCallback(
    (patch: Partial<CanvasEdge>) => {
      const id = selectedEdgeRef.current;
      if (!id) return;
      commit(updateEdges(docRef.current, [id], patch));
    },
    [commit],
  );

  /** A card changing itself: one undo step, no selection change. */
  const patchNode = useCallback(
    (id: string, patch: Partial<CanvasNode>) => {
      const before = docRef.current;
      if (!before.nodes.some((n) => n.id === id)) return;
      commit({ ...before, nodes: before.nodes.map((n) => (n.id === id ? cleanPatched({ ...n, ...patch }) : n)) }, before);
    },
    [commit],
  );

  /** Changes the board's look (saved with the canvas, undoable). */
  const setCanvasStyle = useCallback(
    (next: CanvasStyle) => {
      const before = docRef.current;
      commit({ ...before, style: cleanStyle(next) }, before);
    },
    [commit],
  );
  setCanvasStyleRef.current = setCanvasStyle;

  /** Switches a web address between a link card and an inline player. */
  const convertLink = useCallback(
    (id: string, to: "link" | "embed") => {
      const before = docRef.current;
      const node = nodeById(before, id);
      const info = embedOf(node?.url);
      if (!node || (to === "embed" && !info)) return;
      const size = to === "embed" && info ? embedSize(info) : DEFAULT_SIZE.link;
      commit({ ...before, nodes: before.nodes.map((n) => (n.id === id ? { ...n, type: to, width: size.width, height: size.height } : n)) }, before);
    },
    [commit],
  );

  const openNode = useCallback((node: CanvasNode) => {
    if (node.type === "page" && node.pageId) openPageOrExplain(node.pageId);
    else if ((node.type === "link" || node.type === "embed") && node.url) openMarkdownLink(node.url);
  }, []);

  /** A new card to the right of `id` (or below), connected to it. */
  const addConnectedCard = useCallback(
    (id: string, direction: "right" | "down" = "right") => {
      const source = nodeById(docRef.current, id);
      if (!source) return;
      const size = { width: TEXT_TYPES.has(source.type) ? source.width : DEFAULT_SIZE.text.width, height: DEFAULT_SIZE.text.height };
      let x = direction === "right" ? source.x + source.width + 100 : source.x;
      let y = direction === "right" ? source.y : source.y + source.height + 80;
      const others = docRef.current.nodes.filter((n) => n.type !== "group" && n.type !== "draw");
      for (let i = 0; i < 30 && others.some((n) => intersects(rectOf(n), { x: x - 10, y: y - 10, width: size.width + 20, height: size.height + 20 })); i++) {
        if (direction === "right") y += size.height + 40;
        else x += size.width + 40;
      }
      const node: CanvasNode = {
        id: newId("n"),
        type: source.type === "note" ? "note" : "text",
        x,
        y,
        ...size,
        ...(source.type === "note" ? { color: source.color ?? "yellow" } : source.color && TEXT_TYPES.has(source.type) ? { color: source.color } : {}),
      };
      const link: CanvasEdge = {
        ...edgeDefaults(docRef.current),
        id: newId("e"),
        fromNode: source.id,
        toNode: node.id,
        fromSide: direction === "right" ? "right" : "bottom",
        toSide: direction === "right" ? "left" : "top",
      };
      addNodes([node], { edit: true, edges: [link] });
    },
    [addNodes],
  );

  const actions: SelectionActions = useMemo(
    () => ({
      color: (tone) => {
        if (selectedEdgeRef.current) patchEdge({ color: tone === "default" ? undefined : tone });
        else patchSelection({ color: tone === "default" ? undefined : tone });
      },
      shape: (shape) => patchSelection({ shape }),
      align: (mode) => commit(alignNodes(docRef.current, [...selectionRef.current], mode)),
      textAlign: (align) => patchSelection((node) => ({ align: align === (node.type === "shape" ? "center" : "left") ? undefined : align })),
      textSize: (size) => patchSelection({ size: size === 2 ? undefined : size }),
      distribute: (axis) => commit(distributeNodes(docRef.current, [...selectionRef.current], axis)),
      tidy: () => commit(tidyNodes(docRef.current, [...selectionRef.current])),
      group: groupSelection,
      lock: (locked) => patchSelection({ locked: locked || undefined }),
      front: () => commit(bringToFront(docRef.current, selectionRef.current)),
      back: () => commit(sendToBack(docRef.current, selectionRef.current)),
      duplicate: duplicateSelection,
      remove: removeSelection,
      openPage: () => {
        const node = nodeById(docRef.current, [...selectionRef.current][0] ?? "");
        if (node) openNode(node);
      },
      openLink: () => {
        const node = nodeById(docRef.current, [...selectionRef.current][0] ?? "");
        if (node) openNode(node);
      },
      edgeStyle: (style) => patchEdge({ style: style === "solid" ? undefined : style }),
      edgePath: (path) => patchEdge({ path: path === "curve" ? undefined : path }),
      edgeArrows: (fromEnd, toEnd) => patchEdge({ fromEnd: fromEnd ? "arrow" : undefined, toEnd: toEnd ? undefined : "none" }),
      edgeLabel: () => selectedEdgeRef.current && startEdgeLabel(selectedEdgeRef.current),
      cardStyle: (patch) =>
        patchSelection(() => {
          const next: Partial<CanvasNode> = {};
          if ("font" in patch) next.font = patch.font ?? undefined;
          if ("border" in patch) next.border = patch.border ?? undefined;
          if ("fill" in patch) next.fill = patch.fill ?? undefined;
          return next;
        }),
      ai: (anchor) => setAiMenu({ anchor }),
      saveTemplate: (anchor) => setTemplateMenu({ anchor, at: null, save: true }),
      edgeReverse: () => {
        const id = selectedEdgeRef.current;
        const current = docRef.current.edges.find((e) => e.id === id);
        if (!current) return;
        patchEdge({ fromNode: current.toNode, toNode: current.fromNode, fromSide: current.toSide, toSide: current.fromSide, fromEnd: current.toEnd === "none" ? undefined : current.fromEnd === "arrow" ? "arrow" : undefined, toEnd: current.fromEnd === "arrow" ? undefined : current.toEnd === "none" ? "none" : undefined });
      },
    }),
    [commit, duplicateSelection, groupSelection, openNode, patchEdge, patchSelection, removeSelection, startEdgeLabel],
  );

  // ---------------------------------------------------------------------------
  // Presenting and templates

  const slides = useMemo(() => presentationSlides(doc), [doc]);
  const showSlide = useCallback(
    (index: number) => {
      const list = presentationSlides(docRef.current);
      if (!list.length) return;
      const at = Math.max(0, Math.min(list.length - 1, index));
      setPresent(at);
      const s = screenRef.current;
      setView(fitRect(list[at].rect, s, fitPad(s, 56), 3));
    },
    [setView],
  );
  const startPresenting = useCallback(() => {
    setSelection([]);
    setSelectedEdge(null);
    setEditing(null);
    setMenu(null);
    setFind((f) => ({ ...f, open: false }));
    setTool("select");
    rootRef.current?.requestFullscreen?.().catch(() => undefined);
    showSlide(0);
    surfaceRef.current?.focus({ preventScroll: true });
  }, [setSelectedEdge, setSelection, showSlide]);
  const stopPresenting = useCallback(() => {
    setPresent(null);
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (present === null) return;
    const onFullscreen = () => {
      if (!document.fullscreenElement) setPresent(null);
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, [present]);
  useEffect(() => {
    if (!active && present !== null) stopPresenting();
  }, [active, present, stopPresenting]);

  const { cardTypes, cardTypeMap } = useContributions();
  /** Adds a card a plugin draws (canvas.registerCardType). */
  const addCustomCard = useCallback(
    (type: string, at: Point | null) => {
      const def = cardTypeMap.get(type);
      if (!def) return;
      const size = { width: def.width ?? CARD_SIZE.width, height: def.height ?? CARD_SIZE.height };
      const data = def.defaultData && typeof def.defaultData === "object" ? structuredClone(def.defaultData as Record<string, unknown>) : {};
      addNodes([makeNode("custom", at, { cardType: type, data }, size)]);
    },
    [addNodes, cardTypeMap, makeNode],
  );

  /** Drops a template's cards (with fresh ids) centred on `at`, or in free space near the middle of the view. */
  const insertTemplate = useCallback(
    (template: Pick<TemplateEntry, "build">, at: Point | null): string[] => {
      const built = template.build();
      if (!built.nodes.length) return [];
      const size = templateSize(built);
      const where = at ? { x: at.x - size.width / 2, y: at.y - size.height / 2 } : freeSpot(viewCenter(), size);
      const minX = Math.min(...built.nodes.map((n) => n.x));
      const minY = Math.min(...built.nodes.map((n) => n.y));
      const placed = placeClip(built, { x: Math.round(where.x - minX), y: Math.round(where.y - minY) });
      const edges = placed.edges.map((e) => ({ ...edgeDefaults(docRef.current), ...e }));
      addNodes(placed.nodes, { edges });
      return placed.nodes.map((n) => n.id);
    },
    [addNodes, freeSpot, viewCenter],
  );

  /** Saves the selected cards (groups bring what is inside them) as one of the user's templates. */
  const saveSelectionAsTemplate = useCallback(async (name: string, description: string) => {
    const clip = clipOf(docRef.current, selectionRef.current);
    if (!clip.nodes.length) throw new Error("Select the cards to save first.");
    await userTemplates.save({ name, description, nodes: clip.nodes, edges: clip.edges, source: "user" });
  }, []);

  /**
   * Adds an item from the Blocks tab (canvasPalette): at `at` (a drop) or near the middle of
   * the view (a click). Items that need a choice first (page, image, link, icon) ask for it.
   */
  const insertPaletteItem = useCallback(
    (key: string, at: Point | null, client?: Point) => {
      const item = parsePaletteKey(key);
      if (!item) return;
      setTool("select");
      const box = surfaceRef.current?.getBoundingClientRect();
      const anchorAt = client ?? (box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 });
      switch (item.kind) {
        case "card":
          addNodes([makeNode("text", at)], { edit: true });
          return;
        case "note":
          addNodes([makeNode("note", at)], { edit: true });
          return;
        case "todo":
          addNodes([makeNode("text", at, { text: TODO_STARTER }, { width: 260, height: 150 })], { edit: true });
          return;
        case "group":
          addNodes([makeNode("group", at)], { edit: true });
          return;
        case "shape":
          addNodes([makeNode("shape", at, { shape: item.shape })], { edit: true });
          return;
        case "icon":
          setIconPicker({ for: "add", at });
          return;
        case "page":
          setPicker({ at });
          return;
        case "image":
          pendingImageAt.current = at;
          fileInput.current?.click();
          return;
        case "link":
          setLinkDraft("");
          setLinkPrompt({ anchor: anchorAt, at });
          return;
        case "template": {
          const template = findTemplate(item.id);
          if (template) insertTemplate(template, at);
          else void loadUserTemplates().then(() => {
            const loaded = findTemplate(item.id);
            if (loaded) insertTemplate(loaded, at);
          });
          return;
        }
        case "custom":
          addCustomCard(item.type, at);
          return;
      }
    },
    [addCustomCard, addNodes, insertTemplate, makeNode],
  );

  // ---------------------------------------------------------------------------
  // Outside access (plugins, the assistant): the same history as the user's edits

  /** The page actions menu's canvas commands; set after they are defined, below. */
  const commandsRef = useRef<(name: CanvasCommand, anchor?: Point) => void>(() => undefined);
  const hostFns = useRef({ commit, makeNode, freeSpot, reveal, setSelection, viewCenter, insertPaletteItem, insertTemplate });
  hostFns.current = { commit, makeNode, freeSpot, reveal, setSelection, viewCenter, insertPaletteItem, insertTemplate };
  useEffect(
    () =>
      registerCanvasHost({
        pageId: page.id,
        read: () => docRef.current,
        selection: () => [...selectionRef.current],
        apply: (change) => {
          const before = docRef.current;
          const next = change(before);
          if (next !== before) hostFns.current.commit(next, before);
        },
        reveal: (ids) => {
          const nodes = docRef.current.nodes.filter((n) => ids.includes(n.id));
          if (!nodes.length) return;
          hostFns.current.setSelection(nodes.map((n) => n.id));
          const box = unionRect(nodes.map(rectOf));
          if (box) hostFns.current.reveal(box, { center: true });
        },
        freeSpot: (width, height) => hostFns.current.freeSpot(hostFns.current.viewCenter(), { width, height }),
        makeNode: (type, at, extra) => hostFns.current.makeNode(type, at, extra),
        command: (name, anchor) => commandsRef.current(name, anchor),
        uiHidden: () => prefsRef.current.hideUi,
        insertItem: (key) => hostFns.current.insertPaletteItem(key, null),
        insertTemplate: async (id, at) => {
          await loadUserTemplates();
          const template = findTemplate(id);
          if (!template) return null;
          return hostFns.current.insertTemplate(template, at ?? null);
        },
      }),
    [page.id],
  );
  useEffect(() => {
    if (active) touchCanvasHost(page.id);
  }, [active, page.id]);

  // ---------------------------------------------------------------------------
  // Find and replace

  const matches = useMemo(() => (find.open && find.query.trim() ? findNodes(doc, find.query, titleOf) : []), [doc, find.open, find.query, titleOf]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const currentMatch = matches.length ? matches[Math.min(find.index, matches.length - 1)] : null;

  useEffect(() => {
    if (!currentMatch) return;
    const node = nodeById(docRef.current, currentMatch);
    if (node) reveal(rectOf(node), { center: true });
    // Only when the match changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMatch, find.index]);

  const openFind = useCallback((replace = false) => {
    setFind((prev) => ({ ...prev, open: true, replace: replace ? prev.replace ?? "" : prev.replace, focusKey: prev.focusKey + 1 }));
  }, []);

  const doReplace = useCallback(
    (all: boolean) => {
      if (!find.query.trim() || find.replace === null) return;
      const result = replaceInCanvas(docRef.current, find.query, find.replace, all ? undefined : currentMatch ?? undefined);
      if (!result.count) return;
      commit(result.doc);
      notify(`Replaced ${result.count} ${result.count === 1 ? "match" : "matches"}.`, "info");
    },
    [commit, currentMatch, find.query, find.replace, notify],
  );

  // ---------------------------------------------------------------------------
  // The editor bridge: saving, the assistant, outline clicks, app undo and find

  const handleRef = useRef<EditorHandle | null>(null);
  handleRef.current = {
    getJSON: () => serializeCanvas(docRef.current),
    getMarkdown: () => canvasToMarkdown(docRef.current, titleOfRef.current),
    getStats: () => canvasStats(docRef.current, titleOfRef.current),
    insertBlocks: async (blocks) => {
      const markdown = blocksToReadableMarkdown(blocks as JsonBlock[], titleOfRef.current);
      if (markdown.trim()) addText(markdown, null);
    },
    insertMarkdown: async (markdown) => {
      const before = docRef.current.nodes.length;
      addText(markdown, null);
      return docRef.current.nodes.slice(before).map((n) => n.id);
    },
    insertPageLink: async (pageId) => addPages([pageId], null),
    insertPageLinks: (pageIds) => addPages(pageIds, null),
    openPagePicker: () => setPicker({ at: null }),
    scrollToBlock: (id) => {
      const node = nodeById(docRef.current, id);
      if (!node) return false;
      setSelection([id]);
      reveal(rectOf(node), { center: true });
      return true;
    },
    focus: () => surfaceRef.current?.focus({ preventScroll: true }),
    focusTitle: () => {
      const input = rootRef.current?.querySelector<HTMLInputElement>(".canvas-title-input");
      input?.focus();
      input?.select();
    },
    undo: () => undo(),
    redo: () => redo(),
    openFind: (replace) => openFind(replace),
  };

  useEffect(() => {
    const proxy: EditorHandle = {
      getJSON: () => handleRef.current!.getJSON(),
      getMarkdown: () => handleRef.current!.getMarkdown!(),
      getStats: () => handleRef.current!.getStats(),
      insertBlocks: (blocks) => handleRef.current!.insertBlocks(blocks),
      insertMarkdown: (markdown, position, blockId) => handleRef.current!.insertMarkdown!(markdown, position, blockId),
      insertPageLink: (pageId) => handleRef.current!.insertPageLink(pageId),
      insertPageLinks: (pageIds) => handleRef.current!.insertPageLinks!(pageIds),
      openPagePicker: () => handleRef.current!.openPagePicker(),
      scrollToBlock: (id) => handleRef.current!.scrollToBlock(id),
      focus: () => handleRef.current!.focus(),
      focusTitle: () => handleRef.current!.focusTitle(),
      undo: () => handleRef.current!.undo!(),
      redo: () => handleRef.current!.redo!(),
      openFind: (replace) => handleRef.current!.openFind!(replace),
    };
    return editorBridge.register(page.id, proxy, { loadVersion: page.loadVersion });
  }, [page.id, page.loadVersion]);

  // ---------------------------------------------------------------------------
  // Pointer gestures

  const nodesOnScreen = useCallback(() => {
    const v = viewRef.current;
    const s = screenRef.current;
    const visible = { x: -v.x / v.zoom - 200, y: -v.y / v.zoom - 200, width: s.width / v.zoom + 400, height: s.height / v.zoom + 400 };
    return docRef.current.nodes.filter((n) => intersects(rectOf(n), visible));
  }, []);

  const edgeAt = useCallback((p: Point): string | null => {
    const d = docRef.current;
    const slack = 8 / viewRef.current.zoom;
    for (const e of [...d.edges].reverse()) {
      const from = nodeById(d, e.fromNode);
      const to = nodeById(d, e.toNode);
      if (!from || !to) continue;
      const g = edgeGeometry(e, from, to);
      if (distanceToSamples(edgeSamples(g, e, from, to), p) <= slack) return e.id;
    }
    return null;
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest(".canvas-ui")) return;
    if (present !== null) {
      // Presenting: the board is read-only; buttons inside cards (play, open) still work.
      surfaceRef.current?.focus({ preventScroll: true });
      return;
    }
    if (menu) setMenu(null);
    const world = toWorld(event.clientX, event.clientY);
    pointerWorld.current = world;
    const surface = surfaceRef.current!;
    // Typing in a card: clicks inside it place the caret.
    if (target.closest(".is-editing") || target.closest(".canvas-edge-input")) return;
    // A plugin card open for use has no field to blur: a press anywhere else closes it.
    const live = editingRef.current;
    if (live && nodeById(docRef.current, live)?.type === "custom") onEndEdit(live);
    if (!isTyping(target)) {
      // Leave any edit, keep the keyboard on the canvas.
      if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
      surface.focus({ preventScroll: true });
    }
    if (event.button === 1 || (event.button === 0 && (tool === "hand" || spaceDown))) {
      event.preventDefault();
      gesture.current = { kind: "pan", startX: event.clientX, startY: event.clientY, view: viewRef.current };
      setPanning(true);
      surface.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    // Links in Markdown open; they do not start a drag.
    if (target.closest("a[href]") && !event.shiftKey) return;
    // A task's checkbox ticks it, without selecting or dragging the card.
    const check = target.closest<HTMLElement>(".md-check");
    const checkNode = check?.closest<HTMLElement>("[data-node-id]");
    if (check && checkNode && tool === "select" && !event.shiftKey) {
      const node = nodeById(docRef.current, checkNode.dataset.nodeId!);
      const index = [...checkNode.querySelectorAll(".md-check")].indexOf(check);
      const text = node && TEXT_TYPES.has(node.type) && !node.locked ? toggleTask(node.text ?? "", index) : null;
      if (node && text !== null) {
        event.preventDefault();
        event.stopPropagation();
        commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (n.id === node.id ? { ...n, text } : n)) });
        return;
      }
    }

    if (tool === "draw") {
      gesture.current = { kind: "draw", points: [[world.x, world.y]] };
      setDrawing([[world.x, world.y]]);
      surface.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === "eraser") {
      const before = docRef.current;
      gesture.current = { kind: "erase", before, removed: false };
      surface.setPointerCapture(event.pointerId);
      eraseAt(world);
      return;
    }
    const createType = CREATE_TOOLS[tool];
    if (createType) {
      gesture.current = { kind: "create", type: createType, start: world };
      setCreating({ type: createType, rect: { x: world.x, y: world.y, width: 0, height: 0 } });
      surface.setPointerCapture(event.pointerId);
      return;
    }

    const handleEl = target.closest<HTMLElement>("[data-resize]");
    const connectorEl = target.closest<HTMLElement>("[data-connector]");
    const nodeEl = target.closest<HTMLElement>("[data-node-id]");
    const edgeLabelEl = target.closest<HTMLElement>("[data-edge-id]");
    const d = docRef.current;

    if (handleEl) {
      const id = handleEl.dataset.resizeFor!;
      const node = nodeById(d, id);
      if (node && !node.locked) {
        gesture.current = { kind: "resize", handle: handleEl.dataset.resize as Handle, start: world, before: d, node };
        surface.setPointerCapture(event.pointerId);
      }
      return;
    }
    if (connectorEl && nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      gesture.current = { kind: "connect", from: id, side: connectorEl.dataset.connector as Side, before: d, startScreen: { x: event.clientX, y: event.clientY } };
      setConnect({ from: id, side: connectorEl.dataset.connector as Side, to: world, target: null });
      surface.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === "connect") {
      if (nodeEl) {
        const id = nodeEl.dataset.nodeId!;
        const node = nodeById(d, id)!;
        const side = sideFacing(rectOf(node), world);
        gesture.current = { kind: "connect", from: id, side, before: d, startScreen: { x: event.clientX, y: event.clientY } };
        setConnect({ from: id, side, to: world, target: null });
        surface.setPointerCapture(event.pointerId);
      }
      return;
    }
    if (edgeLabelEl) {
      setSelectedEdge(edgeLabelEl.dataset.edgeId!);
      return;
    }
    const hitEdge = nodeEl && !nodeEl.classList.contains("type-group") ? null : edgeAt(world);
    if (hitEdge) {
      setSelectedEdge(hitEdge);
      return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      let ids = new Set(selectionRef.current);
      if (event.shiftKey || modKey(event)) {
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        setSelection(ids);
        if (!ids.has(id)) return;
      } else if (!ids.has(id)) {
        ids = new Set([id]);
        setSelection(ids);
      }
      const moving = [...withGroupContents(d, ids)].filter((nid) => !nodeById(d, nid)?.locked);
      if (!moving.length) return;
      const movingSet = new Set(moving);
      const base = new Map(moving.map((nid) => {
        const n = nodeById(d, nid)!;
        return [nid, { x: n.x, y: n.y }] as const;
      }));
      gesture.current = {
        kind: "move",
        start: world,
        startScreen: { x: event.clientX, y: event.clientY },
        before: d,
        ids: moving,
        base,
        box: unionRect(moving.map((nid) => rectOf(nodeById(d, nid)!)))!,
        moved: false,
        duplicate: event.altKey,
        clickedId: id,
        others: nodesOnScreen().filter((n) => !movingSet.has(n.id) && n.type !== "draw").map(rectOf),
      };
      surface.setPointerCapture(event.pointerId);
      return;
    }
    // Empty canvas: a marquee.
    const additive = event.shiftKey || modKey(event);
    if (!additive) {
      setSelection([]);
      setSelectedEdge(null);
    }
    gesture.current = { kind: "marquee", start: world, additive, base: additive ? new Set(selectionRef.current) : new Set() };
    surface.setPointerCapture(event.pointerId);
  };

  function eraseAt(p: Point) {
    const g = gesture.current;
    if (!g || g.kind !== "erase") return;
    const slack = 6 / viewRef.current.zoom;
    const hits = docRef.current.nodes.filter((n) => nearStroke(n, p, slack) && !n.locked).map((n) => n.id);
    if (!hits.length) return;
    g.removed = true;
    setLive(removeItems(docRef.current, hits));
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const world = toWorld(event.clientX, event.clientY);
    pointerWorld.current = world;
    const g = gesture.current;
    if (!g) return;
    const v = viewRef.current;
    switch (g.kind) {
      case "pan":
        setView({ ...g.view, x: g.view.x + event.clientX - g.startX, y: g.view.y + event.clientY - g.startY });
        return;
      case "move": {
        if (!g.moved && Math.hypot(event.clientX - g.startScreen.x, event.clientY - g.startScreen.y) < 3) return;
        let before = g.before;
        if (!g.moved) {
          g.moved = true;
          if (g.duplicate) {
            // Alt-drag leaves the originals and moves copies.
            const clip = clipOf(before, g.ids);
            const placed = placeClip(clip, { x: 0, y: 0 });
            const map = new Map(clip.nodes.map((n, i) => [n.id, placed.nodes[i].id]));
            const withCopies = { ...before, nodes: [...before.nodes, ...placed.nodes], edges: [...before.edges, ...placed.edges] };
            setLive(withCopies);
            g.ids = g.ids.map((id) => map.get(id) ?? id).filter((id) => withCopies.nodes.some((n) => n.id === id));
            g.base = new Map(g.ids.map((id) => {
              const n = nodeById(withCopies, id)!;
              return [id, { x: n.x, y: n.y }] as const;
            }));
            const selected = [...selectionRef.current].map((id) => map.get(id)).filter(Boolean) as string[];
            setSelection(selected);
            before = withCopies;
          }
        }
        let dx = world.x - g.start.x;
        let dy = world.y - g.start.y;
        let shown: Guide[] = [];
        if (event.shiftKey) {
          // Straight along one axis.
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const moved = { ...g.box, x: g.box.x + dx, y: g.box.y + dy };
        if (!event.altKey || g.duplicate) {
          const snapped = snapToOthers(moved, g.others, 6 / v.zoom);
          if (snapped.guides.length) {
            dx += snapped.dx;
            dy += snapped.dy;
            shown = snapped.guides;
          }
          if (prefs.snap) {
            if (!snapped.guides.some((guide) => guide.axis === "x")) dx = snap(g.box.x + dx) - g.box.x;
            if (!snapped.guides.some((guide) => guide.axis === "y")) dy = snap(g.box.y + dy) - g.box.y;
          }
        }
        setGuides(shown);
        const current = docRef.current;
        const ids = new Set(g.ids);
        setLive({
          ...current,
          nodes: current.nodes.map((n) => {
            if (!ids.has(n.id)) return n;
            const b = g.base.get(n.id)!;
            return { ...n, x: Math.round(b.x + dx), y: Math.round(b.y + dy) };
          }),
        });
        return;
      }
      case "resize": {
        const n = g.node;
        const min = MIN_SIZE[n.type];
        let dx = world.x - g.start.x;
        let dy = world.y - g.start.y;
        let { x, y, width, height } = n;
        const h = g.handle;
        if (h.includes("e")) width = n.width + dx;
        if (h.includes("s")) height = n.height + dy;
        if (h.includes("w")) {
          width = n.width - dx;
          x = n.x + dx;
        }
        if (h.includes("n")) {
          height = n.height - dy;
          y = n.y + dy;
        }
        const keepRatio = event.shiftKey || n.type === "image" || n.type === "draw" || (n.type === "custom" && !!n.cardType && cardTypeMap.get(n.cardType)?.keepRatio === true);
        if (keepRatio && h.length === 2) {
          const ratio = n.width / Math.max(1, n.height);
          if (Math.abs(width - n.width) / ratio > Math.abs(height - n.height)) height = width / ratio;
          else width = height * ratio;
          if (h.includes("w")) x = n.x + n.width - width;
          if (h.includes("n")) y = n.y + n.height - height;
        }
        if (prefs.snap) {
          if (h.includes("e")) width = snap(x + width) - x;
          if (h.includes("s")) height = snap(y + height) - y;
          if (h.includes("w")) {
            const right = x + width;
            x = snap(x);
            width = right - x;
          }
          if (h.includes("n")) {
            const bottom = y + height;
            y = snap(y);
            height = bottom - y;
          }
        }
        if (width < min.width) {
          if (h.includes("w")) x = n.x + n.width - min.width;
          width = min.width;
        }
        if (height < min.height) {
          if (h.includes("n")) y = n.y + n.height - min.height;
          height = min.height;
        }
        dx = 0;
        dy = 0;
        const patch: Partial<CanvasNode> = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
        if (n.type === "draw") patch.points = scalePoints(n, patch.width!, patch.height!);
        setLive(updateNodes(docRef.current, [n.id], patch));
        return;
      }
      case "marquee": {
        const rect = rectFromPoints(g.start, world);
        setMarquee(rect);
        const hit = docRef.current.nodes.filter((n) => (n.type === "group" ? contains(rect, rectOf(n)) : intersects(rect, rectOf(n)))).map((n) => n.id);
        const next = new Set(g.base);
        for (const id of hit) next.add(id);
        const prev = selectionRef.current;
        if (next.size !== prev.size || [...next].some((id) => !prev.has(id))) setSelection(next);
        return;
      }
      case "connect": {
        const el = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
        const over = el?.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? null;
        setConnect({ from: g.from, side: g.side, to: world, target: over && over !== g.from ? over : null });
        return;
      }
      case "create": {
        let rect = rectFromPoints(g.start, world);
        if (event.shiftKey) {
          const side = Math.max(rect.width, rect.height);
          rect = { x: world.x < g.start.x ? g.start.x - side : g.start.x, y: world.y < g.start.y ? g.start.y - side : g.start.y, width: side, height: side };
        }
        setCreating({ type: g.type, rect });
        return;
      }
      case "draw": {
        const last = g.points[g.points.length - 1];
        if (Math.hypot(world.x - last[0], world.y - last[1]) * v.zoom < 1.5) return;
        g.points.push([world.x, world.y]);
        setDrawing([...g.points]);
        return;
      }
      case "erase":
        eraseAt(world);
        return;
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (surfaceRef.current?.hasPointerCapture(event.pointerId)) surfaceRef.current.releasePointerCapture(event.pointerId);
    if (!g) return;
    const world = toWorld(event.clientX, event.clientY);
    switch (g.kind) {
      case "pan":
        setPanning(false);
        return;
      case "move":
        setGuides([]);
        if (g.moved) commit(docRef.current, g.before);
        else if (!event.shiftKey && !modKey(event) && selectionRef.current.size > 1) setSelection([g.clickedId]);
        return;
      case "resize":
        commit(docRef.current, g.before);
        return;
      case "marquee":
        setMarquee(null);
        return;
      case "connect": {
        const draft = connect;
        setConnect(null);
        const d = docRef.current;
        const from = nodeById(d, g.from);
        if (!from) return;
        const targetId = draft?.target ?? null;
        if (targetId) {
          const to = nodeById(d, targetId)!;
          if (d.edges.some((e) => e.fromNode === g.from && e.toNode === targetId)) return;
          const fromPoint = anchor(rectOf(from), g.side);
          const toSide = sideFacing(rectOf(to), fromPoint);
          const link: CanvasEdge = { ...edgeDefaults(d), id: newId("e"), fromNode: g.from, toNode: targetId, fromSide: g.side, toSide };
          commit({ ...d, edges: [...d.edges, link] }, g.before);
          setSelectedEdge(link.id);
          if (tool === "connect") setTool("select");
          return;
        }
        if (Math.hypot(event.clientX - g.startScreen.x, event.clientY - g.startScreen.y) < 24) return;
        // Dropped on empty canvas: a new card there, connected.
        const size = DEFAULT_SIZE.text;
        const toSide: Side = g.side === "right" ? "left" : g.side === "left" ? "right" : g.side === "top" ? "bottom" : "top";
        const pos = {
          left: { x: world.x, y: world.y - size.height / 2 },
          right: { x: world.x - size.width, y: world.y - size.height / 2 },
          top: { x: world.x - size.width / 2, y: world.y },
          bottom: { x: world.x - size.width / 2, y: world.y - size.height },
        }[toSide];
        const node: CanvasNode = { id: newId("n"), type: "text", x: Math.round(pos.x), y: Math.round(pos.y), ...size };
        const link: CanvasEdge = { ...edgeDefaults(d), id: newId("e"), fromNode: g.from, toNode: node.id, fromSide: g.side, toSide };
        commit({ ...d, nodes: [...d.nodes, node], edges: [...d.edges, link] }, g.before);
        setSelection([node.id]);
        freshRef.current = { id: node.id, before: serializeCanvas(g.before) };
        editBefore.current = docRef.current;
        setEditing(node.id);
        if (tool === "connect") setTool("select");
        return;
      }
      case "create": {
        setCreating(null);
        const rect = rectFromPoints(g.start, world);
        const min = MIN_SIZE[g.type];
        const dragged = rect.width * viewRef.current.zoom > 12 && rect.height * viewRef.current.zoom > 12;
        const node = dragged
          ? makeNode(g.type, { x: rect.x + Math.max(rect.width, min.width) / 2, y: rect.y + Math.max(rect.height, min.height) / 2 }, {}, { width: Math.round(Math.max(rect.width, min.width)), height: Math.round(Math.max(rect.height, min.height)) })
          : makeNode(g.type, world);
        setTool("select");
        addNodes([node], { edit: true });
        return;
      }
      case "draw": {
        setDrawing(null);
        const node = strokeNode(g.points, pen.size, pen.color);
        if (node) {
          const before = docRef.current;
          commit({ ...before, nodes: [...before.nodes, node] }, before);
        }
        return;
      }
      case "erase":
        if (g.removed) commit(docRef.current, g.before);
        prune(docRef.current);
        return;
    }
  };

  /** Plugin cards can ask not to be resized (canvas.registerCardType's `resizable: false`). */
  const resizable = (node: CanvasNode) => node.type !== "custom" || !node.cardType || cardTypeMap.get(node.cardType)?.resizable !== false;

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = doubleClickTarget(event);
    if (present !== null) return;
    if (target.closest(".canvas-ui") || target.closest(".is-editing") || isTyping(target)) return;
    if (tool !== "select" && tool !== "hand") return;
    const world = toWorld(event.clientX, event.clientY);
    const edgeLabelEl = target.closest<HTMLElement>("[data-edge-id]");
    if (edgeLabelEl) {
      startEdgeLabel(edgeLabelEl.dataset.edgeId!);
      return;
    }
    const nodeEl = target.closest<HTMLElement>("[data-node-id]");
    const node = nodeEl ? nodeById(docRef.current, nodeEl.dataset.nodeId!) : undefined;
    if (!node || node.type === "group") {
      const hitEdge = edgeAt(world);
      if (hitEdge) {
        startEdgeLabel(hitEdge);
        return;
      }
    }
    if (node) {
      if (node.type === "group") {
        if (target.closest("[data-group-label]")) {
          startEdit(node.id);
          return;
        }
      } else {
        if (TEXT_TYPES.has(node.type) || node.type === "custom") startEdit(node.id);
        else if (node.type === "icon") {
          if (!node.locked) setIconPicker({ for: "node", id: node.id });
        } else openNode(node);
        return;
      }
    }
    addNodes([makeNode("text", world)], { edit: true });
  };

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (present !== null) {
      event.preventDefault();
      return;
    }
    if (target.closest(".canvas-ui") || isTyping(target)) return;
    event.preventDefault();
    const world = toWorld(event.clientX, event.clientY);
    const nodeEl = target.closest<HTMLElement>("[data-node-id]");
    const edgeId = target.closest<HTMLElement>("[data-edge-id]")?.dataset.edgeId ?? (nodeEl && !nodeEl.classList.contains("type-group") ? null : edgeAt(world));
    if (edgeId) {
      setSelectedEdge(edgeId);
      setMenu({ x: event.clientX, y: event.clientY, world, edgeId });
      return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      if (!selectionRef.current.has(id)) setSelection([id]);
      setMenu({ x: event.clientX, y: event.clientY, world, nodeId: id });
      return;
    }
    setMenu({ x: event.clientX, y: event.clientY, world });
  };

  // Wheel: pan, and zoom with Ctrl or a pinch. Not passive, so it can prevent page zoom.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest(".canvas-ui")) return;
      // WebKitGTK hands the page every wheel over a player frame, scrolled
      // inside it or not. Once the user has clicked into a player (its menu is
      // open, say) the wheel is the player's until the pointer leaves it;
      // otherwise the canvas pans over the card like over any other.
      if (target instanceof HTMLIFrameElement && target.dataset.engaged === "true") return;
      const zooming = event.ctrlKey || event.metaKey;
      if (!zooming) {
        // A selected or edited card with more text than fits scrolls itself.
        const scroller = target.closest<HTMLElement>(".canvas-scroll, .is-editing textarea");
        const owner = target.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
        if (scroller && owner && (selectionRef.current.has(owner) || owner === editingRef.current) && scroller.scrollHeight > scroller.clientHeight + 1) {
          const atTop = scroller.scrollTop <= 0 && event.deltaY < 0;
          const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && event.deltaY > 0;
          if (!atTop && !atBottom) return;
        }
      }
      event.preventDefault();
      const box = el.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height : 1;
      if (zooming) {
        const factor = Math.exp(-event.deltaY * unit * 0.0022);
        setView((v) => zoomAt(v, clampZoom(v.zoom * factor), at));
      } else {
        const dx = (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
        const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit;
        setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setView]);

  const editingRef = useRef(editing);
  editingRef.current = editing;

  // ---------------------------------------------------------------------------
  // Keyboard

  /** Opens the AI menu from the keyboard or a card menu, above the toolbar's AI button. */
  const openAi = (at?: Point) => {
    if (at) return setAiMenu({ anchor: at });
    const button = surfaceRef.current?.closest(".canvas-pane")?.querySelector<HTMLElement>(".canvas-toolbar .canvas-tool-ai");
    if (button) setAiMenu({ anchor: button, above: true });
    else toggleAssistant(true);
  };

  /** Sends a canvas request to the sidebar assistant (or prefills it when it needs a topic). */
  const runAiAction = (action: CanvasAiAction) => {
    setAiMenu(null);
    touchCanvasHost(page.id);
    if (action.draft) draftInAssistant(action.prompt, "edit");
    else sendToAssistant(action.prompt, "edit");
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target)) return;
    const key = event.key;
    const lower = key.toLowerCase();
    const mod = modKey(event);
    const ids = [...selectionRef.current];
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (present !== null) {
      if (key === "ArrowRight" || key === "ArrowDown" || key === "PageDown" || key === " " || key === "Enter") showSlide(present + 1);
      else if (key === "ArrowLeft" || key === "ArrowUp" || key === "PageUp" || key === "Backspace") showSlide(present - 1);
      else if (key === "Home") showSlide(0);
      else if (key === "End") showSlide(slides.length - 1);
      else if (key === "Escape") stopPresenting();
      else return;
      handled();
      return;
    }
    if (key === " " && !event.repeat) {
      setSpaceDown(true);
      handled();
      return;
    }
    if (mod) {
      if (lower === "z") {
        handled();
        if (event.shiftKey) redo();
        else undo();
      } else if (lower === "y") {
        handled();
        redo();
      } else if (lower === "a" && !event.shiftKey) {
        handled();
        setSelection(docRef.current.nodes.map((n) => n.id));
      } else if (lower === "d" && !event.shiftKey) {
        handled();
        duplicateSelection();
      } else if (lower === "g") {
        handled();
        const only = ids.length === 1 ? nodeById(docRef.current, ids[0]) : undefined;
        if (event.shiftKey && only?.type === "group") ungroup(only.id);
        else groupSelection();
      } else if (lower === "l" && ids.length) {
        handled();
        const locked = ids.every((id) => nodeById(docRef.current, id)?.locked);
        patchSelection({ locked: locked ? undefined : true });
      } else if (key === "." || event.code === "Period" || key === "\\") {
        handled();
        updatePrefs({ hideUi: !prefs.hideUi });
      } else if (key === "0") {
        handled();
        zoomBy(1 / viewRef.current.zoom);
      } else if (key === "=" || key === "+") {
        handled();
        zoomBy(1.2);
      } else if (key === "-") {
        handled();
        zoomBy(1 / 1.2);
      }
      return;
    }
    if (event.altKey) return;
    if (event.shiftKey && (key === "!" || event.code === "Digit1")) {
      handled();
      fitAll();
      return;
    }
    if (event.shiftKey && (key === "@" || event.code === "Digit2")) {
      handled();
      fitSelection();
      return;
    }
    if (event.shiftKey && (key === ")" || event.code === "Digit0")) {
      handled();
      zoomBy(1 / viewRef.current.zoom);
      return;
    }
    if (key === "Escape") {
      if (menu) setMenu(null);
      else if (editingRef.current && nodeById(docRef.current, editingRef.current)?.type === "custom") onEndEdit(editingRef.current);
      else if (find.open) setFind((f) => ({ ...f, open: false }));
      else if (tool !== "select") setTool("select");
      else if (ids.length || selectedEdgeRef.current) {
        setSelection([]);
        setSelectedEdge(null);
      } else return;
      handled();
      return;
    }
    if (key === "Delete" || key === "Backspace") {
      if (!ids.length && !selectedEdgeRef.current) return;
      handled();
      removeSelection();
      return;
    }
    if (key === "Enter") {
      if (selectedEdgeRef.current) {
        handled();
        startEdgeLabel(selectedEdgeRef.current);
      } else if (ids.length === 1) {
        const node = nodeById(docRef.current, ids[0]);
        if (!node) return;
        handled();
        if (TEXT_TYPES.has(node.type) || node.type === "group" || node.type === "custom") startEdit(node.id);
        else openNode(node);
      }
      return;
    }
    if (key === "Tab" && ids.length === 1) {
      handled();
      addConnectedCard(ids[0], event.shiftKey ? "down" : "right");
      return;
    }
    if (key.startsWith("Arrow") && ids.length) {
      handled();
      const step = event.shiftKey ? (prefs.snap ? GRID * 2 : 10) : prefs.snap ? GRID : 1;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      const moving = withGroupContents(docRef.current, ids);
      commit(updateNodes(docRef.current, moving, (n) => (n.locked ? {} : { x: n.x + dx, y: n.y + dy })));
      return;
    }
    if (key === "]") {
      handled();
      commit(bringToFront(docRef.current, ids));
      return;
    }
    if (key === "[") {
      handled();
      commit(sendToBack(docRef.current, ids));
      return;
    }
    if (key === "=" || key === "+") {
      handled();
      zoomBy(1.2);
      return;
    }
    if (key === "-") {
      handled();
      zoomBy(1 / 1.2);
      return;
    }
    if (!event.shiftKey && lower === "i") {
      handled();
      openAi();
      return;
    }
    if (!event.shiftKey && TOOL_KEYS[lower]) {
      handled();
      setTool(TOOL_KEYS[lower]);
    }
  };

  const onKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === " ") setSpaceDown(false);
  };

  useEffect(() => {
    if (!active) {
      setSpaceDown(false);
      setMenu(null);
    }
  }, [active]);

  // ---------------------------------------------------------------------------
  // Clipboard and drops

  useEffect(() => {
    if (!active) return;
    const owns = () => {
      const focus = document.activeElement;
      return !!focus && !!rootRef.current?.contains(focus) && !isTyping(focus);
    };
    const onCopy = (event: ClipboardEvent, cut: boolean) => {
      if (!owns() || !event.clipboardData) return;
      const ids = [...selectionRef.current];
      if (!ids.length) return;
      const clip = clipOf(docRef.current, ids);
      event.preventDefault();
      event.clipboardData.setData(CANVAS_MIME, JSON.stringify(clip));
      event.clipboardData.setData("text/plain", canvasToMarkdown({ type: "canvas", version: 1, nodes: clip.nodes, edges: clip.edges }, titleOfRef.current));
      if (cut) {
        const before = docRef.current;
        const unlocked = ids.filter((id) => !nodeById(before, id)?.locked);
        commit(removeItems(before, unlocked), before);
        setSelection([]);
      }
    };
    const copy = (event: ClipboardEvent) => onCopy(event, false);
    const cut = (event: ClipboardEvent) => onCopy(event, true);
    const paste = (event: ClipboardEvent) => {
      if (!owns() || !event.clipboardData) return;
      const data = event.clipboardData;
      const at = pointerWorld.current && surfaceRef.current?.matches(":hover") ? pointerWorld.current : null;
      const canvas = data.getData(CANVAS_MIME);
      if (canvas) {
        const clip = parseClip(canvas);
        if (clip) {
          event.preventDefault();
          placeClipAt(clip, at);
          return;
        }
      }
      const files = [...data.files];
      if (files.some((file) => file.type.startsWith("image/"))) {
        event.preventDefault();
        void uploadImages(files, at);
        return;
      }
      const text = data.getData("text/plain");
      if (text) {
        event.preventDefault();
        const trimmed = text.trim();
        if (trimmed.startsWith("{") && trimmed.includes('"nodes"') && fromJsonCanvas(trimmed)?.nodes.length) importCanvas(trimmed, at);
        else addText(text, at);
      }
    };
    document.addEventListener("copy", copy);
    document.addEventListener("cut", cut);
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", cut);
      document.removeEventListener("paste", paste);
    };
  }, [active, addText, commit, importCanvas, placeClipAt, setSelection, uploadImages]);

  const [dropping, setDropping] = useState(false);
  const acceptsDrop = (event: React.DragEvent) => {
    const types = [...event.dataTransfer.types];
    return types.includes(CANVAS_PALETTE_MIME) || types.includes(PAGES_MIME) || types.includes(PAGE_MIME) || types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain");
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setDropping(false);
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    const at = toWorld(event.clientX, event.clientY);
    const data = event.dataTransfer;
    // A card dragged from the Blocks tab.
    const paletteKey = data.getData(CANVAS_PALETTE_MIME);
    if (paletteKey) {
      insertPaletteItem(paletteKey, at, { x: event.clientX, y: event.clientY });
      return;
    }
    const many = data.getData(PAGES_MIME);
    if (many) {
      try {
        const ids = JSON.parse(many) as string[];
        if (Array.isArray(ids) && ids.length) {
          addPages(ids.filter((id) => typeof id === "string"), at);
          return;
        }
      } catch {
        // Fall through to the single page.
      }
    }
    const one = data.getData(PAGE_MIME);
    if (one) {
      addPages([one], at);
      return;
    }
    const files = [...data.files];
    if (files.length) {
      const boards = files.filter((file) => /\.(canvas|json)$/i.test(file.name));
      for (const file of boards) void file.text().then((text) => importCanvas(text, at));
      void uploadImages(files, at);
      return;
    }
    const uri = data.getData("text/uri-list").split("\n").find((line) => line && !line.startsWith("#"));
    if (uri) {
      const pageLink = parsePageHref(uri);
      if (pageLink) addPages([pageLink.pageId], at);
      else addLink(uri.trim(), at);
      return;
    }
    const text = data.getData("text/plain");
    if (text) addText(text, at);
  };

  // ---------------------------------------------------------------------------
  // Export and import

  const exportCanvas = useCallback(async () => {
    try {
      const name = (title.trim() || "Canvas").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Canvas";
      const path = await api.saveTextFile("Export canvas", `${name}.canvas`, "JSON Canvas", "*.canvas", toJsonCanvas(docRef.current, titleOfRef.current));
      if (path) notify(`Exported to ${path}`, "info");
    } catch (error) {
      notify(`Couldn't export the canvas: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  }, [notify, title]);

  const copyMarkdown = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(canvasToMarkdown(docRef.current, titleOfRef.current));
      notify("Copied the canvas as Markdown.", "info");
    } catch {
      notify("Couldn't reach the clipboard.", "error");
    }
  }, [notify]);

  commandsRef.current = (name, anchor) => {
    const at = anchor ?? { x: screenRef.current.width / 2, y: 80 };
    if (name === "style") setStylePanel(at);
    else if (name === "present") startPresenting();
    else if (name === "toggle-ui") updatePrefs({ hideUi: !prefsRef.current.hideUi });
    else if (name === "template") setTemplateMenu({ anchor: at, at: null });
    else if (name === "copy-markdown") void copyMarkdown();
    else if (name === "export") void exportCanvas();
    else if (name === "import") importInput.current?.click();
    else if (name === "fit") fitAll();
  };

  const commitTitle = useCallback(async () => {
    const next = title.trim();
    if (next === (meta?.title ?? page.title)) return;
    const ok = await renamePage(page.id, next);
    if (!ok) setTitle(meta?.title ?? page.title);
  }, [meta?.title, page.id, page.title, renamePage, title]);

  // ---------------------------------------------------------------------------
  // Render

  const order = useMemo(() => paintOrder(doc), [doc]);
  const visible = useMemo(() => {
    if (order.length < 120 || !screen.width) return order;
    const pad = 300 / view.zoom;
    const box = { x: -view.x / view.zoom - pad, y: -view.y / view.zoom - pad, width: screen.width / view.zoom + pad * 2, height: screen.height / view.zoom + pad * 2 };
    return order.filter((n) => intersects(rectOf(n), box) || selection.has(n.id) || n.id === editing);
  }, [editing, order, screen.width, screen.height, selection, view]);

  const handles = tool === "select" || tool === "connect";
  const single = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectionBox = selectedNodes.length > 1 ? unionRect(selectedNodes.map(rectOf)) : null;
  const gridSize = GRID * view.zoom * (view.zoom < 0.5 ? 4 : 1);
  const surfaceStyle: CSSProperties = prefs.grid
    ? { backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${Math.round(view.x)}px ${Math.round(view.y)}px` }
    : { backgroundImage: "none" };
  const worldStyle = {
    // Whole-pixel offsets: a fractional translate blurs text even at 100%.
    transform: `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px) scale(${view.zoom})`,
    "--canvas-zoom": view.zoom,
  } as CSSProperties;
  const cursor =
    panning ? "grabbing" : tool === "hand" || spaceDown ? "grab" : tool === "draw" ? "crosshair" : tool === "eraser" ? "cell" : CREATE_TOOLS[tool] ? "crosshair" : tool === "connect" ? "alias" : undefined;
  const busy = !!gesture.current && gesture.current.kind !== "pan";
  const showBar = present === null && !busy && !editing && !editingEdge && !menu && (selectedNodes.length > 0 || !!edge) && tool === "select";
  const cardCount = doc.nodes.filter((n) => n.type !== "draw").length;
  const boardStyle = canvasStyleProps(doc.style);

  const menuNode = menu?.nodeId ? nodeById(doc, menu.nodeId) : undefined;
  const menuEdge = menu?.edgeId ? doc.edges.find((e) => e.id === menu.edgeId) : undefined;
  const closeMenu = () => setMenu(null);
  const runCommand = (fn: () => void) => () => {
    fn();
    closeMenu();
  };
  const clipboardCommand = (command: "copy" | "cut") => () => {
    closeMenu();
    surfaceRef.current?.focus({ preventScroll: true });
    document.execCommand(command);
  };

  return (
    <div
      ref={rootRef}
      className={`page-pane canvas-pane${active ? " active" : ""}${present !== null ? " is-presenting" : ""}${prefs.hideUi && present === null ? " is-ui-hidden" : ""} ${boardStyle.className}`}
      style={boardStyle.vars}
      aria-hidden={!active}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {doc.style?.backdrop ? <BoardBackdrop backdrop={doc.style.backdrop} view={view} /> : null}
      <div
        ref={surfaceRef}
        className={`canvas-surface${dropping ? " is-dropping" : ""}${prefs.grid ? " has-grid" : ""} tool-${tool}`}
        style={{ ...surfaceStyle, cursor }}
        tabIndex={-1}
        role="application"
        aria-label={`Canvas: ${title || "Untitled"}. ${cardCount} ${cardCount === 1 ? "card" : "cards"}.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onDragOver={(event) => {
          if (!acceptsDrop(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = event.dataTransfer.types.includes(PAGE_MIME) || event.dataTransfer.types.includes(PAGES_MIME) ? "link" : "copy";
          if (!dropping) setDropping(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={onDrop}
      >
        <div ref={worldRef} className="canvas-world" style={worldStyle}>
          <svg className="canvas-edges" aria-hidden="true">
            {doc.edges.map((e) => (
              <EdgePath key={e.id} edge={e} doc={doc} selected={e.id === selectedEdge} />
            ))}
            {connect ? <ConnectPreview draft={connect} doc={doc} /> : null}
          </svg>
          {visible.map((node) => (
            <NodeView
              key={node.id}
              node={node}
              selected={selection.has(node.id)}
              editing={editing === node.id}
              highlighted={matchSet.has(node.id) && currentMatch !== node.id ? true : currentMatch === node.id}
              target={connect?.target === node.id}
              handles={handles && !busy}
              onTextChange={onTextChange}
              onEndEdit={onEndEdit}
              onPatch={patchNode}
              canvasId={page.id}
            />
          ))}
          {doc.edges.map((e) => (
            <EdgeLabel
              key={e.id}
              edge={e}
              doc={doc}
              selected={e.id === selectedEdge}
              editing={e.id === editingEdge}
              onChange={(label) => {
                setLive(updateEdges(docRef.current, [e.id], { label: label || undefined }));
                markDirty(page.id);
              }}
              onEnd={endEdgeLabel}
            />
          ))}
          {single && !single.locked && tool === "select" && !editing && resizable(single) ? (
            <div className={`canvas-frame${busy ? " is-busy" : ""}`} style={{ transform: `translate(${single.x}px, ${single.y}px)`, width: single.width, height: single.height }}>
              {HANDLES.map((h) => (
                <span key={h} className={`canvas-handle handle-${h}`} data-resize={h} data-resize-for={single.id} />
              ))}
            </div>
          ) : null}
          {selectionBox ? <div className="canvas-frame is-multi" style={{ transform: `translate(${selectionBox.x}px, ${selectionBox.y}px)`, width: selectionBox.width, height: selectionBox.height }} /> : null}
          {marquee ? <div className="canvas-marquee" style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: marquee.width, height: marquee.height }} /> : null}
          {creating && creating.rect.width > 2 ? (
            <div
              className={`canvas-create-preview type-${creating.type}`}
              style={{ transform: `translate(${creating.rect.x}px, ${creating.rect.y}px)`, width: creating.rect.width, height: creating.rect.height }}
            />
          ) : null}
          {guides.length || drawing ? (
            <svg className="canvas-overlay" aria-hidden="true">
              {guides.map((guide, index) =>
                guide.axis === "x" ? (
                  <line key={index} className="canvas-guide" x1={guide.at} x2={guide.at} y1={guide.from} y2={guide.to} />
                ) : (
                  <line key={index} className="canvas-guide" y1={guide.at} y2={guide.at} x1={guide.from} x2={guide.to} />
                ),
              )}
              {drawing ? <path className={`canvas-draw-live ${toneClass(pen.color)}`} style={toneVars(pen.color) as CSSProperties | undefined} d={strokePath(drawing)} strokeWidth={pen.size} /> : null}
            </svg>
          ) : null}
        </div>

        {!doc.nodes.length ? (
          <div className="canvas-empty">
            <div className="canvas-empty-card canvas-ui">
              <h2>Start your canvas</h2>
              <p>Double-click anywhere to write a card. Drag pages in from the sidebar, paste links or drop images.</p>
              <div className="canvas-empty-actions">
                <button type="button" className="canvas-text-button" onClick={() => addNodes([makeNode("text", null)], { edit: true })}>
                  <Type size={15} /> Card
                </button>
                <button type="button" className="canvas-text-button" onClick={() => addNodes([makeNode("note", null)], { edit: true })}>
                  <StickyNote size={15} /> Sticky note
                </button>
                <button type="button" className="canvas-text-button" onClick={() => setPicker({ at: null })}>
                  <FileText size={15} /> Page
                </button>
                <button type="button" className="canvas-text-button" onClick={(event) => setTemplateMenu({ anchor: event.currentTarget, at: null })}>
                  <LayoutTemplate size={15} /> Template
                </button>
                <button type="button" className="canvas-text-button" onClick={() => importInput.current?.click()}>
                  <Upload size={15} /> Import .canvas
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="canvas-ui canvas-header">
        <button type="button" className="canvas-header-icon" title="Change icon" aria-label="Change canvas icon" onClick={() => setIconPicker({ for: "page" })} disabled={!meta}>
          {meta ? <PageIcon value={meta.icon} size={16} fallback={<KindIcon page={meta} size={16} />} /> : null}
        </button>
        <input
          className="canvas-title-input"
          value={title}
          placeholder="Untitled canvas"
          aria-label="Canvas title"
          size={Math.max(8, Math.min(40, (title || "Untitled canvas").length + 1))}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => void commitTitle()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              if (event.key === "Escape") setTitle(meta?.title ?? page.title);
              (event.currentTarget as HTMLInputElement).blur();
              surfaceRef.current?.focus({ preventScroll: true });
            }
          }}
        />
        <span className="canvas-header-count">
          {cardCount} {cardCount === 1 ? "card" : "cards"}
          {doc.edges.length ? ` · ${doc.edges.length} ${doc.edges.length === 1 ? "link" : "links"}` : ""}
        </span>
        <button type="button" className="canvas-icon-button" title="Present (frames as slides)" aria-label="Present" disabled={!doc.nodes.length} onClick={startPresenting}>
          <Presentation size={16} />
        </button>
        <button
          type="button"
          className={`canvas-icon-button${stylePanel ? " is-active" : ""}`}
          title="Canvas style"
          aria-label="Canvas style"
          onClick={(event) => setStylePanel(event.currentTarget)}
        >
          <Palette size={16} />
        </button>
        <button type="button" className="canvas-icon-button" title="Canvas options" aria-label="Canvas options" onClick={(event) => setHeaderMenu(event.currentTarget)}>
          <Ellipsis size={16} />
        </button>
      </div>

      <ToolBar
        tool={tool}
        onTool={setTool}
        shape={shapeKind}
        onShape={setShapeKind}
        pen={pen}
        onPen={setPen}
        onAddPage={() => setPicker({ at: null })}
        onAddImage={() => {
          pendingImageAt.current = null;
          fileInput.current?.click();
        }}
        onAddLink={(anchorEl) => {
          setLinkDraft("");
          setLinkPrompt({ anchor: anchorEl, at: null });
        }}
        canUndo={historyRef.current.canUndo}
        canRedo={historyRef.current.canRedo}
        onUndo={undo}
        onRedo={redo}
        onAddTodo={() => addNodes([makeNode("text", null, { text: TODO_STARTER }, { width: 260, height: 150 })], { edit: true })}
        onAddIcon={() => setIconPicker({ for: "add", at: null })}
        onAi={(anchorEl) => setAiMenu({ anchor: anchorEl, above: true })}
      />

      {prefs.hideUi && present === null ? (
        <button type="button" className="canvas-show-ui" title="Show toolbars (Ctrl+.)" onClick={() => updatePrefs({ hideUi: false })}>
          <PanelTopOpen size={14} aria-hidden />
          <span>Show toolbars</span>
        </button>
      ) : null}
      <ZoomBar zoom={view.zoom} minimap={prefs.minimap} onMinimap={() => updatePrefs({ minimap: !prefs.minimap })} onZoom={(factor) => zoomBy(factor)} onReset={() => zoomBy(1 / viewRef.current.zoom)} onFit={fitAll} />
      {prefs.minimap && screen.width > 560 ? (
        <Minimap doc={doc} view={view} screen={screen} onCenter={(world) => setView((v) => ({ ...v, x: screen.width / 2 - world.x * v.zoom, y: screen.height / 2 - world.y * v.zoom }))} />
      ) : null}

      {find.open ? (
        <FindBar
          query={find.query}
          replace={find.replace}
          index={Math.min(find.index, Math.max(0, matches.length - 1))}
          count={matches.length}
          focusKey={find.focusKey}
          onQuery={(query) => setFind((f) => ({ ...f, query, index: 0 }))}
          onReplaceText={(replace) => setFind((f) => ({ ...f, replace }))}
          onStep={(delta) => setFind((f) => ({ ...f, index: matches.length ? (f.index + delta + matches.length) % matches.length : 0 }))}
          onReplace={doReplace}
          onClose={() => {
            setFind((f) => ({ ...f, open: false }));
            surfaceRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {showBar ? <SelectionBar doc={doc} nodes={selectedNodes} edge={edge} view={view} screen={screen} actions={actions} /> : null}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void uploadImages(files, pendingImageAt.current);
        }}
      />
      <input
        ref={backdropInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadBackdrop(file);
        }}
      />
      <input
        ref={importInput}
        type="file"
        accept=".canvas,.json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void file.text().then((text) => importCanvas(text, null));
        }}
      />

      {headerMenu ? (
        <Popover anchor={headerMenu} onClose={() => setHeaderMenu(null)} width={240} label="Canvas options" placement="bottom-start">
          <div className="db-menu" role="menu">
            <MenuItem icon={<Grid3x3 size={15} />} label={prefs.grid ? "Hide dot grid" : "Show dot grid"} onClick={() => updatePrefs({ grid: !prefs.grid })} />
            <MenuItem icon={<Magnet size={15} />} label={prefs.snap ? "Stop snapping to grid" : "Snap to grid"} onClick={() => updatePrefs({ snap: !prefs.snap })} />
            <MenuItem icon={<PanelTopClose size={15} />} label="Hide toolbars" keys="Ctrl+." onClick={() => (setHeaderMenu(null), updatePrefs({ hideUi: true }))} />
            <MenuItem icon={<Maximize size={15} />} label="Zoom to fit" keys="Shift+1" onClick={() => (fitAll(), setHeaderMenu(null))} />
            <MenuItem icon={<Presentation size={15} />} label="Present" disabled={!doc.nodes.length} onClick={() => (setHeaderMenu(null), startPresenting())} />
            {cardTypes.length ? <div className="db-menu-sep" /> : null}
            {cardTypes.map((def) => (
              <MenuItem key={def.key} icon={<Puzzle size={15} />} label={`Add ${def.title}`} onClick={() => (setHeaderMenu(null), addCustomCard(def.type, null))} />
            ))}
            <MenuItem
              icon={<LayoutTemplate size={15} />}
              label="Insert template…"
              onClick={() => {
                const anchorEl = headerMenu;
                setHeaderMenu(null);
                if (anchorEl) setTemplateMenu({ anchor: anchorEl, at: null });
              }}
            />
            <MenuItem
              icon={<Palette size={15} />}
              label="Canvas style…"
              onClick={() => {
                const anchorEl = headerMenu;
                setHeaderMenu(null);
                setStylePanel(anchorEl);
              }}
            />
            <div className="db-menu-sep" />
            <MenuItem icon={<ClipboardCopy size={15} />} label="Copy as Markdown" onClick={() => (void copyMarkdown(), setHeaderMenu(null))} />
            <MenuItem icon={<Download size={15} />} label="Export as JSON Canvas…" onClick={() => (void exportCanvas(), setHeaderMenu(null))} />
            <MenuItem icon={<Upload size={15} />} label="Import JSON Canvas…" onClick={() => (importInput.current?.click(), setHeaderMenu(null))} />
          </div>
        </Popover>
      ) : null}

      {aiMenu ? (
        <Popover anchor={aiMenu.anchor} onClose={() => setAiMenu(null)} width={248} label="AI" placement={aiMenu.above ? "top-start" : "bottom-start"}>
          <div className="db-menu" role="menu">
            <MenuItem
              icon={<MessageSquare size={15} />}
              label={selection.size ? "Ask about the selection…" : "Ask about this canvas…"}
              onClick={() => {
                setAiMenu(null);
                touchCanvasHost(page.id);
                draftInAssistant(selection.size ? "About the selected cards on the canvas: " : "About the open canvas: ", "edit");
              }}
            />
            <div className="db-menu-sep" />
            <div className="db-menu-label">{selection.size ? `${selection.size} selected ${selection.size === 1 ? "card" : "cards"}` : "Create"}</div>
            {CANVAS_AI_ACTIONS.filter((action) => action.selection === selection.size > 0 && (selection.size > 0 || action.draft)).map((action) => (
              <MenuItem key={action.id} icon={<AiIcon id={action.id} />} label={action.label} onClick={() => runAiAction(action)} />
            ))}
            {!selection.size ? (
              <>
                <div className="db-menu-label">This canvas</div>
                {CANVAS_AI_ACTIONS.filter((action) => !action.selection && !action.draft).map((action) => (
                  <MenuItem key={action.id} icon={<AiIcon id={action.id} />} label={action.label} disabled={!doc.nodes.length} onClick={() => runAiAction(action)} />
                ))}
              </>
            ) : null}
          </div>
        </Popover>
      ) : null}
      {caption ? (
        <Popover anchor={caption.anchor} onClose={() => setCaption(null)} width={240} label="Caption" placement="bottom-start">
          <form
            className="db-menu canvas-caption-form"
            onSubmit={(event) => {
              event.preventDefault();
              const label = caption.draft.trim();
              setCaption(null);
              commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (n.id === caption.id ? { ...n, label: label || undefined } : n)) });
              surfaceRef.current?.focus({ preventScroll: true });
            }}
          >
            <input
              className="db-input"
              autoFocus
              value={caption.draft}
              maxLength={200}
              placeholder="Caption under the icon"
              aria-label="Caption"
              onChange={(event) => setCaption({ ...caption, draft: event.target.value })}
              onKeyDown={(event) => event.stopPropagation()}
            />
          </form>
        </Popover>
      ) : null}
      {templateMenu ? (
        <Popover anchor={templateMenu.anchor} onClose={() => setTemplateMenu(null)} width={330} label="Templates" placement="bottom-start">
          <TemplateMenu
            selectionCount={selection.size}
            startSaving={templateMenu.save}
            onInsert={(entry) => {
              const at = templateMenu.at;
              setTemplateMenu(null);
              insertTemplate(entry, at);
            }}
            onSaveSelection={async (name, description) => {
              await saveSelectionAsTemplate(name, description);
              setTemplateMenu(null);
            }}
            onAskAssistant={() => {
              setTemplateMenu(null);
              draftInAssistant(TEMPLATE_AI_PROMPT, "edit");
            }}
            onClose={() => setTemplateMenu(null)}
          />
        </Popover>
      ) : null}

      {present !== null ? (
        <div className="canvas-ui canvas-present-bar" role="toolbar" aria-label="Presentation">
          <button type="button" className="canvas-icon-button" aria-label="Previous slide" title="Previous (←)" disabled={present <= 0} onClick={() => showSlide(present - 1)}>
            <ChevronLeft size={18} />
          </button>
          <span className="canvas-present-title">
            <strong>{slides[present]?.title || "Overview"}</strong>
            <span>
              {Math.min(present + 1, slides.length)} / {slides.length}
            </span>
          </span>
          <button type="button" className="canvas-icon-button" aria-label="Next slide" title="Next (→)" disabled={present >= slides.length - 1} onClick={() => showSlide(present + 1)}>
            <ChevronRight size={18} />
          </button>
          <span className="canvas-toolbar-sep" />
          <button type="button" className="canvas-text-button" onClick={stopPresenting}>
            <X size={15} /> Exit
          </button>
        </div>
      ) : null}

      {stylePanel ? (
        <Popover anchor={stylePanel} onClose={() => setStylePanel(null)} width={268} label="Canvas style" placement="bottom-start" className="canvas-style-popover">
          <CanvasStylePanel
            style={doc.style ?? {}}
            onChange={(patch) => setCanvasStyle({ ...(docRef.current.style ?? {}), ...patch })}
            onReplace={setCanvasStyle}
            onUploadBackdrop={() => backdropInput.current?.click()}
          />
        </Popover>
      ) : null}

      {iconPicker && meta ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspaceId}
            pageId={meta.id}
            current={iconPicker.for === "page" ? meta.icon : iconPicker.for === "node" ? (nodeById(doc, iconPicker.id)?.icon ?? "") : ""}
            subtitle={iconPicker.for === "page" ? "Shown in the sidebar, tabs and links to this canvas." : "A sticker on the canvas. Resize it like any card."}
            onClose={() => setIconPicker(null)}
            onPick={(value) => {
              const pick = iconPicker;
              setIconPicker(null);
              if (pick.for === "page") void setPageAppearance(meta.id, value, meta.cover);
              else if (!value) return;
              else if (pick.for === "add") addNodes([makeNode("icon", pick.at, { icon: value })], { select: true });
              else {
                const current = nodeById(docRef.current, pick.id);
                if (current) commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (n.id === pick.id ? { ...n, icon: value } : n)) });
              }
            }}
          />
        </Suspense>
      ) : null}

      {menu ? (
        <Popover anchor={{ x: menu.x, y: menu.y }} onClose={closeMenu} width={232} label="Canvas menu">
          <div className="db-menu" role="menu">
            {menuEdge ? (
              <>
                <MenuItem icon={<PencilLine size={15} />} label={menuEdge.label ? "Edit label" : "Add label"} keys="Enter" onClick={runCommand(() => startEdgeLabel(menuEdge.id))} />
                <MenuItem icon={<ArrowLeftRight size={15} />} label="Reverse direction" onClick={runCommand(actions.edgeReverse)} />
                <div className="db-menu-label">Color</div>
                <ToneSwatches value={menuEdge.color} allowCustom={false} onPick={(tone) => (actions.color(tone), closeMenu())} />
                <div className="db-menu-sep" />
                <MenuItem icon={<Trash2 size={15} />} label="Delete connection" keys="Del" danger onClick={runCommand(removeSelection)} />
              </>
            ) : menuNode ? (
              <>
                {TEXT_TYPES.has(menuNode.type) && !menuNode.locked ? <MenuItem icon={<PencilLine size={15} />} label="Edit" keys="Enter" onClick={runCommand(() => startEdit(menuNode.id))} /> : null}
                {menuNode.type === "group" && !menuNode.locked ? <MenuItem icon={<PencilLine size={15} />} label="Rename group" keys="Enter" onClick={runCommand(() => startEdit(menuNode.id))} /> : null}
                {menuNode.type === "custom" && !menuNode.locked ? <MenuItem icon={<PencilLine size={15} />} label="Use card" keys="Enter" onClick={runCommand(() => startEdit(menuNode.id))} /> : null}
                {menuNode.type === "page" ? <MenuItem icon={<ExternalLink size={15} />} label="Open page" keys="Enter" onClick={runCommand(() => openNode(menuNode))} /> : null}
                {menuNode.type === "link" || menuNode.type === "embed" ? (
                  <>
                    <MenuItem
                      icon={<ExternalLink size={15} />}
                      label={menuNode.type === "embed" && embedOf(menuNode.url)?.provider ? `Open in ${PROVIDER_NAMES[embedOf(menuNode.url)!.provider]}` : "Open link"}
                      keys="Enter"
                      onClick={runCommand(() => openNode(menuNode))}
                    />
                    <MenuItem
                      icon={<ClipboardCopy size={15} />}
                      label="Copy link"
                      onClick={runCommand(() => {
                        void navigator.clipboard
                          ?.writeText(menuNode.url ?? "")
                          .then(() => notify("Link copied.", "success"))
                          .catch(() => notify("Couldn't copy the link.", "error"));
                      })}
                    />
                  </>
                ) : null}
                {menuNode.type === "link" && embedOf(menuNode.url) ? (
                  <MenuItem icon={<PlaySquare size={15} />} label="Show as player" onClick={runCommand(() => convertLink(menuNode.id, "embed"))} />
                ) : null}
                {menuNode.type === "embed" ? <MenuItem icon={<Link2 size={15} />} label="Show as link card" onClick={runCommand(() => convertLink(menuNode.id, "link"))} /> : null}
                <MenuItem
                  icon={<Sparkles size={15} />}
                  label="AI…"
                  keys="I"
                  onClick={() => {
                    closeMenu();
                    openAi({ x: menu.x, y: menu.y });
                  }}
                />
                {menuNode.type === "icon" && !menuNode.locked ? (
                  <>
                    <MenuItem icon={<Smile size={15} />} label="Change icon…" onClick={runCommand(() => setIconPicker({ for: "node", id: menuNode.id }))} />
                    <MenuItem
                      icon={<Type size={15} />}
                      label={menuNode.label ? "Edit caption…" : "Add caption…"}
                      onClick={() => {
                        const at = { x: menu.x, y: menu.y };
                        closeMenu();
                        setCaption({ id: menuNode.id, anchor: at, draft: menuNode.label ?? "" });
                      }}
                    />
                  </>
                ) : null}
                {selection.size === 1 && menuNode.type !== "draw" ? <MenuItem icon={<Type size={15} />} label="Add connected card" keys="Tab" onClick={runCommand(() => addConnectedCard(menuNode.id))} /> : null}
                <div className="db-menu-sep" />
                <MenuItem icon={<Scissors size={15} />} label="Cut" keys="Ctrl+X" onClick={clipboardCommand("cut")} />
                <MenuItem icon={<Copy size={15} />} label="Copy" keys="Ctrl+C" onClick={clipboardCommand("copy")} />
                <MenuItem icon={<Copy size={15} />} label="Duplicate" keys="Ctrl+D" onClick={runCommand(duplicateSelection)} />
                <div className="db-menu-label">Color</div>
                <ToneSwatches value={menuNode.color} allowCustom={false} onPick={(tone) => (actions.color(tone), closeMenu())} />
                <div className="db-menu-sep" />
                {selection.size > 1 ? <MenuItem icon={<Frame size={15} />} label="Group selection" keys="Ctrl+G" onClick={runCommand(groupSelection)} /> : null}
                {menuNode.type === "group" ? <MenuItem icon={<Ungroup size={15} />} label="Ungroup" keys="Ctrl+Shift+G" onClick={runCommand(() => ungroup(menuNode.id))} /> : null}
                <MenuItem
                  icon={<LayoutTemplate size={15} />}
                  label="Save as template…"
                  onClick={() => {
                    const anchor = { x: menu.x, y: menu.y };
                    closeMenu();
                    setTemplateMenu({ anchor, at: null, save: true });
                  }}
                />
                <MenuItem
                  icon={menuNode.locked ? <LockOpen size={15} /> : <Lock size={15} />}
                  label={menuNode.locked ? "Unlock" : "Lock in place"}
                  keys="Ctrl+L"
                  onClick={runCommand(() => actions.lock(!menuNode.locked))}
                />
                <MenuItem icon={<SquareDashedMousePointer size={15} />} label="Bring to front" keys="]" onClick={runCommand(actions.front)} />
                <MenuItem icon={<Shapes size={15} />} label="Send to back" keys="[" onClick={runCommand(actions.back)} />
                <div className="db-menu-sep" />
                <MenuItem icon={<Trash2 size={15} />} label={selection.size > 1 ? `Delete ${selection.size} items` : "Delete"} keys="Del" danger onClick={runCommand(removeSelection)} />
              </>
            ) : (
              <>
                <MenuItem icon={<Type size={15} />} label="Add card" keys="T" onClick={runCommand(() => addNodes([makeNode("text", menu.world)], { edit: true }))} />
                <MenuItem icon={<StickyNote size={15} />} label="Add sticky note" keys="N" onClick={runCommand(() => addNodes([makeNode("note", menu.world)], { edit: true }))} />
                <MenuItem icon={<ListTodo size={15} />} label="Add to-do list" onClick={runCommand(() => addNodes([makeNode("text", menu.world, { text: TODO_STARTER }, { width: 260, height: 150 })], { edit: true }))} />
                <MenuItem icon={<Smile size={15} />} label="Add icon or emoji…" onClick={runCommand(() => setIconPicker({ for: "add", at: menu.world }))} />
                <MenuItem icon={<Shapes size={15} />} label="Add shape" keys="R" onClick={runCommand(() => addNodes([makeNode("shape", menu.world)], { edit: true }))} />
                <MenuItem icon={<Frame size={15} />} label="Add group" keys="F" onClick={runCommand(() => addNodes([makeNode("group", menu.world)], { edit: true }))} />
                <MenuItem
                  icon={<Sparkles size={15} />}
                  label="AI…"
                  keys="I"
                  onClick={() => {
                    closeMenu();
                    openAi({ x: menu.x, y: menu.y });
                  }}
                />
                <div className="db-menu-sep" />
                <MenuItem icon={<FileText size={15} />} label="Add page…" onClick={runCommand(() => setPicker({ at: menu.world }))} />
                <MenuItem
                  icon={<LayoutTemplate size={15} />}
                  label="Add template…"
                  onClick={() => {
                    setTemplateMenu({ anchor: { x: menu.x, y: menu.y }, at: menu.world });
                    closeMenu();
                  }}
                />
                {cardTypes.map((def) => (
                  <MenuItem key={def.key} icon={<Puzzle size={15} />} label={`Add ${def.title}`} onClick={runCommand(() => addCustomCard(def.type, menu.world))} />
                ))}
                <MenuItem
                  icon={<ImageIcon size={15} />}
                  label="Add image…"
                  onClick={runCommand(() => {
                    pendingImageAt.current = menu.world;
                    fileInput.current?.click();
                  })}
                />
                <MenuItem
                  icon={<Link2 size={15} />}
                  label="Add link…"
                  onClick={() => {
                    setLinkDraft("");
                    setLinkPrompt({ anchor: { x: menu.x, y: menu.y }, at: menu.world });
                    closeMenu();
                  }}
                />
                <MenuItem
                  icon={<Clipboard size={15} />}
                  label="Paste"
                  keys="Ctrl+V"
                  onClick={runCommand(() => {
                    pointerWorld.current = menu.world;
                    surfaceRef.current?.focus({ preventScroll: true });
                    void navigator.clipboard
                      ?.readText?.()
                      .then((text) => text && addText(text, menu.world))
                      .catch(() => notify("Press Ctrl+V to paste here.", "info"));
                  })}
                />
                <div className="db-menu-sep" />
                <MenuItem icon={<SquareDashedMousePointer size={15} />} label="Select all" keys="Ctrl+A" disabled={!doc.nodes.length} onClick={runCommand(() => setSelection(doc.nodes.map((n) => n.id)))} />
                <MenuItem icon={<Maximize size={15} />} label="Zoom to fit" keys="Shift+1" onClick={runCommand(fitAll)} />
                <MenuItem icon={<Grid3x3 size={15} />} label={prefs.grid ? "Hide dot grid" : "Show dot grid"} onClick={runCommand(() => updatePrefs({ grid: !prefs.grid }))} />
                <MenuItem
                  icon={prefs.hideUi ? <PanelTopOpen size={15} /> : <PanelTopClose size={15} />}
                  label={prefs.hideUi ? "Show toolbars" : "Hide toolbars"}
                  keys="Ctrl+."
                  onClick={runCommand(() => updatePrefs({ hideUi: !prefs.hideUi }))}
                />
              </>
            )}
          </div>
        </Popover>
      ) : null}

      {linkPrompt ? (
        <Popover anchor={linkPrompt.anchor} onClose={() => setLinkPrompt(null)} width={320} label="Add a link">
          <form
            className="canvas-link-form"
            onSubmit={(event) => {
              event.preventDefault();
              const at = linkPrompt.at;
              setLinkPrompt(null);
              const parsed = parsePageHref(linkDraft);
              if (parsed) addPages([parsed.pageId], at);
              else addLink(/^https?:\/\//i.test(linkDraft.trim()) ? linkDraft : `https://${linkDraft.trim()}`, at);
            }}
          >
            <label className="db-menu-label" htmlFor={`canvas-link-${page.id}`}>
              Web address
            </label>
            <input
              id={`canvas-link-${page.id}`}
              className="canvas-find-input"
              autoFocus
              value={linkDraft}
              placeholder="https://example.com"
              onChange={(event) => setLinkDraft(event.target.value)}
            />
            <button type="submit" className="canvas-text-button is-primary" disabled={!linkDraft.trim()}>
              Add link
            </button>
          </form>
        </Popover>
      ) : null}

      <PagePickerDialog
        open={!!picker}
        onClose={() => setPicker(null)}
        onPick={(pageId) => {
          const at = picker?.at ?? null;
          setPicker(null);
          addPages([pageId], at);
        }}
        title="Add a page to the canvas"
        subtitle="The card shows a live preview and opens the page."
        filter={(item) => item.id !== page.id}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Edges

function EdgePath({ edge, doc, selected }: { edge: CanvasEdge; doc: CanvasDoc; selected: boolean }) {
  const from = nodeById(doc, edge.fromNode);
  const to = nodeById(doc, edge.toNode);
  if (!from || !to) return null;
  const g = edgeGeometry(edge, from, to);
  const tone = edge.color ? ` ${toneClass(edge.color)}` : "";
  return (
    <g className={`canvas-edge${selected ? " is-selected" : ""}${tone} style-${edge.style ?? "solid"}`} style={toneVars(edge.color) as CSSProperties | undefined}>
      {selected ? <path className="canvas-edge-halo" d={g.d} /> : null}
      <path className="canvas-edge-line" d={g.d} />
      {edge.toEnd !== "none" ? <path className="canvas-edge-arrow" d={arrowHead(g.end, g.endAngle)} /> : null}
      {edge.fromEnd === "arrow" ? <path className="canvas-edge-arrow" d={arrowHead(g.start, g.startAngle)} /> : null}
    </g>
  );
}

function ConnectPreview({ draft, doc }: { draft: ConnectDraft; doc: CanvasDoc }) {
  const from = nodeById(doc, draft.from);
  if (!from) return null;
  const start = anchor(rectOf(from), draft.side);
  const target = draft.target ? nodeById(doc, draft.target) : undefined;
  const toSide = target ? sideFacing(rectOf(target), start) : null;
  const end = target && toSide ? anchor(rectOf(target), toSide) : draft.to;
  const g = routeEdge(start, draft.side, end, toSide);
  return (
    <g className="canvas-edge is-draft">
      <path className="canvas-edge-line" d={g.d} />
      <path className="canvas-edge-arrow" d={arrowHead(g.end, g.endAngle)} />
    </g>
  );
}

function EdgeLabel({
  edge,
  doc,
  selected,
  editing,
  onChange,
  onEnd,
}: {
  edge: CanvasEdge;
  doc: CanvasDoc;
  selected: boolean;
  editing: boolean;
  onChange: (label: string) => void;
  onEnd: () => void;
}) {
  const from = nodeById(doc, edge.fromNode);
  const to = nodeById(doc, edge.toNode);
  if (!from || !to || (!edge.label && !editing)) return null;
  const g = edgeGeometry(edge, from, to);
  const tone = edge.color ? ` ${toneClass(edge.color)}` : "";
  return (
    <div className={`canvas-edge-label${selected ? " is-selected" : ""}${tone}`} style={{ ...toneVars(edge.color), transform: `translate(${g.mid.x}px, ${g.mid.y}px) translate(-50%, -50%)` }} data-edge-id={edge.id}>
      {editing ? (
        <input
          className="canvas-edge-input"
          autoFocus
          value={edge.label ?? ""}
          placeholder="Label"
          aria-label="Connection label"
          size={Math.max(6, (edge.label ?? "").length + 1)}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onEnd}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onEnd();
            }
          }}
        />
      ) : (
        edge.label
      )}
    </div>
  );
}
