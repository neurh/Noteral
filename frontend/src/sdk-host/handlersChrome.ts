/**
 * The app frame from the SDK: top bar buttons and layout (topBar.*), pane header and tab
 * strip buttons (paneHeader.*), and the chrome styles of every region (layout.getChrome /
 * setChrome / resetChrome).
 *
 * Buttons are contributions (a plugin's vanish when it stops; a layer's while it's off).
 * Layouts and styles go where appearance changes go: a plugin's own layer (applied while it
 * runs, so everything reverts when it's disabled or removed), the assistant's chat layer, or
 * the user's base document with layer: "base".
 */
import { LIMITS, LOCAL_ID, contributions, normalizePaneAction, normalizeTopBarItem, upsert } from "../lib/contributions";
import type { PaneActionDef, TopBarItemDef } from "../lib/contributions";
import { customizations, effectiveChrome, effectiveTopBar } from "../lib/customizations";
import type { Customizations } from "../lib/customizations";
import { CHROME_FIELDS, CHROME_REGIONS, checkChromeValue, isChromeRegion, normalizeChrome } from "../lib/chrome";
import type { ChromeRegion, ChromeStyles } from "../lib/chrome";
import { isTopBarSide, mergeTopBarLayout, normalizeTopBarItemLayout, normalizeTopBarLayout, resolveTopBar, topBarPlacePatch, topBarSlots } from "../lib/topBarLayout";
import type { TopBarItemLayout, TopBarLayout } from "../lib/topBarLayout";
import { editCustomizations } from "./handlers";
import type { CallContext } from "./handlers";
import { appearanceTarget, contributionTarget, editSet, keyOf, layerFor, ownerInfo, ownerOf, viewLayerId } from "./handlersUi";
import type { ChromeFieldInfo, ChromeInfo, PaneActionInfo, TopBarItemInfo, TopBarLayoutInfo } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Params = Record<string, any>;
type Handler = (params: Params, ctx: CallContext) => unknown;

const ID_ERROR = "ids are letters, digits, dots, dashes and underscores (max 64), starting with a letter or digit.";

/** Where this caller's layouts and styles live: a layer, or the base document. */
function holderOf(draft: Customizations, ctx: CallContext, layer: unknown): { topBar?: TopBarLayout; chrome?: ChromeStyles } {
  const target = appearanceTarget(ctx, layer);
  return target ? layerFor(draft, target) : draft;
}

/** Read-only view of what the caller's own target holds (without creating its layer). */
function ownHolder(ctx: CallContext, layer: unknown): { topBar?: TopBarLayout; chrome?: ChromeStyles } {
  const doc = customizations.get();
  let target;
  try {
    target = appearanceTarget(ctx, layer);
  } catch {
    return {};
  }
  if (!target) return doc;
  return doc.layers.find((item) => item.id === target.id) ?? {};
}

function setChromeOn(holder: { chrome?: ChromeStyles }, region: ChromeRegion, patch: Record<string, unknown>, replace = false) {
  const current: Record<string, number | string> = replace ? {} : { ...holder.chrome?.[region] };
  for (const [name, value] of Object.entries(patch)) {
    if (value === null || value === undefined) {
      if (!CHROME_FIELDS[region][name]) throw new Error(`${region} has no "${name}". It takes: ${Object.keys(CHROME_FIELDS[region]).join(", ")}.`);
      delete current[name];
      continue;
    }
    const checked = checkChromeValue(region, name, value);
    if ("error" in checked) throw new Error(checked.error);
    current[name] = checked.value;
  }
  const next: ChromeStyles = { ...holder.chrome };
  if (Object.keys(current).length) next[region] = current;
  else delete next[region];
  const clean = normalizeChrome(next);
  if (clean) holder.chrome = clean;
  else delete holder.chrome;
}

// ── top bar ───────────────────────────────────────────────────────────────

function topBarSlotsNow() {
  return topBarSlots(contributions.current().topBarItems);
}

