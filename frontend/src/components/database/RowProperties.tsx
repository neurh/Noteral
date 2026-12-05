import { Check, ChevronDown, ChevronRight, Eye, EyeOff, GripVertical, Plus, RotateCcw, Smile, Trash2 } from "lucide-react";
import { Suspense, lazy, useRef, useState } from "react";
import { cellValue, dateStart, isEmptyValue, type DatabaseRow, type Property } from "../../lib/database";
import {
  ALL_TAB,
  ALL_TAB_NAME,
  allTab,
  findTab,
  addTab,
  moveInTab,
  removeTab,
  renameTab,
  rowTabs,
  setInTab,
  setTabIcon,
  setVisibility,
  splitByVisibility,
  tabProperties,
  visibilityOf,
  type RowPropertyVisibility,
} from "../../lib/databaseRowPage";
import { CellDisplay, CellEditor, isEditable } from "./CellValue";
import { consumeDragClick, startReorder } from "./dragReorder";
import { PropertyIcon } from "./parts";
import { Popover } from "./Popover";
import { PropertyMenu, TypeList } from "./PropertyMenu";
import { addProperty } from "./ops";
import { useDatabase, type DatabaseApi } from "./useDatabase";
import { useAppStore } from "../../store";
import { PageIcon } from "../PageIcon";

