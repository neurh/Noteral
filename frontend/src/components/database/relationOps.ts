/**
 * Schema edits for relations: choosing the related database, two-way
 * relations (a partner property on the other side, kept in sync), limits.
 */
import {
  TITLE_ID,
  isFilterGroup,
  orderedPropertyIds,
  parseRowValues,
  relationIds,
  serializeRowValues,
  uid,
  uniquePropertyName,
  type DatabaseSchema,
  type FilterGroup,
  type FilterNode,
  type Property,
  type PropertyType,
} from "../../lib/database";
import { pruneRowPage } from "../../lib/databaseRowPage";
import { useAppStore } from "../../store";
import { databaseTitle, livePage, storedSchemaOf, updateStoredSchema } from "./relationData";
import type { DatabaseApi } from "./useDatabase";

/** The config a new property of this type starts with. */
export function initialConfig(schema: DatabaseSchema, type: PropertyType): Partial<Property> {
  switch (type) {
    case "relation":
      return { relation: { databaseId: "" } };
    case "rollup": {
      const relation = schema.properties.find((p) => p.type === "relation" && p.relation?.databaseId);
      return { rollup: { relationId: relation?.id ?? "", propertyId: relation ? TITLE_ID : "", function: "countAll" } };
    }
    case "button":
      return { button: { actions: [] } };
    default:
      return {};
  }
}

function addToViews(schema: DatabaseSchema, property: Property) {
  schema.properties.push(property);
  for (const view of schema.views) {
    const order = orderedPropertyIds({ ...schema, properties: schema.properties.filter((p) => p.id !== property.id) }, view);
    order.push(property.id);
    view.order = order;
    if (view.type === "gallery" || view.type === "list") view.hidden = [...view.hidden, property.id];
  }
}

/** Links every page this database's rows link to back to those rows, through the partner property. */
function linkBack(sourceDb: string, propertyId: string, partnerId: string) {
  const app = useAppStore.getState();
  const additions = new Map<string, string[]>();
  for (const page of app.pages) {
    if (page.parentId !== sourceDb || page.deletedAt) continue;
    for (const id of relationIds(parseRowValues(page.data)[propertyId])) {
      if (id === page.id) continue;
      const list = additions.get(id) ?? [];
      list.push(page.id);
      additions.set(id, list);
    }
  }
  for (const [pageId, ids] of additions) {
    const page = livePage(pageId);
    if (!page) continue;
    const values = parseRowValues(page.data);
    const current = relationIds(values[partnerId]);
    const next = [...current, ...ids.filter((id) => !current.includes(id))];
    if (next.length !== current.length) void app.setPageData(pageId, serializeRowValues({ ...values, [partnerId]: next }));
  }
}

/** Points a relation at another database. Links to the old one are dropped (and a two-way partner becomes one-way). */
export function setRelationTarget(db: DatabaseApi, propertyId: string, databaseId: string) {
  const property = db.schema.properties.find((p) => p.id === propertyId);
  if (!property || property.relation?.databaseId === databaseId) return;
  detachPartner(db, property);
  db.updateSchema((schema) => {
    const target = schema.properties.find((p) => p.id === propertyId);
    if (target) {
      target.relation = { databaseId, ...(property.relation?.limit ? { limit: property.relation.limit } : {}) };
      // A relation still carrying its default name is named after what it links to.
      if (/^Relation( \d+)?$/.test(target.name.trim())) {
        const others = { ...schema, properties: schema.properties.filter((p) => p.id !== propertyId) };
        target.name = uniquePropertyName(others, databaseId === db.meta?.id ? `Related ${databaseTitle(databaseId)}` : databaseTitle(databaseId));
      }
    }
    // Rollups through it now read a different database: start them over.
    for (const rollup of schema.properties) if (rollup.type === "rollup" && rollup.rollup?.relationId === propertyId) rollup.rollup = { ...rollup.rollup, propertyId: TITLE_ID, function: "countAll" };
  });
  for (const row of db.rows) if (row.values[propertyId] !== undefined) db.setValues(row.id, (values) => ({ ...values, [propertyId]: undefined }), { force: true });
}

/** The partner property of a two-way relation, read from the latest stored schemas. */
function livePartner(thisId: string, property: Property): Property | undefined {
  const config = property.relation;
  if (!config?.databaseId || !config.syncedPropertyId) return undefined;
  const partner = storedSchemaOf(config.databaseId)?.properties.find((p) => p.id === config.syncedPropertyId);
  // Only a partner that still points back at this property counts.
  return partner?.type === "relation" && partner.relation?.databaseId === thisId && partner.relation.syncedPropertyId === property.id ? partner : undefined;
}