function topBarInfos(): TopBarItemInfo[] {
  const resolved = resolveTopBar(topBarSlotsNow(), effectiveTopBar(customizations.get()));
  const info = (slot: ReturnType<typeof topBarSlotsNow>[number], index: number, hidden: boolean): TopBarItemInfo => {
    const item = slot.item;
    return {
      key: slot.key,
      id: slot.builtin ?? item?.id ?? slot.key,
      title: slot.title,
      icon: slot.icon,
      side: slot.side,
      order: slot.order,
      index: hidden ? -1 : index,
      hidden,
      builtin: Boolean(slot.builtin),
      ...(item
        ? {
            owner: ownerInfo(item.owner),
            ...(item.command ? { command: item.command } : {}),
            ...(item.tab ? { tab: item.tab } : {}),
            ...(item.popup ? { popup: true } : {}),
            ...(item.label ? { label: item.label } : {}),
            ...(item.badge ? { badge: item.badge } : {}),
            ...(item.tooltip ? { tooltip: item.tooltip } : {}),
            ...(item.active ? { active: true } : {}),
          }
        : {}),
    };
  };
  return [
    ...resolved.left.map((slot, i) => info(slot, i, false)),
    ...resolved.center.map((slot, i) => info(slot, i, false)),
    ...resolved.right.map((slot, i) => info(slot, i, false)),
    ...resolved.hidden.map((slot) => info(slot, -1, true)),
  ];
}

function topBarLayoutInfo(): TopBarLayoutInfo {
  const doc = customizations.get();
  return { items: effectiveTopBar(doc)?.items ?? {}, buttons: topBarInfos(), style: { ...effectiveChrome(doc)?.topbar } };
}

/** Keys as given ("search", "builtin:search", own button id, full key) → layout keys. */
function topBarLayoutKey(key: string, ctx: CallContext): string {
  const known = topBarSlotsNow().map((slot) => slot.key);
  if (known.includes(key)) return key;
  if (known.includes(`builtin:${key}`)) return `builtin:${key}`;
  if (ctx.caller === "plugin" && ctx.pluginId && !ctx.pluginId.includes(":")) {
    const own = keyOf({ kind: "plugin", id: ctx.pluginId }, key);
    if (known.includes(own)) return own;
  }
  const layer = viewLayerId(ctx);
  if (layer && known.includes(keyOf({ kind: "layer", id: layer }, key))) return keyOf({ kind: "layer", id: layer }, key);
  const suffix = known.filter((item) => item.endsWith(`:${key}`));
  if (suffix.length === 1) return suffix[0];
  // Buttons that aren't showing yet (a plugin that hasn't started) can be placed by full key.
  if (/^(plugin|layer):[A-Za-z0-9:._-]{1,190}$/.test(key)) return key;
  throw new Error(`No top bar item "${key}". topBar.list shows every key (built-ins: builtin:sidebarLeft, builtin:search, builtin:assistant, builtin:sidebarRight).`);
}

function topBarItemPatch(raw: unknown): TopBarItemLayout {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Each item takes { side, order, hidden }.");
  const value = raw as Record<string, unknown>;
  if (value.side !== undefined && !isTopBarSide(value.side)) throw new Error(`side is "left", "center" or "right" (got ${JSON.stringify(value.side)}).`);
  if (value.order !== undefined && (typeof value.order !== "number" || !Number.isFinite(value.order))) throw new Error("order is a number; lower comes first.");
  if (value.hidden !== undefined && typeof value.hidden !== "boolean") throw new Error("hidden is true or false.");
  return normalizeTopBarItemLayout({ hidden: value.hidden, side: value.side, order: value.order }) ?? {};
}

async function editTopBar(ctx: CallContext, layer: unknown, change: (holder: { topBar?: TopBarLayout; chrome?: ChromeStyles }) => void): Promise<TopBarLayoutInfo> {
  await editCustomizations((draft) => {
    const holder = holderOf(draft, ctx, layer);
    change(holder);
    const next = normalizeTopBarLayout(holder.topBar);
    if (next) holder.topBar = next;
    else delete holder.topBar;
  });
  return topBarLayoutInfo();
}

