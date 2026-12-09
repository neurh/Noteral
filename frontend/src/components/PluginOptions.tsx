import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Download, Eye, EyeOff, Keyboard, LoaderCircle, Plus, RotateCcw, Search, Upload, X } from "lucide-react";
import type { Manifest } from "../lib/api";
import { api, errorMessage } from "../lib/api";
import { settingDefaults, useContributions } from "../lib/contributions";
import type { SettingFieldDef } from "../lib/contributions";
import { coerceOption, exportableOptions, importableOptions, isDefaultOption, loadOptions, optionFields, saveOptions } from "../lib/pluginOptions";
import { formatShortcut, parseShortcut, shortcutFromEvent, shortcutText } from "../lib/shortcuts";
import { useAppStore } from "../store";

/** Fields this plugin lets the user edit; re-reads when the running plugin defines more. */
export function usePluginOptionFields(manifest: Manifest): SettingFieldDef[] {
  // The snapshot changes whenever contributions change, e.g. a plugin calls settings.define.
  const snapshot = useContributions();
  return useMemo(() => optionFields(manifest), [manifest, snapshot]);
}

/** Show a search box above the fields from this many on. */
const SEARCH_FROM = 7;
/** Types whose raw input is kept as typed until the debounce saves it. */
const TYPED = new Set(["text", "textarea", "color", "secret"]);

function fieldMatches(field: SettingFieldDef, needle: string): boolean {
  if (!needle) return true;
  return [field.label, field.key, field.description, field.section].some((text) => text?.toLowerCase().includes(needle));
}

/**
 * The Options form for one plugin: fields from manifest.json `contributes.settings` and
 * `settings.define`. Each change saves right away (debounced for typing) and raises
 * `settings:changed` in the plugin. Each changed field can be reset on its own; the
 * footer resets all, and exports or imports the values as a JSON file (secrets stay out).
 */
