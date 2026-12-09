/**
 * Handlers for the UI surfaces plugins and the assistant can extend: customization layers
 * and appearance, sidebar tabs and layout, status bar widgets, custom block and node types,
 * HTML view messaging, questions (ui.ask) and the plugin test/install loop.
 *
 * Where writes go
 *   - Plugins: contributions (tabs, widgets, block/node types) live on the running plugin
 *     frame and disappear when it stops; appearance goes to the layer "plugin:<id>", which
 *     only applies while the plugin runs. Plugins cannot write to other layers.
 *   - Layer views (HTML that a layer added) act on their own layer.
 *   - The assistant writes into the chat's layer (ctx.layer), a named layer (`layer`), or
 *     with layer "base" into the user's own customizations.
 */
import { api, errorMessage } from "../lib/api";
import type { Manifest } from "../lib/api";
import {
  BUILTIN_SIDEBAR_TAB_INFO,
  BUILTIN_STATUS_WIDGETS,
  LIMITS,
  LOCAL_ID,
  TYPE_ID,
  contributions,
  MENU_SLOTS,
  jsonClone,
  normalizeBlockType,
  normalizeMenuItem,
  normalizeNodeType,
  normalizeOverlay,
  normalizePropertyType,
  normalizeRailItem,
  normalizeSettingField,
  normalizeSidebarTab,
  normalizeStatusWidget,
  upsert,
} from "../lib/contributions";
import type { ContributionOwner, ContributionSet, NodeTypeDef, RailItemDef, OverlayContribution, PropertyTypeContribution } from "../lib/contributions";
import {
  BUILTIN_SIDEBAR_TABS,
  COMPONENTS,
  LAYER_ID,
  cleanCss,
  customizations,
  ensureLayer,
  lookOf,
} from "../lib/customizations";
import type { Customizations, Layer, Look } from "../lib/customizations";
import { effectiveRail, effectiveStatusBar } from "../lib/customizations";
import { BUILTIN_RAIL_ITEMS, RAIL_LOCKED_KEY, isRailGroup, mergeRailLayout, normalizeRailItemLayout, normalizeRailLayout, railPlacePatch, railSlots, resolveRail } from "../lib/railLayout";
import type { RailItemLayout, RailLayout } from "../lib/railLayout";
import { isStatusItemHidden, mergeStatusBar, normalizeStatusBar, normalizeStatusItem, normalizeStatusWidth } from "../lib/statusLayout";
import type { StatusBarLayout, StatusItemLayout } from "../lib/statusLayout";
import { devlog } from "../lib/devlog";
import { pluginConfigure } from "../lib/pluginConfigure";
import { askQuestionsOf, dialogs } from "../lib/dialogs";
import { activateSidebarTab, availableTabs, hiddenSidebarTabs, moveSidebarTab, resolveSidebar, setSidebarGroups } from "../lib/sidebarLayout";
import { viewHub } from "../lib/viewFrame";
import { pluginRuntime } from "../plugins/runtime";
import { loadOptions } from "../lib/pluginOptions";
import { PERMISSIONS, PLUGIN_CATEGORIES } from "./spec";
import { POPUP_HANDLERS } from "./handlersPopups";
import { applyEdits } from "./textEdits";
import type { TextEdit } from "./textEdits";
import { SNIPPET_ID, applyTokens, displayTitle, editCustomizations, editorFor, pluginInfo, requireMeta, store } from "./handlers";
import type { CallContext } from "./handlers";
import type {
  AskResult,
  BlockTypeInfo,
  ContributionOwnerInfo,
  LayerInfo,
  LogEntryInfo,
  MenuItemInfo,
  NodeTypeInfo,
  PluginInstallResult,
  PluginTestResult,
  SettingFieldInfo,
  SidebarInfo,
  SidebarTabInfo,
  StatusWidgetInfo,
  StatusBarLayoutInfo,
  RailItemInfo,
  RailLayoutInfo,
} from "./types";
import { SDK_VERSION } from "./handlers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Params = Record<string, any>;
type Handler = (params: Params, ctx: CallContext) => unknown;

// ── targets ────────────────────────────────────────────────────────────────

interface LayerTarget {
  kind: "layer";
  id: string;
  init: Partial<Layer> & { name: string };
  /** The layer must already exist (layer views acting on their own layer). */
  existing?: boolean;
}

interface PluginTarget {
  kind: "plugin";
  pluginId: string;
  pluginName: string;
}

type Target = LayerTarget | PluginTarget;

const USER_LAYER: LayerTarget = { kind: "layer", id: "user", init: { name: "My customizations", source: "user", description: "Changes you asked for without a chat layer." } };

/** The layer a layer-view is acting for, from its caller id "layer:<id>". */
function viewLayerId(ctx: CallContext): string | undefined {
  return ctx.caller === "plugin" && ctx.pluginId?.startsWith("layer:") ? ctx.pluginId.slice("layer:".length) : undefined;
}

function rejectAppViews(ctx: CallContext) {
  if (ctx.caller === "plugin" && ctx.pluginId?.startsWith("app:")) throw new Error("Views made on the Home page cannot change the app's UI.");
}

function assistantLayer(ctx: CallContext, layer: unknown): LayerTarget {
  if (layer === "base") return USER_LAYER;
  if (typeof layer === "string" && layer) {
    if (!LAYER_ID.test(layer)) throw new Error("Layer ids are lowercase letters, digits, dots, dashes, colons or underscores.");
    return { kind: "layer", id: layer, init: { name: layer, source: "assistant", ...(ctx.layer?.chatId ? { chatId: ctx.layer.chatId } : {}) } };
  }
  if (ctx.layer) return { kind: "layer", id: ctx.layer.id, init: { name: ctx.layer.name, source: "assistant", ...(ctx.layer.chatId ? { chatId: ctx.layer.chatId } : {}) } };
  return { kind: "layer", id: "assistant", init: { name: "Assistant", source: "assistant" } };
}

/** Where tabs, widgets and block/node types from this caller go. */
function contributionTarget(ctx: CallContext, layer: unknown): Target {
  rejectAppViews(ctx);
  const own = viewLayerId(ctx);
  if (own) return { kind: "layer", id: own, init: { name: own }, existing: true };
  if (ctx.caller === "plugin") {
    if (layer !== undefined && layer !== "") throw new Error("Plugins add UI to themselves; the layer parameter is for the assistant.");
    if (!ctx.pluginId) throw new Error("Unknown plugin.");
    return { kind: "plugin", pluginId: ctx.pluginId, pluginName: ctx.pluginName ?? ctx.pluginId };
  }
  return assistantLayer(ctx, layer);
}

function pluginLayerId(pluginId: string): string {
  return `plugin:${pluginId.toLowerCase().replace(/[^a-z0-9:._-]/g, "-")}`.slice(0, 80);
}

/** Where tokens, component styles and CSS from this caller go. Undefined = the base document. */
function appearanceTarget(ctx: CallContext, layer: unknown): LayerTarget | undefined {
  rejectAppViews(ctx);
  const own = viewLayerId(ctx);
  if (own) return { kind: "layer", id: own, init: { name: own }, existing: true };
  if (ctx.caller === "plugin") {
    if (layer !== undefined && layer !== "") throw new Error("Plugin appearance changes go to the plugin's own layer; the layer parameter is for the assistant.");
    if (!ctx.pluginId) throw new Error("Unknown plugin.");
    return {
      kind: "layer",
      id: pluginLayerId(ctx.pluginId),
      init: { name: ctx.pluginName ?? ctx.pluginId, source: "plugin", pluginId: ctx.pluginId, description: "Appearance changes made by this plugin. They apply while it runs." },
    };
  }
  if (layer === "base") return undefined;
  return assistantLayer(ctx, layer);
}

function layerFor(doc: Customizations, target: LayerTarget): Layer {
  if (target.existing) {
    const layer = doc.layers.find((item) => item.id === target.id);
    if (!layer) throw new Error(`The layer "${target.id}" no longer exists.`);
    layer.updatedAt = Date.now();
    return layer;
  }
  return ensureLayer(doc, target.id, target.init);
}

