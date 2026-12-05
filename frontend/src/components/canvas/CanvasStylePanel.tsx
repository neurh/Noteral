import { useState, type CSSProperties, type ReactNode } from "react";
import { ImagePlus, Link2, RotateCcw, X } from "lucide-react";
import { COVER_IMAGES } from "../../lib/covers";
import { ToneSwatches } from "./CanvasChrome";
import {
  CARD_STYLES,
  CORNERS,
  DEFAULT_IMAGE_DIM,
  FONTS,
  IMAGE_FITS,
  PATTERNS,
  cleanImageSource,
  isHexColor,
  type CanvasBackdrop,
  type CanvasStyle,
  type CardFont,
  type EdgePathKind,
  type EdgeStyle,
} from "./canvasModel";

/** Ready-made looks: each sets several board options at once. */
export const STYLE_PRESETS: { id: string; name: string; style: CanvasStyle }[] = [
  { id: "default", name: "Classic", style: {} },
  { id: "paper", name: "Paper", style: { background: "brown", pattern: "lines", cards: "flat", font: "reading", corners: "sharp" } },
  { id: "blueprint", name: "Blueprint", style: { background: "blue", pattern: "grid", cards: "outline", font: "mono", corners: "sharp", edgePath: "step" } },
  { id: "studio", name: "Studio", style: { background: "gray", pattern: "none", cards: "raised", corners: "round" } },
  { id: "sketch", name: "Sketch", style: { background: "yellow", pattern: "dots", cards: "outline", font: "hand", corners: "round", edgeStyle: "dashed" } },
  { id: "forest", name: "Forest", style: { background: "green", pattern: "dots", cards: "soft", font: "reading", corners: "rounded" } },
];

export const FONT_NAMES: Record<CardFont, string> = { ui: "Sans", reading: "Serif", mono: "Mono", hand: "Hand" };
const PATTERN_NAMES: Record<(typeof PATTERNS)[number], string> = { dots: "Dots", grid: "Grid", lines: "Lines", none: "Plain" };
const CARD_NAMES: Record<(typeof CARD_STYLES)[number], string> = { soft: "Soft", flat: "Flat", raised: "Raised", outline: "Outline" };
const CORNER_NAMES: Record<(typeof CORNERS)[number], string> = { sharp: "Sharp", rounded: "Rounded", round: "Round" };

