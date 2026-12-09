/**
 * Chrome styles: the look of the app's frame, region by region (top bar, pane headers, the
 * tab strip, the sidebars and their headers, the rail, the status bar). Stored in
 * customizations.chrome (the user's own, merged over layers', field by field), edited with
 * layout.setChrome / layout.resetChrome (and topBar.configure for the top bar).
 *
 * Every field maps to a CSS variable the real components read with their current value as
 * the fallback (styles.css), so an empty doc changes nothing. Values are checked here:
 * lengths are pixel numbers inside a range, colors go through cssColor, the rest are
 * enums that switch fixed rules. No caller-written CSS reaches the page from here.
 */

import { cssColor } from "./contributions";

export type ChromeRegion = "app" | "topbar" | "paneHeader" | "tabs" | "sidebarHeader" | "leftSidebar" | "rightSidebar" | "rail" | "statusBar";

type LengthField = { kind: "length"; css: string; min: number; max: number; description: string };
type ColorField = { kind: "color"; css: string; description: string };
type EnumField = { kind: "enum"; values: readonly string[]; default: string; description: string };
export type ChromeField = LengthField | ColorField | EnumField;

const len = (css: string, min: number, max: number, description: string): LengthField => ({ kind: "length", css, min, max, description });
const color = (css: string, description: string): ColorField => ({ kind: "color", css, description });
const choice = (values: readonly string[], description: string): EnumField => ({ kind: "enum", values, default: values[0], description });