function ownerOf(target: Target): ContributionOwner {
  if (target.kind === "plugin") return { kind: "plugin", id: target.pluginId, name: target.pluginName };
  const layer = customizations.get().layers.find((item) => item.id === target.id);
  return { kind: "layer", id: target.id, name: layer?.name ?? target.init.name };
}

function keyOf(owner: Pick<ContributionOwner, "kind" | "id">, localId: string): string {
  return `${owner.kind}:${owner.id}:${localId}`;
}

/** Apply a change to the target's contribution set. */
async function editSet(target: Target, ctx: CallContext, change: (set: ContributionSet) => void): Promise<void> {
  if (target.kind === "layer") {
    await editCustomizations((draft) => change(layerFor(draft, target)));
    return;
  }
  const apply = (current: ContributionSet) => {
    const next = jsonClone(current);
    change(next);
    return next;
  };
  if (ctx.surface) ctx.surface.editContributions(apply);
  else pluginRuntime.editContributions(target.pluginId, apply);
}

async function editLook(target: LayerTarget | undefined, change: (look: Look) => void): Promise<Customizations> {
  return editCustomizations((draft) => change(target ? layerFor(draft, target) : draft));
}

function ownerInfo(owner: ContributionOwner): ContributionOwnerInfo {
  return { kind: owner.kind, id: owner.id, name: owner.name };
}

// ── layers ────────────────────────────────────────────────────────────────

function layerInfo(layer: Layer): LayerInfo {
  return jsonClone(layer) as unknown as LayerInfo;
}

function requireLayer(doc: Customizations, id: string): Layer {
  const layer = doc.layers.find((item) => item.id === id);
  if (!layer) {
    const known = doc.layers.map((item) => `"${item.id}"`).join(", ") || "none";
    throw new Error(`No customization layer "${id}". Layers: ${known}.`);
  }
  return layer;
}

/** Plugins may only manage their own layer; layer views only theirs. */
function checkLayerAccess(ctx: CallContext, id: string) {
  rejectAppViews(ctx);
  const own = viewLayerId(ctx);
  if (own && own !== id) throw new Error("A layer's views can only change that layer.");
  if (ctx.caller === "plugin" && !own && ctx.pluginId && id !== pluginLayerId(ctx.pluginId)) {
    throw new Error(`Plugins can only manage their own layer ("${pluginLayerId(ctx.pluginId)}").`);
  }
}

async function loadedDoc(): Promise<Customizations> {
  if (!customizations.isLoaded()) await customizations.load();
  return customizations.get();
}

const APPEARANCE_HANDLERS: Record<string, Handler> = {
  "appearance.get": async () => jsonClone(await loadedDoc()),
  "appearance.setTokens": (p, ctx) =>
    editLook(appearanceTarget(ctx, p.layer), (look) => {
      applyTokens(look.tokens.light, p.both);
      applyTokens(look.tokens.dark, p.both);
      applyTokens(look.tokens.light, p.light);
      applyTokens(look.tokens.dark, p.dark);
    }),
  "appearance.styleComponent": (p, ctx) => {
    if (!COMPONENTS.some((component) => component.id === p.component)) {
      throw new Error(`Unknown component "${p.component}". Known: ${COMPONENTS.map((component) => component.id).join(", ")}.`);
    }
    return editLook(appearanceTarget(ctx, p.layer), (look) => {
      const current = { ...(look.components[p.component] ?? {}) };
      if (p.css !== undefined) current.css = cleanCss(p.css) || undefined;
      if (p.rules !== undefined) current.rules = cleanCss(p.rules) || undefined;
      if (p.hidden !== undefined) current.hidden = p.hidden || undefined;
      if (!current.css && !current.rules && !current.hidden) delete look.components[p.component];
      else look.components[p.component] = current;
    });
  },
  "appearance.addCss": (p, ctx) => {
    if (!SNIPPET_ID.test(p.id)) throw new Error("Snippet id must be lowercase letters, digits and dashes (max 48).");
    return editLook(appearanceTarget(ctx, p.layer), (look) => {
      const snippet = { id: p.id, label: p.label || p.id, css: cleanCss(p.css), enabled: p.enabled !== false };
      const index = look.css.findIndex((item) => item.id === p.id);
      if (index >= 0) look.css[index] = snippet;
      else look.css.push(snippet);
    });
  },
  "appearance.removeCss": (p, ctx) =>
    editLook(appearanceTarget(ctx, p.layer), (look) => {
      const before = look.css.length;
      look.css = look.css.filter((item) => item.id !== p.id);
      if (look.css.length === before) throw new Error(`No CSS snippet "${p.id}" here. appearance.get shows the base snippets and each layer's.`);
    }),
  "appearance.reset": (p, ctx) =>
    editLook(appearanceTarget(ctx, p.layer), (look) => {
      const scope = p.scope ?? "all";
      if (scope === "all" || scope === "tokens") look.tokens = { light: {}, dark: {} };
      if (scope === "all" || scope === "css") look.css = [];
      if (scope === "all" || scope === "components") look.components = {};
    }),
  "appearance.listLayers": async () => (await loadedDoc()).layers.map(layerInfo),
  "appearance.setLayer": async (p, ctx) => {
    checkLayerAccess(ctx, p.id);
    let result: Layer | undefined;
    await editCustomizations((draft) => {
      const existing = draft.layers.find((item) => item.id === p.id);
      let layer: Layer;
      if (existing) {
        layer = existing;
        layer.updatedAt = Date.now();
      } else {
        const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : p.id;
        const init: Partial<Layer> & { name: string } = ctx.caller === "plugin" && ctx.pluginId
          ? { name, source: "plugin", pluginId: ctx.pluginId }
          : { name, source: "assistant", ...(ctx.layer?.chatId ? { chatId: ctx.layer.chatId } : {}) };
        layer = ensureLayer(draft, p.id, init);
      }
      if (typeof p.name === "string" && p.name.trim()) layer.name = p.name.trim().slice(0, 80);
      if (typeof p.description === "string") layer.description = p.description.trim().slice(0, 400) || undefined;
      if (typeof p.enabled === "boolean") layer.enabled = p.enabled;
      if (typeof p.icon === "string") {
        const icon = p.icon.trim();
        if (!icon) delete layer.icon;
        else if (/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(icon) || (icon.startsWith("emoji:") && icon.length > 6)) layer.icon = icon;
        else throw new Error(`icon must be a Lucide icon name such as "palette" or "emoji:🎨".`);
      }
      if (typeof p.color === "string") {
        const color = p.color.trim().toLowerCase();
        if (!color) delete layer.color;
        else if (/^#[0-9a-f]{6}$/.test(color)) layer.color = color;
        else throw new Error(`color must be a hex colour such as "#7c5cff".`);
      }
      if (Array.isArray(p.categories)) {
        const known = new Set<string>(PLUGIN_CATEGORIES);
        const categories = [...new Set(p.categories.map((id) => String(id).trim().toLowerCase()))];
        const unknown = categories.filter((id) => !known.has(id));
        if (unknown.length) throw new Error(`Unknown category "${unknown[0]}". Use up to 3 of: ${PLUGIN_CATEGORIES.join(", ")}.`);
        if (categories.length) layer.categories = categories.slice(0, 3);
        else delete layer.categories;
      }
      result = layer;
    });
    return layerInfo(requireLayer(customizations.get(), result!.id));
  },
  "appearance.setLayerPermissions": async (p, ctx) => {
    if (ctx.caller === "plugin") throw new Error("Only you or the assistant (with your confirmation) can grant permissions to a layer.");
    const known = new Set<string>(PERMISSIONS.map((permission) => permission.id));
    const unknown = (p.permissions as string[]).filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`Unknown permissions: ${unknown.join(", ")}.`);
    await editCustomizations((draft) => {
      const layer = requireLayer(draft, p.id);
      layer.permissions = [...new Set(p.permissions as string[])];
      layer.updatedAt = Date.now();
    });
    return layerInfo(requireLayer(customizations.get(), p.id));
  },
  "appearance.removeLayer": async (p, ctx) => {
    checkLayerAccess(ctx, p.id);
    await editCustomizations((draft) => {
      requireLayer(draft, p.id);
      draft.layers = draft.layers.filter((item) => item.id !== p.id);
    });
  },
};

