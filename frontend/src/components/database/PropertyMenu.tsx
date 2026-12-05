import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronRight,
  Copy,
  EyeOff,
  Gauge,
  GripVertical,
  ListChecks,
  ListFilter,
  Plus,
  Puzzle,
  RotateCcw,
  Sigma,
  Smile,
  Trash2,
  WrapText,
} from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { useContributions } from "../../lib/contributions";
import { PageIcon } from "../PageIcon";
import { OptionField } from "../PluginOptions";
import { customConfig } from "./CustomCell";
import {
  CELL_ALIGNS,
  DATE_DISPLAYS,
  DATE_SHOWS,
  dateStyleOf,
  formatDateValue,
  withTime,
  NUMBER_FORMATS,
  TIME_DISPLAYS,
  formatDate,
  formatTime,
  toISODate,
  PROPERTY_TYPES,
  STATUS_GROUPS,
  TITLE_ID,
  cellAlign,
  defaultAlign,
  defaultFilter,
  hasOptions,
  nextOptionColor,
  typeName,
  uid,
  type CellAlign,
  type DatabaseView,
  type DateShow,
  type Property,
  type TimeDisplay,
  type PropertyType,
  type SelectOption,
} from "../../lib/database";
import { FormulaEditor } from "./FormulaEditor";
import { NumberDisplayMenu, displayName } from "./NumberDisplayMenu";
import { OptionEditor } from "./OptionPicker";
import { OptionChip, PropertyIcon } from "./parts";
import { Popover } from "./Popover";
import {
  changePropertyType,
  duplicateProperty,
  removeProperty,
  renameProperty,
  setPropertyHidden,
  updateView,
} from "./ops";
import { ButtonSection, RelationSection, RollupSection } from "./RelationConfig";
import type { DatabaseApi } from "./useDatabase";
import { useAppStore } from "../../store";

const IconPickerDialog = lazy(() => import("../IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

/** Sets (or, with an empty value, clears) a property's icon. */
function setPropertyIcon(db: DatabaseApi, propertyId: string, icon: string) {
  db.updateSchema((schema) => {
    const target = schema.properties.find((p) => p.id === propertyId);
    if (!target) return;
    if (icon) target.icon = icon;
    else delete target.icon;
  });
}

/** The list of property types (built-in, then plugin and layer types), used when adding or changing a property. */
export function TypeList({ current, currentCustom, onPick, title = "Type" }: { current?: PropertyType; currentCustom?: string; onPick: (type: PropertyType, customType?: string) => void; title?: string }) {
  const [query, setQuery] = useState("");
  const { propertyTypes } = useContributions();
  const needle = query.trim().toLowerCase();
  const types = PROPERTY_TYPES.filter((item) => item.name.toLowerCase().includes(needle));
  const custom = propertyTypes.filter((item) => `${item.title} ${item.type} ${item.description ?? ""} ${item.owner.name}`.toLowerCase().includes(needle));
  return (
    <div className="db-menu">
      <div className="db-menu-pad">
        <input
          className="db-input"
          placeholder="Search for a property type…"
          value={query}
          autoFocus
          aria-label="Search property types"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            if (types[0]) onPick(types[0].type);
            else if (custom[0]) onPick("custom", custom[0].type);
          }}
        />
      </div>
      <div className="db-menu-label">{title}</div>
      <div className="db-menu-scroll">
        {types.map((item) => (
          <button key={item.type} type="button" className="db-menu-item" onClick={() => onPick(item.type)}>
            <PropertyIcon type={item.type} />
            {item.name}
            {current === item.type ? <Check size={14} className="db-menu-check" /> : null}
          </button>
        ))}
        {custom.length ? <div className="db-menu-label">From plugins</div> : null}
        {custom.map((item) => (
          <button key={item.key} type="button" className="db-menu-item" title={item.description ? `${item.description} — ${item.owner.name}` : item.owner.name} onClick={() => onPick("custom", item.type)}>
            <span className="db-prop-icon">{item.icon ? <PageIcon value={item.icon} size={14} fallback={<Puzzle size={14} />} /> : <Puzzle size={14} />}</span>
            {item.title}
            <span className="db-menu-value">{item.owner.name}</span>
            {current === "custom" && currentCustom === item.type ? <Check size={14} className="db-menu-check" /> : null}
          </button>
        ))}
        {!types.length && !custom.length ? <div className="db-menu-empty">No matching types</div> : null}
      </div>
    </div>
  );
}