/** CSS variables and classes for the board's look. */
export function canvasStyleProps(style: CanvasStyle | undefined): { className: string; vars: CSSProperties } {
  const s = style ?? {};
  const vars: Record<string, string | number> = {};
  if (s.background && s.background !== "default") {
    vars["--canvas-bg"] = isHexColor(s.background)
      ? `color-mix(in srgb, ${s.background} 16%, var(--bg))`
      : `color-mix(in srgb, var(--tone-${s.background}-bg) 70%, var(--bg))`;
    vars["--canvas-dot"] = isHexColor(s.background)
      ? `color-mix(in srgb, ${s.background} 40%, var(--text-faint))`
      : `color-mix(in srgb, var(--tone-${s.background}-fg) 32%, transparent)`;
  }
  if (s.edgeWidth) vars["--edge-width"] = s.edgeWidth === 1 ? 1.25 : s.edgeWidth === 3 ? 3 : 2;
  const className = [
    `pattern-${s.pattern ?? "dots"}`,
    `cards-${s.cards ?? "soft"}`,
    `corners-${s.corners ?? "rounded"}`,
    `font-${s.font ?? "ui"}`,
  ].join(" ");
  return { className, vars: vars as CSSProperties };
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode; title?: string }[];
  onPick: (value: T) => void;
}) {
  return (
    <>
      <div className="db-menu-label">{label}</div>
      <div className="canvas-segmented" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            title={option.title}
            className={value === option.value ? "is-active" : ""}
            onClick={() => onPick(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** Same look, whatever picture is behind it (presets keep the picture). */
function sameStyle(a: CanvasStyle, b: CanvasStyle): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof CanvasStyle>;
  keys.delete("backdrop");
  for (const key of keys) if ((a[key] ?? undefined) !== (b[key] ?? undefined)) return false;
  return true;
}

/** Built-in pictures offered first; the rest of the covers follow on "More". */
const BACKDROP_COVERS = COVER_IMAGES.map((cover) => ({ id: cover.id, name: cover.name, url: `/covers/${cover.id.replace(/^image-/, "")}.webp` }));
const FIT_NAMES: Record<(typeof IMAGE_FITS)[number], string> = { fill: "Fill", fit: "Fit", tile: "Tile" };

/** The picture behind the board. Tiles move and scale with the board; fill and fit stay put. */
export function BoardBackdrop({ backdrop, view }: { backdrop: CanvasBackdrop; view: { x: number; y: number; zoom: number } }) {
  const fit = backdrop.fit ?? "fill";
  const vars: Record<string, string | number> = {
    backgroundImage: `url("${backdrop.url}")`,
    "--backdrop-dim": (backdrop.dim ?? DEFAULT_IMAGE_DIM) / 100,
  };
  if (fit === "tile") {
    vars.backgroundSize = `${Math.round(520 * view.zoom)}px auto`;
    vars.backgroundPosition = `${Math.round(view.x)}px ${Math.round(view.y)}px`;
  }
  return <div className={`canvas-backdrop fit-${fit}`} style={vars as CSSProperties} aria-hidden="true" />;
}

function BackdropPicker({ backdrop, onChange, onUpload }: { backdrop: CanvasBackdrop | undefined; onChange: (backdrop: CanvasBackdrop | undefined) => void; onUpload: () => void }) {
  const [more, setMore] = useState(false);
  const [linking, setLinking] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const covers = more ? BACKDROP_COVERS : BACKDROP_COVERS.slice(0, 10);
  const pick = (url: string) => onChange({ ...(backdrop ?? {}), url });
  const applyLink = () => {
    const url = cleanImageSource(link);
    if (!url || url.startsWith("/")) {
      setError("Paste a web address that starts with https://");
      return;
    }
    pick(url);
    setLinking(false);
    setLink("");
    setError("");
  };
  return (
    <>
      <div className="db-menu-label db-menu-label-row">
        <span>Picture</span>
        {backdrop ? (
          <button type="button" className="canvas-mini-link" onClick={() => onChange(undefined)}>
            <X size={12} /> Remove
          </button>
        ) : null}
      </div>
      <div className="canvas-backdrop-grid" role="radiogroup" aria-label="Background picture">
        <button type="button" className="canvas-backdrop-tile is-action" title="Upload a picture" aria-label="Upload a picture" onClick={onUpload}>
          <ImagePlus size={15} />
        </button>
        <button
          type="button"
          className={`canvas-backdrop-tile is-action${linking ? " is-active" : ""}`}
          title="Picture from a web address"
          aria-label="Picture from a web address"
          aria-expanded={linking}
          onClick={() => (setLinking((v) => !v), setError(""))}
        >
          <Link2 size={15} />
        </button>
        {backdrop && !BACKDROP_COVERS.some((cover) => cover.url === backdrop.url) ? (
          <button type="button" role="radio" aria-checked="true" className="canvas-backdrop-tile is-active" title="Your picture" aria-label="Your picture" style={{ backgroundImage: `url("${backdrop.url}")` }} />
        ) : null}
        {covers.map((cover) => (
          <button
            key={cover.id}
            type="button"
            role="radio"
            aria-checked={backdrop?.url === cover.url}
            className={`canvas-backdrop-tile${backdrop?.url === cover.url ? " is-active" : ""}`}
            title={cover.name}
            aria-label={cover.name}
            style={{ backgroundImage: `url("${cover.url}")` }}
            onClick={() => pick(cover.url)}
          />
        ))}
      </div>
      <button type="button" className="canvas-mini-link canvas-backdrop-more" onClick={() => setMore((v) => !v)}>
        {more ? "Fewer pictures" : `All ${BACKDROP_COVERS.length} pictures`}
      </button>
      {linking ? (
        <form
          className="canvas-backdrop-link"
          onSubmit={(event) => {
            event.preventDefault();
            applyLink();
          }}
        >
          <input
            className="canvas-hex-input"
            value={link}
            autoFocus
            placeholder="https://…/picture.jpg"
            aria-label="Picture address"
            aria-invalid={!!error}
            onChange={(event) => (setLink(event.target.value), setError(""))}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setLinking(false);
              }
            }}
          />
          <button type="submit" className="canvas-text-button">Use</button>
          {error ? <span className="canvas-backdrop-error" role="alert">{error}</span> : null}
        </form>
      ) : null}
      {backdrop ? (
        <>
          <Segmented label="Picture fit" value={backdrop.fit ?? "fill"} options={IMAGE_FITS.map((value) => ({ value, label: FIT_NAMES[value], title: value === "tile" ? "Repeats and moves with the board" : value === "fit" ? "Shows the whole picture" : "Covers the window" }))} onPick={(fit) => onChange({ ...backdrop, fit })} />
          <label className="canvas-range-row">
            <span>Fade</span>
            <input
              type="range"
              min={0}
              max={90}
              step={5}
              value={backdrop.dim ?? DEFAULT_IMAGE_DIM}
              aria-label="Fade the picture"
              onChange={(event) => onChange({ ...backdrop, dim: Number(event.target.value) })}
            />
            <output>{backdrop.dim ?? DEFAULT_IMAGE_DIM}%</output>
          </label>
        </>
      ) : null}
    </>
  );
}