// ── ui.ask ────────────────────────────────────────────────────────────────

const ASK_HANDLERS: Record<string, Handler> = {
  "ui.ask": async (p, ctx): Promise<AskResult> => {
    const rounds = Array.isArray(p.questions) && p.questions.length > 0;
    const questions = askQuestionsOf(p as Record<string, unknown>);
    if (!questions.length) throw new Error(rounds ? "ui.ask: every item of questions needs a question." : "ui.ask needs a question.");
    if (!rounds && !questions[0].options.length && p.allowText === false) throw new Error("ui.ask needs options, or allowText.");
    const first = questions[0];
    const answer = await dialogs.ask({
      question: rounds ? (typeof p.question === "string" ? p.question.slice(0, 600) : "") : first.question,
      options: first.options,
      multiple: first.multiple,
      allowText: first.allowText,
      placeholder: first.placeholder,
      ...(rounds ? { questions } : {}),
      source: ctx.caller === "plugin" ? ctx.pluginName : undefined,
    });
    return { answer: answer.answer, choices: answer.choices, cancelled: answer.cancelled, ...(answer.answers ? { answers: answer.answers } : {}) };
  },
};

// ── sidebar ───────────────────────────────────────────────────────────────

function sidebarKeys(): string[] {
  return availableTabs(contributions.current().sidebarTabs.map((tab) => tab.key));
}

function sidebarTabInfos(): SidebarTabInfo[] {
  const builtins: SidebarTabInfo[] = BUILTIN_SIDEBAR_TABS.map((id) => ({ key: id, id, title: BUILTIN_SIDEBAR_TAB_INFO[id].title, icon: BUILTIN_SIDEBAR_TAB_INFO[id].icon, builtin: true, kind: "builtin" }));
  const contributed: SidebarTabInfo[] = contributions.current().sidebarTabs.map((tab) => ({
    key: tab.key,
    id: tab.id,
    title: tab.title,
    ...(tab.icon ? { icon: tab.icon } : {}),
    builtin: false,
    owner: ownerInfo(tab.owner),
    kind: tab.view.html ? "html" : "markdown",
  }));
  return [...builtins, ...contributed];
}

function sidebarInfo(): SidebarInfo {
  const settings = store().settings;
  return {
    open: settings.rightOpen,
    width: settings.rightWidth,
    groups: resolveSidebar(customizations.get().sidebar, sidebarKeys()).map((group) => ({ tabs: group.tabs, active: group.active, size: group.size })),
    hidden: hiddenSidebarTabs(customizations.get().sidebar, sidebarKeys()),
    tabs: sidebarTabInfos(),
  };
}

/** Accepts a full key, a built-in id, or a tab id (the caller's own tabs win). */
function resolveTabKey(ref: string, ctx: CallContext): string {
  const keys = sidebarKeys();
  if (keys.includes(ref)) return ref;
  const tabs = contributions.current().sidebarTabs.filter((tab) => tab.id === ref);
  if (tabs.length) {
    const own = viewLayerId(ctx);
    const mine = tabs.find((tab) =>
      ctx.caller === "plugin"
        ? own ? tab.owner.kind === "layer" && tab.owner.id === own : tab.owner.kind === "plugin" && tab.owner.id === ctx.pluginId
        : tab.owner.kind === "layer" && tab.owner.id === (ctx.layer?.id ?? "assistant"),
    );
    return (mine ?? tabs[0]).key;
  }
  throw new Error(`No sidebar tab "${ref}". Tabs: ${keys.join(", ")}.`);
}

function showTab(key: string, split: boolean) {
  const keys = sidebarKeys();
  // Showing it first also brings it back from the left sidebar or from hidden.
  activateSidebarTab(key, keys);
  if (split) moveSidebarTab(key, -1, undefined, keys);
  const state = store();
  if (!state.settings.rightOpen) state.updateSettings({ rightOpen: true });
  state.setRightTab(key);
}

const SIDEBAR_HANDLERS: Record<string, Handler> = {
  "sidebar.list": () => sidebarInfo(),
  "sidebar.setTab": async (p, ctx) => {
    if (!p.html && !p.markdown) throw new Error("A sidebar tab needs html or markdown.");
    const def = normalizeSidebarTab({ id: p.id, title: p.title, icon: p.icon, view: { html: p.html, markdown: p.markdown, actions: p.actions } });
    if (!def) throw new Error("Tab ids are letters, digits, dots, dashes and underscores (max 64), starting with a letter or digit.");
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.sidebarTabs = upsert(set.sidebarTabs, def, (tab) => tab.id, LIMITS.sidebarTabs, "sidebar tabs");
    });
    const owner = ownerOf(target);
    const key = keyOf(owner, def.id);
    if (p.open || p.split) {
      if (!sidebarKeys().includes(key)) throw new Error("The tab was saved but is not showing — its layer may be switched off.");
      showTab(key, Boolean(p.split));
    }
    return { key, id: def.id, title: def.title, ...(def.icon ? { icon: def.icon } : {}), builtin: false, owner: ownerInfo(owner), kind: def.view.html ? "html" : "markdown" } satisfies SidebarTabInfo;
  },
  "sidebar.removeTab": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      found = set.sidebarTabs.some((tab) => tab.id === p.id);
      set.sidebarTabs = set.sidebarTabs.filter((tab) => tab.id !== p.id);
    });
    if (!found) throw new Error(`No sidebar tab "${p.id}" here. sidebar.list shows every tab and its owner.`);
    const key = keyOf(ownerOf(target), p.id);
    if (store().rightTab === key) store().setRightTab("outline");
  },
  "sidebar.openTab": (p, ctx) => {
    showTab(resolveTabKey(p.id, ctx), Boolean(p.split));
  },
  "sidebar.setLayout": (p, ctx) => {
    const keys = sidebarKeys();
    const groups = (p.groups as { tabs: string[]; active?: string; size?: number }[]).map((group) => {
      const tabs = group.tabs.map((ref) => resolveTabKey(ref, ctx));
      return { tabs, active: group.active ? resolveTabKey(group.active, ctx) : tabs[0], size: group.size };
    });
    setSidebarGroups(groups, keys);
    if (typeof p.width === "number") store().updateSettings({ rightWidth: Math.max(240, Math.min(900, Math.round(p.width))) });
    return sidebarInfo();
  },
  "sidebar.moveTab": (p, ctx) => {
    moveSidebarTab(resolveTabKey(p.id, ctx), p.group, p.index, sidebarKeys());
    return sidebarInfo();
  },
};

// ── status bar ────────────────────────────────────────────────────────────

function statusInfos(): StatusWidgetInfo[] {
  const layout = effectiveStatusBar(customizations.get());
  const items = layout?.items ?? {};
  const place = (info: StatusWidgetInfo): StatusWidgetInfo => {
    const custom = items[info.key];
    const hidden = isStatusItemHidden(info.key, layout);
    return {
      ...info,
      ...(custom?.side ? { side: custom.side } : {}),
      ...(custom?.order !== undefined ? { order: custom.order } : {}),
      ...(custom?.width !== undefined ? { width: custom.width } : {}),
      ...(hidden ? { hidden: true } : {}),
    };
  };
  const builtins: StatusWidgetInfo[] = BUILTIN_STATUS_WIDGETS.map((widget) =>
    place({ key: `builtin:${widget.id}`, id: widget.id, side: widget.side, order: widget.order, builtin: true, text: widget.title, kind: "builtin" }),
  );
  const contributed: StatusWidgetInfo[] = contributions.current().statusWidgets.map((widget) =>
    place({
      key: widget.key,
      id: widget.id,
      side: widget.side,
      order: widget.order,
      builtin: false,
      ...(widget.text ? { text: widget.text } : {}),
      ...(widget.width !== undefined ? { width: widget.width } : {}),
      kind: widget.html ? "html" : "text",
      owner: ownerInfo(widget.owner),
    }),
  );
  const rank = { left: 0, center: 1, right: 2 } as const;
  return [...builtins, ...contributed].sort((a, b) => (a.side === b.side ? a.order - b.order : rank[a.side] - rank[b.side]));
}