export function PluginOptions({ manifest }: { manifest: Manifest }) {
  const fields = usePluginOptionFields(manifest);
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const importInput = useRef<HTMLInputElement>(null);

  const fieldsKey = fields.map((field) => field.key).join("\n");
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  useEffect(() => {
    let live = true;
    loadOptions(manifest.id, fieldsRef.current)
      .then((next) => live && setValues(next))
      .catch(() => live && setValues({}));
    return () => {
      live = false;
    };
  }, [manifest.id, fieldsKey]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  const notify = useAppStore.getState().notify;

  const save = (patch: Record<string, unknown>) => {
    setSaving(true);
    return saveOptions(manifest.id, patch)
      .catch((error) => notify(`${manifest.name}: ${errorMessage(error)}`, "error"))
      .finally(() => setSaving(false));
  };

  const change = (field: SettingFieldDef, raw: unknown, delay = 0) => {
    const value = TYPED.has(field.type) ? String(raw ?? "") : coerceOption(field, raw);
    setValues((current) => ({ ...(current ?? {}), [field.key]: value }));
    const existing = timers.current.get(field.key);
    if (existing) clearTimeout(existing);
    if (!delay) {
      void save({ [field.key]: value });
      return;
    }
    timers.current.set(
      field.key,
      setTimeout(() => {
        timers.current.delete(field.key);
        void save({ [field.key]: field.type === "number" ? coerceOption(field, value) : value });
      }, delay),
    );
  };

  const defaultOf = (field: SettingFieldDef) => settingDefaults([field])[field.key] ?? coerceOption(field, undefined);

  const resetField = (field: SettingFieldDef) => {
    const existing = timers.current.get(field.key);
    if (existing) clearTimeout(existing);
    setValues((current) => ({ ...(current ?? {}), [field.key]: defaultOf(field) }));
    void save({ [field.key]: null });
  };

  const reset = () => {
    const patch: Record<string, unknown> = {};
    const defaults: Record<string, unknown> = {};
    for (const field of fields) {
      patch[field.key] = null;
      defaults[field.key] = defaultOf(field);
    }
    setValues(defaults);
    void save(patch);
  };

  const exportValues = async () => {
    if (!values) return;
    const doc = exportableOptions(manifest.id, fields, values);
    try {
      const path = await api.saveTextFile("Export settings", `${manifest.id}-settings.json`, "Settings", "*.json", JSON.stringify(doc, null, 2) + "\n");
      if (path) notify(`Saved ${manifest.name} settings`, "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  const importValues = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error("That file is larger than 1 MB.");
      const { patch, skipped } = importableOptions(manifest.id, fields, await file.text());
      const keys = Object.keys(patch);
      if (!keys.length) throw new Error("That file has no settings this plugin uses.");
      setValues((current) => ({ ...(current ?? {}), ...patch }));
      await save(patch);
      notify(`Imported ${keys.length} setting${keys.length === 1 ? "" : "s"}${skipped.length ? ` (skipped ${skipped.length})` : ""}`, "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  if (!fields.length) return null;
  if (!values) {
    return (
      <div className="plugin-options is-loading">
        <LoaderCircle size={13} className="spin" /> Loading options…
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const shown = fields.filter((field) => fieldMatches(field, needle));
  const sections: { title: string; fields: SettingFieldDef[] }[] = [];
  for (const field of shown) {
    const title = field.section ?? "";
    let section = sections.find((item) => item.title === title);
    if (!section) sections.push((section = { title, fields: [] }));
    section.fields.push(field);
  }
  const changed = fields.filter((field) => !isDefaultOption(field, values[field.key])).length;

  return (
    <div className="plugin-options">
      {fields.length >= SEARCH_FROM ? (
        <label className="plugin-options-search">
          <Search size={13} aria-hidden="true" />
          <input type="search" value={query} placeholder={`Search ${fields.length} settings`} aria-label="Search settings" onChange={(event) => setQuery(event.target.value)} />
        </label>
      ) : null}
      {sections.map((section) => (
        <section key={section.title || "_"} className="plugin-options-section">
          {section.title ? <h5>{section.title}</h5> : null}
          {section.fields.map((field) => (
            <OptionField
              key={field.key}
              id={`${manifest.id}-${field.key}`}
              field={field}
              value={values[field.key]}
              onChange={change}
              onReset={isDefaultOption(field, values[field.key]) ? undefined : () => resetField(field)}
            />
          ))}
        </section>
      ))}
      {!shown.length ? <p className="plugin-option-help">No settings match “{query.trim()}”.</p> : null}
      <div className="plugin-options-foot">
        <span className="plugin-options-status" aria-live="polite">
          {saving ? "Saving…" : changed ? `${changed} changed · saves automatically` : "Changes save automatically"}
        </span>
        <span className="plugin-options-tools">
          <button type="button" className="text-button" onClick={() => void exportValues()} title="Save these settings to a JSON file (secrets are left out)">
            <Download size={12} /> Export
          </button>
          <button type="button" className="text-button" onClick={() => importInput.current?.click()} title="Load settings from a JSON file">
            <Upload size={12} /> Import
          </button>
          <button type="button" className="text-button" onClick={reset} disabled={!changed}>
            <RotateCcw size={12} /> Reset all
          </button>
        </span>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            void importValues(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

export function OptionField({
  id,
  field,
  value,
  onChange,
  onReset,
}: {
  id: string;
  field: SettingFieldDef;
  value: unknown;
  onChange: (field: SettingFieldDef, value: unknown, delay?: number) => void;
  /** Shown as a small reset button beside the label when the value differs from its default. */
  onReset?: () => void;
}) {
  const help = field.description ? <p className="plugin-option-help">{field.description}</p> : null;
  const resetButton = onReset ? (
    <button type="button" className="plugin-option-reset" onClick={onReset} title="Reset to default" aria-label={`Reset ${field.label} to its default`}>
      <RotateCcw size={11} />
    </button>
  ) : null;

  if (field.type === "toggle") {
    return (
      <div className="plugin-option is-toggle">
        <div className="plugin-option-text">
          <span className="plugin-option-label">
            <label htmlFor={id}>{field.label}</label>
            {resetButton}
          </span>
          {help}
        </div>
        <label className="switch">
          <input id={id} type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(field, event.target.checked)} />
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
        </label>
      </div>
    );
  }

  let control: ReactNode;
  switch (field.type) {
    case "textarea":
      control = (
        <textarea id={id} rows={3} value={String(value ?? "")} placeholder={field.placeholder} onChange={(event) => onChange(field, event.target.value, 450)} />
      );
      break;
    case "number":
      control = (
        <input
          id={id}
          type="number"
          value={String(value ?? "")}
          min={field.min}
          max={field.max}
          step={field.step}
          onChange={(event) => onChange(field, event.target.value === "" ? field.default : Number(event.target.value), 450)}
        />
      );
      break;
    case "slider":
      control = (
        <div className="plugin-option-slider">
          <input
            id={id}
            type="range"
            value={Number(value ?? field.min ?? 0)}
            min={field.min ?? 0}
            max={field.max ?? 100}
            step={field.step ?? 1}
            onChange={(event) => onChange(field, Number(event.target.value), 200)}
          />
          <output htmlFor={id}>{String(value ?? "")}</output>
        </div>
      );
      break;
    case "select":
      control = (
        <select id={id} value={String(value ?? "")} onChange={(event) => onChange(field, event.target.value)}>
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
      break;
    case "color":
      control = (
        <div className="plugin-option-color">
          <input id={id} type="color" value={/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : "#000000"} onChange={(event) => onChange(field, event.target.value, 200)} />
          <code>{String(value ?? "")}</code>
        </div>
      );
      break;
    case "secret":
      control = <SecretInput id={id} value={String(value ?? "")} placeholder={field.placeholder} onChange={(next) => onChange(field, next, 450)} />;
      break;
    case "multiselect": {
      const picked = new Set(Array.isArray(value) ? value.map(String) : []);
      control = (
        <div className="plugin-option-choices" role="group" aria-labelledby={`${id}-label`}>
          {(field.options ?? []).map((option) => {
            const on = picked.has(option.value);
            return (
              <button
                key={option.value}
                type="button"
                className={`plugin-option-choice${on ? " is-on" : ""}`}
                aria-pressed={on}
                onClick={() => onChange(field, (field.options ?? []).map((item) => item.value).filter((item) => (item === option.value ? !on : picked.has(item))))}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      );
      break;
    }
    case "list":
      control = <ListInput id={id} field={field} value={Array.isArray(value) ? value.map(String) : []} onChange={(next) => onChange(field, next)} />;
      break;
    case "keybinding":
      control = <KeybindingInput id={id} value={String(value ?? "")} onChange={(next) => onChange(field, next)} />;
      break;
    case "date":
      control = (
        <div className="plugin-option-inline">
          <input id={id} type="date" value={String(value ?? "")} onChange={(event) => onChange(field, event.target.value)} />
          {value ? (
            <button type="button" className="icon-button plugin-option-clear" aria-label={`Clear ${field.label}`} onClick={() => onChange(field, "")}>
              <X size={12} />
            </button>
          ) : null}
        </div>
      );
      break;
    default:
      control = <input id={id} type="text" value={String(value ?? "")} placeholder={field.placeholder} onChange={(event) => onChange(field, event.target.value, 450)} />;
  }

  return (
    <div className={`plugin-option is-${field.type}`}>
      <span className="plugin-option-label">
        <label id={`${id}-label`} htmlFor={id}>{field.label}</label>
        {resetButton}
      </span>
      {help}
      {control}
    </div>
  );
}

function SecretInput({ id, value, placeholder, onChange }: { id: string; value: string; placeholder?: string; onChange: (value: string) => void }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="plugin-option-inline">
      <input
        id={id}
        type={shown ? "text" : "password"}
        value={value}
        placeholder={placeholder ?? "Not set"}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" className="icon-button" aria-label={shown ? "Hide" : "Show"} title={shown ? "Hide" : "Show"} onClick={() => setShown((on) => !on)}>
        {shown ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
    </div>
  );
}

function ListInput({ id, field, value, onChange }: { id: string; field: SettingFieldDef; value: string[]; onChange: (value: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const max = field.maxItems ?? 50;
  const add = () => {
    const text = draft.trim();
    if (!text || value.includes(text) || value.length >= max) return;
    onChange([...value, text]);
    setDraft("");
  };
  return (
    <div className="plugin-option-list">
      {value.length ? (
        <ul>
          {value.map((item, index) => (
            <li key={`${item}-${index}`}>
              <span title={item}>{item}</span>
              <button type="button" className="icon-button" aria-label={`Remove ${item}`} onClick={() => onChange(value.filter((_, at) => at !== index))}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {value.length < max ? (
        <div className="plugin-option-inline">
          <input
            id={id}
            type="text"
            value={draft}
            placeholder={field.placeholder ?? "Add an item"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
          />
          <button type="button" className="icon-button" aria-label="Add" title="Add" disabled={!draft.trim()} onClick={add}>
            <Plus size={13} />
          </button>
        </div>
      ) : (
        <p className="plugin-option-help">The list is full ({max} items).</p>
      )}
    </div>
  );
}

function KeybindingInput({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const [recording, setRecording] = useState(false);
  const parsed = value ? parseShortcut(value) : null;
  const onKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setRecording(false);
      return;
    }
    const shortcut = shortcutFromEvent(event.nativeEvent);
    if (!shortcut) return;
    onChange(shortcutText(shortcut));
    setRecording(false);
  };
  return (
    <div className="plugin-option-inline">
      <button
        id={id}
        type="button"
        className={`plugin-option-keys${recording ? " is-recording" : ""}`}
        onClick={() => setRecording((on) => !on)}
        onKeyDown={onKey}
        onBlur={() => setRecording(false)}
      >
        <Keyboard size={13} aria-hidden="true" />
        {recording ? "Press keys… (Esc cancels)" : parsed ? formatShortcut(parsed) : value || "Not set"}
      </button>
      {value && !recording ? (
        <button type="button" className="icon-button plugin-option-clear" aria-label="Clear shortcut" onClick={() => onChange("")}>
          <X size={12} />
        </button>
      ) : null}
    </div>
  );
}

