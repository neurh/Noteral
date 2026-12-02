// @vitest-environment jsdom
// jsdom: the app-commands test loads App.tsx, which needs a DOM.
import { describe, expect, it, vi } from "vitest";
import { commandRegistry, type AppCommand } from "./commands";
import { parseShortcut } from "./shortcuts";

const prefix = "test.registry.";

function command(id: string, title: string, category: string): AppCommand {
  return { id: prefix + id, title, category, run: () => undefined };
}

describe("command registry", () => {
  it("registers, sorts, notifies and unregisters", () => {
    const listener = vi.fn();
    const unsubscribe = commandRegistry.subscribe(listener);
    const dispose = commandRegistry.registerMany([
      command("b", "Zebra", "Writing"),
      command("a", "Alpha", "Navigation"),
    ]);
    const visible = commandRegistry.getSnapshot().filter((item) => item.id.startsWith(prefix));
    expect(visible.map((item) => item.title)).toEqual(["Alpha", "Zebra"]);
    expect(commandRegistry.get(prefix + "a")?.category).toBe("Navigation");
    expect(listener).toHaveBeenCalled();

    dispose();
    expect(commandRegistry.getSnapshot().some((item) => item.id.startsWith(prefix))).toBe(false);
    unsubscribe();
  });

  it("removes plugin commands by prefix", () => {
    commandRegistry.registerMany([command("x", "One", "Plugins"), command("y", "Two", "Plugins")]);
    commandRegistry.unregisterPrefix(prefix);
    expect(commandRegistry.getSnapshot().some((item) => item.id.startsWith(prefix))).toBe(false);
  });

  describe("user bindings", () => {
    const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
      ({ key, code: `Key${key.toUpperCase()}`, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

    it("override a command's own keys and update the label", () => {
      const own = { ...command("own", "Own", "Plugins"), keys: parseShortcut("Mod+Alt+J")!, shortcut: "Ctrl/⌘ Alt J" };
      const dispose = commandRegistry.registerMany([own]);
      expect(commandRegistry.forKeyEvent(press("j", { ctrlKey: true, altKey: true }))?.id).toBe(own.id);

      commandRegistry.setUserBindings({ [own.id]: "Mod+Alt+L" });
      expect(commandRegistry.forKeyEvent(press("j", { ctrlKey: true, altKey: true }))).toBeUndefined();
      expect(commandRegistry.forKeyEvent(press("l", { metaKey: true, altKey: true }))?.id).toBe(own.id);
      const shown = commandRegistry.getSnapshot().find((item) => item.id === own.id);
      expect(shown?.shortcut).toBe("Ctrl/⌘ Alt L");
      expect(commandRegistry.get(own.id)?.shortcut).toBe("Ctrl/⌘ Alt J");

      commandRegistry.setUserBindings({});
      expect(commandRegistry.getSnapshot().find((item) => item.id === own.id)?.shortcut).toBe("Ctrl/⌘ Alt J");
      dispose();
    });

    it("win over another command's own keys and show in boundTo", () => {
      const plugin = { ...command("plugin", "Plugin", "Plugins"), keys: parseShortcut("Mod+Alt+K")! };
      const app = command("app", "App", "Navigation");
      const dispose = commandRegistry.registerMany([plugin, app]);
      commandRegistry.setUserBindings({ [app.id]: "Mod+Alt+K" });
      expect(commandRegistry.forKeyEvent(press("k", { ctrlKey: true, altKey: true }))?.id).toBe(app.id);
      expect(commandRegistry.boundTo(parseShortcut("Mod+Alt+K")!)?.id).toBe(app.id);
      expect(commandRegistry.boundTo(parseShortcut("Mod+Alt+K")!, app.id)?.id).toBe(plugin.id);
      commandRegistry.setUserBindings({});
      dispose();
    });

    it("ignore unknown commands and keys a plugin could not bind", () => {
      const app = command("plain", "Plain", "Navigation");
      const dispose = commandRegistry.registerMany([app]);
      commandRegistry.setUserBindings({ [prefix + "missing"]: "Mod+Alt+M", [app.id]: "Mod+S" });
      expect(commandRegistry.forKeyEvent(press("m", { ctrlKey: true, altKey: true }))).toBeUndefined();
      expect(commandRegistry.boundTo(parseShortcut("Mod+Alt+M")!)).toBeUndefined();
      expect(commandRegistry.forKeyEvent(press("s", { ctrlKey: true }))).toBeUndefined();
      expect(commandRegistry.userBinding(app.id)).toBeUndefined();
      commandRegistry.setUserBindings({});
      dispose();
    });
  });
});

describe("app commands", () => {
  it("registers Print or save as PDF without a default key", async () => {
    const { makeCommands } = await import("../App");
    const print = makeCommands().find((item) => item.id === "app.print");
    expect(print?.title).toBe("Print or save as PDF");
    expect(print?.category).toBe("Pages");
    expect(print?.keys).toBeUndefined();
    // Only the print command answers to "print" (the palette ranks keyword hits).
    const answering = makeCommands().filter((item) => `${item.title} ${item.keywords ?? ""}`.toLowerCase().includes("print"));
    expect(answering.map((item) => item.id)).toEqual(["app.print"]);
  }, 60_000);
});