function statusLayoutInfo(): StatusBarLayoutInfo {
  const layout = effectiveStatusBar(customizations.get());
  return {
    ...(layout?.hidden ? { hidden: true } : {}),
    separator: layout?.separator ?? "none",
    ...(layout?.gap !== undefined ? { gap: layout.gap } : {}),
    ...(layout?.height !== undefined ? { height: layout.height } : {}),
    ...(layout?.padding !== undefined ? { padding: layout.padding } : {}),
    ...(layout?.fontSize !== undefined ? { fontSize: layout.fontSize } : {}),
    items: jsonClone(layout?.items ?? {}),
    widgets: statusInfos(),
  };
}

/** Item keys as given ("save", "builtin:save", own widget id, full key) → layout keys. */
function statusLayoutKey(key: string, ctx: CallContext): string {
  const known = statusInfos().map((info) => info.key);
  if (known.includes(key)) return key;
  if (known.includes(`builtin:${key}`)) return `builtin:${key}`;
  if (ctx.caller === "plugin" && ctx.pluginId && !ctx.pluginId.includes(":")) {
    const own = keyOf({ kind: "plugin", id: ctx.pluginId }, key);
    if (known.includes(own)) return own;
  }
  const own = viewLayerId(ctx);
  if (own && known.includes(keyOf({ kind: "layer", id: own }, key))) return keyOf({ kind: "layer", id: own }, key);
  const matches = known.filter((item) => item.endsWith(`:${key}`));
  if (matches.length === 1) return matches[0];
  if (/^[A-Za-z0-9:._-]{1,200}$/.test(key)) return key; // a widget that isn't running yet
  throw new Error(`No status bar item "${key}". statusBar.list shows every item key.`);
}

async function editStatusLayout(ctx: CallContext, layer: unknown, change: (current: StatusBarLayout | undefined) => StatusBarLayout | undefined): Promise<StatusBarLayoutInfo> {
  const target = appearanceTarget(ctx, layer);
  await editCustomizations((draft) => {
    const holder: { statusBar?: StatusBarLayout } = target ? layerFor(draft, target) : draft;
    const next = normalizeStatusBar(change(holder.statusBar));
    if (next) holder.statusBar = next;
    else delete holder.statusBar;
  });
  return statusLayoutInfo();
}

function statusItemPatch(p: Params): StatusItemLayout {
  const item = normalizeStatusItem(p) ?? {};
  if (p.width !== undefined && normalizeStatusWidth(p.width) === undefined) throw new Error('width is a px number, "auto", "fill" or "NN%".');
  return item;
}

const STATUS_HANDLERS: Record<string, Handler> = {
  "statusBar.list": () => statusInfos(),
  "statusBar.getLayout": () => statusLayoutInfo(),
  "statusBar.configure": (p, ctx) => {
    const patch: StatusBarLayout = {};
    for (const key of ["separator", "gap", "height", "padding", "fontSize", "hidden"] as const) if (p[key] !== undefined) (patch as Record<string, unknown>)[key] = p[key];
    if (p.items !== undefined) {
      if (!p.items || typeof p.items !== "object" || Array.isArray(p.items)) throw new Error("items maps item keys to { hidden, side, order, width, align }.");
      patch.items = {};
      for (const [key, value] of Object.entries(p.items as Record<string, unknown>)) {
        patch.items[statusLayoutKey(key, ctx)] = statusItemPatch((value ?? {}) as Params);
      }
    }
    const clean = normalizeStatusBar(patch) ?? {};
    return editStatusLayout(ctx, p.layer, (current) => mergeStatusBar(p.reset === true ? undefined : current, clean));
  },
  "statusBar.setItem": (p, ctx) => {
    const key = statusLayoutKey(String(p.key ?? ""), ctx);
    const item = statusItemPatch(p);
    return editStatusLayout(ctx, p.layer, (current) => mergeStatusBar(current, { items: { [key]: item } }));
  },
  "statusBar.setWidget": async (p, ctx) => {
    if (!p.text && !p.html && !p.icon) throw new Error("A status widget needs text, an icon or html.");
    const def = normalizeStatusWidget(p);
    if (!def) throw new Error("Widget ids are letters, digits, dots, dashes and underscores (max 64).");
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.statusWidgets = upsert(set.statusWidgets, def, (widget) => widget.id, LIMITS.statusWidgets, "status widgets");
    });
    const owner = ownerOf(target);
    return {
      key: keyOf(owner, def.id),
      id: def.id,
      side: def.side,
      order: def.order,
      builtin: false,
      ...(def.text ? { text: def.text } : {}),
      kind: def.html ? "html" : "text",
      owner: ownerInfo(owner),
    } satisfies StatusWidgetInfo;
  },
  /**
   * Change some fields of a widget without resending it (live counters, timers, progress).
   * null removes a field. HTML widgets get a changed `data` as props without reloading.
   */
  "statusBar.updateWidget": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let next: ReturnType<typeof normalizeStatusWidget>;
    await editSet(target, ctx, (set) => {
      const current = set.statusWidgets.find((widget) => widget.id === p.id);
      if (!current) throw new Error(`No status widget "${p.id}" here. Create it with statusBar.setWidget first.`);
      const merged: Record<string, unknown> = { ...current };
      for (const [name, value] of Object.entries(p)) {
        if (name === "id" || name === "layer") continue;
        if (value === null) delete merged[name];
        else merged[name] = value;
      }
      next = normalizeStatusWidget(merged);
      if (!next || (!next.text && !next.html && !next.icon)) throw new Error("A status widget needs text, an icon or html.");
      const def = next;
      set.statusWidgets = set.statusWidgets.map((widget) => (widget.id === def.id ? def : widget));
    });
    return { key: keyOf(ownerOf(target), String(p.id)), updated: true };
  },
  "statusBar.removeWidget": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      found = set.statusWidgets.some((widget) => widget.id === p.id);
      set.statusWidgets = set.statusWidgets.filter((widget) => widget.id !== p.id);
    });
    if (!found) throw new Error(`No status widget "${p.id}" here. statusBar.list shows every widget and its owner.`);
  },
};

// ── rail ──────────────────────────────────────────────────────────────────

function railSlotsNow() {
  return railSlots(contributions.current().railItems);
}

function railInfos(): RailItemInfo[] {
  const resolved = resolveRail(railSlotsNow(), effectiveRail(customizations.get()));
  const info = (slot: ReturnType<typeof railSlotsNow>[number], index: number, hidden: boolean): RailItemInfo => {
    const item = slot.item;
    return {
      key: slot.key,
      id: slot.builtin ?? item?.id ?? slot.key,
      title: slot.title,
      icon: slot.icon,
      group: slot.group,
      order: slot.order,
      index: hidden ? -1 : index,
      hidden,
      builtin: Boolean(slot.builtin),
      hideable: slot.key !== RAIL_LOCKED_KEY,
      ...(item
        ? {
            owner: ownerInfo(item.owner),
            ...(item.command ? { command: item.command } : {}),
            ...(item.tab ? { tab: item.tab } : {}),
            ...(item.popup ? { popup: true } : {}),
            ...(item.badge ? { badge: item.badge } : {}),
            ...(item.tooltip ? { tooltip: item.tooltip } : {}),
            ...(item.active ? { active: true } : {}),
          }
        : {}),
    };
  };
  return [
    ...resolved.top.map((slot, i) => info(slot, i, false)),
    ...resolved.bottom.map((slot, i) => info(slot, i, false)),
    ...resolved.hidden.map((slot) => info(slot, -1, true)),
  ];
}

function railLayoutInfo(): RailLayoutInfo {
  return { items: effectiveRail(customizations.get())?.items ?? {}, buttons: railInfos() };
}

