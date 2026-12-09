/**
 * Customizations shown as plugins. Every layer the assistant (or you) made — its colors,
 * component styles, CSS and interface additions — is listed in the plugin manager with the
 * same row and detail screen as a plugin: a switch, Rename, Export (a .json file that
 * "Install from file" takes back) and Remove. Layers that belong to an installed plugin are
 * part of that plugin and are not listed on their own.
 */
import type { ReactNode } from "react";
import { Bot, ChevronRight, Download, Layers, LoaderCircle, Palette, PenLine, Puzzle, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { layerCategories } from "../lib/pluginCategories";
import type { CategoryId } from "../lib/pluginCategories";
import { CategoryPills, DetailsEditor, PluginIcon } from "./PluginListing";
import type { ListingSave } from "./PluginListing";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { MAX_LAYER_ICON_BYTES, customizations, layerFile, layerFileName } from "../lib/customizations";
import type { Layer } from "../lib/customizations";
import { dialogs } from "../lib/dialogs";
import { useAppStore } from "../store";
import { FoldSection } from "./FoldSection";

export function layerSource(layer: Layer): { label: string; icon: ReactNode } {
  if (layer.source === "plugin") return { label: layer.pluginId ? `Plugin ${layer.pluginId}` : "Plugin", icon: <Puzzle size={11} /> };
  if (layer.source === "user") return { label: "Yours", icon: <UserRound size={11} /> };
  return { label: "Made by assistant", icon: <Bot size={11} /> };
}

function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** What a layer changes, as short counted phrases ("4 colors", "2 sidebar tabs"). */
export function layerSummary(layer: Layer): string[] {
  const tokens = new Set([...Object.keys(layer.tokens.light), ...Object.keys(layer.tokens.dark)]).size;
  const count = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : "");
  return [
    count(tokens, "token"),
    count(Object.keys(layer.components).length, "component style"),
    count(layer.css.length, "CSS snippet"),
    count(layer.sidebarTabs.length, "sidebar tab"),
    count(layer.statusWidgets.length, "status widget"),
    count(layer.railItems?.length ?? 0, "rail button"),
    count(layer.blockTypes.length, "block type"),
    count(layer.nodeTypes.length, "page type"),
    count(layer.cardTypes?.length ?? 0, "card type"),
    count(layer.menuItems.length, "menu item"),
  ].filter(Boolean);
}

function edit(id: string, change: (layer: Layer) => void) {
  customizations.update((draft) => {
    const layer = draft.layers.find((item) => item.id === id);
    if (!layer) return;
    change(layer);
    layer.updatedAt = Date.now();
  });
}

