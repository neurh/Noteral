import { Check, Copy, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { draftInAssistant } from "../../assistant/quickActions";
import { writeClipboardText } from "../../lib/editorMenuActions";
import { useAppStore } from "../../store";
import {
  DEFAULT_CUSTOM_VIEW,
  TITLE_ID,
  cellText,
  cellValue,
  dateStart,
  fileValues,
  isComputed,
  optionById,
  propertyById,
  seedForView,
  visiblePropertyIds,
  type DatabaseRow,
  type DatabaseView,
  type Property,
} from "../../lib/database";
import { APP_VIEW_PERMISSIONS, ViewFrame } from "../ViewFrame";
import { Modal } from "../Modal";
import { CUSTOM_VIEW_MAX_ROWS, customViewMention, customViewPrompt, customViewReference } from "./customViewApi";
import { updateView } from "./ops";
import type { DatabaseApi } from "./useDatabase";

/**
 * Defines `noteral.database` inside the frame. Runs before the author's
 * markup so their scripts can use it straight away. Its members are documented in
 * CUSTOM_VIEW_API (customViewApi.ts); keep the two in step.
 */
export const PRELUDE = `<script>(function(){
var N=window.noteral,L=[];
function data(){return (N.props&&N.props.database)||{schema:[],view:{},rows:[]};}
var D={
get schema(){return data().schema;},get view(){return data().view;},get rows(){return data().rows;},get name(){return data().name;},
onChange:function(f){L.push(f);try{f(data())}catch(e){console.error(e)}return function(){L=L.filter(function(x){return x!==f})}},
openRow:function(id){N.post("database:openRow",{id:String(id)});},
setValue:function(id,property,value){N.post("database:setValue",{id:String(id),property:String(property),value:value});},
setTitle:function(id,title){N.post("database:setValue",{id:String(id),property:"title",value:String(title)});},
addRow:function(values,title){N.post("database:addRow",{values:values||{},title:title||""});},
deleteRow:function(id){N.post("database:deleteRow",{id:String(id)});}
};
N.database=D;
N.onProps(function(){var d=data();for(var i=0;i<L.length;i++){try{L[i](d)}catch(e){console.error(e)}}});
})();</script>`;

function propertyKind(property: Property): string {
  return property.type === "formula" ? `formula:${property.resultType ?? "text"}` : property.type;
}

/** A row as the frame sees it: raw values and display text keyed by property name. */
function frameRow(row: DatabaseRow, properties: Property[]) {
  const values: Record<string, unknown> = {};
  const cells: Record<string, string> = {};
  for (const property of properties) {
    if (property.id === TITLE_ID) continue;
    const raw = cellValue(row, property);
    let value: unknown = raw;
    if (property.type === "select" || property.type === "status") value = optionById(property, raw)?.name ?? null;
    else if (property.type === "multiSelect") value = Array.isArray(raw) ? raw.map((id) => optionById(property, id)?.name).filter(Boolean) : [];
    else if (property.type === "date" || (property.type === "formula" && property.resultType === "date")) value = dateStart(raw) || null;
    else if (raw === undefined) value = null;
    values[property.name] = value;
    cells[property.name] = cellText(row, property);
  }
  return { id: row.id, title: row.meta.title, icon: row.meta.icon ?? "", values, cells };
}

/** Converts a value from a custom view into what the property stores. */
export function storedValue(property: Property, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return undefined;
  switch (property.type) {
    case "number": {
      const number = Number(value);
      return Number.isFinite(number) ? number : undefined;
    }
    case "checkbox":
      return Boolean(value);
    case "select":
    case "status": {
      const text = String(value);
      const option = property.options?.find((item) => item.id === text || item.name.toLowerCase() === text.toLowerCase());
      return option?.id;
    }
    case "multiSelect": {
      const list = Array.isArray(value) ? value : String(value).split(",");
      const ids = list
        .map((item) => String(item).trim())
        .map((text) => property.options?.find((option) => option.id === text || option.name.toLowerCase() === text.toLowerCase())?.id)
        .filter(Boolean);
      return ids.length ? ids : undefined;
    }
    case "date": {
      if (typeof value === "object" && value && "start" in value) return value;
      return { start: String(value) };
    }
    case "images":
    case "files": {
      const files = fileValues(value);
      return files.length ? files : undefined;
    }
    default:
      return String(value);
  }
}

function findProperty(db: DatabaseApi, key: string): Property | undefined {
  const lower = key.toLowerCase();
  if (key === TITLE_ID || lower === db.schema.titleName?.toLowerCase()) return propertyById(db.schema, TITLE_ID);
  return db.schema.properties.find((item) => item.id === key || item.name.toLowerCase() === lower);
}

function writableValues(db: DatabaseApi, input: unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return values;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const property = findProperty(db, key);
    if (!property || property.id === TITLE_ID || isComputed(property.type)) continue;
    values[property.id] = storedValue(property, value);
  }
  return values;
}

