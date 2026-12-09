import {
  ALargeSmall,
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowLeftRight,
  BringToFront,
  ChevronDown,
  ChevronUp,
  Copy,
  Ellipsis,
  Eraser,
  ExternalLink,
  FileText,
  Frame,
  Hand,
  Image,
  LayoutGrid,
  LayoutTemplate,
  Link2,
  Lock,
  LockOpen,
  Map as MapIcon,
  Maximize,
  Minus,
  MousePointer2,
  MoveRight,
  Pencil,
  Plus,
  Redo2,
  Replace,
  SendToBack,
  Paintbrush,
  Sparkles,
  Spline,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
  ListTodo,
  Smile,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Popover } from "../database/Popover";
import {
  FONTS,
  TONES,
  cleanColor,
  edgeGeometry,
  isHexColor,
  toneClass,
  toneVars,
  type CardBorder,
  type CardColor,
  type CardFill,
  type CardFont,
  paintOrder,
  rectOf,
  unionRect,
  type AlignMode,
  type CanvasDoc,
  type CanvasEdge,
  type CanvasNode,
  type EdgePathKind,
  type EdgeStyle,
  type Point,
  type Rect,
  SHAPES,
  type ShapeKind,
  type Tone,
  type Viewport,
} from "./canvasModel";
import { SHAPE_NAMES, ShapeIcon } from "./canvasShapes";

export type Tool = "select" | "hand" | "text" | "note" | "shape" | "draw" | "eraser" | "group" | "connect";