const IconPickerDialog = lazy(() => import("../IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

interface RowPropertiesProps {
  databaseId: string;
  rowId: string;
}

const VISIBILITY: { id: RowPropertyVisibility; name: string }[] = [
  { id: "always", name: "Always show" },
  { id: "empty", name: "Hide when empty" },
  { id: "hidden", name: "Always hide" },
];

// The open tab is a per-reader convenience, remembered per database.
const tabKey = (databaseId: string) => `noteral.db.rowtab.${databaseId}`;
function readTab(databaseId: string): string {
  try {
    return localStorage.getItem(tabKey(databaseId)) || ALL_TAB;
  } catch {
    return ALL_TAB;
  }
}
function saveTab(databaseId: string, tabId: string) {
  try {
    if (tabId === ALL_TAB) localStorage.removeItem(tabKey(databaseId));
    else localStorage.setItem(tabKey(databaseId), tabId);
  } catch {
    /* storage unavailable: the tab just isn't remembered */
  }
}

/** The property panel shown under the title of a page that lives in a database (full page and side peek). */
export function RowProperties({ databaseId, rowId }: RowPropertiesProps) {
  const db = useDatabase(databaseId);
  const [editing, setEditing] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [tabMenu, setTabMenu] = useState<{ id: string; anchor: HTMLElement; fresh?: boolean } | null>(null);
  const [tabId, setTabIdState] = useState(() => readTab(databaseId));
  const [showTucked, setShowTucked] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const row: DatabaseRow | undefined = db.rows.find((item) => item.id === rowId) ?? db.templates.find((item) => item.id === rowId);
  if (!db.meta || !row) return null;

  const schema = db.schema;
  const tabs = rowTabs(schema);
  const activeTab = tabs.some((t) => t.id === tabId) ? tabId : ALL_TAB;
  const setTab = (id: string) => {
    setTabIdState(id);
    saveTab(databaseId, id);
  };
  const structure = !db.locked;
  const properties = tabProperties(schema, activeTab);
  const { shown, tucked } = splitByVisibility(schema, properties, (property) => cellValue(row, property));
  const visible = showTucked ? properties : shown;
  const editingProperty = editing ? schema.properties.find((p) => p.id === editing.id) : undefined;
  const menuProperty = menu ? schema.properties.find((p) => p.id === menu.id) : undefined;
  const inUserTab = activeTab !== ALL_TAB;

  const onDrop = (id: string, targetId: string, after: boolean) => db.updateSchema((s) => moveInTab(s, activeTab, id, targetId, after));

  return (
    <section className="db-rowprops" aria-label="Properties">
      {tabs.length || structure ? (
        <div className="db-rowprops-tabs" role="tablist" aria-label="Property tabs">
          {[allTab(schema), ...tabs].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`db-rowprops-tab ${activeTab === tab.id ? "is-active" : ""} ${tabMenu?.id === tab.id ? "is-open" : ""}`}
              title={structure && activeTab === tab.id ? "Click to edit this tab" : undefined}
              onClick={(event) => {
                if (activeTab === tab.id && structure) setTabMenu({ id: tab.id, anchor: event.currentTarget });
                else setTab(tab.id);
              }}
              onContextMenu={(event) => {
                if (!structure) return;
                event.preventDefault();
                setTab(tab.id);
                setTabMenu({ id: tab.id, anchor: event.currentTarget });
              }}
            >
              {tab.icon ? <PageIcon value={tab.icon} size={13} className="db-rowprops-tab-icon" /> : null}
              <span className="db-rowprops-tab-name">{tab.name}</span>
              {structure && activeTab === tab.id ? <ChevronDown size={12} className="db-rowprops-tab-caret" /> : null}
            </button>
          ))}
          {structure ? (
            <button
              type="button"
              className="icon-button tiny db-rowprops-tab-add"
              aria-label="Add a tab"
              title="Add a tab"
              onClick={(event) => {
                const anchor = event.currentTarget;
                let id = "";
                db.updateSchema((s) => {
                  id = addTab(s, `Tab ${rowTabs(s).length + 1}`);
                });
                if (!id) return;
                setTab(id);
                setTabMenu({ id, anchor, fresh: true });
              }}
            >
              <Plus size={13} />
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="db-rowprops-list" ref={list}>
        {visible.map((property) => (
          <PropertyRow
            key={property.id}
            db={db}
            row={row}
            property={property}
            tucked={tucked.includes(property)}
            editing={editing?.id === property.id}
            menuOpen={menu?.id === property.id}
            canMove={structure && visible.length > 1}
            onGrip={(event) => {
              if (list.current) startReorder(event, { axis: "y", container: list.current, id: property.id, onDrop });
            }}
            onMenu={(anchor) => setMenu({ id: property.id, anchor })}
            onEdit={(anchor) => setEditing({ id: property.id, anchor })}
            onHide={structure ? () => db.updateSchema((s) => setVisibility(s, property.id, "hidden")) : undefined}
          />
        ))}
        {!visible.length ? (
          <p className="db-rowprops-none">{inUserTab ? (properties.length ? "Every property here is hidden." : "No properties in this tab yet.") : "No properties yet."}</p>
        ) : null}
      </div>

      <div className="db-rowprops-foot">
        {structure ? (
          <button type="button" className="db-ghost db-rowprops-add" onClick={(event) => setAdding(event.currentTarget)}>
            <Plus size={14} /> {inUserTab ? "Add to tab" : "Add a property"}
          </button>
        ) : null}
        {tucked.length ? (
          <button type="button" className="db-ghost db-rowprops-tucked" aria-expanded={showTucked} onClick={() => setShowTucked((on) => !on)}>
            {showTucked ? <EyeOff size={14} /> : <Eye size={14} />}
            {showTucked ? "Hide" : "Show"} {tucked.length} hidden {tucked.length === 1 ? "property" : "properties"}
          </button>
        ) : null}
      </div>

      {editing && editingProperty ? <CellEditor property={editingProperty} row={row} db={db} anchor={editing.anchor} onClose={() => setEditing(null)} /> : null}
      {menu && menuProperty ? (
        <PropertyMenu
          db={db}
          property={menuProperty}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          extra={
            structure ? (
              <RowPageItems
                db={db}
                property={menuProperty}
                tabId={inUserTab ? activeTab : ""}
                tabName={tabs.find((t) => t.id === activeTab)?.name ?? ""}
                onDone={() => setMenu(null)}
              />
            ) : null
          }
        />
      ) : null}
      {adding ? (
        <AddPopover
          db={db}
          anchor={adding}
          tabId={inUserTab ? activeTab : ""}
          onClose={() => setAdding(null)}
          onCreated={(property, anchor) => setMenu({ id: property.id, anchor })}
        />
      ) : null}
      {tabMenu && findTab(schema, tabMenu.id) ? (
        <TabMenu
          db={db}
          tabId={tabMenu.id}
          anchor={tabMenu.anchor}
          fresh={!!tabMenu.fresh}
          onClose={() => setTabMenu(null)}
          onRemoved={() => {
            setTabMenu(null);
            setTab(ALL_TAB);
          }}
        />
      ) : null}
    </section>
  );
}

interface PropertyRowProps {
  db: DatabaseApi;
  row: DatabaseRow;
  property: Property;
  /** Hidden by the row page settings, shown because "Show hidden" is on. */
  tucked: boolean;
  editing: boolean;
  menuOpen: boolean;
  canMove: boolean;
  onGrip: (event: React.PointerEvent<HTMLElement>) => void;
  onMenu: (anchor: HTMLElement) => void;
  onEdit: (anchor: HTMLElement) => void;
  onHide?: () => void;
}

/** One label/value line. The value opens the same editor a table cell does. */
function PropertyRow({ db, row, property, tucked, editing, menuOpen, canMove, onGrip, onMenu, onEdit, onHide }: PropertyRowProps) {
  const value = cellValue(row, property);
  const empty = property.type !== "checkbox" && property.type !== "custom" && property.type !== "button" && isEmptyValue(property.type === "date" ? dateStart(value) : value);
  const editable = isEditable(property);
  const toggle = () => db.setValue(row.id, property.id, !value);
  return (
    <div className={`db-rowprop ${tucked ? "is-tucked" : ""} ${menuOpen ? "is-menu-open" : ""}`} data-reorder-id={property.id}>
      <div className="db-rowprop-label">
        {canMove ? (
          <span
            className="db-rowprop-grip"
            aria-hidden
            title="Drag to reorder"
            onPointerDown={(event) => {
              event.preventDefault();
              onGrip(event);
            }}
          >
            <GripVertical size={13} />
          </span>
        ) : null}
        <button
          type="button"
          className="db-rowprop-name"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={property.name}
          onClick={(event) => {
            if (consumeDragClick()) return;
            onMenu(event.currentTarget);
          }}
        >
          <PropertyIcon property={property} />
          <span>{property.name || "Untitled"}</span>
          {tucked ? <EyeOff size={12} className="db-rowprop-tucked-mark" aria-label="Hidden" /> : null}
        </button>
      </div>
      <div
        className={`db-rowprop-value type-${property.type} ${editable ? "is-editable" : ""} ${editing ? "is-editing" : ""}`}
        role={editable ? (property.type === "checkbox" ? "checkbox" : "button") : undefined}
        aria-checked={property.type === "checkbox" ? !!value : undefined}
        aria-label={editable ? (property.type === "checkbox" ? property.name : `Edit ${property.name}`) : undefined}
        tabIndex={editable ? 0 : undefined}
        onClick={(event) => {
          if (!editable) return;
          if ((event.target as HTMLElement).closest("a")) return;
          if (property.type === "checkbox") toggle();
          else onEdit(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (!editable || (event.key !== "Enter" && event.key !== " ")) return;
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          if (property.type === "checkbox") toggle();
          else onEdit(event.currentTarget);
        }}
      >
        {empty ? <span className="db-rowprop-empty">{editable ? "Empty" : "None"}</span> : <CellDisplay property={property} row={row} db={db} onEdit={(anchor) => editable && onEdit(anchor)} />}
      </div>
      {onHide && !tucked ? (
        <button type="button" className="icon-button tiny db-rowprop-hide" aria-label={`Hide ${property.name} on row pages`} title="Hide on row pages" onClick={onHide}>
          <EyeOff size={13} />
        </button>
      ) : null}
    </div>
  );
}

/** Row page items in a property's menu: when it shows, and (in a tab) taking it out of the tab. */
function RowPageItems({ db, property, tabId, tabName, onDone }: { db: DatabaseApi; property: Property; tabId: string; tabName: string; onDone: () => void }) {
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const current = visibilityOf(db.schema, property.id);
  return (
    <>
      <div className="db-menu-sep" />
      <div className="db-menu-label">On row pages</div>
      <button type="button" className={`db-menu-item ${open ? "is-open" : ""}`} aria-haspopup="menu" aria-expanded={!!open} onClick={(event) => setOpen(event.currentTarget)}>
        {current === "always" ? <Eye size={14} /> : <EyeOff size={14} />} Visibility
        <span className="db-menu-value">{VISIBILITY.find((v) => v.id === current)?.name}</span>
        <ChevronRight size={14} className="db-menu-trail" />
      </button>
      {tabId ? (
        <button
          type="button"
          className="db-menu-item"
          onClick={() => {
            db.updateSchema((s) => setInTab(s, tabId, property.id, false));
            onDone();
          }}
        >
          <Trash2 size={14} /> Remove from {tabName || "tab"}
        </button>
      ) : null}
      {open ? (
        <Popover anchor={open} onClose={() => setOpen(null)} placement="right-start" width={190} label="Visibility on row pages">
          <div className="db-menu">
            {VISIBILITY.map((option) => (
              <button
                key={option.id}
                type="button"
                className="db-menu-item"
                onClick={() => {
                  db.updateSchema((s) => setVisibility(s, property.id, option.id));
                  setOpen(null);
                }}
              >
                {option.name}
                {option.id === current ? <Check size={14} className="db-menu-check" /> : null}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
    </>
  );
}

/** Adding on a row page: a new property (All), or an existing property / a new one (a tab). */
function AddPopover({ db, anchor, tabId, onClose, onCreated }: { db: DatabaseApi; anchor: HTMLElement; tabId: string; onClose: () => void; onCreated: (property: Property, anchor: HTMLElement) => void }) {
  const [creating, setCreating] = useState(!tabId);
  const inTab = new Set(tabId ? tabProperties(db.schema, tabId).map((p) => p.id) : []);
  const others = db.schema.properties.filter((p) => !inTab.has(p.id));
  const create = (type: Property["type"], customType?: string) => {
    onClose();
    const property = addProperty(db, type, { customType });
    if (tabId) db.updateSchema((s) => setInTab(s, tabId, property.id, true));
    onCreated(property, anchor);
  };
  if (creating || !others.length) {
    return (
      <Popover anchor={anchor} onClose={onClose} width={230} label="Add a property">
        <TypeList title="New property" onPick={create} />
      </Popover>
    );
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={230} label="Add to tab">
      <div className="db-menu">
        <div className="db-menu-label">Existing properties</div>
        <div className="db-menu-scroll is-short">
          {others.map((property) => (
            <button
              key={property.id}
              type="button"
              className="db-menu-item"
              onClick={() => {
                db.updateSchema((s) => setInTab(s, tabId, property.id, true));
                onClose();
              }}
            >
              <PropertyIcon property={property} /> <span className="db-menu-text">{property.name || "Untitled"}</span>
            </button>
          ))}
        </div>
        <div className="db-menu-sep" />
        <button type="button" className="db-menu-item" onClick={() => setCreating(true)}>
          <Plus size={14} /> New property
          <ChevronRight size={14} className="db-menu-trail" />
        </button>
      </div>
    </Popover>
  );
}

/** A user tab's menu: its name, which properties it lists, and deleting it. */
function TabMenu({ db, tabId, anchor, fresh, onClose, onRemoved }: { db: DatabaseApi; tabId: string; anchor: HTMLElement; fresh: boolean; onClose: () => void; onRemoved: () => void }) {
  const tab = findTab(db.schema, tabId);
  const isAll = tabId === ALL_TAB;
  const [name, setName] = useState(tab?.name ?? "");
  const [pickIcon, setPickIcon] = useState(false);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  if (!tab) return null;
  const included = new Set(tab.properties);
  const commitName = () => {
    if ((name.trim() || isAll) && name.trim() !== tab.name) db.updateSchema((s) => renameTab(s, tabId, name || ALL_TAB_NAME));
    else setName(tab.name);
  };
  return (
    <Popover
      anchor={anchor}
      onClose={() => {
        commitName();
        onClose();
      }}
      width={240}
      label="Edit tab"
    >
      <div className="db-menu">
        <div className="db-menu-pad db-prop-name">
          <button type="button" className="db-prop-name-icon" title={tab.icon ? "Change icon" : "Choose an icon"} aria-label="Tab icon" onClick={() => setPickIcon(true)}>
            {tab.icon ? <PageIcon value={tab.icon} size={15} /> : <Smile size={15} className="db-rowprops-tab-noicon" />}
          </button>
          <input
            className="db-input"
            value={name}
            aria-label="Tab name"
            autoFocus
            onFocus={(event) => {
              if (fresh) event.currentTarget.select();
            }}
            onChange={(event) => setName(event.target.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitName();
                onClose();
              }
            }}
          />
        </div>
        {tab.icon ? (
          <button type="button" className="db-menu-item" onClick={() => db.updateSchema((s) => setTabIcon(s, tabId, ""))}>
            <RotateCcw size={14} /> Remove icon
          </button>
        ) : null}
        {isAll ? (
          <p className="db-rowprops-none is-menu">This tab always lists every property.</p>
        ) : (
          <>
        <div className="db-menu-label">Properties in this tab</div>
        <div className="db-menu-scroll is-short">
          {db.schema.properties.map((property) => (
            <button
              key={property.id}
              type="button"
              className="db-menu-item"
              role="menuitemcheckbox"
              aria-checked={included.has(property.id)}
              onClick={() => db.updateSchema((s) => setInTab(s, tabId, property.id, !included.has(property.id)))}
            >
              <PropertyIcon property={property} /> <span className="db-menu-text">{property.name || "Untitled"}</span>
              {included.has(property.id) ? <Check size={14} className="db-menu-check" /> : null}
            </button>
          ))}
          {!db.schema.properties.length ? <p className="db-rowprops-none is-menu">This database has no properties yet.</p> : null}
        </div>
        <div className="db-menu-sep" />
        <button
          type="button"
          className="db-menu-item danger"
          onClick={() => {
            db.updateSchema((s) => removeTab(s, tabId));
            onRemoved();
          }}
        >
          <Trash2 size={14} /> Delete tab
        </button>
          </>
        )}
      </div>
      {pickIcon ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspaceId}
            pageId={db.meta?.id ?? ""}
            current={tab.icon ?? ""}
            subtitle="Shown before the tab's name."
            onClose={() => setPickIcon(false)}
            onPick={(value) => {
              setPickIcon(false);
              db.updateSchema((s) => setTabIcon(s, tabId, value));
            }}
          />
        </Suspense>
      ) : null}
    </Popover>
  );
}
