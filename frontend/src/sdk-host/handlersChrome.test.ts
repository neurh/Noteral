import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn() } }));

const { CHROME_SDK_HANDLERS } = await import("./handlersChrome");
const { customizations, effectiveChrome, normalizeCustomizations, renderCustomizations } = await import("../lib/customizations");
const { contributions } = await import("../lib/contributions");
const { CHROME_FIELDS } = await import("../lib/chrome");
const { CHROME_DOC, METHODS, PERMISSIONS } = await import("./spec");
const { allHandlers } = await import("./registry");

type Ctx = Parameters<(typeof CHROME_SDK_HANDLERS)[string]>[1];
const assistant = { caller: "assistant" } as Ctx;
const plugin = { caller: "plugin", pluginId: "demo", pluginName: "Demo", permissions: ["ui.topbar", "ui.panes", "appearance"] } as unknown as Ctx;
const call = async (name: string, params: Record<string, unknown> = {}, ctx: Ctx = assistant): Promise<any> => CHROME_SDK_HANDLERS[name](params, ctx);
const keys = (list: { key: string; hidden: boolean }[]) => list.filter((item) => !item.hidden).map((item) => item.key);

beforeEach(() => {
  customizations.set(normalizeCustomizations({}));
  customizations.setRunningPlugins(["demo"]);
  contributions.retain("plugin", new Set());
  contributions.retain("layer", new Set());
});

