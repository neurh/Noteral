import { contributions } from "../../lib/contributions";
import { renameRefs } from "../../lib/formula";
import {
  BOARD_GROUP_TYPES,
  TITLE_ID,
  convertValue,
  defaultStatusOptions,
  hasOptions,
  isComputed,
  optionsForTypeChange,
  orderedPropertyIds,
  typeName,
  uid,
  uniquePropertyName,
  type DatabaseSchema,
  type DatabaseView,
  type Property,
  type PropertyType,
} from "../../lib/database";
import { detachPartner, initialConfig, pruneProperty, pruneRules } from "./relationOps";

export { pruneRules };
import type { DatabaseApi } from "./useDatabase";

export function findView(schema: DatabaseSchema, viewId: string): DatabaseView | undefined {
  return schema.views.find((view) => view.id === viewId);
}

/** Adds a property; with `viewId` and `beside` it is placed next to a column. */
export function addProperty(
  db: DatabaseApi,
  type: PropertyType,
  options: { viewId?: string; beside?: string; side?: "left" | "right"; name?: string; customType?: string } = {},
): Property {
  const custom = type === "custom" && options.customType ? contributions.current().propertyTypeMap.get(options.customType) : undefined;
  const property: Property = {
    id: uid("prop"),
    name: uniquePropertyName(db.schema, options.name ?? custom?.title ?? typeName(type)),
    type,
    ...(type === "custom" && options.customType ? { customType: options.customType } : {}),
    ...(hasOptions(type) ? { options: type === "status" ? defaultStatusOptions() : [] } : {}),
    ...(type === "number" ? { format: "number" as const } : {}),
    ...initialConfig(db.schema, type),
  };
  db.updateSchema((schema) => {
    const index = options.beside ? schema.properties.findIndex((p) => p.id === options.beside) : -1;
    if (index >= 0) schema.properties.splice(options.side === "left" ? index : index + 1, 0, property);
    else schema.properties.push(property);
    for (const view of schema.views) {
      const order = orderedPropertyIds({ ...schema, properties: schema.properties.filter((p) => p.id !== property.id) }, view);
      const at = options.beside ? order.indexOf(options.beside) : -1;
      if (at >= 0 && view.id === options.viewId) order.splice(options.side === "left" ? at : at + 1, 0, property.id);
      else order.push(property.id);
      view.order = order;
      // A new property is visible where it was added, and in tables; card
      // layouts stay quiet until it is switched on.
      if (view.id !== options.viewId && (view.type === "gallery" || view.type === "list")) view.hidden = [...view.hidden, property.id];
    }
    if (!schema.views.some((view) => view.type === "board" && view.groupBy) && (type === "status" || type === "select")) {
      for (const view of schema.views) if (view.type === "board" && !view.groupBy) view.groupBy = property.id;
    }
    if (type === "date") for (const view of schema.views) if (view.type === "calendar" && !view.dateProperty) view.dateProperty = property.id;
  });
  return property;
}

export function removeProperty(db: DatabaseApi, propertyId: string) {
  if (propertyId === TITLE_ID) return;
  const removed = db.schema.properties.find((p) => p.id === propertyId);
  // The other side of a two-way relation stays, as a one-way relation.
  if (removed?.type === "relation") detachPartner(db, removed);
  db.updateSchema((schema) => pruneProperty(schema, propertyId));
}

export function duplicateProperty(db: DatabaseApi, propertyId: string, viewId?: string) {
  const source = db.schema.properties.find((p) => p.id === propertyId);
  if (!source) return;
  const copy: Property = {
    ...structuredClone(source),
    id: uid("prop"),
    name: uniquePropertyName(db.schema, source.name),
  };
  // A copy of a two-way relation is one-way: the partner keeps syncing with the original.
  if (copy.relation) delete copy.relation.syncedPropertyId;
  if (copy.type === "rollup") delete copy.resultType;
  db.updateSchema((schema) => {
    const index = schema.properties.findIndex((p) => p.id === propertyId);
    schema.properties.splice(index + 1, 0, copy);
    for (const view of schema.views) {
      const order = orderedPropertyIds({ ...schema, properties: schema.properties.filter((p) => p.id !== copy.id) }, view);
      order.splice(order.indexOf(propertyId) + 1, 0, copy.id);
      view.order = order;
      if (view.align?.[propertyId]) view.align[copy.id] = view.align[propertyId];
      if (view.hidden.includes(propertyId) || (view.id !== viewId && (view.type === "gallery" || view.type === "list"))) view.hidden = [...view.hidden, copy.id];
    }
  });
  if (isComputed(source.type)) return;
  for (const row of db.rows) {
    if (row.values[propertyId] !== undefined) db.setValues(row.id, (values) => ({ ...values, [copy.id]: structuredClone(row.values[propertyId]) }), { force: true });
  }
}

