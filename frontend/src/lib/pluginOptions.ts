import { api } from "./api";
import type { Manifest } from "./api";
import { contributions, normalizeSettingField, settingDefaults } from "./contributions";
import type { SettingFieldDef } from "./contributions";

/**
 * A plugin's user-editable options: fields declared in manifest.json `contributes.settings`
 * plus any the running plugin added with `settings.define`. Values live in the plugin's
 * saved settings (the same store as `settings.get/set`).
 */
export function optionFields(manifest: Manifest): SettingFieldDef[] {
  const live = contributions.get({ kind: "plugin", id: manifest.id })?.settings;
  if (live?.length) return live;
  const out: SettingFieldDef[] = [];
  for (const field of manifest.contributes?.settings ?? []) {
    const def = normalizeSettingField(field);
    if (def) out.push(def);
  }
  return out;
}

/** Saved values merged over each field's default. */
export async function loadOptions(pluginId: string, fields: readonly SettingFieldDef[]): Promise<Record<string, unknown>> {
  const saved = ((await api.getPluginSettings(pluginId)) ?? {}) as Record<string, unknown>;
  const out = settingDefaults(fields);
  for (const field of fields) if (saved[field.key] !== undefined) out[field.key] = saved[field.key];
  return out;
}

type ChangeListener = (pluginId: string, saved: Record<string, unknown>, changed: string[]) => void;
const listeners = new Set<ChangeListener>();

/** Saves a patch (null removes a key) and tells the plugin and its views. */
export async function saveOptions(pluginId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const saved = ((await api.savePluginSettings(pluginId, patch)) ?? {}) as Record<string, unknown>;
  const changed = Object.keys(patch);
  for (const listener of listeners) listener(pluginId, saved, changed);
  return saved;
}

/** The plugin runtime listens here to raise `settings:changed`. */
export function onOptionsSaved(listener: ChangeListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Clamp/convert a value to what a field accepts. */
export function coerceOption(field: SettingFieldDef, value: unknown): unknown {
  switch (field.type) {
    case "toggle":
      return Boolean(value);
    case "number":
    case "slider": {
      let n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) n = typeof field.default === "number" ? field.default : 0;
      if (field.min !== undefined) n = Math.max(field.min, n);
      if (field.max !== undefined) n = Math.min(field.max, n);
      return n;
    }
    case "select": {
      const text = String(value ?? "");
      return field.options?.some((option) => option.value === text) ? text : field.options?.[0]?.value ?? "";
    }
    case "list":
    case "multiselect": {
      const raw = Array.isArray(value) ? value : typeof value === "string" && value ? value.split(/\r?\n/) : [];
      const max = field.maxItems ?? 50;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of raw) {
        const text = String(item ?? "").trim().slice(0, 500);
        if (!text || seen.has(text)) continue;
        if (field.type === "multiselect" && !field.options?.some((option) => option.value === text)) continue;
        seen.add(text);
        out.push(text);
        if (out.length >= max) break;
      }
      return out;
    }
    case "date": {
      const text = String(value ?? "").trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
    }
    case "keybinding":
      return String(value ?? "").trim().slice(0, 40);
    default:
      return String(value ?? "");
  }
}

/** Whether a value equals the field's default (lists compare item by item). */
export function isDefaultOption(field: SettingFieldDef, value: unknown): boolean {
  const fallback = settingDefaults([field])[field.key];
  if (Array.isArray(value) || Array.isArray(fallback)) {
    const a = Array.isArray(value) ? value : [];
    const b = Array.isArray(fallback) ? fallback : [];
    return a.length === b.length && a.every((item, index) => item === b[index]);
  }
  if (fallback === undefined) return value === undefined || value === "" || value === null;
  return value === fallback;
}

export const OPTIONS_EXPORT_FORMAT = "noteral.plugin-settings";

/** The values to write to a settings file: secrets are never exported. */
export function exportableOptions(pluginId: string, fields: readonly SettingFieldDef[], values: Record<string, unknown>) {
  const settings: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.type === "secret") continue;
    if (values[field.key] !== undefined) settings[field.key] = values[field.key];
  }
  return { format: OPTIONS_EXPORT_FORMAT, plugin: pluginId, settings };
}

/**
 * Reads a settings file made by exportableOptions. Unknown keys and secrets are
 * dropped; each value is coerced to what its field accepts.
 */
export function importableOptions(pluginId: string, fields: readonly SettingFieldDef[], text: string): { patch: Record<string, unknown>; skipped: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  if (!raw || typeof raw !== "object") throw new Error("That file has no settings.");
  const doc = raw as { format?: unknown; plugin?: unknown; settings?: unknown };
  if (doc.format !== undefined && doc.format !== OPTIONS_EXPORT_FORMAT) throw new Error("That file is not a Noteral plugin settings file.");
  if (typeof doc.plugin === "string" && doc.plugin !== pluginId) throw new Error(`Those settings belong to ${doc.plugin}.`);
  const settings = (doc.settings && typeof doc.settings === "object" ? doc.settings : doc) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const skipped: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (key === "format" || key === "plugin") continue;
    const field = fields.find((item) => item.key === key);
    if (!field || field.type === "secret") {
      skipped.push(key);
      continue;
    }
    patch[key] = coerceOption(field, value);
  }
  return { patch, skipped };
}