/** A custom property's per-property options (the type's config fields). */
function CustomConfigSection({ db, property }: { db: DatabaseApi; property: Property }) {
  const { propertyTypeMap } = useContributions();
  const def = property.customType ? propertyTypeMap.get(property.customType) : undefined;
  const timers = useRef(new Map<string, number>());
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  useEffect(() => () => { for (const timer of timers.current.values()) window.clearTimeout(timer); }, []);
  if (!def?.config?.length) return null;
  const config = { ...customConfig(def, property), ...draft };
  return (
    <div className="db-custom-config">
      <div className="db-menu-label">{def.title} options</div>
      {def.config.map((field) => (
        <OptionField
          key={field.key}
          id={`db-cfg-${property.id}-${field.key}`}
          field={field}
          value={config[field.key]}
          onChange={(f, value, delay = 0) => {
            setDraft((current) => ({ ...current, [f.key]: value }));
            window.clearTimeout(timers.current.get(f.key));
            timers.current.set(f.key, window.setTimeout(() => {
              db.updateSchema((schema) => {
                const target = schema.properties.find((item) => item.id === property.id);
                if (target) target.config = { ...(target.config ?? {}), [f.key]: value };
              });
            }, delay));
          }}
        />
      ))}
    </div>
  );
}

/** Moves an option one step up or down, or onto another option's place (drag). */
function moveOption(db: DatabaseApi, propertyId: string, optionId: string, to: number | string) {
  db.updateSchema((schema) => {
    const target = schema.properties.find((p) => p.id === propertyId);
    if (!target?.options) return;
    const list = [...target.options];
    const from = list.findIndex((o) => o.id === optionId);
    const index = typeof to === "string" ? list.findIndex((o) => o.id === to) : from + to;
    if (from < 0 || index < 0 || index >= list.length || index === from) return;
    const [moved] = list.splice(from, 1);
    list.splice(index, 0, moved);
    target.options = list;
  });
}

/**
 * The option list of a select / multi-select / status property, as a side menu
 * of the property menu: add, reorder (drag, or Alt+↑/↓), and open one to
 * rename, recolour, regroup or delete it.
 */
