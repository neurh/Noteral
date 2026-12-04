import { ChevronRight, Plus, Table2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useAppStore } from "../store";
import { cellValue, dateStart, isEmptyValue, type DatabaseRow, type Property } from "../lib/database";
import { PageIcon } from "./PageIcon";
import { CellDisplay, CellEditor, isEditable } from "./database/CellValue";
import { PropertyIcon } from "./database/parts";
import { Popover } from "./database/Popover";
import { PropertyMenu, TypeList } from "./database/PropertyMenu";
import { addProperty } from "./database/ops";
import { useDatabase, type DatabaseApi } from "./database/useDatabase";
import { usePageProperties } from "./database/usePageProperties";

/** The sidebar's property list for a plain page: properties the page owns. */
export function PagePropertiesSection({ pageId }: { pageId: string }) {
  const db = usePageProperties(pageId);
  const row = db.rows[0];
  if (!row) return null;
  return <PropertyList db={db} row={row} hint="Track status, dates, tags and links on this page." />;
}

/** The sidebar's property list for a database row: the database's properties. */
export function RowPropertiesSection({ databaseId, rowId }: { databaseId: string; rowId: string }) {
  const db = useDatabase(databaseId);
  const selectPage = useAppStore((state) => state.selectPage);
  const row = db.rows.find((item) => item.id === rowId) ?? db.templates.find((item) => item.id === rowId);
  if (!db.meta || !row) return null;
  return (
    <PropertyList
      db={db}
      row={row}
      source={
        <button type="button" className="props-source" onClick={() => void selectPage(databaseId)} title="Open collection">
          <PageIcon value={db.meta.icon} size={13} fallback={<Table2 size={13} />} />
          <span>{db.meta.title || "Untitled"}</span>
          <ChevronRight size={12} />
        </button>
      }
    />
  );
}

function PropertyList({ db, row, source, hint }: { db: DatabaseApi; row: DatabaseRow; source?: ReactNode; hint?: string }) {
  const [editing, setEditing] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ property: Property; anchor: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const editingProperty = editing ? db.schema.properties.find((p) => p.id === editing.id) : undefined;
  const properties = db.schema.properties;

  return (
    <section className="props-section" aria-label="Properties">
      {source}
      {properties.length === 0 && hint ? (
        <div className="props-empty">
          <p>{hint}</p>
        </div>
      ) : null}
      {properties.length ? (
        <div className="props-list">
          {properties.map((property) => {
            const value = cellValue(row, property);
            const empty = property.type !== "checkbox" && property.type !== "custom" && property.type !== "button" && isEmptyValue(property.type === "date" ? dateStart(value) : value);
            const editable = isEditable(property);
            const open = (anchor: HTMLElement) => {
              if (!editable) return;
              if (property.type === "checkbox") db.setValue(row.id, property.id, !value);
              else setEditing({ id: property.id, anchor });
            };
            return (
              <div key={property.id} className="props-row">
                <button
                  type="button"
                  className="props-name"
                  onClick={(event) => setMenu({ property, anchor: event.currentTarget })}
                  title={`${property.name} — edit property`}
                >
                  <PropertyIcon property={property} size={13} />
                  <span>{property.name || "Untitled"}</span>
                </button>
                <div
                  className={`props-value db-rowprop-value type-${property.type} ${editable ? "is-editable" : ""} ${editing?.id === property.id ? "is-editing" : ""}`}
                  role={editable ? (property.type === "checkbox" ? "checkbox" : "button") : undefined}
                  aria-checked={property.type === "checkbox" ? !!value : undefined}
                  aria-label={editable ? `${property.name}: ${empty ? "empty" : "edit"}` : undefined}
                  tabIndex={editable ? 0 : undefined}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest("a")) return;
                    open(event.currentTarget);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    open(event.currentTarget);
                  }}
                >
                  {empty ? <span className="props-placeholder">Empty</span> : <CellDisplay property={property} row={row} db={db} onEdit={(anchor) => open(anchor)} />}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {db.locked ? null : (
        <button type="button" className="props-add" onClick={(event) => setAdding(event.currentTarget)}>
          <Plus size={14} /> Add property
        </button>
      )}
      {editing && editingProperty ? (
        <CellEditor property={editingProperty} row={row} db={db} anchor={editing.anchor} onClose={() => setEditing(null)} />
      ) : null}
      {menu ? (
        <PropertyMenu db={db} property={properties.find((p) => p.id === menu.property.id) ?? menu.property} anchor={menu.anchor} onClose={() => setMenu(null)} />
      ) : null}
      {adding ? (
        <Popover anchor={adding} onClose={() => setAdding(null)} width={230} label="Add a property">
          <TypeList
            onPick={(type, customType) => {
              const anchor = adding;
              setAdding(null);
              const property = addProperty(db, type, { customType });
              setMenu({ property, anchor });
            }}
          />
        </Popover>
      ) : null}
    </section>
  );
}