/** A view whose whole body is HTML (often written by the assistant or a plugin). */
export function CustomView({ db, view, rows, inline }: { db: DatabaseApi; view: DatabaseView; rows: DatabaseRow[]; inline: boolean }) {
  const html = view.custom?.html || DEFAULT_CUSTOM_VIEW;
  const properties = useMemo(() => {
    const ids = visiblePropertyIds(db.schema, view);
    return ids.map((id) => propertyById(db.schema, id)).filter((item): item is Property => Boolean(item));
  }, [db.schema, view]);
  const props = useMemo(
    () => ({
      database: {
        id: db.meta?.id ?? "",
        name: db.meta?.title ?? "",
        view: { id: view.id, name: view.name, type: view.type },
        schema: properties.map((property) => ({
          id: property.id,
          name: property.name,
          type: propertyKind(property),
          options: property.options?.map((option) => ({ name: option.name, color: option.color })),
        })),
        rows: rows.slice(0, CUSTOM_VIEW_MAX_ROWS).map((row) => frameRow(row, properties)),
        total: rows.length,
      },
    }),
    [db.meta?.id, db.meta?.title, view.id, view.name, view.type, properties, rows],
  );
  const known = (id: unknown) => typeof id === "string" && db.rows.some((row) => row.id === id);
  const onAction = (name: string, payload: unknown) => {
    const data = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    if (name === "database:openRow" && known(data.id)) db.openRow(String(data.id));
    else if (name === "database:setValue" && known(data.id)) {
      const property = findProperty(db, String(data.property ?? ""));
      if (!property) return;
      if (property.id === TITLE_ID) db.renameRow(String(data.id), String(data.value ?? ""));
      else if (!isComputed(property.type)) db.setValue(String(data.id), property.id, storedValue(property, data.value));
    } else if (name === "database:addRow") {
      // Like "New", a row starts with the view's filter values; the view's own values win.
      const seed = seedForView(db.schema, view);
      void db.addRow({ ...seed.values, ...writableValues(db, data.values) }, typeof data.title === "string" && data.title ? data.title : seed.title);
    } else if (name === "database:deleteRow" && known(data.id)) {
      void db.deleteRows([String(data.id)]);
    }
  };
  const height = view.custom?.height;
  return (
    <div className={`db-custom ${inline ? "is-inline" : ""}`} style={height ? { height } : undefined}>
      <ViewFrame
        viewKey={`db-custom:${db.meta?.id ?? ""}:${view.id}`}
        html={PRELUDE + html}
        owner={{ kind: "app", id: `database-${view.id}`, name: view.name || "Custom view" }}
        permissions={APP_VIEW_PERMISSIONS}
        props={props}
        surface="database"
        fill={!inline || Boolean(height)}
        minHeight={inline ? 120 : 0}
        maxHeight={inline ? 1600 : 4000}
        onAction={onAction}
        title={view.name || "Custom view"}
        className="db-custom-frame"
      />
    </div>
  );
}

