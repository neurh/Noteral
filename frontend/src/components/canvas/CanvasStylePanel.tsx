import type { CSSProperties, ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { ToneSwatches } from "./CanvasChrome";
import {
  CARD_STYLES,
  CORNERS,
  FONTS,
  PATTERNS,
  isHexColor,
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

function sameStyle(a: CanvasStyle, b: CanvasStyle): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof CanvasStyle>;
  for (const key of keys) if ((a[key] ?? undefined) !== (b[key] ?? undefined)) return false;
  return true;
}

/** The board's look: color, pattern, cards, corners, type and links. */
export function CanvasStylePanel({ style, onChange, onReplace }: { style: CanvasStyle; onChange: (patch: Partial<CanvasStyle>) => void; onReplace: (style: CanvasStyle) => void }) {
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
              onClick={() => onReplace(preset.style)}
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