/** Every region and its fields. The order here is the order layout.getChrome reports. */
export const CHROME_FIELDS: Record<ChromeRegion, Record<string, ChromeField>> = {
  app: {
    background: color("--app-bg", "Behind the panels (default var(--bg-sunken))."),
    panelGap: len("--panel-gap", 0, 24, "Space between the panels, px (default 6)."),
  },
  topbar: {
    height: len("--topbar-h", 28, 80, "Bar height, px (default 46)."),
    background: color("--topbar-bg", "Bar background (default transparent)."),
    border: color("--topbar-border", "Line under the bar (default none)."),
    color: color("--topbar-color", "Button icon color (default var(--text-muted))."),
    paddingX: len("--topbar-px", 0, 48, "Left and right padding, px (default 10)."),
    gap: len("--topbar-gap", 0, 32, "Space between the left, center and right groups, px (default 12)."),
    itemGap: len("--topbar-item-gap", 0, 24, "Space between buttons in a group, px (default 3; 8 on the left)."),
    searchWidth: len("--topbar-search-w", 160, 800, "Widest the center group grows, px (default 430)."),
    search: choice(["full", "compact"], "full shows the search label and shortcut; compact shows just the icon."),
  },
  paneHeader: {
    height: len("--pane-head-h", 28, 72, "Pane header height, px (default 44)."),
    background: color("--pane-head-bg", "Header of the focused pane."),
    inactiveBackground: color("--pane-head-bg-inactive", "Header of the other panes."),
    border: color("--pane-head-border", "Line under the header (default var(--border))."),
    paddingX: len("--pane-head-px", 0, 32, "Left and right padding, px (default 8)."),
    gap: len("--pane-head-gap", 0, 24, "Space between the tabs and the actions, px (default 8)."),
    actions: choice(["always", "hover", "hidden"], "Split, maximize, menu and plugin action buttons: always, on hover, or hidden."),
  },
  tabs: {
    height: len("--tab-h", 20, 48, "Tab height, px (default 30)."),
    minWidth: len("--tab-min-w", 40, 300, "Narrowest a tab gets, px (default 92)."),
    maxWidth: len("--tab-max-w", 80, 480, "Widest a tab gets, px (default 190)."),
    radius: len("--tab-radius", 0, 16, "Corner radius, px (default 6)."),
    fontSize: len("--tab-font", 9, 18, "Title size, px (default 12.5)."),
    gap: len("--tab-gap", 0, 16, "Space between tabs, px (default 2)."),
    color: color("--tab-color", "Title of inactive tabs (default var(--text-muted))."),
    background: color("--tab-bg", "Inactive tabs (default transparent)."),
    hoverBackground: color("--tab-hover-bg", "Hovered tabs (default var(--bg-hover))."),
    activeColor: color("--tab-active-color", "Title of the active tab (default var(--text))."),
    activeBackground: color("--tab-active-bg", "The active tab (default var(--bg-raised))."),
    activeBorder: color("--tab-active-border", "Outline of the active tab (default var(--border))."),
    indicatorColor: color("--tab-indicator", "Color of the active-tab indicator (default var(--accent))."),
    indicator: choice(["none", "top", "bottom"], "A colored line on the active tab."),
    icons: choice(["show", "hidden"], "Page icons on tabs."),
    close: choice(["auto", "always", "hidden"], "Close buttons: on hover and the active tab, on every tab, or never (middle-click and Ctrl+W still close)."),
    newTab: choice(["show", "hidden"], "The + new tab button."),
  },
  sidebarHeader: {
    height: len("--sidebar-head-h", 28, 72, "Sidebar header height, px (default 44)."),
    background: color("--sidebar-head-bg", "Header background (default transparent)."),
    border: color("--sidebar-head-border", "Line under the header (default var(--border))."),
  },
  leftSidebar: {
    background: color("--left-sidebar-bg", "Page sidebar background."),
    border: color("--left-sidebar-border", "Divider between the rail and the sidebar (default var(--border))."),
    frame: color("--left-panel-border", "Outline of the rail and sidebar panel (default var(--border))."),
    radius: len("--left-panel-radius", 0, 24, "Corner radius of that panel, px (default 14)."),
  },
  rightSidebar: {
    background: color("--right-sidebar-bg", "Inspector background."),
    border: color("--right-sidebar-border", "Inspector outline (default var(--border))."),
    radius: len("--right-sidebar-radius", 0, 24, "Corner radius, px (default 14)."),
  },
  rail: {
    width: len("--rail-w", 40, 96, "Rail width, px (default 56)."),
    background: color("--rail-bg", "Rail background."),
    buttonSize: len("--rail-button-size", 24, 56, "Button size, px (default 36; 34 at the bottom)."),
    gap: len("--rail-gap", 0, 24, "Space between buttons, px (default 4)."),
    iconColor: color("--rail-icon-color", "Icons (default var(--text-muted))."),
    activeBackground: color("--rail-active-bg", "The open button (default var(--accent-soft))."),
    activeColor: color("--rail-active-color", "Icon of the open button (default var(--accent-deep))."),
    indicator: choice(["show", "hidden"], "The accent mark beside the open button."),
  },
  statusBar: {
    background: color("--status-bg", "Bar background (default transparent)."),
    color: color("--status-color", "Text (default var(--text-faint))."),
    border: color("--status-border", "Line above the bar (default none)."),
  },
};

export const CHROME_REGIONS = Object.keys(CHROME_FIELDS) as ChromeRegion[];

export type ChromeValue = number | string;
export type ChromeRegionStyle = Record<string, ChromeValue>;
export type ChromeStyles = Partial<Record<ChromeRegion, ChromeRegionStyle>>;

export function isChromeRegion(value: unknown): value is ChromeRegion {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(CHROME_FIELDS, value);
}

function pixels(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*(px)?\s*$/.exec(value);
  return match ? Number(match[1]) : undefined;
}

/** The checked value for one field, or an error message saying what it takes. */
export function checkChromeValue(region: ChromeRegion, name: string, value: unknown): { value: ChromeValue } | { error: string } {
  const field = CHROME_FIELDS[region][name];
  if (!field) return { error: `${region} has no "${name}". It takes: ${Object.keys(CHROME_FIELDS[region]).join(", ")}.` };
  if (field.kind === "length") {
    const n = pixels(value);
    if (n === undefined) return { error: `${region}.${name} is a length in pixels: a number like 36 or "36px".` };
    if (n < field.min || n > field.max) return { error: `${region}.${name} goes from ${field.min} to ${field.max} px.` };
    return { value: Math.round(n * 2) / 2 };
  }
  if (field.kind === "color") {
    const c = cssColor(value);
    if (!c) return { error: `${region}.${name} is a color: hex, rgb()/hsl(), var(--token), color-mix() or a CSS color name.` };
    return { value: c };
  }
  if (typeof value !== "string" || !field.values.includes(value)) return { error: `${region}.${name} is one of: ${field.values.join(", ")}.` };
  return { value };
}