const TONE_NAMES: Record<Tone, string> = {
  default: "Default",
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

// ---------------------------------------------------------------------------
// The tool bar

interface ToolBarProps {
  tool: Tool;
  onTool: (tool: Tool) => void;
  shape: ShapeKind;
  onShape: (shape: ShapeKind) => void;
  pen: { color: CardColor; size: number };
  onPen: (pen: { color: CardColor; size: number }) => void;
  onAddPage: () => void;
  onAddImage: () => void;
  onAddLink: (anchor: HTMLElement) => void;
  onAddTodo?: () => void;
  onAddIcon?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAi?: (anchor: HTMLElement) => void;
}


export function ToolBar(props: ToolBarProps) {
  const { tool, onTool, shape, onShape, pen, onPen } = props;
  const [shapeMenu, setShapeMenu] = useState<HTMLElement | null>(null);
  const [penMenu, setPenMenu] = useState<HTMLElement | null>(null);
  const button = (id: Tool, label: string, key: string, icon: ReactNode) => (
    <button
      type="button"
      className={`canvas-tool${tool === id ? " is-active" : ""}`}
      aria-pressed={tool === id}
      title={`${label} (${key})`}
      aria-label={label}
      onClick={() => onTool(id)}
    >
      {icon}
    </button>
  );
  return (
    <div className="canvas-ui canvas-toolbar" role="toolbar" aria-label="Canvas tools">
      {button("select", "Select", "V", <MousePointer2 size={17} />)}
      {button("hand", "Hand", "H", <Hand size={17} />)}
      <span className="canvas-toolbar-sep" />
      {button("text", "Card", "T", <Type size={17} />)}
      {button("note", "Sticky note", "N", <StickyNote size={17} />)}
      <div className="canvas-tool-split">
        {button("shape", SHAPE_NAMES[shape], "R", <ShapeIcon kind={shape} size={17} />)}
        <button type="button" className="canvas-tool-more" aria-label="Choose shape" title="Choose shape" onClick={(event) => setShapeMenu(event.currentTarget)}>
          <ChevronUp size={11} />
        </button>
      </div>
      {button("group", "Group", "F", <Frame size={17} />)}
      {button("connect", "Connect", "C", <Spline size={17} />)}
      <div className="canvas-tool-split">
        {button("draw", "Draw", "P", <Pencil size={17} />)}
        {tool === "draw" || tool === "eraser" ? (
          <button type="button" className="canvas-tool-more" aria-label="Pen color and size" title="Pen color and size" onClick={(event) => setPenMenu(event.currentTarget)}>
            <ColorDot color={pen.color} className="canvas-pen-dot" />
          </button>
        ) : null}
      </div>
      {tool === "draw" || tool === "eraser" ? button("eraser", "Eraser", "E", <Eraser size={17} />) : null}
      <span className="canvas-toolbar-sep" />
      {props.onAddTodo ? (
        <button type="button" className="canvas-tool" title="Add a to-do list" aria-label="Add a to-do list" onClick={props.onAddTodo}>
          <ListTodo size={17} />
        </button>
      ) : null}
      {props.onAddIcon ? (
        <button type="button" className="canvas-tool canvas-hide-compact" title="Add an icon or emoji" aria-label="Add an icon or emoji" onClick={props.onAddIcon}>
          <Smile size={17} />
        </button>
      ) : null}
      <button type="button" className="canvas-tool" title="Add a page" aria-label="Add a page" onClick={props.onAddPage}>
        <FileText size={17} />
      </button>
      <button type="button" className="canvas-tool" title="Add an image" aria-label="Add an image" onClick={props.onAddImage}>
        <Image size={17} />
      </button>
      <button type="button" className="canvas-tool" title="Add a link" aria-label="Add a link" onClick={(event) => props.onAddLink(event.currentTarget)}>
        <Link2 size={17} />
      </button>
      {props.onAi ? (
        <>
          <span className="canvas-toolbar-sep" />
          <button type="button" className="canvas-tool canvas-tool-ai" title="AI (I)" aria-label="AI" onClick={(event) => props.onAi!(event.currentTarget)}>
            <Sparkles size={17} />
          </button>
        </>
      ) : null}
      <span className="canvas-toolbar-sep canvas-hide-compact" />
      <button type="button" className="canvas-tool canvas-hide-compact" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!props.canUndo} onClick={props.onUndo}>
        <Undo2 size={17} />
      </button>
      <button type="button" className="canvas-tool canvas-hide-compact" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!props.canRedo} onClick={props.onRedo}>
        <Redo2 size={17} />
      </button>
      {shapeMenu ? (
        <Popover anchor={shapeMenu} onClose={() => setShapeMenu(null)} width={176} label="Shapes" placement="bottom-start">
          <div className="db-menu" role="menu">
            {SHAPES.map((kind) => {
              return (
                <button
                  key={kind}
                  type="button"
                  role="menuitemradio"
                  aria-checked={kind === shape}
                  className={`db-menu-item${kind === shape ? " is-active" : ""}`}
                  onClick={() => {
                    onShape(kind);
                    onTool("shape");
                    setShapeMenu(null);
                  }}
                >
                  <ShapeIcon kind={kind} size={15} /> {SHAPE_NAMES[kind]}
                </button>
              );
            })}
          </div>
        </Popover>
      ) : null}
      {penMenu ? (
        <Popover anchor={penMenu} onClose={() => setPenMenu(null)} width={232} label="Pen">
          <div className="db-menu">
            <div className="db-menu-label">Color</div>
            <ToneSwatches value={pen.color} onPick={(color) => onPen({ ...pen, color })} />
            <div className="db-menu-label">Size</div>
            <div className="canvas-pen-sizes">
              {[2, 4, 8, 14].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`canvas-pen-size${pen.size === size ? " is-active" : ""}`}
                  aria-label={`${size} pixel pen`}
                  aria-pressed={pen.size === size}
                  onClick={() => onPen({ ...pen, size })}
                >
                  <span style={{ width: Math.max(4, size), height: Math.max(4, size) }} />
                </button>
              ))}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

const RECENT_KEY = "noteral:canvas-recent-colors";

function recentColors(): `#${string}`[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isHexColor).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function rememberColor(color: `#${string}`) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([color, ...recentColors().filter((c) => c !== color)].slice(0, 8)));
  } catch {
    // Recent colors are a convenience; nothing to do without storage.
  }
}