/** Keys as given ("graph", "builtin:graph", own button id, full key) → layout keys. */
function railLayoutKey(key: string, ctx: CallContext): string {
  const known = railSlotsNow().map((slot) => slot.key);
  if (known.includes(key)) return key;
  if (known.includes(`builtin:${key}`)) return `builtin:${key}`;
  if (ctx.caller === "plugin" && ctx.pluginId && !ctx.pluginId.includes(":")) {
    const own = keyOf({ kind: "plugin", id: ctx.pluginId }, key);
    if (known.includes(own)) return own;
  }
  const layer = viewLayerId(ctx);
  if (layer && known.includes(keyOf({ kind: "layer", id: layer }, key))) return keyOf({ kind: "layer", id: layer }, key);
  const matches = known.filter((item) => item.endsWith(`:${key}`));
  if (matches.length === 1) return matches[0];
  if (/^(plugin|layer):[A-Za-z0-9:._-]{1,190}$/.test(key)) return key; // a button that isn't running yet
  throw new Error(`No rail button "${key}". rail.list shows every key (built-ins: ${BUILTIN_RAIL_ITEMS.map((item) => `builtin:${item.id}`).join(", ")}).`);
}

/** Validated layout fields for one item ({ hidden, group, order }). */
function railItemPatch(key: string, value: unknown): RailItemLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`rail layout for "${key}" must be an object like { group: "bottom", order: 15, hidden: false }.`);
  const raw = value as Params;
  if (raw.group !== undefined && !isRailGroup(raw.group)) throw new Error(`group is "top" or "bottom" (got ${JSON.stringify(raw.group)}).`);
  if (raw.order !== undefined && (typeof raw.order !== "number" || !Number.isFinite(raw.order))) throw new Error("order is a number (lower comes first; built-ins use 10, 20, 30).");
  if (raw.hidden !== undefined && typeof raw.hidden !== "boolean") throw new Error("hidden is true or false.");
  if (raw.hidden === true && key === RAIL_LOCKED_KEY) throw new Error("Settings can't be hidden: it is how the user gets back to every other layout. Move it instead.");
  return normalizeRailItemLayout({ hidden: raw.hidden, group: raw.group, order: raw.order }) ?? {};
}

async function editRailLayout(ctx: CallContext, layer: unknown, change: (current: RailLayout | undefined) => RailLayout | undefined): Promise<RailLayoutInfo> {
  const target = appearanceTarget(ctx, layer);
  await editCustomizations((draft) => {
    const holder: { rail?: RailLayout } = target ? layerFor(draft, target) : draft;
    const next = normalizeRailLayout(change(holder.rail));
    if (next) holder.rail = next;
    else delete holder.rail;
  });
  return railLayoutInfo();
}

function railItemOrThrow(p: Params): RailItemDef {
  const def = normalizeRailItem(p);
  if (!def) {
    if (typeof p.id !== "string" || !LOCAL_ID.test(p.id)) throw new Error("Rail button ids are letters, digits, dots, dashes and underscores (max 64), starting with a letter or digit.");
    if (typeof p.title !== "string" || !p.title.trim()) throw new Error("A rail button needs a title (shown as its tooltip and in the Customize rail list).");
    throw new Error("A rail button needs an icon: an emoji or an icon name from ICON_NAMES.");
  }
  if (p.group !== undefined && !isRailGroup(p.group)) throw new Error(`group is "top" or "bottom" (got ${JSON.stringify(p.group)}).`);
  if (!def.command && !def.popup && !def.tab) throw new Error("A rail button needs something to do on click: a command, a popup or a sidebar tab.");
  return def;
}

function railItemInfo(key: string): RailItemInfo | undefined {
  return railInfos().find((info) => info.key === key);
}

const RAIL_HANDLERS: Record<string, Handler> = {
  "rail.list": () => railInfos(),
  "rail.getLayout": () => railLayoutInfo(),
  "rail.configure": (p, ctx) => {
    const patch: RailLayout = { items: {} };
    if (p.items !== undefined) {
      if (!p.items || typeof p.items !== "object" || Array.isArray(p.items)) throw new Error("items maps button keys to { group, order, hidden }.");
      for (const [key, value] of Object.entries(p.items as Record<string, unknown>)) {
        const resolved = railLayoutKey(key, ctx);
        patch.items![resolved] = { ...patch.items![resolved], ...railItemPatch(resolved, value) };
      }
    }
    if (p.reset !== true && !Object.keys(patch.items!).length) throw new Error("Pass items to change, or reset: true to restore the default rail.");
    return editRailLayout(ctx, p.layer, (current) => mergeRailLayout(p.reset === true ? undefined : current, patch));
  },
  "rail.setItemLayout": (p, ctx) => {
    const key = railLayoutKey(String(p.key ?? ""), ctx);
    const item = railItemPatch(key, { hidden: p.hidden, group: p.group, order: p.order });
    if (p.index !== undefined && p.order !== undefined) throw new Error("Pass index or order, not both.");
    if (p.index !== undefined) {
      if (typeof p.index !== "number" || !Number.isInteger(p.index) || p.index < 0) throw new Error("index is a position in the group, 0 = first.");
      const place = railPlacePatch(railSlotsNow(), effectiveRail(customizations.get()), key, { group: item.group, index: p.index });
      if (!place) throw new Error(`No rail button "${key}" is showing yet; add it with rail.setItem first.`);
      const merged = mergeRailLayout(place, { items: { [key]: item } });
      return editRailLayout(ctx, p.layer, (current) => mergeRailLayout(current, merged));
    }
    if (!Object.keys(item).length) throw new Error("Pass group, order, index or hidden.");
    return editRailLayout(ctx, p.layer, (current) => mergeRailLayout(current, { items: { [key]: item } }));
  },
  "rail.setItem": async (p, ctx) => {
    const def = railItemOrThrow(p);
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.railItems = upsert(set.railItems ?? [], def, (item) => item.id, LIMITS.railItems, "rail buttons");
    });
    const key = keyOf(ownerOf(target), def.id);
    return (
      railItemInfo(key) ?? {
        key,
        id: def.id,
        title: def.title,
        icon: def.icon,
        group: def.group,
        order: def.order,
        index: -1,
        hidden: false,
        builtin: false,
        hideable: true,
        owner: ownerInfo(ownerOf(target)),
      }
    );
  },
  /** Change some fields of a button without resending it (badges, active state). null removes a field. */
  "rail.updateItem": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      const items = set.railItems ?? [];
      const current = items.find((item) => item.id === p.id);
      if (!current) throw new Error(`No rail button "${p.id}" here. Create it with rail.setItem first.`);
      const merged: Record<string, unknown> = { ...current };
      for (const [name, value] of Object.entries(p)) {
        if (name === "id" || name === "layer") continue;
        if (value === null) {
          if (name === "title" || name === "icon") throw new Error(`${name} can't be removed; pass a new one.`);
          delete merged[name];
        } else merged[name] = value;
      }
      const def = railItemOrThrow(merged as Params);
      set.railItems = items.map((item) => (item.id === def.id ? def : item));
    });
    return { key: keyOf(ownerOf(target), String(p.id)), updated: true };
  },
  "rail.removeItem": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const items = set.railItems ?? [];
      found = items.some((item) => item.id === p.id);
      set.railItems = items.filter((item) => item.id !== p.id);
    });
    if (!found) throw new Error(`No rail button "${p.id}" here. rail.list shows every button and its owner; built-in buttons can be hidden with rail.setItemLayout but not removed.`);
  },
};

// ── menus and plugin options ──────────────────────────────────────────────

function menuItemInfo(item: { id: string; key: string; menu: string; title: string; icon?: string; command: string; owner: ContributionOwner; danger?: boolean }): MenuItemInfo {
  return {
    key: item.key,
    id: item.id,
    menu: item.menu as MenuItemInfo["menu"],
    title: item.title,
    ...(item.icon ? { icon: item.icon } : {}),
    command: item.command,
    ...(item.danger ? { danger: true } : {}),
    owner: ownerInfo(item.owner),
  };
}

/** The fields a plugin declared: what it published at runtime, else its manifest. */
function settingFieldsOf(pluginId: string): SettingFieldInfo[] {
  return (contributions.get({ kind: "plugin", id: pluginId })?.settings ?? []) as SettingFieldInfo[];
}