function topBarItemOrThrow(p: Params): TopBarItemDef {
  const def = normalizeTopBarItem(p);
  if (!def) {
    if (typeof p.id !== "string" || !LOCAL_ID.test(p.id)) throw new Error(`Top bar button ${ID_ERROR}`);
    if (typeof p.title !== "string" || !p.title.trim()) throw new Error("A top bar button needs a title (shown as its tooltip and in the right-click menu).");
    throw new Error("A top bar button needs an icon: an emoji or an icon name from ICON_NAMES.");
  }
  if (p.side !== undefined && !isTopBarSide(p.side)) throw new Error(`side is "left", "center" or "right" (got ${JSON.stringify(p.side)}).`);
  if (!def.command && !def.popup && !def.tab) throw new Error("A top bar button needs something to do on click: a command, a popup or a sidebar tab.");
  return def;
}

/** The top bar style fields topBar.configure takes besides items (the chrome "topbar" region). */
const TOPBAR_STYLE_FIELDS = Object.keys(CHROME_FIELDS.topbar);

const TOPBAR_HANDLERS: Record<string, Handler> = {
  "topBar.list": () => topBarInfos(),
  "topBar.getLayout": () => topBarLayoutInfo(),
  "topBar.configure": (p, ctx) => {
    const patch: TopBarLayout = { items: {} };
    if (p.items !== undefined) {
      if (!p.items || typeof p.items !== "object" || Array.isArray(p.items)) throw new Error("items maps item keys to { side, order, hidden }.");
      for (const [key, value] of Object.entries(p.items as Record<string, unknown>)) {
        const resolved = topBarLayoutKey(key, ctx);
        patch.items![resolved] = { ...patch.items![resolved], ...topBarItemPatch(value) };
      }
    }
    const style: Record<string, unknown> = {};
    for (const name of TOPBAR_STYLE_FIELDS) if (p[name] !== undefined) style[name] = p[name];
    const reset = p.reset === true;
    if (!reset && !Object.keys(patch.items!).length && !Object.keys(style).length) {
      throw new Error(`Pass items to move or hide, style fields (${TOPBAR_STYLE_FIELDS.join(", ")}), or reset: true to restore the default top bar.`);
    }
    return editTopBar(ctx, p.layer, (holder) => {
      holder.topBar = mergeTopBarLayout(reset ? undefined : holder.topBar, patch);
      if (reset && holder.chrome?.topbar) setChromeOn(holder, "topbar", {}, true);
      if (Object.keys(style).length) setChromeOn(holder, "topbar", style);
    });
  },
  "topBar.setItemLayout": (p, ctx) => {
    const key = topBarLayoutKey(String(p.key ?? ""), ctx);
    const item = topBarItemPatch({ hidden: p.hidden, side: p.side, order: p.order });
    if (p.index !== undefined && p.order !== undefined) throw new Error("Pass index or order, not both.");
    if (p.index !== undefined) {
      if (typeof p.index !== "number" || !Number.isInteger(p.index) || p.index < 0) throw new Error("index is a position on the side, 0 = first.");
      const place = topBarPlacePatch(topBarSlotsNow(), effectiveTopBar(customizations.get()), key, { side: item.side, index: p.index });
      if (!place) throw new Error(`No top bar item "${key}" is showing yet; add it with topBar.setItem first.`);
      const merged = mergeTopBarLayout(place, { items: { [key]: item } });
      return editTopBar(ctx, p.layer, (holder) => {
        holder.topBar = mergeTopBarLayout(holder.topBar, merged);
      });
    }
    if (!Object.keys(item).length) throw new Error("Pass side, order, index or hidden.");
    return editTopBar(ctx, p.layer, (holder) => {
      holder.topBar = mergeTopBarLayout(holder.topBar, { items: { [key]: item } });
    });
  },
  "topBar.setItem": async (p, ctx) => {
    const def = topBarItemOrThrow(p);
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.topBarItems = upsert(set.topBarItems ?? [], def, (item) => item.id, LIMITS.topBarItems, "top bar buttons");
    });
    const key = keyOf(ownerOf(target), def.id);
    return (
      topBarInfos().find((info) => info.key === key) ?? {
        key,
        id: def.id,
        title: def.title,
        icon: def.icon,
        side: def.side,
        order: def.order,
        index: -1,
        hidden: false,
        builtin: false,
        owner: ownerInfo(ownerOf(target)),
      }
    );
  },
  /** Change some fields of a button without resending it (badges, active state). null removes a field. */
  "topBar.updateItem": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      const items = set.topBarItems ?? [];
      const current = items.find((item) => item.id === p.id);
      if (!current) throw new Error(`No top bar button "${p.id}" here. Create it with topBar.setItem first.`);
      const merged: Record<string, unknown> = { ...current };
      for (const [name, value] of Object.entries(p)) {
        if (name === "id" || name === "layer") continue;
        if (value === null) {
          if (name === "title" || name === "icon") throw new Error(`${name} can't be removed; pass a new one.`);
          delete merged[name];
        } else merged[name] = value;
      }
      const def = topBarItemOrThrow(merged as Params);
      set.topBarItems = items.map((item) => (item.id === def.id ? def : item));
    });
    return { key: keyOf(ownerOf(target), String(p.id)), updated: true };
  },
  "topBar.removeItem": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const items = set.topBarItems ?? [];
      found = items.some((item) => item.id === p.id);
      set.topBarItems = items.filter((item) => item.id !== p.id);
    });
    if (!found) throw new Error(`No top bar button "${p.id}" here. topBar.list shows every item and its owner; built-in items can be hidden with topBar.setItemLayout but not removed.`);
  },
};

