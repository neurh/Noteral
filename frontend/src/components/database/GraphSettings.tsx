// Settings page for graph views: what draws the edges, how nodes are coloured,
// sized, grouped and labelled, and the display options. Saved on `view.graph`
// with only the values that differ from the defaults.

import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { TITLE_ID, type DatabaseSchema, type DatabaseView, type GraphLabels, type GraphViewConfig, type Property } from "../../lib/database";
import {
  GRAPH_INLINE_HEIGHT,
  GRAPH_MAX_HEIGHT,
  GRAPH_MIN_HEIGHT,
  graphConfigOf,
  graphLabelProperties,
  graphNumberProperties,
  graphOptionProperties,
  graphRelationProperties,
  type ResolvedGraphConfig,
} from "./graphViewData";
import "../../styles/database-graph.css";
import { updateView } from "./ops";
import { PropertyIcon } from "./parts";
import type { DatabaseApi } from "./useDatabase";

const LABELS: { id: GraphLabels; name: string }[] = [
  { id: "auto", name: "Auto" },
  { id: "all", name: "All" },
  { id: "none", name: "None" },
];
const SPACINGS: { id: string; name: string; value: number }[] = [
  { id: "tight", name: "Tight", value: 0.7 },
  { id: "normal", name: "Normal", value: 1 },
  { id: "loose", name: "Loose", value: 1.5 },
];

/**
 * The settings to store: everything equal to its default is dropped, so a view
 * keeps following the schema (a new relation property draws edges at once).
 */
export function compactGraphConfig(config: ResolvedGraphConfig, schema: DatabaseSchema): GraphViewConfig {
  const base = graphConfigOf({}, schema);
  const out: GraphViewConfig = {};
  const allRelations = base.relations;
  if (config.relations.length !== allRelations.length || config.relations.some((id) => !allRelations.includes(id))) out.relations = [...config.relations];
  if (config.pageLinks !== base.pageLinks) out.pageLinks = config.pageLinks;
  if (config.outside !== base.outside) out.outside = config.outside;
  if (config.colorBy !== base.colorBy) out.colorBy = config.colorBy;
  if (config.sizeBy !== base.sizeBy) out.sizeBy = config.sizeBy;
  if (config.groupBy !== base.groupBy) out.groupBy = config.groupBy;
  if (config.label !== base.label) out.label = config.label;
  if (config.labels !== base.labels) out.labels = config.labels;
  if (config.orphans !== base.orphans) out.orphans = config.orphans;
  if (config.arrows !== base.arrows) out.arrows = config.arrows;
  if (config.spacing !== base.spacing) out.spacing = config.spacing;
  // Kept even at the default: on a page database any height replaces filling the pane.
  if (config.fixedHeight) out.height = config.height;
  return out;
}

/** One-line summary for the "Graph options" row in the view settings. */
export function graphSummary(view: Pick<DatabaseView, "graph">, schema: DatabaseSchema): string {
  const config = graphConfigOf(view, schema);
  const relations = config.relations.map((id) => schema.properties.find((p) => p.id === id)?.name || "Relation");
  if (!relations.length) return config.pageLinks ? "Page links" : "No edges";
  const named = relations.length === 1 ? relations[0] : `${relations.length} relations`;
  return config.pageLinks ? `${named} + links` : named;
}

function nearestSpacing(value: number): string {
  let best = SPACINGS[1];
  for (const option of SPACINGS) if (Math.abs(option.value - value) < Math.abs(best.value - value)) best = option;
  return best.id;
}

export interface GraphSettingsProps {
  db: DatabaseApi;
  view: DatabaseView;
}