export function renameProperty(db: DatabaseApi, propertyId: string, name: string) {
  const clean = name.trim();
  if (!clean) return;
  db.updateSchema((schema) => {
    const before = propertyId === TITLE_ID ? schema.titleName ?? "Name" : schema.properties.find((p) => p.id === propertyId)?.name;
    if (propertyId === TITLE_ID) schema.titleName = clean;
    else {
      const property = schema.properties.find((p) => p.id === propertyId);
      if (property) property.name = clean;
    }
    // Formulas refer to properties by name: keep them pointing at the renamed one.
    if (before && before !== clean) {
      for (const property of schema.properties) {
        if (property.type === "formula" && property.formula) property.formula = renameRefs(property.formula, before, clean);
      }
    }
  });
}

/** Changes a property's type and converts every row's value. */
export function changePropertyType(db: DatabaseApi, propertyId: string, type: PropertyType, customType?: string) {
  const from = db.schema.properties.find((p) => p.id === propertyId);
  if (!from || (from.type === type && (type !== "custom" || from.customType === customType))) return;
  const options = optionsForTypeChange(from, type, db.rows);
  const to: Property = {
    ...from,
    type,
    options,
    ...(type === "number" ? { format: from.format ?? "number" } : {}),
    ...(type === "formula" ? { formula: from.formula ?? "" } : {}),
  };
  if (!hasOptions(type)) delete to.options;
  if (type !== "number" && type !== "formula" && type !== "rollup") delete to.display;
  if (from.type === "relation") detachPartner(db, from);
  if (type !== "relation") delete to.relation;
  if (type !== "rollup") delete to.rollup;
  if (type !== "button") delete to.button;
  if (type !== "date") {
    delete to.includeTime;
    delete to.dateDisplay;
    delete to.timeDisplay;
    delete to.dateShow;
  }
  if (from.type === "rollup") {
    delete to.resultType;
    if (type !== "number") delete to.format;
  }
  Object.assign(to, type === from.type ? {} : initialConfig(db.schema, type));
  if (type === "custom" && customType) {
    if (from.customType !== customType) delete to.config;
    to.customType = customType;
  } else {
    delete to.customType;
    delete to.config;
  }
  db.updateSchema((schema) => {
    const index = schema.properties.findIndex((p) => p.id === propertyId);
    if (index >= 0) schema.properties[index] = to;
    for (const view of schema.views) {
      // Filters written for the old type no longer mean anything.
      view.filters = view.filters.filter((rule) => rule.propertyId !== propertyId);
      if (view.advanced) view.advanced = pruneRules(view.advanced, propertyId);
      if (view.groupBy === propertyId && view.type === "board" && !BOARD_GROUP_TYPES.includes(type)) view.groupBy = undefined;
      if (view.dateProperty === propertyId && type !== "date") view.dateProperty = undefined;
    }
  });
  for (const row of db.rows) {
    const value = row.values[propertyId];
    if (value === undefined) continue;
    const next = convertValue(value, from, to);
    db.setValues(row.id, (values) => ({ ...values, [propertyId]: next }), { force: true });
  }
}

/** Turns a date property's time of day on or off. Stored times stay; they just stop showing. */
export function setIncludeTime(db: DatabaseApi, propertyId: string, on: boolean) {
  db.updateSchema((schema) => {
    const property = schema.properties.find((p) => p.id === propertyId);
    if (!property || property.type !== "date") return;
    if (on) property.includeTime = true;
    else delete property.includeTime;
  });
}

export function updateView(db: DatabaseApi, viewId: string, change: (view: DatabaseView) => void) {
  db.updateSchema((schema) => {
    const view = findView(schema, viewId);
    if (view) change(view);
  });
}

export function setPropertyHidden(db: DatabaseApi, viewId: string, propertyId: string, hidden: boolean) {
  if (propertyId === TITLE_ID) return;
  updateView(db, viewId, (view) => {
    view.hidden = hidden ? [...new Set([...view.hidden, propertyId])] : view.hidden.filter((id) => id !== propertyId);
  });
}

/** Moves a property in a view's order to sit before `beforeId` ("" = end). */
export function movePropertyInView(db: DatabaseApi, viewId: string, propertyId: string, beforeId: string) {
  if (propertyId === beforeId) return;
  db.updateSchema((schema) => {
    const view = findView(schema, viewId);
    if (!view) return;
    const order = orderedPropertyIds(schema, view).filter((id) => id !== propertyId);
    const at = beforeId ? order.indexOf(beforeId) : -1;
    if (at >= 0) order.splice(at, 0, propertyId);
    else order.push(propertyId);
    view.order = order;
  });
}