// ── pane header and tab strip buttons ─────────────────────────────────────

function paneActionInfos(): PaneActionInfo[] {
  return contributions.current().paneActions.map((item) => ({
    key: item.key,
    id: item.id,
    title: item.title,
    icon: item.icon,
    slot: item.slot,
    order: item.order,
    panes: item.panes ?? "all",
    owner: ownerInfo(item.owner),
    ...(item.command ? { command: item.command } : {}),
    ...(item.popup ? { popup: true } : {}),
    ...(item.badge ? { badge: item.badge } : {}),
    ...(item.tooltip ? { tooltip: item.tooltip } : {}),
    ...(item.active ? { active: true } : {}),
  }));
}

function paneActionOrThrow(p: Params): PaneActionDef {
  const def = normalizePaneAction(p);
  if (!def) {
    if (typeof p.id !== "string" || !LOCAL_ID.test(p.id)) throw new Error(`Pane header button ${ID_ERROR}`);
    if (typeof p.title !== "string" || !p.title.trim()) throw new Error("A pane header button needs a title (shown as its tooltip).");
    throw new Error("A pane header button needs an icon: an emoji or an icon name from ICON_NAMES.");
  }
  if (p.slot !== undefined && p.slot !== "actions" && p.slot !== "tabs") throw new Error(`slot is "actions" or "tabs" (got ${JSON.stringify(p.slot)}).`);
  if (p.panes !== undefined && p.panes !== "all" && p.panes !== "focused") throw new Error(`panes is "all" or "focused" (got ${JSON.stringify(p.panes)}).`);
  if (!def.command && !def.popup) throw new Error("A pane header button needs something to do on click: a command or a popup.");
  return def;
}

