// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addLayer, emptyCustomizations, layerFile, layerFileName, newLayer, parseLayerFile } from "../lib/customizations";
import { CustomizationRow, customizationLayers, layerMatches } from "./CustomizationPlugins";
import { FoldSection } from "./FoldSection";

afterEach(cleanup);

const KEY = "noteral.plugins.collapsedSections";

describe("FoldSection", () => {
  it("folds and remembers it for the next page", () => {
    const view = render(<FoldSection id="perm-test" title="Permissions">body</FoldSection>);
    const toggle = screen.getByRole("button", { name: /permissions/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("body")).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("body")).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "[]")).toContain("perm-test");

    view.unmount();
    render(<FoldSection id="perm-test" title="Permissions">body</FoldSection>);
    expect(screen.queryByText("body")).toBeNull();
  });

  it("starts folded when asked and remembers being opened", () => {
    const view = render(<FoldSection id="details-test" title="Details" defaultCollapsed>facts</FoldSection>);
    expect(screen.queryByText("facts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /details/i }));
    expect(screen.getByText("facts")).toBeTruthy();
    view.unmount();
    render(<FoldSection id="details-test" title="Details" defaultCollapsed>facts</FoldSection>);
    expect(screen.getByText("facts")).toBeTruthy();
  });

  it("keeps header actions out of the toggle", () => {
    let clicks = 0;
    render(
      <FoldSection id="settings-test" title="Settings" actions={<button type="button" onClick={() => clicks++}>Full settings page</button>}>
        options
      </FoldSection>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Full settings page" }));
    expect(clicks).toBe(1);
    expect(screen.getByText("options")).toBeTruthy();
  });
});

describe("customizations as plugins", () => {
  const assistant = newLayer("chat:abc", "Warm paper", { source: "assistant", chatId: "abc", tokens: { light: { bg: "#fdf6e3" }, dark: {} } });
  const ownLayer = newLayer("plugin:com.example.theme", "Theme plugin", { source: "plugin", pluginId: "com.example.theme" });
  const orphan = newLayer("plugin:com.example.gone", "Gone plugin", { source: "plugin", pluginId: "com.example.gone" });

  it("lists every layer except the one an installed plugin owns", () => {
    const shown = customizationLayers([assistant, ownLayer, orphan], new Set(["com.example.theme"]));
    expect(shown.map((layer) => layer.id)).toEqual(["chat:abc", "plugin:com.example.gone"]);
    expect(layerMatches(assistant, "paper")).toBe(true);
    expect(layerMatches(assistant, "ocean")).toBe(false);
  });

  it("shows a layer with the plugin row look: switch, export and a page", () => {
    const opened = vi.fn();
    render(<CustomizationRow layer={assistant} onOpen={opened} />);
    fireEvent.click(screen.getByRole("button", { name: "Warm paper details" }));
    expect(opened).toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "Enable Warm paper" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export Warm paper" })).toBeTruthy();
    expect(screen.getByText("1 token")).toBeTruthy();
  });

  it("exports to a file that imports back as your own layer", () => {
    const text = layerFile(assistant);
    expect(layerFileName(assistant)).toBe("chat-abc.json");
    const back = parseLayerFile(text);
    expect(back.id).toBe("chat:abc");
    expect(back.name).toBe("Warm paper");
    expect(back.tokens.light.bg).toBe("#fdf6e3");
    expect(back.source).toBe("user");
    expect(back.chatId).toBeUndefined();

    const doc = emptyCustomizations();
    addLayer(doc, back);
    addLayer(doc, { ...back, name: "Renamed" });
    expect(doc.layers.map((layer) => layer.name)).toEqual(["Renamed"]);
    expect(() => parseLayerFile("{}")).toThrow(/not a Noteral customization/);
    expect(() => parseLayerFile("nope")).toThrow(/not valid JSON/);
  });
});