/** Drops a property's stored values from every row of a database (without syncing anything). */
function clearColumn(databaseId: string, propertyId: string) {
  const app = useAppStore.getState();
  for (const page of app.pages) {
    if (page.parentId !== databaseId || page.deletedAt) continue;
    const values = parseRowValues(page.data);
    if (!(propertyId in values)) continue;
    delete values[propertyId];
    void app.setPageData(page.id, serializeRowValues(values));
  }
}

/** Removes a property and every reference to it (views, filters, sorts, rollups) from a schema. */
export function pruneProperty(schema: DatabaseSchema, propertyId: string) {
  schema.properties = schema.properties.filter((p) => p.id !== propertyId);
  for (const view of schema.views) {
    view.filters = view.filters.filter((rule) => rule.propertyId !== propertyId);
    view.sorts = view.sorts.filter((sort) => sort.propertyId !== propertyId);
    if (view.advanced) view.advanced = pruneRules(view.advanced, propertyId);
    view.hidden = view.hidden.filter((id) => id !== propertyId);
    view.order = view.order.filter((id) => id !== propertyId);
    delete view.widths[propertyId];
    if (view.align) delete view.align[propertyId];
    if (view.groupBy === propertyId) view.groupBy = undefined;
    if (view.dateProperty === propertyId) view.dateProperty = undefined;
  }
  pruneRowPage(schema, propertyId);
  // Rollups through a removed relation have nothing to read any more.
  for (const rollup of schema.properties) if (rollup.type === "rollup" && rollup.rollup?.relationId === propertyId) rollup.rollup = { ...rollup.rollup, relationId: "", propertyId: "" };
}

/** Drops rules about one property from a filter tree (empty groups go too). */
export function pruneRules(group: FilterGroup, propertyId: string): FilterGroup {
  const items: FilterNode[] = [];
  for (const node of group.items) {
    if (isFilterGroup(node)) {
      const inner = pruneRules(node, propertyId);
      if (inner.items.length) items.push(inner);
    } else if (node.propertyId !== propertyId) items.push(node);
  }
  return { ...group, items };
}

/** What turning two-way off would remove: the partner's name, where it lives, and how many links it holds. */
export function partnerRemoval(db: DatabaseApi, propertyId: string): { name: string; database: string; links: number; rollups: number } | undefined {
  const thisId = db.meta?.id;
  const property = db.schema.properties.find((p) => p.id === propertyId);
  if (!thisId || !property) return undefined;
  const partner = livePartner(thisId, property);
  const targetId = property.relation?.databaseId;
  if (!partner || !targetId) return undefined;
  let links = 0;
  for (const page of useAppStore.getState().pages) {
    if (page.parentId === targetId && !page.deletedAt) links += relationIds(parseRowValues(page.data)[partner.id]).length;
  }
  const rollups = (storedSchemaOf(targetId)?.properties ?? []).filter((p) => p.type === "rollup" && p.rollup?.relationId === partner.id).length;
  return { name: partner.name, database: targetId === thisId ? "this database" : databaseTitle(targetId), links, rollups };
}

/**
 * Turns a relation's two-way sync on (adding the partner property on the
 * related database and linking back) or off (removing that partner again,
 * so toggling never piles up copies).
 */
