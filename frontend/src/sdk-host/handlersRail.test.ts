import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn() } }));

const { UI_HANDLERS } = await import("./handlersUi");
const { customizations, normalizeCustomizations } = await import("../lib/customizations");
const { contributions } = await import("../lib/contributions");
const { METHODS, PERMISSIONS } = await import("./spec");

type Ctx = Parameters<(typeof UI_HANDLERS)[string]>[1];
const assistant = { caller: "assistant" } as Ctx;
const call = async (name: string, params: Record<string, unknown> = {}, ctx: Ctx = assistant): Promise<any> => UI_HANDLERS[name](params, ctx);

beforeEach(() => {
  customizations.set(normalizeCustomizations({}));
  contributions.retain("plugin", new Set());
  contributions.retain("layer", new Set());
});

describe("rail SDK", () => {
  it("lists the built-in buttons in their default places", async () => {
    const list = await call("rail.list");
    expect(list.map((item: { key: string }) => item.key)).toEqual([
      "builtin:tree",
      "builtin:browser",
      "builtin:graph",
      "builtin:today",
      "builtin:terminal",
      "builtin:plugins",
      "builtin:settings",
      "builtin:workspaces",
    ]);
    expect(list.find((item: { key: string }) => item.key === "builtin:settings")).toMatchObject({ group: "bottom", index: 1, hideable: false, builtin: true });
  });

  it("moves and hides buttons in the user's layout, and resets", async () => {
    let layout = await call("rail.setItemLayout", { key: "graph", group: "bottom", index: 0, layer: "base" });
    expect(layout.buttons.filter((b: { group: string; hidden: boolean }) => b.group === "bottom" && !b.hidden)[0].key).toBe("builtin:graph");
    layout = await call("rail.configure", { items: { browser: { hidden: true } }, layer: "base" });
    expect(layout.buttons.find((b: { key: string }) => b.key === "builtin:browser")).toMatchObject({ hidden: true, index: -1 });
    expect(customizations.get().rail?.items?.["builtin:browser"]).toEqual({ hidden: true });
    layout = await call("rail.configure", { reset: true, layer: "base" });
    expect(customizations.get().rail).toBeUndefined();
    expect(layout.buttons.every((b: { hidden: boolean }) => !b.hidden)).toBe(true);
  });

  it("refuses to hide Settings and explains bad input", async () => {
    await expect(call("rail.setItemLayout", { key: "settings", hidden: true, layer: "base" })).rejects.toThrow(/Settings can't be hidden/);
    await expect(call("rail.configure", { items: { "builtin:settings": { hidden: true } }, layer: "base" })).rejects.toThrow(/Settings can't be hidden/);
    await expect(call("rail.setItemLayout", { key: "nope", hidden: true })).rejects.toThrow(/No rail button "nope"/);
    await expect(call("rail.setItemLayout", { key: "graph", group: "left" })).rejects.toThrow(/"top" or "bottom"/);
    await expect(call("rail.configure", {})).rejects.toThrow(/Pass items/);
  });

  it("adds, updates and removes a contributed button on a layer", async () => {
    await expect(call("rail.setItem", { id: "inbox", title: "Inbox", icon: "inbox" })).rejects.toThrow(/something to do on click/);
    await expect(call("rail.setItem", { id: "inbox", title: "Inbox" })).rejects.toThrow(/needs an icon/);
    const info = await call("rail.setItem", { id: "inbox", title: "Inbox", icon: "inbox", command: "app.search", badge: 3 });
    expect(info).toMatchObject({ key: "layer:assistant:inbox", group: "top", order: 50, builtin: false });
    await Promise.resolve();
    const listed = (await call("rail.list")).find((item: { key: string }) => item.key === "layer:assistant:inbox");
    expect(listed).toMatchObject({ badge: "3", command: "app.search", hidden: false, index: 5 });
    await call("rail.updateItem", { id: "inbox", badge: null, active: true });
    expect(customizations.get().layers.find((layer) => layer.id === "assistant")?.railItems[0]).toMatchObject({ id: "inbox", active: true });
    expect(customizations.get().layers.find((layer) => layer.id === "assistant")?.railItems[0].badge).toBeUndefined();
    await expect(call("rail.updateItem", { id: "inbox", icon: null })).rejects.toThrow(/can't be removed/);
    await call("rail.removeItem", { id: "inbox" });
    await expect(call("rail.removeItem", { id: "inbox" })).rejects.toThrow(/No rail button "inbox" here/);
  });

  it("has spec entries with a permission users can grant", () => {
    const names = METHODS.filter((method) => method.name.startsWith("rail.")).map((method) => method.name);
    expect(names.sort()).toEqual(["rail.configure", "rail.getLayout", "rail.list", "rail.removeItem", "rail.setItem", "rail.setItemLayout", "rail.updateItem"]);
    for (const name of names) expect(UI_HANDLERS[name]).toBeTypeOf("function");
    expect(PERMISSIONS.some((permission) => permission.id === "ui.rail")).toBe(true);
  });
});


