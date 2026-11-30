/**
 * Settings → Appearance: theme, accent, light and dark palettes, interface font,
 * corners, spacing, panel style, contrast, comfort toggles, the rail and the looks
 * that plugins and the assistant added. Picks live in the customizations document.
 */
import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, Minus, Monitor, Moon, Pipette, Plus, RotateCcw, Sun } from "lucide-react";
import { useAppStore } from "../store";
import {
  ACCENTS,
  DARK_PALETTES,
  DEFAULT_APPEARANCE,
  FONTS,
  LIGHT_PALETTES,
  accentColors,
  isDefaultAppearance,
  normalizeAppearance,
  type Appearance,
  type Palette,
} from "../lib/appearance";
import { customizations, layerIsLive, useCustomizations, type Layer } from "../lib/customizations";
import { RailCustomizer, RailResetButton } from "./RailCustomizer";
import { MAX_ZOOM, MIN_ZOOM, isNativeWebview, resetZoom, useZoom, zoomIn, zoomOut } from "../lib/zoom";

const THEMES = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
] as const;

const HEX = /^#[0-9a-f]{6}$/i;

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <span className="switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />
      <span className="switch-track">
        <span className="switch-thumb" />
      </span>
    </span>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string; style?: CSSProperties }>; onChange: (value: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          className={value === option.id ? "active" : ""}
          style={option.style}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <span className="settings-row-copy">
        <span className="settings-row-title">{title}</span>
        <span className="settings-row-desc">{desc}</span>
      </span>
      {children}
    </div>
  );
}