export function setTwoWay(db: DatabaseApi, propertyId: string, on: boolean) {
  const thisId = db.meta?.id;
  const property = db.schema.properties.find((p) => p.id === propertyId);
  const targetId = property?.relation?.databaseId;
  if (!thisId || db.meta?.kind !== "database" || !property || !targetId) return;
  const partner = livePartner(thisId, property);
  if (!on) {
    const clearOwn = (schema: DatabaseSchema) => {
      const own = schema.properties.find((p) => p.id === propertyId);
      if (own?.relation) delete own.relation.syncedPropertyId;
    };
    if (!partner) {
      if (property.relation?.syncedPropertyId) db.updateSchema(clearOwn);
      return;
    }
    if (targetId === thisId) {
      db.updateSchema((schema) => {
        pruneProperty(schema, partner.id);
        clearOwn(schema);
      });
    } else {
      updateStoredSchema(targetId, (schema) => pruneProperty(schema, partner.id));
      db.updateSchema(clearOwn);
    }
    clearColumn(targetId, partner.id);
    return;
  }
  if (partner) return;
  const targetSchema = targetId === thisId ? storedSchemaOf(thisId) : storedSchemaOf(targetId);
  if (!targetSchema) return;
  const baseName = targetId === thisId ? `${property.name} (back)` : databaseTitle(thisId);
  // A one-way leftover from an earlier two-way link (same default name, pointing back here) is reused, not duplicated.
  const leftover = orphanPartner(targetSchema, thisId, property.id, baseName);
  const partnerId = leftover?.id ?? uid("prop");
  const partnerFor = (schema: DatabaseSchema): Property => ({
    id: partnerId,
    name: uniquePropertyName(schema, baseName),
    type: "relation",
    relation: { databaseId: thisId, syncedPropertyId: propertyId },
  });
  const placePartner = (schema: DatabaseSchema) => {
    const existing = schema.properties.find((p) => p.id === partnerId);
    if (existing) existing.relation = { ...existing.relation, databaseId: thisId, syncedPropertyId: propertyId };
    else addToViews(schema, partnerFor(schema));
  };
  const linkOwn = (schema: DatabaseSchema) => {
    const own = schema.properties.find((p) => p.id === propertyId);
    if (own?.relation) own.relation.syncedPropertyId = partnerId;
  };
  if (targetId === thisId) {
    db.updateSchema((schema) => {
      placePartner(schema);
      linkOwn(schema);
    });
  } else {
    updateStoredSchema(targetId, placePartner);
    db.updateSchema(linkOwn);
  }
  // A reused leftover starts from this side's links, so both sides match exactly.
  if (leftover) clearColumn(targetId, partnerId);
  linkBack(thisId, propertyId, partnerId);
}

/** A one-way relation left behind by an earlier two-way link: points back at this database, syncs with nothing live, still has its default name. */
function orphanPartner(schema: DatabaseSchema, thisId: string, propertyId: string, baseName: string): Property | undefined {
  const named = new RegExp(`^${baseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\d+)?$`);
  return schema.properties.find((p) => {
    if (p.id === propertyId || p.type !== "relation" || p.relation?.databaseId !== thisId || !named.test(p.name.trim())) return false;
    const synced = p.relation.syncedPropertyId;
    return !synced || !storedSchemaOf(thisId)?.properties.some((other) => other.id === synced && other.relation?.syncedPropertyId === p.id);
  });
}

/** Ends a two-way relation: both properties keep their links, but stop syncing. */
export function detachPartner(db: DatabaseApi, property: Property) {
  const thisId = db.meta?.id;
  const partnerId = property.relation?.syncedPropertyId;
  const targetId = property.relation?.databaseId;
  if (!thisId || !partnerId || !targetId) return;
  const clear = (schema: DatabaseSchema) => {
    const partner = schema.properties.find((p) => p.id === partnerId);
    if (partner?.relation?.syncedPropertyId === property.id) delete partner.relation.syncedPropertyId;
  };
  if (targetId !== thisId) updateStoredSchema(targetId, clear);
  db.updateSchema((schema) => {
    if (targetId === thisId) clear(schema);
    const own = schema.properties.find((p) => p.id === property.id);
    if (own?.relation) delete own.relation.syncedPropertyId;
  });
}

/** One linked page or any number. Going to one keeps each row's first link. */
export function setRelationLimit(db: DatabaseApi, propertyId: string, one: boolean) {
  db.updateSchema((schema) => {
    const target = schema.properties.find((p) => p.id === propertyId);
    if (!target?.relation) return;
    if (one) target.relation.limit = "one";
    else delete target.relation.limit;
  });
  if (!one) return;
  for (const row of db.rows) {
    const ids = relationIds(row.values[propertyId]);
    if (ids.length > 1) db.setValues(row.id, (values) => ({ ...values, [propertyId]: ids.slice(0, 1) }), { force: true });
  }
}

/** The partner property of a two-way relation, for showing its name. */
export function partnerOf(property: Property): { databaseId: string; property: Property } | undefined {
  const config = property.relation;
  if (!config?.databaseId || !config.syncedPropertyId) return undefined;
  const partner = storedSchemaOf(config.databaseId)?.properties.find((p) => p.id === config.syncedPropertyId);
  return partner?.relation?.syncedPropertyId === property.id ? { databaseId: config.databaseId, property: partner } : undefined;
}