const MENU_HANDLERS: Record<string, Handler> = {
  "menus.list": (p) => contributions.current().menuItems.filter((item) => !p.menu || item.menu === p.menu).map(menuItemInfo),
  "menus.addItem": async (p, ctx) => {
    const def = normalizeMenuItem(p);
    if (!def) throw new Error(`Menu items need an id (letters, digits, . - _), a menu (${MENU_SLOTS.join(", ")}), a title and a command.`);
    const target = contributionTarget(ctx, p.layer);
    if (target.kind === "layer" && !def.command.includes(":") && !def.command.includes(".")) {
      throw new Error(`"${def.command}" is not an app command id. Use commands.list to find one.`);
    }
    await editSet(target, ctx, (set) => {
      set.menuItems = upsert(set.menuItems, def, (item) => item.id, LIMITS.menuItems, "menu items");
    });
    const owner = ownerOf(target);
    return menuItemInfo({ ...def, key: keyOf(owner, def.id), owner });
  },
  "menus.removeItem": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      found = set.menuItems.some((item) => item.id === p.id);
      set.menuItems = set.menuItems.filter((item) => item.id !== p.id);
    });
    if (!found) throw new Error(`No menu item "${p.id}" here. menus.list shows every item and its owner.`);
  },
  "settings.define": async (p, ctx) => {
    if (!ctx.pluginId || ctx.caller !== "plugin") throw new Error("settings.define is only available to plugins.");
    const fields = (Array.isArray(p.fields) ? p.fields : []).map(normalizeSettingField);
    const bad = fields.findIndex((field) => !field);
    if (bad >= 0) throw new Error(`Field ${bad + 1} is invalid: keys are letters, digits, . - _ and select and multiselect fields need options.`);
    const clean = fields.filter((field): field is NonNullable<typeof field> => Boolean(field)).slice(0, LIMITS.settings);
    await editSet(contributionTarget(ctx, undefined), ctx, (set) => {
      set.settings = clean;
    });
    return clean as SettingFieldInfo[];
  },
  "settings.options": async (_p, ctx) => {
    if (!ctx.pluginId) throw new Error("settings.* is only available to plugins.");
    return loadOptions(ctx.pluginId, settingFieldsOf(ctx.pluginId));
  },
  "settings.openOptions": (_p, ctx) => {
    if (!ctx.pluginId || ctx.caller !== "plugin" || ctx.pluginId.includes(":")) throw new Error("settings.openOptions is only available to plugins.");
    pluginConfigure.open(ctx.pluginId);
  },
  "settings.setPage": (p, ctx) => {
    if (!ctx.pluginId || ctx.caller !== "plugin" || ctx.pluginId.includes(":")) throw new Error("settings.setPage is only available to plugins.");
    const html = typeof p.html === "string" ? p.html.slice(0, 200_000) : "";
    if (!html.trim()) {
      pluginConfigure.setPage(ctx.pluginId, null);
      return;
    }
    const num = (value: unknown, min: number, max: number) => (typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : undefined);
    pluginConfigure.setPage(ctx.pluginId, {
      html,
      ...(typeof p.title === "string" && p.title.trim() ? { title: p.title.trim().slice(0, 80) } : {}),
      ...(num(p.width, 320, 1000) ? { width: num(p.width, 320, 1000) } : {}),
      ...(num(p.height, 80, 900) ? { height: num(p.height, 80, 900) } : {}),
      ...(p.showFields === false ? { showFields: false } : {}),
    });
    if (p.open === true) pluginConfigure.open(ctx.pluginId);
  },
};

// ── blocks and nodes ──────────────────────────────────────────────────────

function typeClash(kind: "blockTypes" | "nodeTypes" | "cardTypes", type: string, owner: ContributionOwner) {
  const other = contributions.current()[kind].find((item) => item.type === type);
  if (other && (other.owner.kind !== owner.kind || other.owner.id !== owner.id)) {
    throw new Error(`The type "${type}" is already added by ${other.owner.name}. Pick another type id.`);
  }
}

function blockTypeInfo(def: { type: string; title: string; description?: string; icon?: string }, owner: ContributionOwner): BlockTypeInfo {
  return { type: def.type, title: def.title, ...(def.description ? { description: def.description } : {}), ...(def.icon ? { icon: def.icon } : {}), owner: ownerInfo(owner) };
}

function nodeTypeInfo(def: NodeTypeDef, owner: ContributionOwner): NodeTypeInfo {
  return { ...blockTypeInfo(def, owner), layout: def.layout ?? "full" };
}

interface NodeData {
  type: string;
  data: unknown;
}

function nodeDataOf(pageId: string): NodeData {
  const meta = requireMeta(pageId, "Page");
  if (meta.kind !== "custom") throw new Error(`"${displayTitle(pageId)}" is a ${meta.kind || "page"}, not a custom node.`);
  try {
    const parsed = JSON.parse(meta.data || "{}") as Partial<NodeData>;
    return { type: String(parsed.type ?? ""), data: parsed.data ?? null };
  } catch {
    return { type: "", data: null };
  }
}

function serializeNode(value: NodeData): string {
  const text = JSON.stringify(value);
  if (text.length > 1_000_000) throw new Error("Node data is larger than 1 MB.");
  return text;
}

const BLOCK_HANDLERS: Record<string, Handler> = {
  "blocks.registerType": async (p, ctx) => {
    if (!TYPE_ID.test(String(p.type ?? ""))) throw new Error("Block type ids are lowercase letters, digits, dots, dashes and underscores (max 64), e.g. \"acme.chart\".");
    const def = normalizeBlockType(p);
    if (!def) throw new Error("A block type needs a type, a title and html.");
    const target = contributionTarget(ctx, p.layer);
    const owner = ownerOf(target);
    typeClash("blockTypes", def.type, owner);
    await editSet(target, ctx, (set) => {
      set.blockTypes = upsert(set.blockTypes, def, (item) => item.type, LIMITS.blockTypes, "block types");
    });
    return blockTypeInfo(def, owner);
  },
  "blocks.unregisterType": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      found = set.blockTypes.some((item) => item.type === p.type);
      set.blockTypes = set.blockTypes.filter((item) => item.type !== p.type);
    });
    if (!found) throw new Error(`No block type "${p.type}" here. blocks.listTypes shows every type and its owner.`);
  },
  "blocks.listTypes": (): BlockTypeInfo[] => contributions.current().blockTypes.map((def) => blockTypeInfo(def, def.owner)),
  "blocks.insert": async (p) => {
    const def = contributions.current().blockTypeMap.get(p.type);
    if (!def) {
      const known = contributions.current().blockTypes.map((item) => item.type).join(", ") || "none";
      throw new Error(`No block type "${p.type}". Registered: ${known}. Add one with blocks.registerType.`);
    }
    const { handle } = editorFor();
    if (!handle.insertCustomBlock) throw new Error("This editor cannot insert custom blocks.");
    const blockId = await handle.insertCustomBlock(def.type, p.data === undefined ? def.defaultData : p.data, p.after || undefined);
    return { blockId };
  },
  "blocks.setData": async (p) => {
    const { handle } = editorFor();
    if (!handle.setCustomBlockData) throw new Error("This editor cannot change custom blocks.");
    await handle.setCustomBlockData(p.blockId, p.data);
  },
  "nodes.registerType": async (p, ctx) => {
    if (!TYPE_ID.test(String(p.type ?? ""))) throw new Error("Node type ids are lowercase letters, digits, dots, dashes and underscores (max 64), e.g. \"acme.kanban\".");
    const def = normalizeNodeType(p);
    if (!def) throw new Error("A node type needs a type, a title and html.");
    const target = contributionTarget(ctx, p.layer);
    const owner = ownerOf(target);
    typeClash("nodeTypes", def.type, owner);
    await editSet(target, ctx, (set) => {
      set.nodeTypes = upsert(set.nodeTypes, def, (item) => item.type, LIMITS.nodeTypes, "node types");
    });
    return nodeTypeInfo(def, owner);
  },
  "nodes.unregisterType": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      found = set.nodeTypes.some((item) => item.type === p.type);
      set.nodeTypes = set.nodeTypes.filter((item) => item.type !== p.type);
    });
    if (!found) throw new Error(`No node type "${p.type}" here. nodes.listTypes shows every type and its owner.`);
  },
  "nodes.listTypes": (): NodeTypeInfo[] => contributions.current().nodeTypes.map((def) => nodeTypeInfo(def, def.owner)),
  "nodes.create": async (p) => {
    const def = contributions.current().nodeTypeMap.get(p.type);
    if (!def) {
      const known = contributions.current().nodeTypes.map((item) => item.type).join(", ") || "none";
      throw new Error(`No node type "${p.type}". Registered: ${known}. Add one with nodes.registerType.`);
    }
    if (p.parentId) requireMeta(p.parentId, "Parent");
    const data = serializeNode({ type: def.type, data: p.data === undefined ? (def.defaultData ?? null) : p.data });
    const meta = await store().createItem("custom", p.parentId ?? "", { open: p.open !== false, title: typeof p.title === "string" && p.title.trim() ? p.title.trim() : def.title, data });
    if (!meta) throw new Error("The node was not created (no workspace is open).");
    return { pageId: meta.id };
  },
  "nodes.getData": (p) => nodeDataOf(p.pageId),
  "nodes.setData": async (p) => {
    const current = nodeDataOf(p.pageId);
    await store().setPageData(p.pageId, serializeNode({ type: current.type, data: p.data }));
  },
};