/** Edits the HTML of a custom view. */
export function CustomViewEditor({ db, view, onClose }: { db: DatabaseApi; view: DatabaseView; onClose: () => void }) {
  const saved = view.custom?.html || DEFAULT_CUSTOM_VIEW;
  const [draft, setDraft] = useState(saved);
  const [height, setHeight] = useState(view.custom?.height ? String(view.custom.height) : "");
  const [promptOpen, setPromptOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const context = { name: db.meta?.title ?? "", schema: db.schema, view, code: draft };
  const reference = useMemo(() => customViewReference(), []);
  // Built only while the section is open (it reads the theme tokens).
  const prompt = promptOpen ? customViewPrompt(context) : "";
  const store = () => {
    const parsed = Number(height);
    const nextHeight = Number.isFinite(parsed) && parsed >= 120 ? Math.min(2400, Math.round(parsed)) : undefined;
    if (draft === saved && nextHeight === view.custom?.height) return;
    updateView(db, view.id, (target) => {
      target.custom = { html: draft, height: nextHeight };
    });
  };
  const save = () => {
    store();
    onClose();
  };
  /** Hands the view to the sidebar assistant. Edits are saved first, so its changes build on them. */
  const askAi = () => {
    store();
    onClose();
    const starter = draft.trim() === DEFAULT_CUSTOM_VIEW.trim();
    const mention = customViewMention({ ...context, databaseId: db.meta?.id ?? "" });
    draftInAssistant(starter ? "Build this custom view to show " : "Change this custom view: ", "edit", [mention]);
  };
  const copyPrompt = async () => {
    if (await writeClipboardText(customViewPrompt(context))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } else useAppStore.getState().notify("Couldn't copy the prompt.", "error");
  };
  return (
    <Modal
      open
      title="Custom view code"
      subtitle="HTML, CSS and scripts. Use noteral.database for the rows, or ask AI to write it for you."
      onClose={onClose}
      width="large"
      className="db-custom-editor"
      footer={
        <>
          <button
            type="button"
            className="secondary-button db-custom-ask"
            title="Save and ask the sidebar assistant to write or change this view"
            onClick={askAi}
          >
            <Sparkles size={14} aria-hidden />
            Ask AI
          </button>
          <label className="db-custom-height">
            Inline height
            <input className="db-input" type="number" min={120} max={2400} placeholder="Auto" value={height} onChange={(event) => setHeight(event.target.value)} />
          </label>
          <button type="button" className="secondary-button" onClick={() => setDraft(DEFAULT_CUSTOM_VIEW)}>
            Reset to starter
          </button>
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary-button" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <textarea
        className="db-code"
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Tab") {
            event.preventDefault();
            const el = event.currentTarget;
            const { selectionStart: start, selectionEnd: end } = el;
            const next = draft.slice(0, start) + "  " + draft.slice(end);
            setDraft(next);
            requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2));
          } else if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          }
        }}
      />
      <details className="db-custom-help">
        <summary>noteral.database reference</summary>
        <pre>{reference}</pre>
      </details>
      <details className="db-custom-help db-custom-prompt" onToggle={(event) => setPromptOpen(event.currentTarget.open)}>
        <summary>Prompt for any AI</summary>
        <div className="db-custom-prompt-head">
          <span>Paste this into any AI chat. It explains how custom views work, lists this collection's properties and the current code, and asks you what you want before writing anything.</span>
          <button type="button" className="secondary-button db-custom-copy" onClick={() => void copyPrompt()}>
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            {copied ? "Copied" : "Copy prompt"}
          </button>
        </div>
        {promptOpen ? <pre className="db-custom-prompt-text">{prompt}</pre> : null}
      </details>
    </Modal>
  );
}
