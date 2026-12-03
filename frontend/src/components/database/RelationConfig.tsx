/**
 * Property-menu sections for relations, rollups and buttons, and the button
 * action editor.
 */
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  FilePlus2,
  FileText,
  ListFilter,
  MousePointerClick,
  PencilLine,
  Plus,
  SearchCode,
  Sigma,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppStore } from "../../store";
import {
  OPTION_COLORS,
  TITLE_ID,
  asValueProperty,
  defaultFilter,
  filterOpsFor,
  opNeedsValue,
  propertyById,
  relationIds,
  uid,
  uniquePropertyName,
  type ButtonAction,
  type ButtonActionKind,
  type ButtonConfig,
  type ButtonSetMode,
  type DatabaseSchema,
  type FilterOp,
  type FilterRule,
  type Property,
  type RollupFunction,
} from "../../lib/database";
import { BUTTON_ACTIONS, actionProblem, setModesFor, settableProperties } from "../../lib/databaseButtons";
import { rollupFunctionInfo, rollupFunctionsFor, rollupSource, type RollupFunctionInfo } from "../../lib/databaseRelations";
import { PageIcon } from "../PageIcon";

import { RuleValue, filterSummary } from "./FilterSort";
import { COLOR_NAMES } from "./OptionPicker";
import { PropertyIcon } from "./parts";
import { Popover } from "./Popover";
import { allDatabases, databaseRows, databaseTitle, relationContext, storedSchemaOf, updateStoredSchema } from "./relationData";
import { partnerOf, partnerRemoval, setRelationLimit, setRelationTarget, setTwoWay } from "./relationOps";
import type { DatabaseApi } from "./useDatabase";
import { pageFromState } from "../../lib/pageSelectors";

