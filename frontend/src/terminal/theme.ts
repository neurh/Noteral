// The terminal's colours come from the app's own tokens (styles.css and any
// appearance customization), so it sits in the pane like the rest of the app:
// the page background, the reading text colour, the accent for the cursor.
// The 16 ANSI colours are warm palettes tuned for each base, with the
// app's own danger/success/warning colours as red/green/yellow.

import type { ITheme } from "@xterm/xterm";

export interface TokenReader {
  (name: string): string;
}

const LIGHT_ANSI = {
  black: "#2c2822",
  red: "#b33d3d",
  green: "#3f7654",
  yellow: "#9a6a28",
  blue: "#3b679a",
  magenta: "#8c4d86",
  cyan: "#2c7473",
  white: "#6f665b",
  brightBlack: "#8b8174",
  brightRed: "#c9533f",
  brightGreen: "#4d8a62",
  brightYellow: "#ad7b30",
  brightBlue: "#4b7bb1",
  brightMagenta: "#a15e9b",
  brightCyan: "#378a88",
  brightWhite: "#a79d90",
};

const DARK_ANSI = {
  black: "#3a352e",
  red: "#e07a7a",
  green: "#7dbb93",
  yellow: "#d5a867",
  blue: "#7fa6d3",
  magenta: "#c893c1",
  cyan: "#74b8b3",
  white: "#d8d0c3",
  brightBlack: "#8b8174",
  brightRed: "#ee9696",
  brightGreen: "#98cea9",
  brightYellow: "#e5c088",
  brightBlue: "#9dbde2",
  brightMagenta: "#d9aad3",
  brightCyan: "#94ccc7",
  brightWhite: "#f5efe6",
};

/** Relative luminance of a #rgb/#rrggbb/rgb() colour; 1 when unreadable. */
export function luminance(color: string): number {
  const rgb = parseColor(color);
  if (!rgb) return 1;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function parseColor(color: string): [number, number, number] | null {
  const value = color.trim();
  let m = /^#([0-9a-f]{3,4})$/i.exec(value);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as [number, number, number];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as [number, number, number];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(value);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

/** `amount` of `color` over `base`, as #rrggbb (decorations take hex only). */
export function mixColors(color: string, base: string, amount: number): string {
  const a = parseColor(color);
  const b = parseColor(base);
  if (!a || !b) return color;
  const hex = a.map((v, i) => Math.round(v * amount + b[i] * (1 - amount)).toString(16).padStart(2, "0"));
  return `#${hex.join("")}`;
}

/** Any CSS colour as #rrggbb (or rgba()) via the browser, so xterm can read it. */
export function normalizeColor(color: string, fallback: string): string {
  const value = color.trim();
  if (!value) return fallback;
  if (parseColor(value)) return value;
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return fallback;
    ctx.fillStyle = fallback;
    ctx.fillStyle = value;
    return String(ctx.fillStyle) || fallback;
  } catch {
    return fallback;
  }
}

export function cssTokens(element: Element = document.documentElement): TokenReader {
  const style = getComputedStyle(element);
  return (name) => style.getPropertyValue(name).trim();
}

/** The xterm theme for the app's current tokens. */
export function terminalTheme(read: TokenReader = cssTokens()): ITheme {
  const background = normalizeColor(read("--bg"), "#f7f3ec");
  const dark = luminance(background) < 0.25;
  const ansi = dark ? DARK_ANSI : LIGHT_ANSI;
  const foreground = normalizeColor(read("--text"), dark ? "#eee8de" : "#2c2822");
  const accent = normalizeColor(read("--accent"), dark ? "#d4765c" : "#b1533d");
  return {
    ...ansi,
    red: normalizeColor(read("--danger"), ansi.red),
    green: normalizeColor(read("--success"), ansi.green),
    yellow: normalizeColor(read("--warning"), ansi.yellow),
    background,
    foreground,
    cursor: accent,
    cursorAccent: background,
    selectionBackground: normalizeColor(read("--selection"), dark ? "#4a3a31" : "#e8d5c8"),
    selectionInactiveBackground: normalizeColor(read("--bg-hover"), dark ? "#2c2924" : "#eee7dc"),
    scrollbarSliderBackground: dark ? "rgba(238, 232, 222, 0.16)" : "rgba(44, 40, 34, 0.16)",
    scrollbarSliderHoverBackground: dark ? "rgba(238, 232, 222, 0.28)" : "rgba(44, 40, 34, 0.28)",
    scrollbarSliderActiveBackground: dark ? "rgba(238, 232, 222, 0.36)" : "rgba(44, 40, 34, 0.36)",
  };
}

/** The monospace stack from the app's --font-mono token. */
export function terminalFont(read: TokenReader = cssTokens()): string {
  return read("--font-mono") || '"SFMono-Regular", "Cascadia Code", "Roboto Mono", Menlo, Consolas, monospace';
}

/**
 * Calls `onChange` when the app's theme or appearance changes: the html
 * element's attributes (data-theme, style), the injected appearance styles in
 * <head>, and the system colour scheme. Returns a cleanup function.
 */
export function watchTheme(onChange: () => void): () => void {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onChange);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", schedule);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    media?.removeEventListener?.("change", schedule);
  };
}