/** Keep the fields that check out; drop the rest (stored docs are never trusted). */
export function normalizeChrome(value: unknown): ChromeStyles | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: ChromeStyles = {};
  for (const [region, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isChromeRegion(region) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const style: ChromeRegionStyle = {};
    for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
      const checked = checkChromeValue(region, name, v);
      if ("value" in checked) style[name] = checked.value;
    }
    if (Object.keys(style).length) out[region] = style;
  }
  return Object.keys(out).length ? out : undefined;
}

/** `over` wins field by field. */
export function mergeChrome(base: ChromeStyles | undefined, over: ChromeStyles | undefined): ChromeStyles | undefined {
  if (!base) return over;
  if (!over) return base;
  const out: ChromeStyles = { ...base };
  for (const region of CHROME_REGIONS) if (over[region]) out[region] = { ...out[region], ...over[region] };
  return out;
}

/** Rules each enum value switches on (the first value of every enum is the default and adds nothing). */
const ENUM_RULES: Record<string, Record<string, string>> = {
  "topbar.search": {
    compact: ".topbar-search-label, .topbar-search kbd { display: none; } .topbar-search-box { flex: 0 0 auto; }",
  },
  "paneHeader.actions": {
    hover:
      ".pane-tabs .tab-bar-actions { opacity: 0; transition: opacity 120ms ease; } .pane-tabs:hover .tab-bar-actions, .pane-tabs:focus-within .tab-bar-actions, .pane-tabs .tab-bar-actions:has([aria-expanded=\"true\"]) { opacity: 1; }",
    hidden: ".pane-tabs .tab-bar-actions { display: none; }",
  },
  "tabs.indicator": {
    top: ".pane-tabs .tab.active { box-shadow: inset 0 2px 0 var(--tab-indicator, var(--accent)), var(--shadow-sm); }",
    bottom: ".pane-tabs .tab.active { box-shadow: inset 0 -2px 0 var(--tab-indicator, var(--accent)), var(--shadow-sm); }",
  },
  "tabs.icons": {
    hidden: ".pane-tabs .tab > .tab-home-icon, .pane-tabs .tab > .tab-icon { display: none; } .pane-tabs .tab { padding-left: 11px; }",
  },
  "tabs.close": {
    always: ".pane-tabs .tab .tab-close { opacity: 1; }",
    hidden: ".pane-tabs .tab .tab-close { display: none !important; }",
  },
  "tabs.newTab": {
    hidden: ".pane-tabs .tab-new { display: none; }",
  },
  "rail.indicator": {
    hidden: ".rail-button.selected::before { display: none; }",
  },
};

/** The CSS for the effective chrome styles ("" when there are none). */
export function renderChrome(styles: ChromeStyles | undefined): string {
  if (!styles) return "";
  const vars: string[] = [];
  const rules: string[] = [];
  for (const region of CHROME_REGIONS) {
    const style = styles[region];
    if (!style) continue;
    for (const [name, field] of Object.entries(CHROME_FIELDS[region])) {
      const value = style[name];
      if (value === undefined) continue;
      if (field.kind === "length") vars.push(`  ${field.css}: ${value}px;`);
      else if (field.kind === "color") vars.push(`  ${field.css}: ${value};`);
      else {
        const rule = ENUM_RULES[`${region}.${name}`]?.[String(value)];
        if (rule) rules.push(rule);
      }
    }
  }
  const parts: string[] = [];
  if (vars.length) parts.push(`.app-shell {\n${vars.join("\n")}\n}`);
  parts.push(...rules);
  return parts.length ? `/* chrome */\n${parts.join("\n")}` : "";
}
