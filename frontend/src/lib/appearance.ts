/**
 * Appearance preferences: accent colour, light and dark palettes, interface font,
 * corners, spacing, panel style and contrast. Stored in the customizations document
 * (`appearance`) and rendered as token overrides *before* the user's own tokens and
 * look layers, so a hand-written theme or a plugin's look still wins over these picks.
 */

export type LightPaletteId = "paper" | "snow" | "mist" | "sepia";
export type DarkPaletteId = "ember" | "graphite" | "midnight" | "black";
export type InterfaceFont = "inter" | "system" | "serif" | "mono";
export type Corners = "sharp" | "default" | "round";
export type Spacing = "compact" | "default" | "spacious";
export type PanelStyle = "floating" | "flush";

export interface Appearance {
  /** A preset id from ACCENTS or a #rrggbb colour. */
  accent: string;
  light: LightPaletteId;
  dark: DarkPaletteId;
  font: InterfaceFont;
  corners: Corners;
  spacing: Spacing;
  panels: PanelStyle;
  contrast: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  accent: "terracotta",
  light: "paper",
  dark: "ember",
  font: "inter",
  corners: "default",
  spacing: "default",
  panels: "floating",
  contrast: false,
};

type Surface = Record<"bg" | "bg-raised" | "bg-sunken" | "bg-hover" | "bg-active" | "bg-inverse" | "text" | "text-soft" | "text-muted" | "text-faint" | "border" | "border-strong", string>;

export interface Palette {
  id: string;
  label: string;
  hint: string;
  /** null for the built-in palette (styles.css values). */
  tokens: Surface | null;
  /** Swatch colours for the picker: background, raised, text, border. */
  swatch: [string, string, string, string];
}

export const LIGHT_PALETTES: Palette[] = [
  { id: "paper", label: "Paper", hint: "Warm, off-white", tokens: null, swatch: ["#f7f3ec", "#fcfaf6", "#2c2822", "#e4dcd0"] },
  {
    id: "snow",
    label: "Snow",
    hint: "Neutral and bright",
    tokens: {
      bg: "#f5f5f4", "bg-raised": "#ffffff", "bg-sunken": "#ececeb", "bg-hover": "#ebebe9", "bg-active": "#e2e2df", "bg-inverse": "#26272a",
      text: "#222326", "text-soft": "#53555b", "text-muted": "#83858b", "text-faint": "#a4a6ab", border: "#e3e3e1", "border-strong": "#d1d1ce",
    },
    swatch: ["#f5f5f4", "#ffffff", "#222326", "#e3e3e1"],
  },
  {
    id: "mist",
    label: "Mist",
    hint: "Cool blue-grey",
    tokens: {
      bg: "#f1f3f6", "bg-raised": "#fbfcfd", "bg-sunken": "#e7eaef", "bg-hover": "#e6e9ee", "bg-active": "#dce1e8", "bg-inverse": "#262b33",
      text: "#212731", "text-soft": "#515a67", "text-muted": "#7f8997", "text-faint": "#a1aab6", border: "#dee2e8", "border-strong": "#ccd2db",
    },
    swatch: ["#f1f3f6", "#fbfcfd", "#212731", "#dee2e8"],
  },
  {
    id: "sepia",
    label: "Sepia",
    hint: "Aged paper, easy on the eyes",
    tokens: {
      bg: "#f0e6d4", "bg-raised": "#f7f0e2", "bg-sunken": "#e6d9c3", "bg-hover": "#e7dac5", "bg-active": "#ddcdb4", "bg-inverse": "#3a3126",
      text: "#382e22", "text-soft": "#645647", "text-muted": "#8d7c68", "text-faint": "#a99883", border: "#dbcdb6", "border-strong": "#ccbba0",
    },
    swatch: ["#f0e6d4", "#f7f0e2", "#382e22", "#dbcdb6"],
  },
];