describe("topBar SDK", () => {
  it("lists the built-in items in their default places", async () => {
    const list = await call("topBar.list");
    expect(list.map((item: { key: string }) => item.key)).toEqual(["builtin:sidebarLeft", "builtin:search", "builtin:assistant", "builtin:sidebarRight"]);
    expect(list.map((item: { side: string }) => item.side)).toEqual(["left", "center", "center", "right"]);
    expect(list[2]).toMatchObject({ key: "builtin:assistant", index: 1, builtin: true, hidden: false });
  });

  it("moves and hides items in the user's layout, styles the bar, and resets", async () => {
    let layout = await call("topBar.setItemLayout", { key: "search", side: "left", index: 0, layer: "base" });
    expect(keys(layout.buttons)).toEqual(["builtin:search", "builtin:sidebarLeft", "builtin:assistant", "builtin:sidebarRight"]);
    expect(layout.buttons.find((b: { key: string }) => b.key === "builtin:search")).toMatchObject({ side: "left", index: 0 });
    layout = await call("topBar.configure", { items: { sidebarRight: { hidden: true } }, height: 38, border: "var(--border)", search: "compact", layer: "base" });
    expect(layout.buttons.find((b: { key: string }) => b.key === "builtin:sidebarRight")).toMatchObject({ hidden: true, index: -1 });
    expect(layout.style).toEqual({ height: 38, border: "var(--border)", search: "compact" });
    expect(customizations.get().chrome?.topbar).toEqual({ height: 38, border: "var(--border)", search: "compact" });
    expect(renderCustomizations(customizations.get())).toContain("--topbar-h: 38px");
    layout = await call("topBar.configure", { height: null, layer: "base" });
    expect(layout.style).toEqual({ border: "var(--border)", search: "compact" });
    layout = await call("topBar.configure", { reset: true, layer: "base" });
    expect(customizations.get().topBar).toBeUndefined();
    expect(customizations.get().chrome).toBeUndefined();
    expect(layout.buttons.every((b: { hidden: boolean }) => !b.hidden)).toBe(true);
  });

  it("explains bad input", async () => {
    await expect(call("topBar.setItemLayout", { key: "nope", hidden: true })).rejects.toThrow(/No top bar item "nope"/);
    await expect(call("topBar.setItemLayout", { key: "search", side: "top" })).rejects.toThrow(/"left", "center" or "right"/);
    await expect(call("topBar.setItemLayout", { key: "search", index: 1, order: 3 })).rejects.toThrow(/index or order/);
    await expect(call("topBar.configure", {})).rejects.toThrow(/Pass items/);
    await expect(call("topBar.configure", { height: 500 })).rejects.toThrow(/topbar.height goes from 28 to 80 px/);
    await expect(call("topBar.configure", { background: "url(javascript:alert(1))" })).rejects.toThrow(/colou?r/i);
    expect(customizations.get().chrome).toBeUndefined();
  });

  it("adds, updates and removes a contributed button on a layer", async () => {
    await expect(call("topBar.setItem", { id: "sync", title: "Sync", icon: "refresh-cw" })).rejects.toThrow(/something to do on click/);
    await expect(call("topBar.setItem", { id: "sync", title: "Sync" })).rejects.toThrow(/needs an icon/);
    const info = await call("topBar.setItem", { id: "sync", title: "Sync", icon: "refresh-cw", label: "Sync", command: "app.search", badge: 2, side: "left" });
    expect(info).toMatchObject({ key: "layer:assistant:sync", side: "left", order: 50, builtin: false });
    await Promise.resolve();
    const listed = (await call("topBar.list")).find((item: { key: string }) => item.key === "layer:assistant:sync");
    expect(listed).toMatchObject({ badge: "2", label: "Sync", command: "app.search", hidden: false, index: 1 });
    await call("topBar.setItemLayout", { key: "sync", side: "right", index: 0, layer: "base" });
    expect(keys(await call("topBar.list")).slice(-2)).toEqual(["layer:assistant:sync", "builtin:sidebarRight"]);
    await call("topBar.updateItem", { id: "sync", badge: null, active: true });
    const stored = customizations.get().layers.find((layer) => layer.id === "assistant")?.topBarItems?.[0];
    expect(stored).toMatchObject({ id: "sync", active: true });
    expect(stored?.badge).toBeUndefined();
    await expect(call("topBar.updateItem", { id: "sync", icon: null })).rejects.toThrow(/can't be removed/);
    await call("topBar.removeItem", { id: "sync" });
    await expect(call("topBar.removeItem", { id: "sync" })).rejects.toThrow(/No top bar button "sync" here/);
  });
});

describe("paneHeader SDK", () => {
  it("adds, updates and removes header buttons", async () => {
    await expect(call("paneHeader.setAction", { id: "read", title: "Read", icon: "book-open" })).rejects.toThrow(/something to do on click/);
    await expect(call("paneHeader.setAction", { id: "read", title: "Read", icon: "book-open", command: "x", slot: "footer" })).rejects.toThrow(/"actions" or "tabs"/);
    const info = await call("paneHeader.setAction", { id: "read", title: "Read", icon: "book-open", command: "app.search", slot: "tabs", panes: "focused" });
    expect(info).toMatchObject({ key: "layer:assistant:read", slot: "tabs", panes: "focused", order: 50 });
    await Promise.resolve();
    expect((await call("paneHeader.list")).map((item: { key: string }) => item.key)).toEqual(["layer:assistant:read"]);
    await call("paneHeader.updateAction", { id: "read", slot: "actions", badge: "new" });
    expect(customizations.get().layers.find((layer) => layer.id === "assistant")?.paneActions?.[0]).toMatchObject({ slot: "actions", badge: "new" });
    await call("paneHeader.removeAction", { id: "read" });
    await expect(call("paneHeader.removeAction", { id: "read" })).rejects.toThrow(/No pane header button "read"/);
  });
});

describe("chrome styles", () => {
  it("sets, merges, clears and resets region styles", async () => {
    let info = await call("layout.setChrome", { region: "tabs", style: { height: "26px", radius: 4, indicator: "bottom", activeBackground: "var(--accent-soft)" }, layer: "base" });
    expect(info.styles.tabs).toEqual({ height: 26, radius: 4, indicator: "bottom", activeBackground: "var(--accent-soft)" });
    info = await call("layout.setChrome", { styles: { tabs: { radius: null }, rail: { width: 48 } }, layer: "base" });
    expect(info.styles).toEqual({ tabs: { height: 26, indicator: "bottom", activeBackground: "var(--accent-soft)" }, rail: { width: 48 } });
    const css = renderCustomizations(customizations.get());
    expect(css).toContain("--tab-h: 26px");
    expect(css).toContain("--rail-w: 48px");
    info = await call("layout.setChrome", { region: "tabs", style: { close: "always" }, replace: true, layer: "base" });
    expect(info.styles.tabs).toEqual({ close: "always" });
    info = await call("layout.resetChrome", { region: "tabs", layer: "base" });
    expect(info.styles).toEqual({ rail: { width: 48 } });
    await call("layout.resetChrome", { layer: "base" });
    expect(customizations.get().chrome).toBeUndefined();
  });

  it("rejects bad regions, fields and values without writing anything", async () => {
    await expect(call("layout.setChrome", { region: "footer", style: { height: 20 } })).rejects.toThrow(/region is one of/);
    await expect(call("layout.setChrome", { region: "tabs", style: { colour: "red" } })).rejects.toThrow(/tabs has no "colour"|colour/);
    await expect(call("layout.setChrome", { region: "tabs", style: { background: "red; } body { display: none" } })).rejects.toThrow();
    await expect(call("layout.setChrome", { styles: { rail: { width: 50 }, tabs: { height: 400 } } })).rejects.toThrow(/tabs.height/);
    await expect(call("layout.setChrome", { region: "tabs", style: { indicator: "left" } })).rejects.toThrow();
    await expect(call("layout.setChrome", {})).rejects.toThrow(/Pass region and style/);
    expect(effectiveChrome(customizations.get())).toBeUndefined();
  });

  it("keeps a plugin's styles in its own layer, applied only while it runs", async () => {
    await expect(call("layout.setChrome", { region: "rail", style: { width: 48 }, layer: "base" }, plugin)).rejects.toThrow(/own layer/);
    const info = await call("layout.setChrome", { region: "rail", style: { width: 48 } }, plugin);
    expect(info.own).toEqual({ rail: { width: 48 } });
    expect(customizations.get().chrome).toBeUndefined();
    expect(customizations.get().layers.find((layer) => layer.id === "plugin:demo")?.chrome).toEqual({ rail: { width: 48 } });
    expect(effectiveChrome(customizations.get())).toEqual({ rail: { width: 48 } });
    await call("topBar.configure", { items: { search: { side: "right" } } }, plugin);
    expect(customizations.get().layers.find((layer) => layer.id === "plugin:demo")?.topBar?.items?.["builtin:search"]).toEqual({ side: "right" });
    customizations.setRunningPlugins([]);
    expect(effectiveChrome(customizations.get())).toBeUndefined();
    expect((await call("topBar.list")).find((item: { key: string }) => item.key === "builtin:search")?.side).toBe("center");
  });

  it("describes every field in getChrome", async () => {
    const info = await call("layout.getChrome");
    expect(Object.keys(info.regions)).toEqual(Object.keys(CHROME_FIELDS));
    expect(info.regions.tabs.find((field: { name: string }) => field.name === "height")).toMatchObject({ kind: "length", min: 20, max: 48 });
    expect(info.regions.tabs.find((field: { name: string }) => field.name === "close")).toMatchObject({ kind: "enum", values: ["auto", "always", "hidden"] });
  });
});

describe("spec", () => {
  it("has spec entries and registered handlers with permissions users can grant", () => {
    const names = Object.keys(CHROME_SDK_HANDLERS).sort();
    const specced = METHODS.filter((method) => /^(topBar|paneHeader)\.|^layout\.(get|set|reset)Chrome$/.test(method.name)).map((method) => method.name);
    expect(specced.sort()).toEqual(names);
    for (const name of names) expect(allHandlers()[name]).toBeTypeOf("function");
    for (const id of ["ui.topbar", "ui.panes", "appearance"]) expect(PERMISSIONS.some((permission) => permission.id === id)).toBe(true);
  });

  it("documents exactly the chrome fields the host accepts", () => {
    for (const [region, fields] of Object.entries(CHROME_FIELDS)) {
      const line = CHROME_DOC.split("\n").find((item) => item.startsWith(`- ${region}:`));
      expect(line, region).toBeDefined();
      const documented = line!.replace(/^- \w+: /, "").split(/,\s*(?![^(]*\))/).map((item) => item.trim().split(" ")[0]);
      expect(documented, region).toEqual(Object.keys(fields));
    }
  });
});