/** Whole-interface zoom, the same as Ctrl/⌘ + plus, minus and 0. */
function ZoomRow() {
  const zoom = useZoom();
  return (
    <Row title="Zoom" desc="Scale the whole interface. Ctrl/⌘ + plus or minus, Ctrl/⌘ 0 to reset.">
      <span className="zoom-control" role="group" aria-label="Zoom">
        <button type="button" className="zoom-step" onClick={zoomOut} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
          <Minus size={14} />
        </button>
        <button type="button" className="zoom-value" onClick={resetZoom} title="Reset to 100%" aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to 100%`}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="zoom-step" onClick={zoomIn} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
          <Plus size={14} />
        </button>
      </span>
    </Row>
  );
}

/** Thumbnail colours for a palette, with the accent it is shown with. */
function thumbStyle(palette: Palette, accent: string): CSSProperties {
  const [bg, raised, text, border] = palette.swatch;
  return {
    "--thumb-rail": `color-mix(in srgb, ${bg} 80%, ${text} 6%)`,
    "--thumb-side": bg,
    "--thumb-page": raised,
    "--thumb-line": border,
    "--thumb-title": text,
    "--accent": accent,
  } as CSSProperties;
}

function Thumb({ style, split }: { style: CSSProperties; split?: CSSProperties }) {
  const body = (
    <>
      <span className="theme-thumb-rail" />
      <span className="theme-thumb-side" />
      <span className="theme-thumb-page">
        <span className="theme-thumb-title" />
        <span className="theme-thumb-line" />
        <span className="theme-thumb-line short" />
        <span className="theme-thumb-line" />
      </span>
    </>
  );
  return (
    <span className="theme-thumb appearance-thumb" style={style} aria-hidden="true">
      {body}
      {split ? (
        <span className="appearance-thumb-half" style={split}>
          {body}
        </span>
      ) : null}
    </span>
  );
}

export function useAppearance(): [Appearance, (patch: Partial<Appearance>) => void] {
  const doc = useCustomizations();
  const value = { ...DEFAULT_APPEARANCE, ...(doc.appearance ?? {}) };
  const update = (patch: Partial<Appearance>) =>
    customizations.update((draft) => {
      const next = normalizeAppearance({ ...DEFAULT_APPEARANCE, ...(draft.appearance ?? {}), ...patch });
      if (next) draft.appearance = next;
      else delete draft.appearance;
    });
  return [value, update];
}

/** Layers that change how the app looks (tokens, component styles or CSS). */
function lookLayers(layers: Layer[]): Layer[] {
  return layers.filter(
    (layer) => Object.keys(layer.tokens.light).length || Object.keys(layer.tokens.dark).length || Object.keys(layer.components).length || layer.css.length,
  );
}

export function AppearanceSettings() {
  const settings = useAppStore((state) => state.settings);
  const setTheme = useAppStore((state) => state.setTheme);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const doc = useCustomizations();
  const [appearance, update] = useAppearance();
  const value = appearance;
  const [customHex, setCustomHex] = useState(HEX.test(appearance.accent) ? appearance.accent : "");

  const accent = accentColors(value.accent);
  const lightPalette = LIGHT_PALETTES.find((p) => p.id === value.light) ?? LIGHT_PALETTES[0];
  const darkPalette = DARK_PALETTES.find((p) => p.id === value.dark) ?? DARK_PALETTES[0];
  const darkAccent = accent.dark.startsWith("color-mix") ? accent.light : accent.dark;
  const looks = lookLayers(doc.layers);
  const overridden = ["accent", "bg", "text", "font-ui", "radius-md"].filter((name) => doc.tokens.light[name] || doc.tokens.dark[name]);

  const set = (patch: Partial<Appearance>) => {
    update(patch);
  };

  const themeThumb = (id: (typeof THEMES)[number]["id"]) => {
    if (id === "light") return <Thumb style={thumbStyle(lightPalette, accent.light)} />;
    if (id === "dark") return <Thumb style={thumbStyle(darkPalette, darkAccent)} />;
    return <Thumb style={thumbStyle(lightPalette, accent.light)} split={thumbStyle(darkPalette, darkAccent)} />;
  };

  const pickCustom = (hex: string) => {
    setCustomHex(hex);
    if (HEX.test(hex)) set({ accent: hex.toLowerCase() });
  };

  return (
    <>
      <section className="settings-group" aria-labelledby="settings-theme-label">
        <div className="settings-group-head settings-group-head-row">
          <div>
            <h4 id="settings-theme-label">Theme</h4>
            <p>Follow your system, or keep one mode. Each mode uses the palette you pick below.</p>
          </div>
          {!isDefaultAppearance(appearance) ? (
            <button type="button" className="secondary-button settings-mini-button" onClick={() => set({ ...DEFAULT_APPEARANCE })} title="Restore the original look">
              <RotateCcw size={12} /> Reset look
            </button>
          ) : null}
        </div>
        <div className="theme-cards" role="radiogroup" aria-label="Theme">
          {THEMES.map((item) => {
            const Icon = item.icon;
            const selected = settings.theme === item.id;
            return (
              <button key={item.id} type="button" role="radio" aria-checked={selected} className={`theme-card ${selected ? "selected" : ""}`} onClick={() => setTheme(item.id)}>
                {themeThumb(item.id)}
                <span className="theme-card-label">
                  <Icon size={14} />
                  <span>{item.label}</span>
                  {selected ? <Check size={14} className="theme-card-check" /> : null}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-accent-label">
        <div className="settings-group-head">
          <h4 id="settings-accent-label">Accent colour</h4>
          <p>Used for buttons, links, selection and focus. Dark mode gets a lighter shade of the same colour.</p>
        </div>
        <div className="accent-swatches" role="radiogroup" aria-label="Accent colour">
          {ACCENTS.map((item) => {
            const selected = value.accent === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={item.label}
                title={item.label}
                className={`accent-swatch${selected ? " selected" : ""}`}
                style={{ "--swatch": item.light, "--swatch-dark": item.dark } as CSSProperties}
                onClick={() => set({ accent: item.id })}
              >
                {selected ? <Check size={13} strokeWidth={2.6} aria-hidden /> : null}
              </button>
            );
          })}
          <label
            className={`accent-swatch accent-custom${HEX.test(value.accent) ? " selected" : ""}`}
            title="Custom colour"
            style={HEX.test(value.accent) ? ({ "--swatch": value.accent, "--swatch-dark": value.accent } as CSSProperties) : undefined}
          >
            <input
              type="color"
              value={HEX.test(customHex) ? customHex : accent.light}
              onChange={(event) => pickCustom(event.target.value)}
              aria-label="Custom accent colour"
            />
            {HEX.test(value.accent) ? <Check size={13} strokeWidth={2.6} aria-hidden /> : <Pipette size={13} aria-hidden />}
          </label>
          <input
            className="accent-hex"
            value={customHex}
            placeholder="#hex"
            spellCheck={false}
            maxLength={7}
            aria-label="Accent colour as hex"
            onChange={(event) => {
              const raw = event.target.value.trim();
              pickCustom(raw && !raw.startsWith("#") ? `#${raw}` : raw);
            }}
          />
        </div>
        <div className="accent-sample" aria-hidden="true">
          <span className="accent-sample-button">Button</span>
          <span className="accent-sample-link">A link</span>
          <span className="accent-sample-tag">Tag</span>
          <span className="accent-sample-select">selected text</span>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-palette-label">
        <div className="settings-group-head">
          <h4 id="settings-palette-label">Palettes</h4>
          <p>The surfaces and text colours for each mode.</p>
        </div>
        <div className="palette-row-label">
          <Sun size={12} aria-hidden /> Light mode
        </div>
        <div className="palette-cards" role="radiogroup" aria-label="Light palette">
          {LIGHT_PALETTES.map((palette) => (
            <button
              key={palette.id}
              type="button"
              role="radio"
              aria-checked={value.light === palette.id}
              className={`palette-card${value.light === palette.id ? " selected" : ""}`}
              onClick={() => set({ light: palette.id as Appearance["light"] })}
            >
              <Thumb style={thumbStyle(palette, accent.light)} />
              <span className="palette-card-label">
                <span>{palette.label}</span>
                <small>{palette.hint}</small>
              </span>
            </button>
          ))}
        </div>
        <div className="palette-row-label">
          <Moon size={12} aria-hidden /> Dark mode
        </div>
        <div className="palette-cards" role="radiogroup" aria-label="Dark palette">
          {DARK_PALETTES.map((palette) => (
            <button
              key={palette.id}
              type="button"
              role="radio"
              aria-checked={value.dark === palette.id}
              className={`palette-card${value.dark === palette.id ? " selected" : ""}`}
              onClick={() => set({ dark: palette.id as Appearance["dark"] })}
            >
              <Thumb style={thumbStyle(palette, darkAccent)} />
              <span className="palette-card-label">
                <span>{palette.label}</span>
                <small>{palette.hint}</small>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-interface-label">
        <div className="settings-group-head">
          <h4 id="settings-interface-label">Interface</h4>
          <p>Type, shape and spacing of the app around your pages.</p>
        </div>
        <Row title="Interface font" desc="Menus, sidebars and buttons. Page text keeps its own font.">
          <Segmented
            label="Interface font"
            value={value.font}
            onChange={(font) => set({ font })}
            options={FONTS.map((font) => ({ id: font.id, label: font.label, style: font.stack ? { fontFamily: font.stack } : undefined }))}
          />
        </Row>
        <Row title="Corners" desc="How rounded panels, menus and buttons are.">
          <Segmented
            label="Corners"
            value={value.corners}
            onChange={(corners) => set({ corners })}
            options={[
              { id: "sharp", label: "Sharp" },
              { id: "default", label: "Soft" },
              { id: "round", label: "Round" },
            ]}
          />
        </Row>
        <Row title="Spacing" desc="Height of the top bar, panel headers and status bar.">
          <Segmented
            label="Spacing"
            value={value.spacing}
            onChange={(spacing) => set({ spacing })}
            options={[
              { id: "compact", label: "Compact" },
              { id: "default", label: "Default" },
              { id: "spacious", label: "Spacious" },
            ]}
          />
        </Row>
        <Row title="Panels" desc="Floating cards with gaps, or flush panels edge to edge.">
          <Segmented
            label="Panels"
            value={value.panels}
            onChange={(panels) => set({ panels })}
            options={[
              { id: "floating", label: "Floating" },
              { id: "flush", label: "Flush" },
            ]}
          />
        </Row>
        <label className="settings-row">
          <span className="settings-row-copy">
            <span className="settings-row-title">Increase contrast</span>
            <span className="settings-row-desc">Darker secondary text and stronger borders.</span>
          </span>
          <Toggle checked={value.contrast} onChange={(contrast) => set({ contrast })} label="Increase contrast" />
        </label>
        {overridden.length ? (
          <p className="settings-note">Your own theme tokens ({overridden.map((name) => `--${name}`).join(", ")}) take priority over these picks.</p>
        ) : null}
      </section>

      <section className="settings-group">
        <div className="settings-group-head">
          <h4>Comfort</h4>
          <p>Small adjustments that make long writing sessions easier.</p>
        </div>
        <label className="settings-row">
          <span className="settings-row-copy">
            <span className="settings-row-title">Reduce motion</span>
            <span className="settings-row-desc">Skip interface transitions and modal easing.</span>
          </span>
          <Toggle checked={settings.reduceMotion} onChange={(reduceMotion) => updateSettings({ reduceMotion })} label="Reduce motion" />
        </label>
        <label className="settings-row">
          <span className="settings-row-copy">
            <span className="settings-row-title">Show writing stats</span>
            <span className="settings-row-desc">Display word and block counts in the status bar.</span>
          </span>
          <Toggle checked={settings.showStats} onChange={(showStats) => updateSettings({ showStats })} label="Show writing stats" />
        </label>
        <label className="settings-row">
          <span className="settings-row-copy">
            <span className="settings-row-title">Show the rail</span>
            <span className="settings-row-desc">The narrow icon column on the far left.</span>
          </span>
          <Toggle checked={settings.railOpen} onChange={(railOpen) => updateSettings({ railOpen })} label="Show the rail" />
        </label>
        {isNativeWebview() ? <ZoomRow /> : null}
        <Row title="Panel layout" desc="Restore the sidebar and inspector to their original widths.">
          <button type="button" className="secondary-button" onClick={() => updateSettings({ leftWidth: 272, rightWidth: 296, leftOpen: true, rightOpen: true })}>
            <RotateCcw size={14} /> Reset panel widths
          </button>
        </Row>
      </section>

      <section className="settings-group" aria-labelledby="settings-rail-label">
        <div className="settings-group-head settings-group-head-row">
          <div>
            <h4 id="settings-rail-label">Rail</h4>
            <p>Choose which buttons the left rail shows, in which group and in what order. Drag a row, or right-click the rail.</p>
          </div>
          <RailResetButton />
        </div>
        <div className="settings-rail-customizer">
          <RailCustomizer />
        </div>
      </section>

      {looks.length ? (
        <section className="settings-group" aria-labelledby="settings-looks-label">
          <div className="settings-group-head settings-group-head-row">
            <div>
              <h4 id="settings-looks-label">Added looks</h4>
              <p>Styles from plugins, the assistant and you. They apply on top of the picks above.</p>
            </div>
            <button type="button" className="secondary-button settings-mini-button" onClick={() => setOverlay("plugins")}>
              Manage
            </button>
          </div>
          {looks.map((layer) => (
            <label key={layer.id} className="settings-row">
              <span className="settings-row-copy">
                <span className="settings-row-title">{layer.name}</span>
                <span className="settings-row-desc">
                  {layer.source === "assistant" ? "Made by the assistant" : layer.source === "plugin" ? "From a plugin" : "Made by you"}
                  {layer.enabled && !layerIsLive(layer) ? " · its plugin isn't running" : ""}
                </span>
              </span>
              <Toggle
                checked={layer.enabled}
                label={`Use ${layer.name}`}
                onChange={(enabled) =>
                  customizations.update((draft) => {
                    const target = draft.layers.find((item) => item.id === layer.id);
                    if (target) target.enabled = enabled;
                  })
                }
              />
            </label>
          ))}
        </section>
      ) : null}
    </>
  );
}