/** The board's look: color, picture, pattern, cards, corners, type and links. */
export function CanvasStylePanel({
  style,
  onChange,
  onReplace,
  onUploadBackdrop,
}: {
  style: CanvasStyle;
  onChange: (patch: Partial<CanvasStyle>) => void;
  onReplace: (style: CanvasStyle) => void;
  onUploadBackdrop: () => void;
}) {
  return (
    <div className="db-menu canvas-style-panel">
      <div className="db-menu-label">Looks</div>
      <div className="canvas-style-presets">
        {STYLE_PRESETS.map((preset) => {
          const { className, vars } = canvasStyleProps(preset.style);
          const active = sameStyle(style, preset.style);
          return (
            <button
              key={preset.id}
              type="button"
              className={`canvas-style-preset${active ? " is-active" : ""}`}
              aria-pressed={active}
              onClick={() => onReplace(style.backdrop ? { ...preset.style, backdrop: style.backdrop } : preset.style)}
            >
              <span className={`canvas-style-sample ${className}`} style={vars} aria-hidden="true">
                <i />
                <i />
              </span>
              <span>{preset.name}</span>
            </button>
          );
        })}
      </div>
      <div className="db-menu-sep" />
      <div className="db-menu-label">Background</div>
      <ToneSwatches value={style.background ?? "default"} onPick={(background) => onChange({ background })} />
      <BackdropPicker backdrop={style.backdrop} onChange={(backdrop) => onChange({ backdrop })} onUpload={onUploadBackdrop} />
      <Segmented
        label="Pattern"
        value={style.pattern ?? "dots"}
        options={PATTERNS.map((value) => ({ value, label: <span className={`canvas-pattern-sample pattern-${value}`} aria-hidden="true" />, title: PATTERN_NAMES[value] }))}
        onPick={(pattern) => onChange({ pattern })}
      />
      <div className="canvas-segmented-names" aria-hidden="true">
        {PATTERNS.map((value) => (
          <span key={value}>{PATTERN_NAMES[value]}</span>
        ))}
      </div>
      <Segmented label="Cards" value={style.cards ?? "soft"} options={CARD_STYLES.map((value) => ({ value, label: CARD_NAMES[value] }))} onPick={(cards) => onChange({ cards })} />
      <Segmented label="Corners" value={style.corners ?? "rounded"} options={CORNERS.map((value) => ({ value, label: CORNER_NAMES[value] }))} onPick={(corners) => onChange({ corners })} />
      <Segmented
        label="Text"
        value={style.font ?? "ui"}
        options={FONTS.map((value) => ({ value, label: <span className={`canvas-font-sample font-${value}`}>{FONT_NAMES[value]}</span> }))}
        onPick={(font) => onChange({ font })}
      />
      <div className="db-menu-sep" />
      <Segmented
        label="New links"
        value={style.edgePath ?? "curve"}
        options={(["curve", "straight", "step"] as EdgePathKind[]).map((value) => ({ value, label: value === "curve" ? "Curved" : value === "straight" ? "Straight" : "Elbow" }))}
        onPick={(edgePath) => onChange({ edgePath })}
      />
      <div className="canvas-segmented canvas-segmented-tight" role="radiogroup" aria-label="Link line">
        {(["solid", "dashed", "dotted"] as EdgeStyle[]).map((value) => (
          <button key={value} type="button" role="radio" aria-checked={(style.edgeStyle ?? "solid") === value} className={(style.edgeStyle ?? "solid") === value ? "is-active" : ""} onClick={() => onChange({ edgeStyle: value })}>
            <svg width="30" height="8" aria-hidden="true">
              <line x1="2" y1="4" x2="28" y2="4" className={`canvas-line-sample style-${value}`} />
            </svg>
            <span className="sr-only">{value}</span>
          </button>
        ))}
      </div>
      <Segmented
        label="Line weight"
        value={style.edgeWidth ?? 2}
        options={[1, 2, 3].map((value) => ({ value, label: <span className={`canvas-weight-sample w-${value}`} aria-hidden="true" />, title: value === 1 ? "Thin" : value === 2 ? "Regular" : "Bold" }))}
        onPick={(edgeWidth) => onChange({ edgeWidth })}
      />
      <div className="db-menu-sep" />
      <button type="button" className="db-menu-item" disabled={!Object.keys(style).length} onClick={() => onReplace({})}>
        <RotateCcw size={15} /> Reset to classic
      </button>
    </div>
  );
}