const IconPickerDialog = lazy(() => import("../IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

function liveProperty(db: DatabaseApi, property: Property): Property {
  return db.schema.properties.find((p) => p.id === property.id) ?? property;
}

function editProperty(db: DatabaseApi, propertyId: string, change: (property: Property) => void) {
  db.updateSchema((schema) => {
    const target = schema.properties.find((p) => p.id === propertyId);
    if (target) change(target);
  });
}

function MenuRow({ icon, label, value, onOpen, disabled, rowRef }: { icon: ReactNode; label: string; value: ReactNode; onOpen: (anchor: HTMLElement) => void; disabled?: boolean; rowRef?: (node: HTMLButtonElement | null) => void }) {
  return (
    <button type="button" ref={rowRef} className="db-menu-item" disabled={disabled} onClick={(event) => onOpen(event.currentTarget)}>
      {icon} {label}
      <span className="db-menu-value">{value}</span>
      <ChevronRight size={14} className="db-menu-trail" />
    </button>
  );
}

/** A database list with search; "This database" first. */
function DatabasePicker({ currentId, selfId, onPick }: { currentId?: string; selfId?: string; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const pages = useAppStore((state) => state.pages);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = allDatabases().filter((page) => !q || (page.title || "Untitled").toLowerCase().includes(q));
    return [...all.filter((page) => page.id === selfId), ...all.filter((page) => page.id !== selfId)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, query, selfId]);
  return (
    <div className="db-menu">
      <div className="db-menu-pad">
        <input className="db-input" autoFocus placeholder="Search databases…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search databases" />
      </div>
      <div className="db-menu-scroll">
        {list.map((page) => (
          <button key={page.id} type="button" className="db-menu-item" onClick={() => onPick(page.id)}>
            <PageIcon value={page.icon} size={14} fallback={<Database size={14} aria-hidden />} />
            <span className="db-menu-ellipsis">{page.title.trim() || "Untitled"}</span>
            {page.id === selfId ? <span className="db-menu-value">This database</span> : null}
            {page.id === currentId ? <Check size={14} className="db-menu-check" /> : null}
          </button>
        ))}
        {!list.length ? <p className="db-menu-empty">No databases found.</p> : null}
      </div>
    </div>
  );
}

function TargetName({ id }: { id?: string }) {
  const page = useAppStore((state) => (id ? pageFromState(state, id) : undefined));
  if (!id) return <>Choose…</>;
  if (!page) return <>Missing</>;
  return (
    <span className="db-menu-inline">
      <PageIcon value={page.icon} size={12} />
      {page.title.trim() || "Untitled"}
    </span>
  );
}

/** Relation settings: the related database, two-way sync and the one-page limit. */
export function RelationSection({ db, property }: { db: DatabaseApi; property: Property }) {
  const live = liveProperty(db, property);
  const config = live.relation;
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const isDatabase = db.meta?.kind === "database";
  // A new relation asks for its database right away.
  useEffect(() => {
    if (!config?.databaseId && rowRef.current) setPicker(rowRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const targetId = config?.databaseId;
  // Re-read when the related database's schema changes (the partner lives there).
  const targetData = useAppStore((state) => (targetId ? pageFromState(state, targetId)?.data : undefined));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const partner = useMemo(() => (config?.syncedPropertyId ? partnerOf(live) : undefined), [config?.syncedPropertyId, targetData, live]);
  const [confirmOff, setConfirmOff] = useState<ReturnType<typeof partnerRemoval>>(undefined);
  const targetName = targetId ? databaseTitle(targetId) : "";
  const where = targetId === db.meta?.id ? "this database" : targetName;
  const toggleTwoWay = (on: boolean) => {
    if (on) return setTwoWay(db, live.id, true);
    const removal = partnerRemoval(db, live.id);
    // Removing a partner that holds links (or feeds rollups) asks first.
    if (removal && (removal.links || removal.rollups)) setConfirmOff(removal);
    else setTwoWay(db, live.id, false);
  };
  const renamePartner = (name: string) => {
    const clean = name.trim();
    if (!partner || !clean || !targetId) return;
    const rename = (schema: DatabaseSchema) => {
      const target = schema.properties.find((p) => p.id === partner.property.id);
      if (target) target.name = uniquePropertyName({ ...schema, properties: schema.properties.filter((p) => p.id !== target.id) }, clean);
    };
    if (targetId === db.meta?.id) db.updateSchema(rename);
    else updateStoredSchema(targetId, rename);
  };
  return (
    <>
      <div className="db-menu-sep" />
      <MenuRow
        rowRef={(node) => {
          rowRef.current = node;
        }}
        icon={<ArrowUpRight size={14} />}
        label="Related to"
        value={<TargetName id={targetId} />}
        onOpen={setPicker}
      />
      {targetId && isDatabase ? (
        <label className="db-menu-item db-toggle-row" title="Show the links on the other database too, kept in sync both ways">
          <span>Show on {where}</span>
          <input type="checkbox" className="db-switch" checked={!!partner} onChange={(event) => toggleTwoWay(event.target.checked)} />
        </label>
      ) : null}
      {confirmOff ? (
        <div className="db-menu-confirm" role="alertdialog" aria-label="Stop showing on the other database">
          <p>
            Remove “{confirmOff.name}” from {confirmOff.database}?
            {confirmOff.links ? ` Its ${confirmOff.links} link${confirmOff.links === 1 ? "" : "s"} there go too` : ""}
            {confirmOff.rollups ? `${confirmOff.links ? ", and" : ""} ${confirmOff.rollups} rollup${confirmOff.rollups === 1 ? "" : "s"} there stop working` : ""}. Links here stay.
          </p>
          <div className="db-confirm-actions">
            <button type="button" className="secondary-button" onClick={() => setConfirmOff(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary-button primary-danger"
              autoFocus
              onClick={() => {
                setConfirmOff(undefined);
                setTwoWay(db, live.id, false);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ) : null}
      {partner && !confirmOff ? (
        <div className="db-menu-pad db-partner-row">
          <span className="db-partner-label">Named on {where}</span>
          <DraftInput value={partner.property.name} label={`Property name on ${where}`} onCommit={renamePartner} />
        </div>
      ) : null}
      {targetId ? (
        <label className="db-menu-item db-toggle-row">
          <span>Limit to one page</span>
          <input type="checkbox" className="db-switch" checked={config?.limit === "one"} onChange={(event) => setRelationLimit(db, live.id, event.target.checked)} />
        </label>
      ) : null}
      {picker ? (
        <Popover anchor={picker} onClose={() => setPicker(null)} placement="right-start" width={250} label="Related database">
          <DatabasePicker
            currentId={targetId}
            selfId={isDatabase ? db.meta?.id : undefined}
            onPick={(id) => {
              setPicker(null);
              setRelationTarget(db, live.id, id);
            }}
          />
        </Popover>
      ) : null}
    </>
  );
}

/** The related database's schema with formula and rollup result types (for picking a rollup property). */
function useRelatedSchema(databaseId: string | undefined): DatabaseSchema | undefined {
  const page = useAppStore((state) => (databaseId ? pageFromState(state, databaseId) : undefined));
  return useMemo(() => {
    if (!databaseId || !page) return undefined;
    return relationContext([]).database(databaseId)?.schema;
  }, [databaseId, page]);
}

const GROUP_NAMES: Record<RollupFunctionInfo["group"], string> = {
  show: "Show",
  count: "Count",
  percent: "Percent",
  number: "Numbers",
  date: "Dates",
  checkbox: "Checkboxes",
};

/** Rollup settings: which relation, which property of the related pages, and how to calculate. */
export function RollupSection({ db, property }: { db: DatabaseApi; property: Property }) {
  const live = liveProperty(db, property);
  const config = live.rollup ?? { relationId: "", propertyId: "", function: "countAll" as RollupFunction };
  const [sub, setSub] = useState<{ kind: "relation" | "property" | "function" | "where"; anchor: HTMLElement } | null>(null);
  const relations = db.schema.properties.filter((p) => p.type === "relation");
  const relation = relations.find((p) => p.id === config.relationId);
  const relatedSchema = useRelatedSchema(relation?.relation?.databaseId);
  const targets = relatedSchema ? [{ id: TITLE_ID, name: relatedSchema.titleName || "Name", type: "text" } as Property, ...relatedSchema.properties.filter((p) => p.type !== "button")] : [];
  const target = config.propertyId === TITLE_ID ? targets[0] : relatedSchema ? propertyById(relatedSchema, config.propertyId) : undefined;
  const functions = rollupFunctionsFor(target);
  const problem = useMemo(() => {
    const source = rollupSource(db.schema, live, relationContext([]));
    return "problem" in source ? source.problem : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.schema, live, relatedSchema]);

  const setConfig = (change: Partial<typeof config>) =>
    editProperty(db, live.id, (p) => {
      p.rollup = { ...config, ...change };
      // Formats and "show as" belong to number results.
      const fn = p.rollup.function;
      if (rollupFunctionInfo(fn)?.group === "show" || rollupFunctionInfo(fn)?.group === "date") {
        delete p.format;
        delete p.display;
      }
    });

  return (
    <>
      <div className="db-menu-sep" />
      <MenuRow icon={<ArrowUpRight size={14} />} label="Relation" value={relation ? relation.name : relations.length ? "Choose…" : "None yet"} onOpen={(anchor) => setSub({ kind: "relation", anchor })} />
      <MenuRow
        icon={<SearchCode size={14} />}
        label="Property"
        value={target ? target.name : "Choose…"}
        disabled={!relatedSchema}
        onOpen={(anchor) => setSub({ kind: "property", anchor })}
      />
      <MenuRow icon={<Sigma size={14} />} label="Calculate" value={rollupFunctionInfo(config.function)?.name ?? "Choose…"} onOpen={(anchor) => setSub({ kind: "function", anchor })} />
      <MenuRow
        icon={<ListFilter size={14} />}
        label="Only pages where"
        value={config.where?.length ? `${config.where.length} rule${config.where.length === 1 ? "" : "s"}` : "All pages"}
        disabled={!relatedSchema}
        onOpen={(anchor) => setSub({ kind: "where", anchor })}
      />
      {problem ? <p className="db-menu-hint is-warning">{problem === "Choose a relation" && !relations.length ? "Add a relation property first: a rollup reads the pages it links to." : problem}</p> : null}
      {sub?.kind === "relation" ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={230} label="Rollup relation">
          <div className="db-menu">
            {relations.map((item) => (
              <button
                key={item.id}
                type="button"
                className="db-menu-item"
                onClick={() => {
                  setSub(null);
                  if (item.id !== config.relationId) setConfig({ relationId: item.id, propertyId: TITLE_ID, function: config.function === "showOriginal" ? "showOriginal" : "countAll", where: undefined });
                }}
              >
                <PropertyIcon property={item} />
                <span className="db-menu-ellipsis">{item.name}</span>
                <span className="db-menu-value">{item.relation?.databaseId ? databaseTitle(item.relation.databaseId) : ""}</span>
                {item.id === config.relationId ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ))}
            {!relations.length ? <p className="db-menu-empty">This database has no relations yet.</p> : null}
          </div>
        </Popover>
      ) : null}
      {sub?.kind === "where" && relatedSchema ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={360} className="is-panel" label="Only pages where">
          <RollupWhere schema={relatedSchema} targets={targets} rules={config.where ?? []} onChange={(where) => setConfig({ where: where.length ? where : undefined })} />
        </Popover>
      ) : null}
      {sub?.kind === "property" ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={230} label="Rollup property">
          <div className="db-menu db-menu-scroll">
            {targets.map((item) => (
              <button
                key={item.id}
                type="button"
                className="db-menu-item"
                onClick={() => {
                  setSub(null);
                  const allowed = rollupFunctionsFor(item).some((info) => info.fn === config.function);
                  setConfig({ propertyId: item.id, function: allowed ? config.function : "showOriginal" });
                }}
              >
                <PropertyIcon property={item} />
                <span className="db-menu-ellipsis">{item.name}</span>
                {item.id === config.propertyId ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
      {sub?.kind === "function" ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={220} label="Rollup calculation">
          <div className="db-menu db-menu-scroll">
            {(Object.keys(GROUP_NAMES) as RollupFunctionInfo["group"][]).map((group) => {
              const items = functions.filter((info) => info.group === group);
              if (!items.length) return null;
              return (
                <div key={group}>
                  <div className="db-menu-label">{GROUP_NAMES[group]}</div>
                  {items.map((info) => (
                    <button
                      key={info.fn}
                      type="button"
                      className="db-menu-item"
                      onClick={() => {
                        setSub(null);
                        setConfig({ function: info.fn });
                      }}
                    >
                      {info.name}
                      {info.fn === config.function ? <Check size={14} className="db-menu-check" /> : null}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </Popover>
      ) : null}
    </>
  );
}

/** The "only pages where" rules of a rollup: every rule must match for a related page to count. */
function RollupWhere({ schema, targets, rules, onChange }: { schema: DatabaseSchema; targets: Property[]; rules: FilterRule[]; onChange: (rules: FilterRule[]) => void }) {
  const [valueFor, setValueFor] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const edit = (id: string, patch: Partial<FilterRule>) => onChange(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  const editing = valueFor ? rules.find((rule) => rule.id === valueFor.id) : undefined;
  const editingProperty = editing ? propertyById(schema, editing.propertyId) : undefined;
  return (
    <div className="db-rollup-where">
      <p className="db-menu-hint">Roll up only the related pages that match{rules.length > 1 ? " all of these" : ""}.</p>
      {rules.map((rule, index) => {
        const property = propertyById(schema, rule.propertyId);
        const ops = property ? filterOpsFor(property) : [];
        const type = property ? asValueProperty(property).type : "text";
        const inline = !["select", "status", "multiSelect", "relation", "checkbox", "date", "createdTime", "lastEdited"].includes(type);
        return (
          <div key={rule.id} className="db-where-row">
            <span className="db-where-join">{index === 0 ? "Where" : "and"}</span>
            <select
              className="db-select"
              aria-label="Property"
              value={rule.propertyId}
              onChange={(event) => {
                const next = targets.find((p) => p.id === event.target.value);
                if (next) edit(rule.id, { ...defaultFilter(next), id: rule.id });
              }}
            >
              {!property ? <option value={rule.propertyId}>Deleted property</option> : null}
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || "Untitled"}
                </option>
              ))}
            </select>
            <select className="db-select" aria-label="Condition" value={rule.op} onChange={(event) => edit(rule.id, { op: event.target.value as FilterOp, ...((event.target.value === "within") !== (rule.op === "within") ? { value: undefined } : {}) })}>
              {ops.map((item) => (
                <option key={item.op} value={item.op}>
                  {item.name}
                </option>
              ))}
            </select>
            <div className="db-where-value">
              {!property || !opNeedsValue(rule.op) ? null : inline ? (
                <DraftInput type={type === "number" ? "number" : "text"} value={rule.value === undefined || rule.value === null ? "" : String(rule.value)} placeholder="Value" label="Value" onCommit={(value) => edit(rule.id, { value: type === "number" ? (value.trim() === "" ? undefined : Number(value)) : value || undefined })} />
              ) : (
                <button type="button" className="db-select db-adv-value-button" onClick={(event) => setValueFor({ id: rule.id, anchor: event.currentTarget })}>
                  <span>{filterSummary(schema, rule).detail || "Value"}</span>
                  <ChevronDown size={12} />
                </button>
              )}
            </div>
            <button type="button" className="icon-button tiny" aria-label="Remove rule" onClick={() => onChange(rules.filter((item) => item.id !== rule.id))}>
              <X size={13} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="db-ghost db-button-add"
        onClick={() => {
          // Checkboxes and statuses are the usual reason to filter a rollup: start with one if there is one.
          const first = targets.find((p) => p.type === "checkbox") ?? targets.find((p) => p.type === "status") ?? targets[0];
          if (first) onChange([...rules, defaultFilter(first)]);
        }}
      >
        <Plus size={14} /> Add a rule
      </button>
      {valueFor && editing && editingProperty ? (
        <Popover anchor={valueFor.anchor} onClose={() => setValueFor(null)} width={260} label="Rule value">
          <div className="db-menu">
            <RuleValue property={editingProperty} rule={editing} onChange={(value) => edit(editing.id, { value })} />
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

/** Button settings: a row that opens the button editor (straight away for a new button). */
export function ButtonSection({ db, property }: { db: DatabaseApi; property: Property }) {
  const live = liveProperty(db, property);
  const [editor, setEditor] = useState<HTMLElement | null>(null);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!live.button?.actions.length && !live.button?.label && rowRef.current) setEditor(rowRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const count = live.button?.actions.length ?? 0;
  return (
    <>
      <div className="db-menu-sep" />
      <MenuRow
        rowRef={(node) => {
          rowRef.current = node;
        }}
        icon={<MousePointerClick size={14} />}
        label="Edit button"
        value={count ? `${count} action${count === 1 ? "" : "s"}` : "No actions"}
        onOpen={setEditor}
      />
      {editor ? <ButtonEditor db={db} property={live} anchor={editor} onClose={() => setEditor(null)} /> : null}
    </>
  );
}

/** A text field that saves on blur / Enter (so typing doesn't rewrite the schema per key). */
function DraftInput({ value, onCommit, placeholder, label, type = "text", className = "" }: { value: string; onCommit: (value: string) => void; placeholder?: string; label: string; type?: string; className?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      className={`db-input ${className}`}
      type={type}
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

const ACTION_ICONS: Record<ButtonActionKind, ReactNode> = {
  set: <PencilLine size={14} />,
  addPage: <FilePlus2 size={14} />,
  openPage: <FileText size={14} />,
  openUrl: <ExternalLink size={14} />,
  notify: <Bell size={14} />,
  delete: <Trash2 size={14} />,
};

/** Edits a button: label, look, confirmation and its list of actions. */
export function ButtonEditor({ db, property, anchor, onClose }: { db: DatabaseApi; property: Property; anchor: HTMLElement; onClose: () => void }) {
  const live = liveProperty(db, property);
  const config: ButtonConfig = live.button ?? { actions: [] };
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const update = (change: (config: ButtonConfig) => void) =>
    editProperty(db, live.id, (p) => {
      const next = structuredClone(p.button ?? { actions: [] });
      change(next);
      p.button = next;
    });
  const updateAction = (id: string, change: (action: ButtonAction) => void) =>
    update((next) => {
      const action = next.actions.find((item) => item.id === id);
      if (action) change(action);
    });
  const label = config.label?.trim() || live.name;
  const isDatabase = db.meta?.kind === "database";
  const [pickIcon, setPickIcon] = useState(false);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");

  return (
    <>
    <Popover anchor={anchor} onClose={onClose} placement="right-start" width={340} className="is-panel db-button-editor" label="Edit button">
      <div className="db-button-editor-body">
        <div className="db-button-preview">
          <span className={`db-button-cell tone-${config.color ?? "default"}`} aria-hidden>
            {config.icon ? <PageIcon value={config.icon} size={13} className="db-button-glyph" /> : null}
            <span className="db-button-label">{label}</span>
          </span>
        </div>
        <div className="db-field-row">
          <button
            type="button"
            className={`db-select db-button-icon-pick ${config.icon ? "has-icon" : ""}`}
            title={config.icon ? "Change icon" : "Add an icon"}
            aria-label={config.icon ? "Change button icon" : "Add button icon"}
            onClick={() => setPickIcon(true)}
          >
            {config.icon ? <PageIcon value={config.icon} size={15} /> : <SmilePlus size={15} />}
          </button>
          <DraftInput value={config.label ?? ""} placeholder={live.name} label="Button label" onCommit={(value) => update((next) => (value.trim() ? (next.label = value.trim()) : delete next.label))} />
        </div>
        <div className="db-swatches" role="radiogroup" aria-label="Button color">
          {OPTION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={(config.color ?? "default") === color}
              title={COLOR_NAMES[color]}
              aria-label={COLOR_NAMES[color]}
              className={`db-swatch-button ${(config.color ?? "default") === color ? "is-on" : ""}`}
              onClick={() => update((next) => (color === "default" ? delete next.color : (next.color = color)))}
            >
              <span className={`db-swatch tone-${color}`} />
            </button>
          ))}
        </div>
        <label className="db-menu-item db-toggle-row">
          <span>Ask before running</span>
          <input type="checkbox" className="db-switch" checked={!!config.confirm || config.actions.some((a) => a.kind === "delete")} disabled={config.actions.some((a) => a.kind === "delete")} onChange={(event) => update((next) => (event.target.checked ? (next.confirm = true) : delete next.confirm))} />
        </label>

        <div className="db-menu-label db-button-actions-label">
          <span>When clicked</span>
          <span className="db-menu-value">{config.actions.length ? `${config.actions.length} step${config.actions.length === 1 ? "" : "s"}` : ""}</span>
        </div>
        <div className="db-button-actions">
          {config.actions.map((action, index) => (
            <ActionCard
              key={action.id}
              db={db}
              action={action}
              index={index}
              total={config.actions.length}
              onChange={(change) => updateAction(action.id, change)}
              onMove={(delta) =>
                update((next) => {
                  const from = next.actions.findIndex((item) => item.id === action.id);
                  const to = from + delta;
                  if (from < 0 || to < 0 || to >= next.actions.length) return;
                  const [moved] = next.actions.splice(from, 1);
                  next.actions.splice(to, 0, moved);
                })
              }
              onRemove={() => update((next) => void (next.actions = next.actions.filter((item) => item.id !== action.id)))}
            />
          ))}
          {!config.actions.length ? <p className="db-menu-empty">Add steps to run when the button is clicked: edit this row, add a page, open a link…</p> : null}
        </div>
        <button type="button" className="db-ghost db-button-add" onClick={(event) => setAdding(event.currentTarget)}>
          <Plus size={14} /> Add a step
        </button>
        <p className="db-menu-hint">Text can use {"{Property}"} to fill in this row's values, like {"{Name}"} or {"{today}"}. Edits run first, deleting runs last.</p>
      </div>
      {adding ? (
        <Popover anchor={adding} onClose={() => setAdding(null)} placement="bottom-start" width={260} label="Add a step">
          <div className="db-menu">
            {BUTTON_ACTIONS.filter((item) => isDatabase || (item.kind !== "delete" && item.kind !== "openPage")).map((item) => (
              <button
                key={item.kind}
                type="button"
                className="db-menu-item db-menu-item-2line"
                onClick={() => {
                  setAdding(null);
                  update((next) => {
                    const action: ButtonAction = { id: uid("act"), kind: item.kind };
                    if (item.kind === "set") {
                      const first = settableProperties(db.schema).find((p) => p.id !== TITLE_ID) ?? settableProperties(db.schema)[0];
                      action.propertyId = first.id;
                      action.mode = setModesFor(first)[0]?.mode;
                    }
                    next.actions.push(action);
                  });
                }}
              >
                {ACTION_ICONS[item.kind]}
                <span className="db-menu-2line">
                  <span>{item.name}</span>
                  <small>{item.hint}</small>
                </span>
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
    </Popover>
    {pickIcon ? (
      <Suspense fallback={null}>
        <IconPickerDialog
          open
          workspaceId={workspaceId}
          pageId={db.meta?.id ?? ""}
          current={config.icon ?? ""}
          subtitle="Shown on the button, before its label."
          onClose={() => setPickIcon(false)}
          onPick={(value) => {
            setPickIcon(false);
            update((next) => (value ? (next.icon = value) : delete next.icon));
          }}
        />
      </Suspense>
    ) : null}
    </>
  );
}

function ActionCard({
  db,
  action,
  index,
  total,
  onChange,
  onMove,
  onRemove,
}: {
  db: DatabaseApi;
  action: ButtonAction;
  index: number;
  total: number;
  onChange: (change: (action: ButtonAction) => void) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const info = BUTTON_ACTIONS.find((item) => item.kind === action.kind);
  const problem = actionProblem(action, db.schema, (id) => !!storedSchemaOf(id));
  return (
    <div className={`db-action-card ${action.kind === "delete" ? "is-danger" : ""}`}>
      <div className="db-action-head">
        <span className="db-action-icon">{ACTION_ICONS[action.kind]}</span>
        <span className="db-action-name">{info?.name ?? action.kind}</span>
        <button type="button" className="icon-button tiny" disabled={index === 0} title="Move up" aria-label="Move step up" onClick={() => onMove(-1)}>
          <ArrowUp size={13} />
        </button>
        <button type="button" className="icon-button tiny" disabled={index === total - 1} title="Move down" aria-label="Move step down" onClick={() => onMove(1)}>
          <ArrowDown size={13} />
        </button>
        <button type="button" className="icon-button tiny" title="Remove step" aria-label="Remove step" onClick={onRemove}>
          <X size={13} />
        </button>
      </div>
      <ActionBody db={db} action={action} onChange={onChange} />
      {problem ? <p className="db-menu-hint is-warning">{problem}</p> : null}
    </div>
  );
}

function ActionBody({ db, action, onChange }: { db: DatabaseApi; action: ButtonAction; onChange: (change: (action: ButtonAction) => void) => void }) {
  switch (action.kind) {
    case "set":
      return <SetActionBody db={db} action={action} onChange={onChange} />;
    case "addPage":
      return <AddPageBody db={db} action={action} onChange={onChange} />;
    case "openUrl":
      return <DraftInput value={action.text ?? ""} placeholder="https://… or {URL property}" label="Link to open" onCommit={(value) => onChange((a) => void (a.text = value))} />;
    case "notify":
      return <DraftInput value={action.text ?? ""} placeholder="Done! {Name} is updated" label="Message" onCommit={(value) => onChange((a) => void (a.text = value))} />;
    case "delete":
      return <p className="db-action-note">Moves this row to the trash (you can restore it from there). Always asks first.</p>;
    case "openPage":
      return <p className="db-action-note">Opens this row as a page.</p>;
    default:
      return null;
  }
}

function SetActionBody({ db, action, onChange }: { db: DatabaseApi; action: ButtonAction; onChange: (change: (action: ButtonAction) => void) => void }) {
  const choices = settableProperties(db.schema);
  const property = choices.find((p) => p.id === action.propertyId);
  const modes = setModesFor(property);
  const mode = action.mode ?? modes[0]?.mode;
  return (
    <div className="db-action-fields">
      <div className="db-field-row">
        <select
          className="db-select"
          aria-label="Property to change"
          value={action.propertyId ?? ""}
          onChange={(event) =>
            onChange((a) => {
              const next = choices.find((p) => p.id === event.target.value);
              a.propertyId = event.target.value;
              a.mode = setModesFor(next)[0]?.mode;
              delete a.value;
            })
          }
        >
          {!property ? <option value="">Choose a property</option> : null}
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === TITLE_ID ? db.schema.titleName || "Name" : p.name}
            </option>
          ))}
        </select>
        {modes.length > 1 ? (
          <select className="db-select db-select-narrow" aria-label="How to change it" value={mode} onChange={(event) => onChange((a) => {
            a.mode = event.target.value as ButtonSetMode;
            delete a.value;
          })}>
            {modes.map((m) => (
              <option key={m.mode} value={m.mode}>
                {m.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {property ? <SetValueField property={property} mode={mode} action={action} onChange={onChange} /> : null}
    </div>
  );
}

function SetValueField({ property, mode, action, onChange }: { property: Property; mode: ButtonSetMode | undefined; action: ButtonAction; onChange: (change: (action: ButtonAction) => void) => void }) {
  const setValue = (value: unknown) => onChange((a) => (value === undefined || value === "" ? delete a.value : (a.value = value)));
  if (mode === "clear" || mode === "toggle") return null;
  if (mode === "increment" || mode === "today") {
    return (
      <label className="db-field-inline">
        <span>{mode === "today" ? "Days from today" : "By"}</span>
        <DraftInput type="number" value={action.value === undefined ? "" : String(action.value)} placeholder={mode === "today" ? "0" : "1"} label={mode === "today" ? "Days from today" : "Amount"} onCommit={(value) => setValue(value.trim() === "" ? undefined : Number(value))} />
      </label>
    );
  }
  if (property.id === TITLE_ID || ["text", "url", "email", "phone"].includes(property.type)) {
    return <DraftInput value={typeof action.value === "string" ? action.value : ""} placeholder={property.id === TITLE_ID ? "{Name} (done)" : "Text, or {Property}"} label="New value" onCommit={(value) => setValue(value)} />;
  }
  switch (property.type) {
    case "number":
      return <DraftInput type="number" value={typeof action.value === "number" ? String(action.value) : ""} placeholder="0" label="New value" onCommit={(value) => setValue(value.trim() === "" ? undefined : Number(value))} />;
    case "checkbox":
      return (
        <div className="db-segmented" role="radiogroup" aria-label="New value">
          {[true, false].map((on) => (
            <button key={String(on)} type="button" role="radio" aria-checked={!!action.value === on} className={!!action.value === on ? "is-on" : ""} onClick={() => setValue(on || undefined)}>
              {on ? "Checked" : "Unchecked"}
            </button>
          ))}
        </div>
      );
    case "date":
      return <input className="db-input" type="date" aria-label="New date" value={typeof action.value === "object" && action.value ? String((action.value as { start?: string }).start ?? "") : ""} onChange={(event) => setValue(event.target.value ? { start: event.target.value } : undefined)} />;
    case "select":
    case "status":
      return (
        <select className="db-select" aria-label="New value" value={typeof action.value === "string" ? action.value : ""} onChange={(event) => setValue(event.target.value || undefined)}>
          <option value="">Empty</option>
          {(property.options ?? []).map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      );
    case "multiSelect": {
      const selected = Array.isArray(action.value) ? (action.value as string[]) : [];
      return (
        <div className="db-chips db-action-chips">
          {(property.options ?? []).map((option) => {
            const on = selected.includes(option.id);
            return (
              <button key={option.id} type="button" aria-pressed={on} className={`db-chip tone-${option.color} db-chip-toggle ${on ? "is-on" : ""}`} onClick={() => setValue(on ? selected.filter((id) => id !== option.id) : [...selected, option.id])}>
                {on ? <Check size={11} aria-hidden /> : null}
                <span className="db-chip-label">{option.name}</span>
              </button>
            );
          })}
          {!property.options?.length ? <span className="db-action-note">This property has no options yet.</span> : null}
        </div>
      );
    }
    case "relation":
      return <RelationValueField property={property} value={action.value} onChange={setValue} />;
    default:
      return null;
  }
}

/** Pages chosen for a relation "set" action. */
function RelationValueField({ property, value, onChange }: { property: Property; value: unknown; onChange: (value: unknown) => void }) {
  const targetId = property.relation?.databaseId;
  const pages = useAppStore((state) => state.pages);
  const rows = useMemo(() => (targetId ? databaseRows(targetId) : []), [targetId, pages]);
  const ids = relationIds(value);
  if (!targetId) return <span className="db-action-note">Choose the relation's database first.</span>;
  return (
    <div className="db-action-fields">
      {ids.length ? (
        <div className="db-chips">
          {ids.map((id) => {
            const row = rows.find((item) => item.id === id);
            return (
              <span key={id} className="db-chip tone-default">
                <span className="db-chip-label">{row?.meta.title.trim() || "Untitled"}</span>
                <button type="button" className="db-chip-remove" aria-label="Remove" onClick={() => onChange(ids.filter((other) => other !== id).length ? ids.filter((other) => other !== id) : undefined)}>
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      <select className="db-select" aria-label="Add a page" value="" onChange={(event) => event.target.value && onChange([...ids, event.target.value])}>
        <option value="">{ids.length ? "Add another page…" : "Choose a page…"}</option>
        {rows
          .filter((row) => !ids.includes(row.id))
          .map((row) => (
            <option key={row.id} value={row.id}>
              {row.meta.title.trim() || "Untitled"}
            </option>
          ))}
      </select>
    </div>
  );
}

function AddPageBody({ db, action, onChange }: { db: DatabaseApi; action: ButtonAction; onChange: (change: (action: ButtonAction) => void) => void }) {
  const thisId = db.meta?.kind === "database" ? db.meta.id : undefined;
  const targetId = action.databaseId || thisId;
  const pages = useAppStore((state) => state.pages);
  const databases = useMemo(() => allDatabases(), [pages]);
  const targetSchema = targetId ? (targetId === thisId ? db.schema : storedSchemaOf(targetId)) : undefined;
  // Relations on the new page that point back here, and relations here that point at the target.
  const backLinks = thisId ? (targetSchema?.properties ?? []).filter((p) => p.type === "relation" && p.relation?.databaseId === thisId) : [];
  const hereLinks = targetId ? db.schema.properties.filter((p) => p.type === "relation" && p.relation?.databaseId === targetId && !p.relation.syncedPropertyId) : [];
  return (
    <div className="db-action-fields">
      <select
        className="db-select"
        aria-label="Database to add to"
        value={action.databaseId ?? ""}
        onChange={(event) =>
          onChange((a) => {
            if (event.target.value) a.databaseId = event.target.value;
            else delete a.databaseId;
            delete a.linkPropertyId;
            delete a.linkHereId;
            delete a.values;
          })
        }
      >
        <option value="">{thisId ? "This database" : "Inside this page"}</option>
        {databases
          .filter((page) => page.id !== thisId)
          .map((page) => (
            <option key={page.id} value={page.id}>
              {page.title.trim() || "Untitled"}
            </option>
          ))}
      </select>
      <DraftInput value={action.text ?? ""} placeholder="Title, e.g. Follow up on {Name}" label="New page title" onCommit={(value) => onChange((a) => (value ? (a.text = value) : delete a.text))} />
      {backLinks.length ? (
        <label className="db-field-inline">
          <span>Link to this row via</span>
          <select className="db-select" value={action.linkPropertyId ?? ""} onChange={(event) => onChange((a) => (event.target.value ? (a.linkPropertyId = event.target.value) : delete a.linkPropertyId))}>
            <option value="">Don't link</option>
            {backLinks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {hereLinks.length ? (
        <label className="db-field-inline">
          <span>Add it to</span>
          <select className="db-select" value={action.linkHereId ?? ""} onChange={(event) => onChange((a) => (event.target.value ? (a.linkHereId = event.target.value) : delete a.linkHereId))}>
            <option value="">Nothing</option>
            {hereLinks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="db-menu-item db-toggle-row db-action-toggle">
        <span>Open it afterwards</span>
        <input type="checkbox" className="db-switch" checked={!!action.open} onChange={(event) => onChange((a) => (event.target.checked ? (a.open = true) : delete a.open))} />
      </label>
    </div>
  );
}