const PANE_HANDLERS: Record<string, Handler> = {
  "paneHeader.list": () => paneActionInfos(),
  "paneHeader.setAction": async (p, ctx) => {
    const def = paneActionOrThrow(p);
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.paneActions = upsert(set.paneActions ?? [], def, (item) => item.id, LIMITS.paneActions, "pane header buttons");
    });
    const owner = ownerOf(target);
    const key = keyOf(owner, def.id);
    return (
      paneActionInfos().find((info) => info.key === key) ?? {
        key,
        id: def.id,
        title: def.title,
        icon: def.icon,
        slot: def.slot,
        order: def.order,
        panes: def.panes ?? "all",
        owner: ownerInfo(owner),
      }
    );
  },
  "paneHeader.updateAction": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      const items = set.paneActions ?? [];
      const current = items.find((item) => item.id === p.id);
      if (!current) throw new Error(`No pane header button "${p.id}" here. Create it with paneHeader.setAction first.`);
      const merged: Record<string, unknown> = { ...current };
      for (const [name, value] of Object.entries(p)) {
        if (name === "id" || name === "layer") continue;
        if (value === null) {
          if (name === "title" || name === "icon") throw new Error(`${name} can't be removed; pass a new one.`);
          delete merged[name];
        } else merged[name] = value;
      }
      const def = paneActionOrThrow(merged as Params);
      set.paneActions = items.map((item) => (item.id === def.id ? def : item));
    });
    return { key: keyOf(ownerOf(target), String(p.id)), updated: true };
  },
  "paneHeader.removeAction": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const items = set.paneActions ?? [];
      found = items.some((item) => item.id === p.id);
      set.paneActions = items.filter((item) => item.id !== p.id);
    });
    if (!found) throw new Error(`No pane header button "${p.id}" here. paneHeader.list shows every button and its owner.`);
  },
};

// ── chrome styles ─────────────────────────────────────────────────────────

function chromeInfo(ctx: CallContext, layer: unknown): ChromeInfo {
  const styles = effectiveChrome(customizations.get()) ?? {};
  const own = ownHolder(ctx, layer).chrome ?? {};
  const regions = {} as Record<ChromeRegion, ChromeFieldInfo[]>;
  for (const region of CHROME_REGIONS) {
    regions[region] = Object.entries(CHROME_FIELDS[region]).map(([name, field]): ChromeFieldInfo => {
      const value = styles[region]?.[name];
      return {
        name,
        kind: field.kind,
        description: field.description,
        ...(field.kind === "length" ? { min: field.min, max: field.max } : {}),
        ...(field.kind === "enum" ? { values: [...field.values] } : {}),
        ...(value !== undefined ? { value } : {}),
      };
    });
  }
  return { styles, own, regions };
}

function regionOrThrow(value: unknown): ChromeRegion {
  if (!isChromeRegion(value)) throw new Error(`region is one of: ${CHROME_REGIONS.join(", ")} (got ${JSON.stringify(value)}).`);
  return value;
}

function styleOrThrow(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} maps field names to values (null clears a field). layout.getChrome lists the fields.`);
  return value as Record<string, unknown>;
}

const CHROME_HANDLERS: Record<string, Handler> = {
  "layout.getChrome": (p, ctx) => chromeInfo(ctx, p.layer),
  "layout.setChrome": async (p, ctx) => {
    const changes: [ChromeRegion, Record<string, unknown>][] = [];
    if (p.styles !== undefined) {
      for (const [region, style] of Object.entries(styleOrThrow(p.styles, "styles"))) changes.push([regionOrThrow(region), styleOrThrow(style, `styles.${region}`)]);
    }
    if (p.region !== undefined || p.style !== undefined) changes.push([regionOrThrow(p.region), styleOrThrow(p.style, "style")]);
    if (!changes.length) throw new Error('Pass region and style ({ region: "tabs", style: { height: 28 } }), or styles for several regions at once.');
    const replace = p.replace === true;
    // Check everything before writing anything.
    for (const [region, style] of changes) setChromeOn({}, region, style);
    await editCustomizations((draft) => {
      const holder = holderOf(draft, ctx, p.layer);
      for (const [region, style] of changes) setChromeOn(holder, region, style, replace);
    });
    return chromeInfo(ctx, p.layer);
  },
  "layout.resetChrome": async (p, ctx) => {
    const region = p.region === undefined ? undefined : regionOrThrow(p.region);
    await editCustomizations((draft) => {
      const holder = holderOf(draft, ctx, p.layer);
      if (!holder.chrome) return;
      if (region) setChromeOn(holder, region, {}, true);
      else delete holder.chrome;
    });
    return chromeInfo(ctx, p.layer);
  },
};

export const CHROME_SDK_HANDLERS: Record<string, Handler> = { ...TOPBAR_HANDLERS, ...PANE_HANDLERS, ...CHROME_HANDLERS };
