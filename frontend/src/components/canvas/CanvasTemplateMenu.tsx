/**
 * The canvas's Templates menu: built-in layouts and the user's own templates, each shown as
 * a small live preview of its cards. Saved templates can be renamed and removed, built-in
 * ones hidden (and brought back); the current selection can be saved as a new template, and
 * the assistant can be asked to make one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlus, Check, Pencil, RotateCcw, Search, Sparkles, Trash2, X } from "lucide-react";
import { dialogs } from "../../lib/dialogs";
import { isHexColor, type CanvasEdge, type CanvasNode } from "./canvasModel";
import { shapePath } from "./canvasShapes";
import { templateEntries, useUserTemplates, userTemplates, type TemplateEntry } from "./canvasUserTemplates";

const PREVIEW_W = 52;
const PREVIEW_H = 36;

function fillOf(node: CanvasNode): string {
  if (node.type === "group") return "transparent";
  if (node.color && isHexColor(node.color)) return node.color;
  if (node.color && node.color !== "default") return `var(--tone-${node.color}-bg)`;
  if (node.type === "note") return "var(--tone-yellow-bg)";
  return "var(--bg)";
}

/** The template's cards drawn to fit a 52×36 thumbnail. */
export function TemplatePreview({ nodes, edges }: { nodes: CanvasNode[]; edges: CanvasEdge[] }) {
  const shown = nodes.filter((n) => n.type !== "draw");
  if (!shown.length) return <span className="canvas-template-preview" aria-hidden="true" />;
  const minX = Math.min(...shown.map((n) => n.x));
  const minY = Math.min(...shown.map((n) => n.y));
  const width = Math.max(...shown.map((n) => n.x + n.width)) - minX || 1;
  const height = Math.max(...shown.map((n) => n.y + n.height)) - minY || 1;
  const pad = 4;
  const scale = Math.min((PREVIEW_W - pad * 2) / width, (PREVIEW_H - pad * 2) / height);
  const ox = (PREVIEW_W - width * scale) / 2;
  const oy = (PREVIEW_H - height * scale) / 2;
  const box = (n: CanvasNode) => ({ x: ox + (n.x - minX) * scale, y: oy + (n.y - minY) * scale, w: Math.max(1.5, n.width * scale), h: Math.max(1.5, n.height * scale) });
  const byId = new Map(shown.map((n) => [n.id, n]));
  return (
    <svg className="canvas-template-preview" viewBox={`0 0 ${PREVIEW_W} ${PREVIEW_H}`} width={PREVIEW_W} height={PREVIEW_H} aria-hidden="true">
      {edges.map((e) => {
        const a = byId.get(e.fromNode);
        const b = byId.get(e.toNode);
        if (!a || !b) return null;
        const p = box(a);
        const q = box(b);
        return <line key={e.id} x1={p.x + p.w / 2} y1={p.y + p.h / 2} x2={q.x + q.w / 2} y2={q.y + q.h / 2} className="edge" />;
      })}
      {[...shown]
        .sort((a, b) => (a.type === "group" ? 0 : 1) - (b.type === "group" ? 0 : 1))
        .map((n) => {
          const r = box(n);
          const fill = fillOf(n);
          if (n.type === "shape" && n.shape && n.shape !== "rect" && n.shape !== "rounded")
            return <path key={n.id} transform={`translate(${r.x} ${r.y})`} d={shapePath(n.shape, r.w, r.h, 0)} style={{ fill }} className="card" />;
          return <rect key={n.id} x={r.x} y={r.y} width={r.w} height={r.h} rx={n.type === "group" ? 1.5 : Math.min(1.5, r.h / 3)} style={{ fill }} className={n.type === "group" ? "group" : "card"} />;
        })}
    </svg>
  );
}

function EntryPreview({ entry }: { entry: TemplateEntry }) {
  const built = useMemo(() => entry.build(), [entry]);
  return <TemplatePreview nodes={built.nodes} edges={built.edges} />;
}

export interface TemplateMenuProps {
  /** How many cards are selected (Save selection is offered when there are some). */
  selectionCount: number;
  /** Open straight on the "Save selection" form. */
  startSaving?: boolean;
  onInsert: (entry: TemplateEntry) => void;
  /** Saves the selected cards; resolves when stored. */
  onSaveSelection: (name: string, description: string) => Promise<void>;
  onAskAssistant: () => void;
  onClose: () => void;
}

