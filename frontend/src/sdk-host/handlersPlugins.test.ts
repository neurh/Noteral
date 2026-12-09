import { beforeEach, describe, expect, it, vi } from "vitest";

const manifest = { id: "com.example.clock", name: "Clock", version: "1.0.0", sdkVersion: "2.0.0", entry: "main.js", permissions: ["ui.status"] };
const info = (name: string, version = "1.0.0") => ({ manifest: { ...manifest, name, version }, enabled: true, source: "assistant", problem: "" });

vi.mock("../plugins/runtime", () => ({
  pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn(), health: vi.fn(async () => ({ status: "ready", logs: [] })), trial: vi.fn(async () => ({ ok: true, status: "ready", logs: [], skipped: [] })) },
}));
vi.mock("../lib/api", async (original) => {
  const actual = await original<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getPluginSource: vi.fn(async () => ({ manifest, code: "Noteral.register(class extends Noteral.Plugin {});", styles: "" })),
      updatePluginDetails: vi.fn(async (_id: string, details: { name?: string; categories?: string[]; icon?: string; color?: string }) => ({
        ...info(details.name ?? "Clock"),
        manifest: { ...manifest, ...details },
      })),
      installGeneratedPlugin: vi.fn(async (m: typeof manifest) => info(m.name, m.version)),
      listPlugins: vi.fn(async () => []),
      saveCustomizations: vi.fn(async () => undefined),
      getCustomizations: vi.fn(async () => JSON.stringify({ layers: [{ id: "plugin:com.example.clock", name: "Clock", source: "plugin", pluginId: manifest.id }] })),
    },
  };
});

const { UI_HANDLERS } = await import("./handlersUi");
const { api } = await import("../lib/api");
const { customizations, newLayer, normalizeCustomizations } = await import("../lib/customizations");
const { METHODS } = await import("./spec");

type Ctx = Parameters<(typeof UI_HANDLERS)[string]>[1];
const call = async (name: string, params: Record<string, unknown>): Promise<any> => UI_HANDLERS[name](params, { caller: "assistant" } as Ctx);

beforeEach(async () => {
  vi.mocked(api.updatePluginDetails).mockClear();
  vi.mocked(api.installGeneratedPlugin).mockClear();
  customizations.set(normalizeCustomizations({ layers: [newLayer("plugin:com.example.clock", "Clock", { source: "plugin", pluginId: manifest.id })] }));
  await customizations.load();
});

describe("plugins.edit name", () => {
  it("is in the spec", () => {
    const spec = METHODS.find((method) => method.name === "plugins.edit");
    expect(JSON.stringify(spec?.params)).toContain('"name"');
  });

  it("renames in place when only the name changes", async () => {
    const result = await call("plugins.edit", { id: manifest.id, name: "  Desk clock " });
    expect(api.updatePluginDetails).toHaveBeenCalledWith(manifest.id, { name: "Desk clock" });
    expect(api.installGeneratedPlugin).not.toHaveBeenCalled();
    expect(result).toMatchObject({ version: "1.0.0", replaced: 0 });
    expect(customizations.get().layers[0].name).toBe("Desk clock");
  });

  it("reinstalls with the new name when other things change too", async () => {
    const result = await call("plugins.edit", { id: manifest.id, name: "Desk clock", description: "Shows the time." });
    expect(api.updatePluginDetails).not.toHaveBeenCalled();
    expect(vi.mocked(api.installGeneratedPlugin).mock.calls[0][0]).toMatchObject({ name: "Desk clock", version: "1.0.1", description: "Shows the time." });
    expect(result.version).toBe("1.0.1");
  });

  it("refuses an empty name", async () => {
    await expect(call("plugins.edit", { id: manifest.id, name: "  " })).rejects.toThrow(/name can't be empty/);
  });
});

describe("plugins.edit listing details", () => {
  it("are in the spec of plugins.edit and plugins.create", () => {
    for (const name of ["plugins.edit", "plugins.create"]) {
      const params = JSON.stringify(METHODS.find((method) => method.name === name)?.params);
      for (const field of ["categories", "icon", "color", "keywords"]) expect(params).toContain(`"${field}"`);
      expect(params).toContain('"appearance"');
    }
  });

  it("saves categories, icon and colour in place, without a reinstall", async () => {
    const result = await call("plugins.edit", { id: manifest.id, categories: ["Productivity", "productivity", "home"], icon: " timer ", color: "#2F8F6B" });
    expect(api.updatePluginDetails).toHaveBeenCalledWith(manifest.id, { categories: ["productivity", "home"], icon: "timer", color: "#2f8f6b" });
    expect(api.installGeneratedPlugin).not.toHaveBeenCalled();
    expect(result).toMatchObject({ version: "1.0.0", replaced: 0 });
  });

  it("go into the reinstalled manifest along with a code change, and empty values clear", async () => {
    vi.mocked(api.getPluginSource).mockResolvedValueOnce({ manifest: { ...manifest, icon: "clock", color: "#4b7187" }, code: "Noteral.register(class extends Noteral.Plugin {});", styles: "" } as never);
    await call("plugins.edit", { id: manifest.id, edits: [{ find: "{}", replace: "{ }" }], keywords: ["Time", "time", "clock"], icon: "", color: "" });
    const installed = vi.mocked(api.installGeneratedPlugin).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(installed).toMatchObject({ keywords: ["time", "clock"], version: "1.0.1" });
    expect(installed).not.toHaveProperty("icon");
    expect(installed).not.toHaveProperty("color");
  });

  it("plugins.create keeps them in the manifest", async () => {
    await call("plugins.create", {
      manifest: { id: "assistant.focus", name: "Focus", version: "1.0.0", description: "Timer.", categories: ["productivity"], icon: "emoji:⏱️", color: "#C68D4D" },
      code: "Noteral.register(class extends Noteral.Plugin {});",
    });
    expect(vi.mocked(api.installGeneratedPlugin).mock.calls[0][0]).toMatchObject({ categories: ["productivity"], icon: "emoji:⏱️", color: "#c68d4d" });
  });
});

describe("appearance.setLayer listing details", () => {
  it("sets, validates and clears icon, colour and categories", async () => {
    const id = "plugin:com.example.clock";
    const info = await call("appearance.setLayer", { id, icon: "palette", color: "#C68D4D", categories: ["Appearance", "home", "appearance"] });
    expect(info).toMatchObject({ icon: "palette", color: "#c68d4d", categories: ["appearance", "home"] });
    await expect(call("appearance.setLayer", { id, icon: "Not An Icon" })).rejects.toThrow(/Lucide icon name/);
    await expect(call("appearance.setLayer", { id, color: "orange" })).rejects.toThrow(/hex colour/);
    await expect(call("appearance.setLayer", { id, categories: ["themes"] })).rejects.toThrow(/Unknown category "themes"/);
    const cleared = await call("appearance.setLayer", { id, icon: "", color: "", categories: [] });
    expect(cleared.icon).toBeUndefined();
    expect(cleared.color).toBeUndefined();
    expect(cleared.categories).toBeUndefined();
    expect(await call("appearance.setLayer", { id, icon: "emoji:🎨" })).toMatchObject({ icon: "emoji:🎨" });
  });

  it("documents the new setting types for settings.define", () => {
    const spec = METHODS.find((method) => method.name === "settings.define");
    const text = JSON.stringify(spec?.params);
    for (const type of ["secret", "multiselect", "list", "keybinding", "date", "maxItems"]) expect(text).toContain(type);
  });
});