export function GraphSettings({ db, view }: GraphSettingsProps) {
  const { schema } = db;
  const config = useMemo(() => graphConfigOf(view, schema), [view, schema]);
  const relations = graphRelationProperties(schema);
  const options = graphOptionProperties(schema);
  const numbers = graphNumberProperties(schema);
  const labels = graphLabelProperties(schema);

  const set = (patch: Partial<ResolvedGraphConfig>) =>
    updateView(db, view.id, (target) => {
      target.graph = compactGraphConfig({ ...graphConfigOf(target, schema), ...patch }, schema);
    });
  const toggleRelation = (id: string, on: boolean) => {
    const next = on ? [...config.relations, id] : config.relations.filter((item) => item !== id);
    // Keep schema order so the stored list is stable.
    set({ relations: relations.map((p) => p.id).filter((item) => next.includes(item)) });
  };
  const noEdges = !config.relations.length && !config.pageLinks;

  return (
    <div className="db-chart-settings db-graph-settings">
      <div className="db-menu-label">Edges</div>
      {relations.map((property) => (
        <Toggle key={property.id} label={property.name || "Relation"} icon={<PropertyIcon property={property} />} on={config.relations.includes(property.id)} onChange={(on) => toggleRelation(property.id, on)} />
      ))}
      <Toggle label="Page links and mentions" on={config.pageLinks} onChange={(on) => set({ pageLinks: on })} />
      {relations.length ? <Toggle label="Pages outside this database" on={config.outside} onChange={(on) => set({ outside: on })} /> : null}
      {!relations.length ? (
        <div className="db-chart-hint">Add a relation property to join rows to each other; links and @-mentions between row pages also count.</div>
      ) : noEdges ? (
        <div className="db-chart-hint">Nothing draws edges, so every row stands alone.</div>
      ) : null}

      <div className="db-menu-sep" />
      <div className="db-menu-label">Nodes</div>
      <Row label="Colour by">
        <PropertySelect label="Colour by" value={config.colorBy} choices={options} none="None" onChange={(id) => set({ colorBy: id ?? "" })} />
      </Row>
      <Row label="Size by">
        <select className="db-select" aria-label="Size by" value={config.sizeBy} onChange={(event) => set({ sizeBy: event.target.value })}>
          <option value="connections">Connections</option>
          <option value="uniform">Same size</option>
          {numbers.length ? (
            <optgroup label="Number">
              {numbers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || "Untitled"}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </Row>
      <Row label="Group by">
        <PropertySelect label="Group by" value={config.groupBy} choices={options} none="None" onChange={(id) => set({ groupBy: id ?? "" })} />
      </Row>
      {config.groupBy ? <div className="db-chart-hint">Each option becomes a hub that its rows gather around.</div> : null}
      <Row label="Label">
        <PropertySelect label="Label" value={config.label} choices={labels} onChange={(id) => set({ label: id ?? TITLE_ID })} />
      </Row>

      <Section title="Display" summary={`${LABELS.find((l) => l.id === config.labels)?.name} labels${config.arrows ? " · arrows" : ""}`}>
        <Row label="Labels" as="div">
          <Segmented label="Labels" value={config.labels} options={LABELS} onChange={(labels) => set({ labels })} />
        </Row>
        <Row label="Spacing" as="div">
          <Segmented
            label="Spacing"
            value={nearestSpacing(config.spacing)}
            options={SPACINGS}
            onChange={(id) => set({ spacing: SPACINGS.find((s) => s.id === id)?.value ?? 1 })}
          />
        </Row>
        <Toggle label="Unconnected rows" on={config.orphans} onChange={(on) => set({ orphans: on })} />
        <Toggle label="Arrows" on={config.arrows} onChange={(on) => set({ arrows: on })} />
        <Row label="Height">
          <NumberField
            label="Height in pixels"
            value={config.height}
            placeholder={String(GRAPH_INLINE_HEIGHT)}
            min={GRAPH_MIN_HEIGHT}
            max={GRAPH_MAX_HEIGHT}
            step={20}
            // Clearing it goes back to the default: the inline height, or filling the pane.
            onCommit={(height) => set(height === undefined ? { height: GRAPH_INLINE_HEIGHT, fixedHeight: false } : { height, fixedHeight: true })}
          />
        </Row>
      </Section>
    </div>
  );
}

function Row({ label, children, as = "label" }: { label: string; children: ReactNode; as?: "label" | "div" }) {
  const Tag = as;
  return (
    <Tag className="db-settings-row">
      <span>{label}</span>
      {children}
    </Tag>
  );
}

function Toggle({ label, icon, on, onChange }: { label: string; icon?: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="db-settings-row db-chart-toggle" onClick={() => onChange(!on)}>
      <span className="db-graph-toggle-label">
        {icon}
        <span>{label}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={`db-switch ${on ? "is-on" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          onChange(!on);
        }}
      >
        <span />
      </button>
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (next: T) => void }) {
  return (
    <div className="db-segmented db-chart-segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={value === o.id ? "is-on" : ""} onClick={() => value !== o.id && onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

function PropertySelect({ value, choices, onChange, none, label }: { value: string; choices: Property[]; onChange: (id: string | undefined) => void; none?: string; label: string }) {
  const known = choices.some((p) => p.id === value);
  return (
    <select className="db-select" value={known ? value : ""} aria-label={label} onChange={(event) => onChange(event.target.value || undefined)}>
      {none !== undefined ? <option value="">{none}</option> : !known ? <option value="" disabled>Choose…</option> : null}
      {choices.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name || "Untitled"}
        </option>
      ))}
    </select>
  );
}

/** A collapsed group of display settings, closed by default. */
function Section({ title, summary, children }: { title: string; summary?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`db-chart-section ${open ? "is-open" : ""}`}>
      <button type="button" className="db-chart-section-head" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <ChevronRight size={13} className="db-chart-section-chevron" aria-hidden />
        <span>{title}</span>
        {!open && summary ? <em>{summary}</em> : null}
      </button>
      {open ? <div className="db-chart-section-body">{children}</div> : null}
    </div>
  );
}

/** A number input that commits on blur/Enter; empty restores the default. */
function NumberField({ value, onCommit, placeholder, min, max, step, label }: { value: number; onCommit: (value: number | undefined) => void; placeholder?: string; min: number; max: number; step?: number; label: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const text = draft.trim();
    if (!text) return onCommit(undefined);
    const next = Math.round(Number(text));
    if (!Number.isFinite(next)) return setDraft(String(value));
    const clamped = Math.min(max, Math.max(min, next));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <input
      className="db-input db-chart-number"
      type="number"
      inputMode="numeric"
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        if (event.key === "Escape") setDraft(String(value));
      }}
    />
  );
}