export function OptionsMenu({ db, property, anchor, onClose }: { db: DatabaseApi; property: Property; anchor: HTMLElement; onClose: () => void }) {
  const [editing, setEditing] = useState<{ option: SelectOption; anchor: HTMLElement } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const live = db.schema.properties.find((p) => p.id === property.id) ?? property;
  const options = live.options ?? [];
  const add = (keepOpen = false) => {
    const name = (draft ?? "").trim();
    setDraft(keepOpen ? "" : null);
    if (!name || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
    db.updateSchema((schema) => {
      const target = schema.properties.find((p) => p.id === property.id);
      if (target) target.options = [...(target.options ?? []), { id: uid("opt"), name, color: nextOptionColor(target.options ?? []), ...(property.type === "status" ? { group: "todo" as const } : {}) }];
    });
  };
  const focusRow = (id: string) => requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-option-id="${id}"]`)?.focus());
  return (
    <Popover anchor={anchor} onClose={onClose} placement="right-start" width={240} label={`${live.name || "Property"} options`}>
      <div className="db-menu db-options-menu">
        <div className="db-menu-label db-menu-label-row">
          <span>Options <span className="db-options-count">{options.length}</span></span>
          {!db.locked ? (
            <button type="button" className="icon-button tiny" aria-label="Add an option" title="Add an option" onClick={() => setDraft("")}>
              <Plus size={13} />
            </button>
          ) : null}
        </div>
        {draft !== null ? (
          <div className="db-menu-pad">
            <input
              className="db-input"
              value={draft}
              autoFocus
              placeholder="Option name"
              aria-label="New option name"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => add()}
              onKeyDown={(event) => {
                // Enter adds and stays ready for the next one.
                if (event.key === "Enter") add(true);
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setDraft(null);
                }
              }}
            />
          </div>
        ) : null}
        <div ref={listRef} className="db-menu-scroll db-options-list" role="list" aria-label="Options">
          {options.map((option, index) => (
            <div
              key={option.id}
              role="listitem"
              className={`db-options-row ${dragId === option.id ? "is-dragging" : ""}`}
              draggable={!db.locked}
              onDragStart={(event) => {
                setDragId(option.id);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", option.id);
              }}
              onDragOver={(event) => {
                if (dragId) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragId && dragId !== option.id) moveOption(db, property.id, dragId, option.id);
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
            >
              {!db.locked ? <GripVertical size={13} className="db-option-grip" aria-hidden /> : null}
              <button
                type="button"
                className="db-options-edit"
                data-option-id={option.id}
                aria-label={`Edit ${option.name}${options.length > 1 ? `, ${index + 1} of ${options.length}. Alt+Up or Alt+Down moves it` : ""}`}
                disabled={db.locked}
                onClick={(event) => setEditing({ option, anchor: event.currentTarget })}
                onKeyDown={(event) => {
                  if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                  event.preventDefault();
                  moveOption(db, property.id, option.id, event.key === "ArrowUp" ? -1 : 1);
                  focusRow(option.id);
                }}
              >
                <OptionChip option={option} status={property.type === "status"} />
                {property.type === "status" ? <span className="db-menu-value">{STATUS_GROUPS.find((g) => g.id === (option.group ?? "todo"))?.name}</span> : null}
                <ChevronRight size={14} className="db-menu-trail" />
              </button>
            </div>
          ))}
          {!options.length && draft === null ? <div className="db-menu-empty">No options yet</div> : null}
        </div>
        {!db.locked && draft === null ? (
          <button type="button" className="db-menu-item db-options-add" onClick={() => setDraft("")}>
            <Plus size={14} /> Add an option
          </button>
        ) : null}
      </div>
      {editing ? (
        <OptionEditor
          anchor={editing.anchor}
          property={live}
          option={options.find((o) => o.id === editing.option.id) ?? editing.option}
          updateSchema={db.updateSchema}
          onClose={() => {
            const id = editing.option.id;
            setEditing(null);
            if (options.some((o) => o.id === id)) focusRow(id);
          }}
        />
      ) : null}
    </Popover>
  );
}

interface PropertyMenuProps {
  db: DatabaseApi;
  property: Property;
  anchor: HTMLElement;
  onClose: () => void;
  view?: DatabaseView;
  /** Table columns can insert neighbours. */
  onInsert?: (side: "left" | "right") => void;
  /** Opens the view's filter editor with a new rule for this property. */
  onFilter?: (ruleId: string) => void;
  /** Extra items for where the menu was opened (row pages add their visibility settings). */
  extra?: ReactNode;
}

function optionCount(property: Property): string {
  const n = property.options?.length ?? 0;
  return n ? String(n) : "None";
}

/** Column header / property menu: rename, type, sort, filter, hide, delete. */
export function PropertyMenu({ db, property, anchor, onClose, view, onInsert, onFilter, extra }: PropertyMenuProps) {
  const liveName = db.schema.properties.find((item) => item.id === property.id)?.name ?? property.name;
  // Until it's typed in, the name field follows the live name (a relation renames itself after its database).
  const [typed, setName] = useState<string | null>(null);
  const name = typed ?? liveName;
  const [sub, setSub] = useState<{ kind: "type" | "format" | "display" | "options" | "align" | "dateFormat"; anchor: HTMLElement } | null>(null);
  // A new, empty formula opens straight into the editor.
  const [editFormula, setEditFormula] = useState(() => property.type === "formula" && !property.formula?.trim());
  const isTitle = property.id === TITLE_ID;
  const liveType = db.schema.properties.find((item) => item.id === property.id) ?? property;
  const numberRollup = liveType.type === "rollup" && liveType.resultType === "number";
  const [pickIcon, setPickIcon] = useState(false);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const commitName = () => {
    if (typed !== null && typed.trim() && typed.trim() !== liveName) renameProperty(db, property.id, typed);
  };
  const close = () => {
    commitName();
    onClose();
  };
  const sortBy = (direction: "asc" | "desc") => {
    if (!view) return;
    updateView(db, view.id, (target) => {
      target.sorts = [{ propertyId: property.id, direction }, ...target.sorts.filter((s) => s.propertyId !== property.id)];
    });
    close();
  };
  const currentSort = view?.sorts.find((s) => s.propertyId === property.id)?.direction;

  if (editFormula) {
    const live = db.schema.properties.find((item) => item.id === property.id) ?? property;
    return (
      <FormulaEditor
        db={db}
        property={live}
        onClose={() => {
          commitName();
          onClose();
        }}
      />
    );
  }

  return (
    <Popover anchor={anchor} onClose={close} width={250} label={`${property.name} property`}>
      <div className="db-menu">
        <div className="db-menu-pad db-prop-name">
          {isTitle ? (
            <span className="db-prop-name-icon"><PropertyIcon property={liveType} /></span>
          ) : (
            <button type="button" className="db-prop-name-icon" title={liveType.icon ? "Change icon" : "Choose an icon"} aria-label="Property icon" onClick={() => setPickIcon(true)}>
              <PropertyIcon property={liveType} />
            </button>
          )}
          <input
            className="db-input"
            value={name}
            autoFocus
            aria-label="Property name"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") close();
            }}
          />
        </div>
        {!isTitle ? (
          <button type="button" className="db-menu-item" onClick={(event) => setSub({ kind: "type", anchor: event.currentTarget })}>
            <PropertyIcon property={property} typeOnly /> Type
            <span className="db-menu-value">{typeName(property.type)}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {!isTitle ? (
          <button type="button" className="db-menu-item" onClick={() => setPickIcon(true)}>
            <Smile size={14} /> Icon
            <span className="db-menu-value">{liveType.icon ? <PropertyIcon property={liveType} /> : "Type icon"}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {!isTitle && liveType.icon ? (
          <button type="button" className="db-menu-item" onClick={() => setPropertyIcon(db, property.id, "")}>
            <RotateCcw size={14} /> Reset icon
          </button>
        ) : null}
        {property.type === "formula" ? (
          <button type="button" className="db-menu-item" onClick={() => setEditFormula(true)}>
            <Sigma size={14} /> Edit formula
            <code className="db-menu-value db-formula-snippet">{property.formula?.trim() || "Empty"}</code>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {property.type === "relation" ? <RelationSection db={db} property={property} /> : null}
        {property.type === "rollup" ? <RollupSection db={db} property={property} /> : null}
        {property.type === "button" ? <ButtonSection db={db} property={property} /> : null}
        {property.type === "date" ? (
          <button type="button" className="db-menu-item" onClick={(event) => setSub({ kind: "dateFormat", anchor: event.currentTarget })}>
            <CalendarDays size={14} /> Date format
            <span className="db-menu-value">{formatDateValue(dateSample(), dateStyleOf(liveType))}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {property.type === "number" || numberRollup ? (
          <button type="button" className="db-menu-item" onClick={(event) => setSub({ kind: "format", anchor: event.currentTarget })}>
            <span className="db-menu-glyph">#</span> Number format
            <span className="db-menu-value">{NUMBER_FORMATS.find((f) => f.id === (liveType.format ?? "number"))?.name}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {property.type === "number" || numberRollup || (property.type === "formula" && (property.resultType === "number" || !!property.display)) ? (
          <button type="button" className="db-menu-item" onClick={(event) => setSub({ kind: "display", anchor: event.currentTarget })}>
            <Gauge size={14} /> Show as
            <span className="db-menu-value">{displayName(property)}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {hasOptions(property.type) ? (
          <button
            type="button"
            className={`db-menu-item ${sub?.kind === "options" ? "is-open" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={sub?.kind === "options"}
            onClick={(event) => setSub({ kind: "options", anchor: event.currentTarget })}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                setSub({ kind: "options", anchor: event.currentTarget });
              }
            }}
          >
            <ListChecks size={14} /> Edit options
            <span className="db-menu-value">{optionCount(liveType)}</span>
            <ChevronRight size={14} className="db-menu-trail" />
          </button>
        ) : null}
        {property.type === "custom" ? <CustomConfigSection db={db} property={property} /> : null}
        {view ? (
          <>
            <div className="db-menu-sep" />
            {property.type !== "button" ? (
              <>
                <button type="button" className="db-menu-item" onClick={() => sortBy("asc")}>
                  <ArrowUp size={14} /> Sort ascending {currentSort === "asc" ? <Check size={14} className="db-menu-check" /> : null}
                </button>
                <button type="button" className="db-menu-item" onClick={() => sortBy("desc")}>
                  <ArrowDown size={14} /> Sort descending {currentSort === "desc" ? <Check size={14} className="db-menu-check" /> : null}
                </button>
              </>
            ) : null}
            {onFilter && property.type !== "button" ? (
              <button
                type="button"
                className="db-menu-item"
                onClick={() => {
                  const rule = defaultFilter(property);
                  updateView(db, view.id, (target) => {
                    target.filters = [...target.filters, rule];
                  });
                  close();
                  onFilter(rule.id);
                }}
              >
                <ListFilter size={14} /> Filter
              </button>
            ) : null}
            {!isTitle ? (
              <button
                type="button"
                className="db-menu-item"
                onClick={() => {
                  setPropertyHidden(db, view.id, property.id, true);
                  close();
                }}
              >
                <EyeOff size={14} /> Hide in view
              </button>
            ) : null}
            {view.type === "table" ? (
              <button
                type="button"
                className="db-menu-item"
                onClick={() => updateView(db, view.id, (target) => { target.wrap = !target.wrap; })}
              >
                <WrapText size={14} /> Wrap content {view.wrap ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ) : null}
            {view.type === "table" && property.type !== "button" ? (
              <button
                type="button"
                className={`db-menu-item ${sub?.kind === "align" ? "is-open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={sub?.kind === "align"}
                onClick={(event) => setSub({ kind: "align", anchor: event.currentTarget })}
              >
                <AlignIcon align={cellAlign(view, property)} /> Align
                <span className="db-menu-value">{CELL_ALIGNS.find((a) => a.id === cellAlign(view, property))?.name}</span>
                <ChevronRight size={14} className="db-menu-trail" />
              </button>
            ) : null}
          </>
        ) : null}
        {extra}
        {onInsert && !db.locked ? (
          <>
            <div className="db-menu-sep" />
            <button type="button" className="db-menu-item" onClick={() => { close(); onInsert("left"); }}>
              <ArrowLeftToLine size={14} /> Insert left
            </button>
            <button type="button" className="db-menu-item" onClick={() => { close(); onInsert("right"); }}>
              <ArrowRightToLine size={14} /> Insert right
            </button>
          </>
        ) : null}
        {!isTitle ? (
          <>
            <div className="db-menu-sep" />
            {db.locked ? null : (
              <button type="button" className="db-menu-item" onClick={() => { duplicateProperty(db, property.id, view?.id); close(); }}>
                <Copy size={14} /> Duplicate property
              </button>
            )}
            <button
              type="button"
              className="db-menu-item danger"
              onClick={() => {
                onClose();
                removeProperty(db, property.id);
              }}
            >
              <Trash2 size={14} /> Delete property
            </button>
          </>
        ) : null}
      </div>
      {pickIcon ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspaceId}
            pageId={db.meta?.id ?? ""}
            current={liveType.icon ?? ""}
            subtitle="Shown beside the property's name in place of its type icon. Remove it to show the type icon again."
            onClose={() => setPickIcon(false)}
            onPick={(value) => {
              setPickIcon(false);
              setPropertyIcon(db, property.id, value);
            }}
          />
        </Suspense>
      ) : null}
      {sub?.kind === "options" ? (
        <OptionsMenu
          db={db}
          property={property}
          anchor={sub.anchor}
          onClose={() => {
            const from = sub.anchor;
            setSub(null);
            from.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {sub?.kind === "type" ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={240} label="Property type">
          <TypeList
            current={property.type}
            currentCustom={property.customType}
            onPick={(type, customType) => {
              setSub(null);
              changePropertyType(db, property.id, type, customType);
              if (type === "formula") setEditFormula(true);
            }}
          />
        </Popover>
      ) : null}
      {sub?.kind === "display" ? (
        <NumberDisplayMenu
          property={db.schema.properties.find((item) => item.id === property.id) ?? property}
          anchor={sub.anchor}
          onClose={() => setSub(null)}
          updateSchema={db.updateSchema}
          values={db.rows.map((row) => row.values[property.id])}
        />
      ) : null}
      {sub?.kind === "align" && view ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={180} label="Align">
          <div className="db-menu" role="menu">
            {CELL_ALIGNS.map((align) => (
              <button
                key={align.id}
                type="button"
                role="menuitemradio"
                aria-checked={cellAlign(view, property) === align.id}
                className="db-menu-item"
                onClick={() => {
                  setSub(null);
                  updateView(db, view.id, (target) => {
                    const next = { ...target.align };
                    // The type's default isn't stored, so a later default change still applies.
                    if (align.id === defaultAlign(property)) delete next[property.id];
                    else next[property.id] = align.id;
                    target.align = Object.keys(next).length ? next : undefined;
                  });
                }}
              >
                <AlignIcon align={align.id} /> {align.name}
                {cellAlign(view, property) === align.id ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
      {sub?.kind === "dateFormat" ? <DateFormatMenu db={db} property={liveType} anchor={sub.anchor} onClose={() => setSub(null)} /> : null}
      {sub?.kind === "format" ? (
        <Popover anchor={sub.anchor} onClose={() => setSub(null)} placement="right-start" width={210} label="Number format">
          <div className="db-menu">
            {NUMBER_FORMATS.map((format) => (
              <button
                key={format.id}
                type="button"
                className="db-menu-item"
                onClick={() => {
                  setSub(null);
                  db.updateSchema((schema) => {
                    const target = schema.properties.find((p) => p.id === property.id);
                    if (target) target.format = format.id;
                  });
                }}
              >
                {format.name}
                {(liveType.format ?? "number") === format.id ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
    </Popover>
  );
}

function AlignIcon({ align }: { align: CellAlign }) {
  const Icon = align === "center" ? AlignCenter : align === "right" ? AlignRight : AlignLeft;
  return <Icon size={14} />;
}

/** Today at 2:30 PM, the value the date format menu previews. */
function dateSample(): string {
  return withTime(toISODate(new Date()), "14:30");
}

/** How a date property reads in cells: what shows (with time), the day's format and the time's. Stays open while choosing. */
function DateFormatMenu({ db, property, anchor, onClose }: { db: DatabaseApi; property: Property; anchor: HTMLElement; onClose: () => void }) {
  const style = dateStyleOf(property);
  const show = property.includeTime ? (style.show ?? "both") : "date";
  const sample = dateSample();
  const set = <K extends "dateShow" | "dateDisplay" | "timeDisplay">(key: K, value: NonNullable<Property[K]>, fallback: NonNullable<Property[K]>) =>
    db.updateSchema((schema) => {
      const target = schema.properties.find((p) => p.id === property.id);
      if (!target) return;
      if (value === fallback) delete target[key];
      else target[key] = value;
    });
  const option = (key: string, name: string, preview: string, checked: boolean, onPick: () => void) => (
    <button key={key} type="button" className="db-menu-item" role="menuitemradio" aria-checked={checked} onClick={onPick}>
      <span className="db-menu-text">{name}</span>
      <span className="db-menu-value">{preview}</span>
      {checked ? <Check size={14} className="db-menu-check" /> : <span className="db-menu-check" aria-hidden />}
    </button>
  );
  const segment = (label: string, items: { id: string; name: string; title?: string }[], current: string, onPick: (id: string) => void) => (
    <div className="db-datefmt-seg" role="radiogroup" aria-label={label}>
      {items.map((item) => (
        <button key={item.id} type="button" role="radio" aria-checked={current === item.id} title={item.title} className={current === item.id ? "is-on" : ""} onClick={() => onPick(item.id)}>
          {item.name}
        </button>
      ))}
    </div>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} placement="right-start" width={280} label="Date format">
      <div className="db-menu db-datefmt">
        <div className="db-datefmt-preview" aria-live="polite">
          <span className="db-datefmt-preview-label">Preview</span>
          <span className="db-datefmt-preview-value">{formatDateValue(sample, style) || "—"}</span>
        </div>
        {property.includeTime ? (
          <>
            <div className="db-menu-label">Show</div>
            {segment(
              "Show",
              DATE_SHOWS.map((item) => ({ id: item.id, name: item.short, title: `${item.name}: ${formatDateValue(sample, { ...style, show: item.id })}` })),
              show,
              (id) => set("dateShow", id as DateShow, "both"),
            )}
          </>
        ) : null}
        {show !== "time" ? (
          <>
            {property.includeTime ? <div className="db-menu-sep" /> : null}
            <div className="db-menu-label">Date</div>
            {DATE_DISPLAYS.map((item) =>
              option(item.id, item.name, formatDate(sample, item.id), (style.date ?? "short") === item.id, () => set("dateDisplay", item.id, "short")),
            )}
          </>
        ) : null}
        {property.includeTime && show !== "date" ? (
          <>
            <div className="db-menu-sep" />
            <div className="db-menu-label">Time</div>
            {segment(
              "Time",
              TIME_DISPLAYS.map((item) => ({ id: item.id, name: `${item.name} · ${formatTime("14:30", item.id)}`, title: item.name })),
              style.time ?? "12h",
              (id) => set("timeDisplay", id as TimeDisplay, "12h"),
            )}
          </>
        ) : (
          !property.includeTime ? <p className="db-datefmt-hint">To show times, turn on Include time in a cell's date picker.</p> : null
        )}
      </div>
    </Popover>
  );
}