// ── views ─────────────────────────────────────────────────────────────────

const VIEW_HANDLERS: Record<string, Handler> = {
  "views.post": (p, ctx) => {
    if (ctx.caller !== "plugin" || !ctx.pluginId) throw new Error("views.post is for plugins.");
    const own = viewLayerId(ctx);
    const kind = own ? "layer" : "plugin";
    const id = own ?? ctx.pluginId;
    // Accept the full key from the view:message event as well as the plugin-local part.
    const prefix = keyOf({ kind, id }, "");
    const view = typeof p.view === "string" ? p.view : "";
    const key = view ? (view.startsWith(prefix) ? view : keyOf({ kind, id }, view)) : undefined;
    return { delivered: viewHub.message(kind, id, String(p.name), p.payload, key) };
  },
};

// ── plugins: test, install, logs ──────────────────────────────────────────

interface ManifestInput {
  id: string;
  name: string;
  version?: string;
  description?: string;
  permissions?: string[];
  commands?: { id: string; title: string }[];
  statusItems?: { id: string; label: string }[];
  panels?: { id: string; title: string }[];
  categories?: string[];
  icon?: string;
  color?: string;
  keywords?: string[];
}

/** The listing fields (categories, icon, color, keywords) the assistant may set; the backend validates them. */
function listingFields(input: { categories?: unknown; icon?: unknown; color?: unknown; keywords?: unknown }): Partial<Manifest> {
  const out: Partial<Manifest> = {};
  if (Array.isArray(input.categories)) out.categories = Array.from(new Set(input.categories.map((id) => String(id).trim().toLowerCase()).filter(Boolean)));
  if (typeof input.icon === "string") out.icon = input.icon.trim();
  if (typeof input.color === "string") out.color = input.color.trim().toLowerCase();
  if (Array.isArray(input.keywords)) out.keywords = Array.from(new Set(input.keywords.map((word) => String(word).trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean)));
  return out;
}

const PLUGIN_ID = /^[a-z0-9][a-z0-9.-]{1,63}$/;

function buildManifest(input: ManifestInput): Manifest {
  if (!input || typeof input !== "object") throw new Error("manifest is required.");
  if (!PLUGIN_ID.test(String(input.id ?? ""))) throw new Error("Plugin ids are lowercase letters, digits, dots and dashes, e.g. \"assistant.word-goals\".");
  if (!String(input.name ?? "").trim()) throw new Error("The manifest needs a name.");
  const known = new Set<string>(PERMISSIONS.map((permission) => permission.id));
  const permissions = Array.from(new Set(input.permissions ?? []));
  const unknown = permissions.filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`Unknown permissions: ${unknown.join(", ")}. Known: ${[...known].join(", ")}.`);
  return {
    id: input.id,
    name: input.name.trim(),
    version: input.version || "1.0.0",
    sdkVersion: SDK_VERSION,
    description: input.description ?? "",
    author: "Noteral Assistant",
    entry: "main.js",
    permissions,
    contributes: {
      commands: input.commands ?? [],
      statusItems: input.statusItems ?? [],
      panels: input.panels ?? [],
    },
    ...listingFields(input),
  } as Manifest;
}

/** 1.2.3 → 1.2.4 (anything unparsable becomes 1.0.1). */
function bumpPatch(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  return match ? `${match[1]}.${match[2]}.${Number(match[3]) + 1}` : "1.0.1";
}

/** Test-run, install and health-check a plugin; a plugin that fails to start is switched off. */
async function installPlugin(manifest: Manifest, code: string, styles: string, skipTest: boolean): Promise<PluginInstallResult> {
  let test: PluginTestResult | undefined;
  if (!skipTest) {
    test = (await pluginRuntime.trial(manifest, code, styles, 1500)) as PluginTestResult;
    if (!test.ok) throw new Error(`The plugin failed its test run, so nothing was installed. Fix it and try again.\n${summarizeTest(test)}`);
  }
  let info;
  try {
    info = await api.installGeneratedPlugin(manifest, code, styles, manifest.permissions ?? []);
    await store().loadPlugins();
  } catch (error) {
    throw new Error(`The plugin was not installed: ${errorMessage(error)}`);
  }
  const health = await pluginRuntime.health(manifest.id);
  if (health.status === "failed") {
    // Don't leave a broken plugin running; the assistant can fix it and install again.
    await api.togglePlugin(manifest.id, false).catch(() => undefined);
    await store().loadPlugins();
    health.error = `Turned off because it failed to start: ${health.error ?? "unknown error"}`;
    info = { ...info, enabled: false };
  }
  return { ...pluginInfo(info), ...(test ? { test } : {}), health };
}

/** Keeps a plugin's appearance layer named after the plugin. */
async function renamePluginLayer(pluginId: string, name: string) {
  const layerId = pluginLayerId(pluginId);
  if (!customizations.get().layers.some((layer) => layer.id === layerId && layer.name !== name)) return;
  await editCustomizations((draft) => {
    const layer = draft.layers.find((item) => item.id === layerId);
    if (layer) layer.name = name.slice(0, 80);
  });
}

function summarizeTest(result: PluginTestResult): string {
  const lines = [`Status: ${result.status}${result.error ? ` — ${result.error}` : ""}`];
  const errors = result.logs.filter((entry) => entry.level !== "info").slice(-8);
  if (errors.length) lines.push("Log:", ...errors.map((entry) => `  [${entry.level}] ${entry.message}`));
  if (result.skipped.length) lines.push(`Skipped write calls: ${[...new Set(result.skipped)].join(", ")}`);
  return lines.join("\n");
}