/** Preset tones, recent custom colors, and a picker for any color. */
export function ToneSwatches({ value, onPick, allowCustom = true }: { value: CardColor | undefined; onPick: (color: CardColor) => void; allowCustom?: boolean }) {
  const [recent, setRecent] = useState(recentColors);
  const custom = isHexColor(value) ? value : null;
  const [draft, setDraft] = useState(custom ?? "");
  useEffect(() => setDraft(custom ?? ""), [custom]);
  function pickCustom(color: string) {
    const clean = cleanColor(color);
    if (!clean || !isHexColor(clean)) return;
    rememberColor(clean);
    setRecent(recentColors());
    onPick(clean);
  }
  return (
    <div className="canvas-color-picker">
      <div className="canvas-swatches" role="radiogroup" aria-label="Color">
        {TONES.map((tone) => (
          <button
            key={tone}
            type="button"
            role="radio"
            aria-checked={(value ?? "default") === tone}
            className={`canvas-swatch tone-${tone}${(value ?? "default") === tone ? " is-active" : ""}`}
            title={TONE_NAMES[tone]}
            aria-label={TONE_NAMES[tone]}
            onClick={() => onPick(tone)}
          />
        ))}
      </div>
      {allowCustom ? (
        <>
          {recent.length ? (
            <>
              <div className="db-menu-label">Recent</div>
              <div className="canvas-swatches" role="radiogroup" aria-label="Recent colors">
                {recent.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={value === color}
                    className={`canvas-swatch is-custom${value === color ? " is-active" : ""}`}
                    style={{ "--swatch": color } as CSSProperties}
                    title={color}
                    aria-label={color}
                    onClick={() => pickCustom(color)}
                  />
                ))}
              </div>
            </>
          ) : null}
          <div className="db-menu-label">Custom</div>
          <div className="canvas-custom-color">
            <label className="canvas-custom-well" style={{ "--swatch": custom ?? "#6b7cff" } as CSSProperties} title="Pick any color">
              <input
                type="color"
                value={custom ?? "#6b7cff"}
                aria-label="Pick any color"
                onChange={(event) => setDraft(event.target.value)}
                onBlur={(event) => pickCustom(event.target.value)}
                onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
              />
            </label>
            <input
              className="canvas-hex-input"
              value={draft}
              placeholder="#hex"
              spellCheck={false}
              maxLength={7}
              aria-label="Hex color"
              onChange={(event) => {
                const next = event.target.value.startsWith("#") || !event.target.value ? event.target.value : `#${event.target.value}`;
                setDraft(next);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  pickCustom(draft);
                }
              }}
            />
            <button type="button" className="canvas-text-button" disabled={!isHexColor(draft)} onClick={() => pickCustom(draft)}>
              Apply
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** A dot showing a tone or custom color. */
export function ColorDot({ color, className = "canvas-color-dot" }: { color: CardColor | undefined; className?: string }) {
  return <span className={`${className} ${toneClass(color) || "tone-default"}`} style={toneVars(color) as CSSProperties | undefined} />;
}

// ---------------------------------------------------------------------------
// Zoom and minimap

interface ZoomBarProps {
  zoom: number;
  minimap: boolean;
  onMinimap: () => void;
  onZoom: (factor: number) => void;
  onReset: () => void;
  onFit: () => void;
}

export function ZoomBar({ zoom, minimap, onMinimap, onZoom, onReset, onFit }: ZoomBarProps) {
  return (
    <div className="canvas-ui canvas-zoombar" role="toolbar" aria-label="Zoom">
      <button type="button" className={`canvas-icon-button${minimap ? " is-active" : ""}`} title="Minimap" aria-label="Minimap" aria-pressed={minimap} onClick={onMinimap}>
        <MapIcon size={15} />
      </button>
      <span className="canvas-toolbar-sep" />
      <button type="button" className="canvas-icon-button" title="Zoom out (-)" aria-label="Zoom out" onClick={() => onZoom(1 / 1.2)}>
        <Minus size={15} />
      </button>
      <button type="button" className="canvas-zoom-value" title="Reset to 100% (Shift+0)" onClick={onReset}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="canvas-icon-button" title="Zoom in (+)" aria-label="Zoom in" onClick={() => onZoom(1.2)}>
        <Plus size={15} />
      </button>
      <button type="button" className="canvas-icon-button" title="Zoom to fit (Shift+1)" aria-label="Zoom to fit" onClick={onFit}>
        <Maximize size={15} />
      </button>
    </div>
  );
}

interface MinimapProps {
  doc: CanvasDoc;
  view: Viewport;
  screen: { width: number; height: number };
  onCenter: (world: { x: number; y: number }) => void;
}

const MAP_W = 200;
const MAP_H = 136;

export function Minimap({ doc, view, screen, onCenter }: MinimapProps) {
  const visible: Rect = { x: -view.x / view.zoom, y: -view.y / view.zoom, width: screen.width / view.zoom, height: screen.height / view.zoom };
  const content = unionRect(doc.nodes.map(rectOf));
  const world = unionRect(content ? [content, visible] : [visible])!;
  const pad = 40;
  const scale = Math.min(MAP_W / (world.width + pad * 2), MAP_H / (world.height + pad * 2));
  const ox = (MAP_W - world.width * scale) / 2 - world.x * scale;
  const oy = (MAP_H - world.height * scale) / 2 - world.y * scale;
  const dragging = useRef(false);
  function center(event: React.PointerEvent) {
    const box = event.currentTarget.getBoundingClientRect();
    onCenter({ x: (event.clientX - box.left - ox) / scale, y: (event.clientY - box.top - oy) / scale });
  }
  return (
    <svg
      className="canvas-ui canvas-minimap"
      width={MAP_W}
      height={MAP_H}
      role="img"
      aria-label="Minimap. Click to move the view."
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        center(event);
      }}
      onPointerMove={(event) => dragging.current && center(event)}
      onPointerUp={() => (dragging.current = false)}
    >
      {paintOrder(doc).map((node) => (
        <rect
          key={node.id}
          className={`canvas-minimap-node type-${node.type} ${toneClass(node.color)}`}
          style={toneVars(node.color) as CSSProperties | undefined}
          x={node.x * scale + ox}
          y={node.y * scale + oy}
          width={Math.max(1.5, node.width * scale)}
          height={Math.max(1.5, node.height * scale)}
          rx={node.type === "group" ? 2 : 1.5}
        />
      ))}
      <rect className="canvas-minimap-view" x={visible.x * scale + ox} y={visible.y * scale + oy} width={visible.width * scale} height={visible.height * scale} rx={3} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Find and replace

interface FindBarProps {
  query: string;
  replace: string | null;
  index: number;
  count: number;
  onQuery: (query: string) => void;
  onReplaceText: (text: string | null) => void;
  onStep: (delta: number) => void;
  onReplace: (all: boolean) => void;
  onClose: () => void;
  focusKey: number;
}

export function FindBar({ query, replace, index, count, onQuery, onReplaceText, onStep, onReplace, onClose, focusKey }: FindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);
  return (
    <div className="canvas-ui canvas-find" role="search">
      <div className="canvas-find-row">
        <input
          ref={input}
          className="canvas-find-input"
          value={query}
          placeholder="Find on canvas"
          aria-label="Find on canvas"
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onStep(event.shiftKey ? -1 : 1);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
        />
        <span className="canvas-find-count" aria-live="polite">
          {query.trim() ? (count ? `${index + 1} of ${count}` : "No results") : ""}
        </span>
        <button type="button" className="canvas-icon-button" title="Previous (Shift+Enter)" aria-label="Previous match" disabled={!count} onClick={() => onStep(-1)}>
          <ChevronUp size={15} />
        </button>
        <button type="button" className="canvas-icon-button" title="Next (Enter)" aria-label="Next match" disabled={!count} onClick={() => onStep(1)}>
          <ChevronDown size={15} />
        </button>
        <button
          type="button"
          className={`canvas-icon-button${replace !== null ? " is-active" : ""}`}
          title="Replace (Ctrl+H)"
          aria-label="Replace"
          aria-pressed={replace !== null}
          onClick={() => onReplaceText(replace === null ? "" : null)}
        >
          <Replace size={15} />
        </button>
        <button type="button" className="canvas-icon-button" title="Close (Esc)" aria-label="Close find" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {replace !== null ? (
        <div className="canvas-find-row">
          <input
            className="canvas-find-input"
            value={replace}
            placeholder="Replace with"
            aria-label="Replace with"
            onChange={(event) => onReplaceText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onReplace(event.ctrlKey || event.metaKey);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
          />
          <button type="button" className="canvas-text-button" disabled={!count} onClick={() => onReplace(false)}>
            Replace
          </button>
          <button type="button" className="canvas-text-button" disabled={!count} onClick={() => onReplace(true)}>
            All
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The selection toolbar

export interface SelectionActions {
  color: (color: CardColor) => void;
  shape: (shape: ShapeKind) => void;
  align: (mode: AlignMode) => void;
  textAlign: (align: "left" | "center" | "right") => void;
  textSize: (size: number) => void;
  distribute: (axis: "x" | "y") => void;
  tidy: () => void;
  group: () => void;
  lock: (locked: boolean) => void;
  front: () => void;
  back: () => void;
  duplicate: () => void;
  remove: () => void;
  openPage: () => void;
  openLink: () => void;
  edgeStyle: (style: EdgeStyle) => void;
  edgePath: (path: EdgePathKind) => void;
  edgeArrows: (fromEnd: boolean, toEnd: boolean) => void;
  edgeLabel: () => void;
  edgeReverse: () => void;
  cardStyle: (patch: { font?: CardFont | null; border?: CardBorder | null; fill?: CardFill | null }) => void;
  ai?: (anchor: HTMLElement) => void;
  /** Opens the "save as a template" form for the selected cards. */
  saveTemplate?: (at: Point) => void;
}

interface SelectionBarProps {
  doc: CanvasDoc;
  nodes: CanvasNode[];
  edge: CanvasEdge | null;
  view: Viewport;
  screen: { width: number; height: number };
  actions: SelectionActions;
}

const TEXT_TYPES = new Set(["text", "note", "shape"]);
const FONT_LABELS: Record<CardFont, string> = { ui: "Sans", reading: "Serif", mono: "Mono", hand: "Hand" };

/** Floats above the selection, in screen space. */
export function SelectionBar({ doc, nodes, edge, view, screen, actions }: SelectionBarProps) {
  const [menu, setMenu] = useState<{ kind: "color" | "align" | "more" | "shape" | "size" | "edge" | "style"; anchor: HTMLElement } | null>(null);
  let box: Rect | null = null;
  if (edge) {
    const from = doc.nodes.find((n) => n.id === edge.fromNode);
    const to = doc.nodes.find((n) => n.id === edge.toNode);
    if (from && to) {
      const g = edgeGeometry(edge, from, to);
      box = { x: g.mid.x, y: g.mid.y - 14, width: 0, height: 28 };
    }
  } else box = unionRect(nodes.map(rectOf));
  if (!box) return null;
  const left = box.x * view.zoom + view.x + (box.width * view.zoom) / 2;
  const top = box.y * view.zoom + view.y;
  const bottom = (box.y + box.height) * view.zoom + view.y;
  // Above the selection; below it when there is no room; always on screen.
  const above = top - 52;
  const y = above > 8 ? above : Math.min(bottom + 12, screen.height - 104);
  // Menus open away from the selection so it stays visible while you pick.
  const placement = above > 8 ? "top-start" : "bottom-start";
  const x = Math.min(Math.max(left, 150), Math.max(150, screen.width - 150));
  const single = nodes.length === 1 ? nodes[0] : null;
  const textual = nodes.length > 0 && nodes.every((n) => TEXT_TYPES.has(n.type));
  const colorable = nodes.length > 0;
  const styleable = nodes.length > 0 && nodes.every((n) => n.type !== "draw" && n.type !== "image");
  const fontable = nodes.length > 0 && nodes.every((n) => TEXT_TYPES.has(n.type) || n.type === "group");
  const shared = <K extends "font" | "border" | "fill">(key: K) => (nodes.every((n) => n[key] === nodes[0][key]) ? nodes[0][key] : "mixed");
  const locked = nodes.length > 0 && nodes.every((n) => n.locked);
  const color = edge ? edge.color : nodes.length && nodes.every((n) => (n.color ?? "default") === (nodes[0].color ?? "default")) ? nodes[0].color : undefined;
  const open = (kind: NonNullable<typeof menu>["kind"]) => (event: React.MouseEvent<HTMLElement>) => setMenu({ kind, anchor: event.currentTarget });
  const close = () => setMenu(null);
  return (
    <div className="canvas-ui canvas-selection-bar" style={{ left: x, top: y }} role="toolbar" aria-label="Selection" onPointerDown={(event) => event.stopPropagation()}>
      {colorable || edge ? (
        <button type="button" className="canvas-icon-button" title="Color" aria-label="Color" onClick={open("color")}>
          <ColorDot color={color} />
        </button>
      ) : null}
      {single?.type === "shape" ? (
        <button type="button" className="canvas-icon-button" title="Shape" aria-label="Shape" onClick={open("shape")}>
          <ShapeIcon kind={single.shape ?? "rounded"} size={15} />
        </button>
      ) : null}
      {textual ? (
        <button type="button" className="canvas-icon-button" title="Text size and alignment" aria-label="Text size and alignment" onClick={open("size")}>
          <ALargeSmall size={15} />
        </button>
      ) : null}
      {styleable ? (
        <button type="button" className="canvas-icon-button" title="Card style" aria-label="Card style" onClick={open("style")}>
          <Paintbrush size={15} />
        </button>
      ) : null}
      {nodes.length > 1 ? (
        <button type="button" className="canvas-icon-button" title="Align and arrange" aria-label="Align and arrange" onClick={open("align")}>
          <AlignStartVertical size={15} />
        </button>
      ) : null}
      {nodes.length > 1 ? (
        <button type="button" className="canvas-icon-button" title="Group selection (Ctrl+G)" aria-label="Group selection" onClick={actions.group}>
          <Frame size={15} />
        </button>
      ) : null}
      {single?.type === "page" ? (
        <button type="button" className="canvas-icon-button" title="Open page" aria-label="Open page" onClick={actions.openPage}>
          <ExternalLink size={15} />
        </button>
      ) : null}
      {single?.type === "link" ? (
        <button type="button" className="canvas-icon-button" title="Open link" aria-label="Open link" onClick={actions.openLink}>
          <ExternalLink size={15} />
        </button>
      ) : null}
      {edge ? (
        <>
          <button type="button" className="canvas-icon-button" title="Line style" aria-label="Line style" onClick={open("edge")}>
            <Spline size={15} />
          </button>
          <button type="button" className="canvas-icon-button" title="Label (Enter)" aria-label="Edit label" onClick={actions.edgeLabel}>
            <Type size={15} />
          </button>
          <button type="button" className="canvas-icon-button" title="Reverse direction" aria-label="Reverse direction" onClick={actions.edgeReverse}>
            <ArrowLeftRight size={15} />
          </button>
        </>
      ) : null}
      {nodes.length ? (
        <button
          type="button"
          className={`canvas-icon-button${locked ? " is-active" : ""}`}
          title={locked ? "Unlock (Ctrl+L)" : "Lock (Ctrl+L)"}
          aria-label={locked ? "Unlock" : "Lock"}
          aria-pressed={locked}
          onClick={() => actions.lock(!locked)}
        >
          {locked ? <Lock size={15} /> : <LockOpen size={15} />}
        </button>
      ) : null}
      {nodes.length && actions.ai ? (
        <button type="button" className="canvas-icon-button canvas-tool-ai" title="Ask AI about the selection (I)" aria-label="Ask AI" onClick={(event) => actions.ai!(event.currentTarget)}>
          <Sparkles size={15} />
        </button>
      ) : null}
      <span className="canvas-toolbar-sep" />
      {nodes.length ? (
        <button type="button" className="canvas-icon-button" title="More" aria-label="More actions" onClick={open("more")}>
          <Ellipsis size={15} />
        </button>
      ) : null}
      <button type="button" className="canvas-icon-button is-danger" title="Delete (Del)" aria-label="Delete" onClick={actions.remove}>
        <Trash2 size={15} />
      </button>

      {menu?.kind === "color" ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={232} label="Color">
          <div className="db-menu">
            <div className="db-menu-label">Color</div>
            <ToneSwatches
              value={color}
              onPick={(tone) => {
                actions.color(tone);
                close();
              }}
            />
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "shape" && single ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={176} label="Shape">
          <div className="db-menu" role="menu">
            {SHAPES.map((kind) => {
              const current = (single.shape ?? "rounded") === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  className={`db-menu-item${current ? " is-active" : ""}`}
                  onClick={() => {
                    actions.shape(kind);
                    close();
                  }}
                >
                  <ShapeIcon kind={kind} size={15} /> {SHAPE_NAMES[kind]}
                </button>
              );
            })}
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "size" ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={200} label="Text">
          <div className="db-menu" role="menu">
            <div className="db-menu-label">Size</div>
            {[
              [1, "Small"],
              [2, "Normal"],
              [3, "Large"],
              [4, "Huge"],
            ].map(([size, name]) => {
              const current = nodes.every((n) => (n.size ?? 2) === size);
              return (
                <button
                  key={size}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  className={`db-menu-item${current ? " is-active" : ""}`}
                  onClick={() => actions.textSize(size as number)}
                >
                  <span className={`canvas-size-sample size-${size}`}>Aa</span> {name}
                </button>
              );
            })}
            <div className="db-menu-sep" />
            <div className="canvas-segmented" role="radiogroup" aria-label="Alignment">
              {(
                [
                  ["left", AlignLeft],
                  ["center", AlignCenter],
                  ["right", AlignRight],
                ] as const
              ).map(([align, Icon]) => {
                const current = nodes.every((n) => (n.align ?? (n.type === "shape" ? "center" : "left")) === align);
                return (
                  <button key={align} type="button" role="radio" aria-checked={current} aria-label={`Align ${align}`} className={current ? "is-active" : ""} onClick={() => actions.textAlign(align)}>
                    <Icon size={15} />
                  </button>
                );
              })}
            </div>
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "align" ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={232} label="Align">
          <div className="db-menu" role="menu">
            <div className="db-menu-label">Align</div>
            <div className="canvas-align-grid">
              {(
                [
                  ["left", AlignStartVertical, "Left"],
                  ["hcenter", AlignCenterVertical, "Center"],
                  ["right", AlignEndVertical, "Right"],
                  ["top", AlignStartHorizontal, "Top"],
                  ["vcenter", AlignCenterHorizontal, "Middle"],
                  ["bottom", AlignEndHorizontal, "Bottom"],
                ] as const
              ).map(([mode, Icon, name]) => (
                <button key={mode} type="button" className="canvas-align-button" title={`Align ${name.toLowerCase()}`} aria-label={`Align ${name.toLowerCase()}`} onClick={() => actions.align(mode)}>
                  <Icon size={16} />
                </button>
              ))}
            </div>
            <div className="db-menu-sep" />
            <button type="button" role="menuitem" className="db-menu-item" disabled={nodes.length < 3} onClick={() => actions.distribute("x")}>
              <AlignHorizontalDistributeCenter size={15} /> Space evenly across
            </button>
            <button type="button" role="menuitem" className="db-menu-item" disabled={nodes.length < 3} onClick={() => actions.distribute("y")}>
              <AlignVerticalDistributeCenter size={15} /> Space evenly down
            </button>
            <button
              type="button"
              role="menuitem"
              className="db-menu-item"
              onClick={() => {
                actions.tidy();
                close();
              }}
            >
              <LayoutGrid size={15} /> Tidy into a grid
            </button>
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "edge" && edge ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={220} label="Line">
          <div className="db-menu" role="menu">
            <div className="db-menu-label">Path</div>
            <div className="canvas-segmented">
              {(["curve", "straight", "step"] as EdgePathKind[]).map((path) => (
                <button key={path} type="button" className={(edge.path ?? "curve") === path ? "is-active" : ""} aria-pressed={(edge.path ?? "curve") === path} onClick={() => actions.edgePath(path)}>
                  {path === "curve" ? "Curved" : path === "straight" ? "Straight" : "Elbow"}
                </button>
              ))}
            </div>
            <div className="db-menu-label">Line</div>
            <div className="canvas-segmented">
              {(["solid", "dashed", "dotted"] as EdgeStyle[]).map((style) => (
                <button key={style} type="button" className={(edge.style ?? "solid") === style ? "is-active" : ""} aria-pressed={(edge.style ?? "solid") === style} onClick={() => actions.edgeStyle(style)}>
                  <svg width="30" height="8" aria-hidden="true">
                    <line x1="2" y1="4" x2="28" y2="4" className={`canvas-line-sample style-${style}`} />
                  </svg>
                  <span className="sr-only">{style}</span>
                </button>
              ))}
            </div>
            <div className="db-menu-label">Arrows</div>
            <div className="canvas-segmented">
              {(
                [
                  [false, false, "None"],
                  [false, true, "End"],
                  [true, true, "Both"],
                ] as const
              ).map(([fromEnd, toEnd, name]) => {
                const current = (edge.fromEnd === "arrow") === fromEnd && (edge.toEnd !== "none") === toEnd;
                return (
                  <button key={name} type="button" className={current ? "is-active" : ""} aria-pressed={current} onClick={() => actions.edgeArrows(fromEnd, toEnd)}>
                    {name === "None" ? <Minus size={15} /> : name === "End" ? <MoveRight size={15} /> : <ArrowLeftRight size={15} />}
                    <span className="sr-only">{name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "style" ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={248} label="Card style">
          <div className="db-menu canvas-style-panel">
            {fontable ? (
              <>
                <div className="db-menu-label">Font</div>
                <div className="canvas-segmented" role="radiogroup" aria-label="Font">
                  {([null, ...FONTS] as (CardFont | null)[]).map((font) => {
                    const current = (shared("font") ?? null) === font;
                    return (
                      <button key={font ?? "board"} type="button" role="radio" aria-checked={current} title={font ? undefined : "Use the canvas font"} className={current ? "is-active" : ""} onClick={() => actions.cardStyle({ font })}>
                        {font ? <span className={`canvas-font-sample font-${font}`}>{FONT_LABELS[font]}</span> : "Auto"}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            <div className="db-menu-label">Fill</div>
            <div className="canvas-segmented" role="radiogroup" aria-label="Fill">
              {(["solid", "tint", "none"] as CardFill[]).map((fill) => {
                const value = shared("fill");
                const current = (value ?? (nodes[0]?.type === "group" ? "tint" : "solid")) === fill;
                return (
                  <button key={fill} type="button" role="radio" aria-checked={current} className={current ? "is-active" : ""} onClick={() => actions.cardStyle({ fill: fill === (nodes[0]?.type === "group" ? "tint" : "solid") ? null : fill })}>
                    <span className={`canvas-fill-sample fill-${fill}`} aria-hidden="true" />
                    {fill === "solid" ? "Solid" : fill === "tint" ? "Tint" : "Clear"}
                  </button>
                );
              })}
            </div>
            <div className="db-menu-label">Border</div>
            <div className="canvas-segmented" role="radiogroup" aria-label="Border">
              {(["solid", "dashed", "dotted", "none"] as CardBorder[]).map((border) => {
                const current = (shared("border") ?? "solid") === border;
                return (
                  <button key={border} type="button" role="radio" aria-checked={current} title={border === "none" ? "No border" : border} className={current ? "is-active" : ""} onClick={() => actions.cardStyle({ border: border === "solid" ? null : border })}>
                    <span className={`canvas-border-sample border-${border}`} aria-hidden="true" />
                    <span className="sr-only">{border}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Popover>
      ) : null}
      {menu?.kind === "more" ? (
        <Popover anchor={menu.anchor} onClose={close} placement={placement} width={210} label="More">
          <div className="db-menu" role="menu">
            <MenuItem icon={<Copy size={15} />} label="Duplicate" keys="Ctrl+D" onClick={() => (actions.duplicate(), close())} />
            <MenuItem icon={<BringToFront size={15} />} label="Bring to front" keys="]" onClick={() => (actions.front(), close())} />
            <MenuItem icon={<SendToBack size={15} />} label="Send to back" keys="[" onClick={() => (actions.back(), close())} />
            {nodes.length > 1 ? <MenuItem icon={<LayoutGrid size={15} />} label="Tidy into a grid" onClick={() => (actions.tidy(), close())} /> : null}
            {actions.saveTemplate && nodes.length ? (
              <>
                <div className="db-menu-sep" />
                <MenuItem
                  icon={<LayoutTemplate size={15} />}
                  label="Save as template…"
                  onClick={() => {
                    // A point, not the button: the bar re-renders under the form.
                    const box = menu.anchor.getBoundingClientRect();
                    close();
                    actions.saveTemplate?.({ x: box.left, y: box.bottom });
                  }}
                />
              </>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

export function MenuItem({ icon, label, keys, onClick, danger, disabled }: { icon: ReactNode; label: string; keys?: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" className={`db-menu-item${danger ? " danger" : ""}`} disabled={disabled} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {keys ? <kbd className="canvas-menu-keys">{keys}</kbd> : null}
    </button>
  );
}