export const DARK_PALETTES: Palette[] = [
  { id: "ember", label: "Ember", hint: "Warm charcoal", tokens: null, swatch: ["#1d1b18", "#24211d", "#eee8de", "#332f29"] },
  {
    id: "graphite",
    label: "Graphite",
    hint: "Neutral grey",
    tokens: {
      bg: "#1b1c1e", "bg-raised": "#222326", "bg-sunken": "#151618", "bg-hover": "#2a2b2f", "bg-active": "#323338", "bg-inverse": "#ececee",
      text: "#e8e8ea", "text-soft": "#b4b5ba", "text-muted": "#8b8d93", "text-faint": "#67696f", border: "#2e2f33", "border-strong": "#3e3f45",
    },
    swatch: ["#1b1c1e", "#222326", "#e8e8ea", "#2e2f33"],
  },
  {
    id: "midnight",
    label: "Midnight",
    hint: "Deep blue",
    tokens: {
      bg: "#151922", "bg-raised": "#1b202a", "bg-sunken": "#10131a", "bg-hover": "#222835", "bg-active": "#2a3141", "bg-inverse": "#e9edf5",
      text: "#e5e9f1", "text-soft": "#adb5c4", "text-muted": "#838c9f", "text-faint": "#5f6779", border: "#262d3a", "border-strong": "#353e4f",
    },
    swatch: ["#151922", "#1b202a", "#e5e9f1", "#262d3a"],
  },
  {
    id: "black",
    label: "Black",
    hint: "True black for OLED screens",
    tokens: {
      bg: "#000000", "bg-raised": "#0e0e0f", "bg-sunken": "#000000", "bg-hover": "#19191b", "bg-active": "#232326", "bg-inverse": "#f0f0f0",
      text: "#ececec", "text-soft": "#b1b1b1", "text-muted": "#868686", "text-faint": "#5f5f5f", border: "#1f1f21", "border-strong": "#2f2f32",
    },
    swatch: ["#000000", "#0e0e0f", "#ececec", "#1f1f21"],
  },
];

export interface Accent {
  id: string;
  label: string;
  light: string;
  dark: string;
}

export const ACCENTS: Accent[] = [
  { id: "terracotta", label: "Terracotta", light: "#b1533d", dark: "#d4765c" },
  { id: "amber", label: "Amber", light: "#a8660f", dark: "#dfa04a" },
  { id: "green", label: "Green", light: "#2f7a54", dark: "#6cc195" },
  { id: "teal", label: "Teal", light: "#137a7e", dark: "#5bc1c3" },
  { id: "blue", label: "Blue", light: "#2d68cf", dark: "#6f9ff0" },
  { id: "indigo", label: "Indigo", light: "#5450d0", dark: "#918ff2" },
  { id: "violet", label: "Violet", light: "#8549c8", dark: "#b48bef" },
  { id: "rose", label: "Rose", light: "#be3d68", dark: "#e7799c" },
  { id: "graphite", label: "Graphite", light: "#4b505d", dark: "#a5aab6" },
];

export const FONTS: Array<{ id: InterfaceFont; label: string; stack: string | null }> = [
  { id: "inter", label: "Inter", stack: null },
  { id: "system", label: "System", stack: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif' },
  { id: "serif", label: "Serif", stack: '"Newsreader Variable", "Newsreader", Georgia, serif' },
  { id: "mono", label: "Mono", stack: '"SFMono-Regular", "Cascadia Code", "Roboto Mono", Menlo, Consolas, monospace' },
];

const RADII: Record<Corners, [string, string, string] | null> = {
  sharp: ["3px", "5px", "7px"],
  default: null,
  round: ["9px", "14px", "20px"],
};

const SPACING: Record<Spacing, Record<string, string> | null> = {
  compact: { "panel-head-h": "38px", "topbar-h": "40px", "status-h": "24px", "panel-gap": "4px" },
  default: null,
  spacious: { "panel-head-h": "50px", "topbar-h": "52px", "status-h": "32px", "panel-gap": "10px" },
};

const HEX = /^#[0-9a-f]{6}$/i;

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

/** Clean stored appearance; undefined when everything is at its default. */
export function normalizeAppearance(raw: unknown): Appearance | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Partial<Appearance>;
  const accent = typeof value.accent === "string" && (HEX.test(value.accent) || ACCENTS.some((a) => a.id === value.accent)) ? value.accent.toLowerCase() : DEFAULT_APPEARANCE.accent;
  const result: Appearance = {
    accent,
    light: pick(value.light, LIGHT_PALETTES.map((p) => p.id as LightPaletteId), DEFAULT_APPEARANCE.light),
    dark: pick(value.dark, DARK_PALETTES.map((p) => p.id as DarkPaletteId), DEFAULT_APPEARANCE.dark),
    font: pick(value.font, FONTS.map((f) => f.id), DEFAULT_APPEARANCE.font),
    corners: pick(value.corners, ["sharp", "default", "round"] as const, DEFAULT_APPEARANCE.corners),
    spacing: pick(value.spacing, ["compact", "default", "spacious"] as const, DEFAULT_APPEARANCE.spacing),
    panels: pick(value.panels, ["floating", "flush"] as const, DEFAULT_APPEARANCE.panels),
    contrast: value.contrast === true,
  };
  return isDefaultAppearance(result) ? undefined : result;
}