const PLUGIN_HANDLERS: Record<string, Handler> = {
  "plugins.test": async (p): Promise<PluginTestResult> => {
    const manifest = buildManifest(p.manifest);
    const waitMs = Math.max(0, Math.min(10_000, Number(p.waitMs ?? 1500)));
    return (await pluginRuntime.trial(manifest, String(p.code ?? ""), p.styles ?? "", waitMs)) as PluginTestResult;
  },
  "plugins.create": async (p): Promise<PluginInstallResult> => {
    const code = String(p.code ?? "");
    if (!code.trim()) throw new Error("code is required.");
    return installPlugin(buildManifest(p.manifest), code, p.styles ?? "", Boolean(p.skipTest));
  },
  "plugins.edit": async (p): Promise<PluginInstallResult & { version: string; replaced: number }> => {
    const source = await api.getPluginSource(p.id);
    const manifest = structuredClone(source.manifest) as Manifest;
    const file = p.file === "styles" ? "styles" : "code";
    let code = source.code;
    let styles = source.styles ?? "";
    let replaced = 0;
    if (p.edits?.length) {
      const outcome = applyEdits(file === "styles" ? styles : code, p.edits as TextEdit[], `${manifest.name} (${file === "styles" ? "styles.css" : "main.js"})`);
      replaced = outcome.replaced;
      if (file === "styles") styles = outcome.text;
      else code = outcome.text;
    }
    if (p.permissions) {
      const known = new Set<string>(PERMISSIONS.map((permission) => permission.id));
      const unknown = (p.permissions as string[]).filter((id) => !known.has(id));
      if (unknown.length) throw new Error(`Unknown permissions: ${unknown.join(", ")}.`);
      manifest.permissions = Array.from(new Set(p.permissions as string[]));
    }
    if (typeof p.description === "string") manifest.description = p.description;
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (typeof p.name === "string" && !name) throw new Error("name can't be empty.");
    const renamed = Boolean(name) && name !== manifest.name;
    const listing = listingFields(p);
    const relisted = Object.keys(listing).length > 0;
    if (!replaced && !p.permissions && typeof p.description !== "string" && !(typeof p.version === "string" && p.version)) {
      if (!renamed && !relisted) throw new Error("Nothing to change: pass edits, permissions, description, name, categories, icon, color or keywords.");
      // Listing details alone need no reinstall: same code, same version.
      const info = await api.updatePluginDetails(manifest.id, { ...(renamed ? { name } : {}), ...listing });
      await store().loadPlugins();
      if (renamed) await renamePluginLayer(manifest.id, info.manifest.name);
      return { ...pluginInfo(info), health: await pluginRuntime.health(manifest.id), version: info.manifest.version, replaced: 0 };
    }
    if (renamed) manifest.name = name;
    for (const [key, value] of Object.entries(listing) as [keyof Manifest, unknown][]) {
      // "" and [] clear a field.
      if (value === "" || (Array.isArray(value) && !value.length)) delete manifest[key];
      else (manifest as unknown as Record<string, unknown>)[key] = value;
    }
    manifest.version = typeof p.version === "string" && p.version ? p.version : bumpPatch(manifest.version);
    const result = await installPlugin(manifest, code, styles, Boolean(p.skipTest));
    if (renamed) await renamePluginLayer(manifest.id, manifest.name);
    return { ...result, version: manifest.version, replaced };
  },
  "plugins.logs": (p): LogEntryInfo[] => {
    const limit = Math.max(1, Math.min(400, Number(p.limit ?? 50)));
    const entries = [...devlog.read(`plugin:${p.id}`, 0, 400), ...devlog.read(`trial:${p.id}`, 0, 400)];
    return entries
      .sort((a, b) => a.at - b.at)
      .slice(-limit)
      .map((entry) => ({ at: entry.at, level: entry.level, message: entry.message }));
  },
  "plugins.uninstall": async (p) => {
    await api.uninstallPlugin(p.id);
    await store().loadPlugins();
    const layerId = pluginLayerId(p.id);
    if (customizations.get().layers.some((layer) => layer.id === layerId)) {
      await editCustomizations((draft) => {
        draft.layers = draft.layers.filter((layer) => layer.id !== layerId);
      });
    }
    devlog.clear(`plugin:${p.id}`);
  },
};

// ── floating overlays ─────────────────────────────────────────────────────

function overlayInfo(overlay: OverlayContribution) {
  return {
    key: overlay.key,
    id: overlay.id,
    ...(overlay.title ? { title: overlay.title } : {}),
    position: overlay.position,
    stack: overlay.stack ?? "app",
    interactive: overlay.interactive !== false,
    ...(overlay.hidden ? { hidden: true } : {}),
    owner: ownerInfo(overlay.owner),
  };
}

/** Merge a patch into a stored def: null removes a field, id/layer are routing only. */
function patched(current: object, patch: Params): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(current as Record<string, unknown>) };
  for (const [name, value] of Object.entries(patch)) {
    if (name === "id" || name === "layer" || name === "type") continue;
    if (value === null) delete merged[name];
    else if (value !== undefined) merged[name] = value;
  }
  return merged;
}

const OVERLAY_HANDLERS: Record<string, Handler> = {
  "ui.listOverlays": () => contributions.current().overlays.map(overlayInfo),
  "ui.setOverlay": async (p, ctx) => {
    const def = normalizeOverlay(p);
    if (!def) throw new Error("An overlay needs an id (letters, digits, dots, dashes, underscores) and html.");
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      set.overlays = upsert(set.overlays ?? [], def, (item) => item.id, LIMITS.overlays, "overlays");
    });
    return { key: keyOf(ownerOf(target), def.id), id: def.id };
  },
  "ui.updateOverlay": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    await editSet(target, ctx, (set) => {
      const list = set.overlays ?? [];
      const current = list.find((item) => item.id === p.id);
      if (!current) throw new Error(`No overlay "${p.id}" here. Create it with ui.setOverlay first.`);
      const next = normalizeOverlay(patched(current, p));
      if (!next) throw new Error("That change leaves the overlay without html.");
      set.overlays = list.map((item) => (item.id === next.id ? next : item));
    });
    return { key: keyOf(ownerOf(target), String(p.id)), updated: true };
  },
  "ui.removeOverlay": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const list = set.overlays ?? [];
      found = list.some((item) => item.id === p.id);
      set.overlays = list.filter((item) => item.id !== p.id);
    });
    if (!found) throw new Error(`No overlay "${p.id}" here. ui.listOverlays shows every overlay and its owner.`);
  },
};

// ── database property types ───────────────────────────────────────────────

function propertyTypeInfo(def: PropertyTypeContribution) {
  return {
    key: def.key,
    type: def.type,
    title: def.title,
    valueType: def.valueType,
    ...(def.icon ? { icon: def.icon } : {}),
    ...(def.description ? { description: def.description } : {}),
    editor: Boolean(def.editor),
    config: (def.config ?? []).map((field) => field.key),
    owner: ownerInfo(def.owner),
  };
}

const PROPERTY_TYPE_HANDLERS: Record<string, Handler> = {
  "databases.listPropertyTypes": () => contributions.current().propertyTypes.map(propertyTypeInfo),
  "databases.registerPropertyType": async (p, ctx) => {
    if (!p.render && !p.renderer) throw new Error("A property type needs a render template (or a renderer function from the SDK).");
    const def = normalizePropertyType(p);
    if (!def) throw new Error("Property type ids are lowercase letters, digits, dots, dashes and underscores (max 64).");
    const taken = contributions.current().propertyTypeMap.get(def.type);
    const target = contributionTarget(ctx, p.layer);
    const owner = ownerOf(target);
    if (taken && (taken.owner.kind !== owner.kind || taken.owner.id !== owner.id)) {
      throw new Error(`The property type "${def.type}" belongs to ${taken.owner.name}. Pick another id.`);
    }
    await editSet(target, ctx, (set) => {
      set.propertyTypes = upsert(set.propertyTypes ?? [], def, (item) => item.type, LIMITS.propertyTypes, "property types");
    });
    return propertyTypeInfo({ ...def, owner, permissions: [], key: keyOf(owner, def.type) } as PropertyTypeContribution);
  },
  "databases.unregisterPropertyType": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const list = set.propertyTypes ?? [];
      found = list.some((item) => item.type === p.type);
      set.propertyTypes = list.filter((item) => item.type !== p.type);
    });
    if (!found) throw new Error(`No property type "${p.type}" here.`);
  },
};

export const UI_HANDLERS: Record<string, Handler> = {
  ...OVERLAY_HANDLERS,
  ...PROPERTY_TYPE_HANDLERS,
  ...APPEARANCE_HANDLERS,
  ...ASK_HANDLERS,
  ...SIDEBAR_HANDLERS,
  ...STATUS_HANDLERS,
  ...RAIL_HANDLERS,
  ...MENU_HANDLERS,
  ...BLOCK_HANDLERS,
  ...VIEW_HANDLERS,
  ...PLUGIN_HANDLERS,
  ...POPUP_HANDLERS,
};

/** Exposed for the plugin manager and tests. */
export { lookOf, pluginLayerId };
/** Shared with handlersCanvas (card types are contributions like node types). */
export { contributionTarget, editSet, ownerInfo, ownerOf, typeClash };
/** Shared with handlersChrome (top bar, pane header buttons, chrome styles). */
export { appearanceTarget, keyOf, layerFor, viewLayerId };