export function TemplateMenu({ selectionCount, startSaving = false, onInsert, onSaveSelection, onAskAssistant, onClose }: TemplateMenuProps) {
  const doc = useUserTemplates();
  const entries = useMemo(() => templateEntries(doc), [doc]);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(startSaving && selectionCount > 0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (saving) nameRef.current?.focus();
  }, [saving]);

  const needle = query.trim().toLowerCase();
  const matches = needle ? entries.filter((e) => `${e.name} ${e.description}`.toLowerCase().includes(needle)) : entries;
  const builtIns = matches.filter((e) => e.builtIn);
  const mine = matches.filter((e) => !e.builtIn);

  const remove = async (entry: TemplateEntry) => {
    if (!entry.builtIn) {
      const ok = await dialogs.confirm({ title: `Delete “${entry.name}”?`, message: "The template is removed from every canvas's Templates menu. Cards already placed from it stay.", confirmLabel: "Delete", danger: true });
      if (!ok) return;
    }
    try {
      await userTemplates.remove(entry.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const commitRename = async (id: string) => {
    const value = renameValue.trim();
    setRenaming(null);
    if (!value) return;
    try {
      await userTemplates.rename(id, value);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSaveSelection(name.trim(), description.trim());
      setSaving(false);
      setName("");
      setDescription("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (saving) {
    return (
      <form
        className="db-menu canvas-template-save"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            if (startSaving) onClose();
            else setSaving(false);
          }
        }}
      >
        <div className="db-menu-label">
          Save {selectionCount} card{selectionCount === 1 ? "" : "s"} as a template
        </div>
        <label className="canvas-template-field">
          <span>Name</span>
          <input ref={nameRef} className="db-input" value={name} maxLength={80} placeholder="Weekly review" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="canvas-template-field">
          <span>Description</span>
          <input className="db-input" value={description} maxLength={240} placeholder="Optional" onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error ? <div className="canvas-template-error" role="alert">{error}</div> : null}
        <div className="canvas-template-actions">
          <button type="button" className="canvas-text-button" onClick={() => (startSaving ? onClose() : setSaving(false))}>
            Cancel
          </button>
          <button type="submit" className="canvas-text-button is-primary" disabled={!name.trim() || busy}>
            Save template
          </button>
        </div>
      </form>
    );
  }

  const item = (entry: TemplateEntry) =>
    renaming === entry.id ? (
      <div key={entry.id} className="canvas-template-row is-renaming">
        <EntryPreview entry={entry} />
        <input
          className="db-input"
          autoFocus
          value={renameValue}
          maxLength={80}
          aria-label="Template name"
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commitRename(entry.id);
            if (e.key === "Escape") {
              e.stopPropagation();
              setRenaming(null);
            }
          }}
        />
        <button type="button" className="canvas-template-tool" aria-label="Save name" title="Save name" onClick={() => void commitRename(entry.id)}>
          <Check size={14} />
        </button>
        <button type="button" className="canvas-template-tool" aria-label="Cancel" title="Cancel" onClick={() => setRenaming(null)}>
          <X size={14} />
        </button>
      </div>
    ) : (
      <div key={entry.id} className="canvas-template-row">
        <button type="button" role="menuitem" className="db-menu-item canvas-template-item" onClick={() => onInsert(entry)}>
          <EntryPreview entry={entry} />
          <span className="canvas-template-text">
            <strong>
              {entry.name}
              {entry.source === "assistant" ? <Sparkles size={11} className="canvas-template-ai" aria-label="Made by the assistant" /> : null}
            </strong>
            <span>{entry.description}</span>
          </span>
        </button>
        <span className="canvas-template-tools">
          {entry.builtIn ? null : (
            <button
              type="button"
              className="canvas-template-tool"
              aria-label={`Rename ${entry.name}`}
              title="Rename"
              onClick={() => {
                setRenameValue(entry.name);
                setRenaming(entry.id);
              }}
            >
              <Pencil size={13} />
            </button>
          )}
          <button type="button" className="canvas-template-tool danger" aria-label={entry.builtIn ? `Hide ${entry.name}` : `Delete ${entry.name}`} title={entry.builtIn ? "Hide from this menu" : "Delete template"} onClick={() => void remove(entry)}>
            {entry.builtIn ? <X size={14} /> : <Trash2 size={13} />}
          </button>
        </span>
      </div>
    );

  return (
    <div className="db-menu canvas-template-menu" role="menu">
      <div className="canvas-template-search">
        <Search size={14} aria-hidden="true" />
        <input autoFocus value={query} placeholder="Search templates" aria-label="Search templates" onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="db-menu-scroll canvas-template-list">
        {mine.length ? (
          <>
            <div className="db-menu-label">Your templates</div>
            {mine.map(item)}
          </>
        ) : null}
        {builtIns.length ? (
          <>
            <div className="db-menu-label">Built in</div>
            {builtIns.map(item)}
          </>
        ) : null}
        {!matches.length ? <div className="canvas-template-empty">{needle ? "No templates match." : "No templates. Save a selection to make one."}</div> : null}
      </div>
      {error ? <div className="canvas-template-error" role="alert">{error}</div> : null}
      <div className="db-menu-sep" />
      <button type="button" role="menuitem" className="db-menu-item" disabled={!selectionCount} title={selectionCount ? undefined : "Select cards first"} onClick={() => setSaving(true)}>
        <BookmarkPlus size={15} />
        Save selection as template…
      </button>
      <button type="button" role="menuitem" className="db-menu-item" onClick={onAskAssistant}>
        <Sparkles size={15} />
        Make a template with AI…
      </button>
      {doc.hidden.length ? (
        <button type="button" role="menuitem" className="db-menu-item" onClick={() => void userTemplates.restoreBuiltIns()}>
          <RotateCcw size={15} />
          Show {doc.hidden.length} hidden built-in template{doc.hidden.length === 1 ? "" : "s"}
        </button>
      ) : null}
    </div>
  );
}