export function isDefaultAppearance(value: Appearance | undefined): boolean {
  if (!value) return true;
  return (Object.keys(DEFAULT_APPEARANCE) as Array<keyof Appearance>).every((key) => value[key] === DEFAULT_APPEARANCE[key]);
}

/** The accent's light and dark colours; a custom colour is lightened for dark mode. */
export function accentColors(accent: string): { light: string; dark: string } {
  const preset = ACCENTS.find((item) => item.id === accent);
  if (preset) return { light: preset.light, dark: preset.dark };
  if (HEX.test(accent)) return { light: accent, dark: `color-mix(in srgb, ${accent} 72%, white)` };
  return { light: ACCENTS[0].light, dark: ACCENTS[0].dark };
}

function block(selector: string, tokens: Record<string, string>): string {
  const lines = Object.entries(tokens).map(([name, value]) => `  --${name}: ${value};`);
  return lines.length ? `${selector} {\n${lines.join("\n")}\n}` : "";
}

/** CSS for the appearance picks (empty at defaults). */
export function renderAppearance(raw: Appearance | undefined): string {
  if (!raw || isDefaultAppearance(raw)) return "";
  const value = { ...DEFAULT_APPEARANCE, ...raw };
  const shared: Record<string, string> = {};
  const light: Record<string, string> = {};
  const dark: Record<string, string> = {};

  const lightPalette = LIGHT_PALETTES.find((p) => p.id === value.light)?.tokens;
  const darkPalette = DARK_PALETTES.find((p) => p.id === value.dark)?.tokens;
  if (lightPalette) Object.assign(light, lightPalette);
  if (darkPalette) Object.assign(dark, darkPalette);

  // Accent tints follow the accent and the palette's surfaces, so any pairing stays coherent.
  if (value.accent !== DEFAULT_APPEARANCE.accent || lightPalette || darkPalette) {
    const accent = accentColors(value.accent);
    // Both schemes' accents on every theme, for surfaces retoned against the app theme (Home).
    Object.assign(shared, { "accent-on-light": accent.light, "accent-on-dark": accent.dark });
    Object.assign(light, {
      accent: accent.light,
      "accent-deep": `color-mix(in srgb, ${accent.light} 82%, black)`,
      "accent-soft": `color-mix(in srgb, ${accent.light} 15%, var(--bg-raised))`,
      "accent-softer": `color-mix(in srgb, ${accent.light} 8%, var(--bg-raised))`,
      selection: `color-mix(in srgb, ${accent.light} 22%, var(--bg-raised))`,
    });
    Object.assign(dark, {
      accent: accent.dark,
      "accent-deep": `color-mix(in srgb, ${accent.dark} 84%, white)`,
      "accent-soft": `color-mix(in srgb, ${accent.dark} 20%, var(--bg-raised))`,
      "accent-softer": `color-mix(in srgb, ${accent.dark} 11%, var(--bg-raised))`,
      selection: `color-mix(in srgb, ${accent.dark} 32%, var(--bg-raised))`,
    });
  }

  if (value.contrast) {
    const stronger = {
      "text-soft": "color-mix(in srgb, var(--text) 86%, var(--bg))",
      "text-muted": "color-mix(in srgb, var(--text) 74%, var(--bg))",
      "text-faint": "color-mix(in srgb, var(--text) 60%, var(--bg))",
      border: "color-mix(in srgb, var(--text) 22%, var(--bg))",
      "border-strong": "color-mix(in srgb, var(--text) 34%, var(--bg))",
    };
    Object.assign(light, stronger);
    Object.assign(dark, stronger);
  }

  const font = FONTS.find((item) => item.id === value.font)?.stack;
  if (font) shared["font-ui"] = font;
  const radii = RADII[value.corners];
  if (radii) Object.assign(shared, { "radius-sm": radii[0], "radius-md": radii[1], "radius-lg": radii[2] });
  const spacing = SPACING[value.spacing];
  if (spacing) Object.assign(shared, spacing);
  if (value.panels === "flush") shared["panel-gap"] = "0px";

  const parts = [
    block(":root", shared),
    block(':root:not([data-theme="dark"])', light),
    block(':root[data-theme="dark"]', dark),
  ];
  // Flush: panels meet edge to edge, like one sheet, instead of floating cards.
  if (value.panels === "flush") {
    parts.push(
      [
        ".app-body { padding: 0; gap: 0; }",
        ".left-panel, .center-column, .right-sidebar { border-radius: 0; border-width: 1px 0 0 0; }",
        ".right-sidebar { border-left-width: 1px; }",
        ".center-column { border-left: 1px solid var(--border); }",
      ].join("\n"),
    );
  }
  return parts.filter(Boolean).join("\n\n");
}