function LayerContents({ layer }: { layer: Layer }) {
  const tokens = [...new Set([...Object.keys(layer.tokens.light), ...Object.keys(layer.tokens.dark)])];
  const components = Object.entries(layer.components);
  const ui = [
    ...layer.sidebarTabs.map((item) => ({ kind: "Sidebar tab", id: item.id, title: item.title })),
    ...layer.statusWidgets.map((item) => ({ kind: "Status widget", id: item.id, title: item.text || item.tooltip || item.id })),
    ...(layer.railItems ?? []).map((item) => ({ kind: "Rail button", id: item.id, title: item.title })),
    ...layer.blockTypes.map((item) => ({ kind: "Block type", id: item.type, title: item.title })),
    ...layer.nodeTypes.map((item) => ({ kind: "Page type", id: item.type, title: item.title })),
    ...(layer.cardTypes ?? []).map((item) => ({ kind: "Card type", id: item.type, title: item.title })),
    ...layer.menuItems.map((item) => ({ kind: `Menu item (${item.menu})`, id: item.id, title: item.title })),
  ];
  return (
    <div className="layer-details">
      {tokens.length ? (
        <div className="layer-detail">
          <h5>Tokens</h5>
          <div className="layer-tokens">
            {tokens.map((name) => (
              <span key={name} className="layer-token" title={`light: ${layer.tokens.light[name] ?? "—"} · dark: ${layer.tokens.dark[name] ?? "—"}`}>
                <span className="layer-swatch" style={{ background: layer.tokens.light[name] ?? layer.tokens.dark[name] }} aria-hidden="true" />
                --{name}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      {components.length ? (
        <div className="layer-detail">
          <h5>Component styles</h5>
          {components.map(([id, style]) => (
            <div key={id} className="layer-line">
              <code>{id}</code>
              <span>{style.hidden ? "hidden" : [style.css ? "styles" : "", style.rules ? "rules" : ""].filter(Boolean).join(" + ")}</span>
              <button type="button" className="text-button" onClick={() => edit(layer.id, (draft) => void delete draft.components[id])}>Remove</button>
            </div>
          ))}
        </div>
      ) : null}
      {layer.css.length ? (
        <div className="layer-detail">
          <h5>CSS snippets</h5>
          {layer.css.map((snippet) => (
            <details key={snippet.id} className="layer-snippet">
              <summary>
                <label className="switch is-small" onClick={(event) => event.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={snippet.enabled}
                    aria-label={`Apply ${snippet.label}`}
                    onChange={(event) => edit(layer.id, (draft) => {
                      const item = draft.css.find((entry) => entry.id === snippet.id);
                      if (item) item.enabled = event.target.checked;
                    })}
                  />
                  <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
                </label>
                <span className="layer-snippet-name">{snippet.label}</span>
                <span className="plugin-meta">{snippet.css.length.toLocaleString()} chars</span>
              </summary>
              <pre>{snippet.css}</pre>
            </details>
          ))}
        </div>
      ) : null}
      {ui.length ? (
        <div className="layer-detail">
          <h5>Interface</h5>
          {ui.map((item) => (
            <div key={`${item.kind}:${item.id}`} className="layer-line">
              <span className="layer-kind">{item.kind}</span>
              <span>{item.title}</span>
              <code>{item.id}</code>
            </div>
          ))}
        </div>
      ) : null}
      {!tokens.length && !components.length && !layer.css.length && !ui.length ? <p className="plugin-tab-note">This customization is empty.</p> : null}
    </div>
  );
}

/** Layers listed as plugins: everything except the appearance layer of an installed plugin. */
export function customizationLayers(layers: Layer[], installedPluginIds: Set<string>): Layer[] {
  return layers.filter((layer) => !(layer.source === "plugin" && layer.pluginId && installedPluginIds.has(layer.pluginId)));
}

export function layerMatches(layer: Layer, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || `${layer.name} ${layer.description ?? ""} ${layer.id}`.toLowerCase().includes(needle);
}

function notify(message: string, kind: "info" | "success" | "error" = "info") {
  useAppStore.getState().notify(message, kind);
}

export function setLayerEnabled(layer: Layer, enabled: boolean) {
  edit(layer.id, (draft) => void (draft.enabled = enabled));
}

/** Saves the layer as a .json file; "Install from file" in the plugin manager takes it back. */
export async function exportLayer(layer: Layer): Promise<void> {
  try {
    const result = await api.saveTextFile(`Export ${layer.name}`, layerFileName(layer), "Noteral customization", "*.json", layerFile(layer));
    if (result.path) notify(`Exported ${layer.name} to ${result.path}`, "success");
  } catch (err) {
    notify(errorMessage(err), "error");
  }
}

/** Asks first; resolves true when the layer was removed. */
export async function removeLayer(layer: Layer): Promise<boolean> {
  const ok = await dialogs.confirm({
    title: `Remove “${layer.name}”?`,
    message: "Its colors, styles and interface additions go away. Export it first if you may want it back.",
    confirmLabel: "Remove",
    danger: true,
  });
  if (!ok) return false;
  customizations.update((draft) => {
    draft.layers = draft.layers.filter((item) => item.id !== layer.id);
  });
  notify(`Removed ${layer.name}`, "success");
  return true;
}

function LayerGlyph({ layer, size = "md" }: { layer: Layer; size?: "md" | "lg" }) {
  return (
    <PluginIcon
      icon={layer.icon}
      color={layer.color}
      enabled={layer.enabled}
      size={size}
      fallback={<Palette size={size === "lg" ? 20 : 16} strokeWidth={1.7} />}
    />
  );
}

/** Saves the name, icon, colour and categories chosen in Edit details. */
export function saveLayerDetails(layer: Layer, next: ListingSave) {
  edit(layer.id, (draft) => {
    draft.name = next.name.slice(0, 80);
    const icon = next.upload ? next.upload.dataUrl : next.icon;
    if (icon) draft.icon = icon;
    else delete draft.icon;
    if (next.color) draft.color = next.color;
    else delete draft.color;
    if (next.categories.length) draft.categories = [...next.categories];
    else delete draft.categories;
  });
  notify(`Saved ${next.name}`, "success");
}

function LayerSwitch({ layer, className = "" }: { layer: Layer; className?: string }) {
  return (
    <label className={`switch${className}`} title={layer.enabled ? "Turn off" : "Turn on"}>
      {className ? <span className="ps-switch-label">{layer.enabled ? "On" : "Off"}</span> : null}
      <input type="checkbox" checked={layer.enabled} onChange={(event) => setLayerEnabled(layer, event.target.checked)} aria-label={`Enable ${layer.name}`} />
      <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
    </label>
  );
}

/** A customization in the plugin list, laid out like a plugin row. */
export function CustomizationRow({ layer, onOpen }: { layer: Layer; onOpen: () => void }) {
  const source = layerSource(layer);
  const summary = layerSummary(layer);
  return (
    <div className={`ps-row${layer.enabled ? " is-on" : ""}`}>
      <button type="button" className="ps-row-hit" onClick={onOpen} aria-label={`${layer.name} details`}>
        <LayerGlyph layer={layer} />
        <span className="ps-row-text">
          <span className="ps-row-title">
            <strong>{layer.name}</strong>
            <span className="ps-version">Customization</span>
          </span>
          <span className="ps-row-sub">{layer.description || (summary.length ? summary.join(" · ") : "Empty for now.")}</span>
          <span className="ps-row-meta">
            <span>{source.icon} {source.label}</span>
            <span>Changed {ago(layer.updatedAt)}</span>
          </span>
        </span>
      </button>
      <div className="ps-row-side">
        <LayerSwitch layer={layer} />
        <button type="button" className="icon-button ps-row-action" onClick={() => void exportLayer(layer)} title="Export to a file" aria-label={`Export ${layer.name}`}>
          <Download size={14} />
        </button>
        <ChevronRight size={15} className="ps-row-chevron" aria-hidden="true" />
      </div>
    </div>
  );
}

/** A customization's page in the plugin manager, laid out like a plugin's. */
export function CustomizationDetail({ layer, onRemoved, onCategory }: { layer: Layer; onRemoved: () => void; onCategory?: (id: CategoryId) => void }) {
  const source = layerSource(layer);
  const summary = layerSummary(layer);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const categories = layerCategories(layer);
  return (
    <div className="ps-detail">
      <header className="ps-detail-head">
        <LayerGlyph layer={layer} size="lg" />
        <div className="ps-detail-title">
          <h3>{layer.name}</h3>
          <p>
            Customization · <span className="ps-source">{source.icon} {source.label}</span> · changed {ago(layer.updatedAt)}
          </p>
        </div>
        <LayerSwitch layer={layer} className=" ps-detail-switch" />
      </header>

      <div className="ps-actions">
        <button type="button" className="secondary-button ps-small" onClick={() => setEditing(true)} title="Name, icon, colour and categories">
          <PenLine size={13} /> Edit details
        </button>
        <button
          type="button"
          className="secondary-button ps-small"
          disabled={exporting}
          onClick={() => {
            setExporting(true);
            void exportLayer(layer).finally(() => setExporting(false));
          }}
          title="Save as a .json file you can install again from Install from file"
        >
          {exporting ? <LoaderCircle size={13} className="spin" /> : <Download size={13} />} Export
        </button>
        <span className="ps-actions-gap" />
        <button type="button" className="secondary-button ps-small ps-danger" onClick={() => void removeLayer(layer).then((done) => done && onRemoved())}>
          <Trash2 size={13} /> Remove
        </button>
      </div>

      <p className="ps-detail-description">
        {layer.description || "Colors, styles and interface changes that apply while it is on. It has no code of its own."}
      </p>
      <CategoryPills ids={categories} onPick={onCategory} />

      <FoldSection id="contents" icon={<Layers size={13} />} title="What it changes" note={summary.length ? summary.join(" · ") : undefined}>
        <LayerContents layer={layer} />
      </FoldSection>

      {layer.permissions.length ? (
        <FoldSection id="layer-permissions" icon={<ShieldCheck size={13} />} title="What its views can access" note={String(layer.permissions.length)}>
          <div className="permission-list">
            {layer.permissions.map((permission) => <code key={permission} className="permission-chip">{permission}</code>)}
          </div>
        </FoldSection>
      ) : null}

      <FoldSection id="details" title="Details" defaultCollapsed>
        <dl className="ps-facts">
          <dt>ID</dt><dd><code>{layer.id}</code></dd>
          <dt>Created</dt><dd>{ago(layer.createdAt)}</dd>
          {layer.pluginId ? (<><dt>Plugin</dt><dd><code>{layer.pluginId}</code> (not installed)</dd></>) : null}
        </dl>
      </FoldSection>

      <DetailsEditor
        open={editing}
        kind="customization"
        initial={{ name: layer.name, icon: layer.icon ?? "", color: layer.color ?? "", categories: categories.filter(() => (layer.categories ?? []).length > 0), keywords: [] }}
        guessed={layerCategories({ ...layer, categories: undefined })}
        maxUpload={MAX_LAYER_ICON_BYTES}
        onClose={() => setEditing(false)}
        onSave={async (next) => saveLayerDetails(layer, next)}
      />
    </div>
  );
}
