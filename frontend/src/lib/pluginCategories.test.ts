import { describe, expect, it } from "vitest";
import { CATEGORIES, CATEGORY_IDS, cleanCategories, communityCategories, countCategories, layerCategories, manifestCategories } from "./pluginCategories";
import { newLayer } from "./customizations";
import type { CommunityPlugin, Manifest } from "./api";

const manifest = (extra: Partial<Manifest>): Manifest => ({ id: "x.y", name: "X", version: "1.0.0", sdkVersion: "2.0.0", entry: "main.js", ...extra }) as Manifest;

describe("plugin categories", () => {
  it("has a label and icon for every id", () => {
    expect(CATEGORIES.map((item) => item.id)).toEqual([...CATEGORY_IDS]);
    for (const item of CATEGORIES) expect(item.label && item.icon && item.blurb).toBeTruthy();
  });

  it("cleans to known, unique, lowercase ids, at most three", () => {
    expect(cleanCategories(["Appearance", "appearance", "nope", "ai", "home", "views"])).toEqual(["appearance", "ai", "home"]);
    expect(cleanCategories(null)).toEqual([]);
  });

  it("uses a manifest's own categories first", () => {
    expect(manifestCategories(manifest({ categories: ["templates"], permissions: ["appearance"] }))).toEqual(["templates"]);
  });

  it("guesses from permissions, contributions and words when none are given", () => {
    expect(manifestCategories(manifest({ permissions: ["ui.styles"], description: "A warm theme" }))).toEqual(["appearance"]);
    expect(manifestCategories(manifest({ permissions: ["databases.read"] }))).toEqual(["databases"]);
    expect(manifestCategories(manifest({ description: "A pomodoro timer", permissions: ["ui.status"] }))).toEqual(["productivity"]);
  });

  it("places registry entries by their categories, then the release manifest, then words and tags", () => {
    const entry = { id: "a.b", name: "Sync", repo: "o/r", description: "Sync with GitHub", tags: ["developer"] } as CommunityPlugin;
    expect(communityCategories({ ...entry, categories: ["ai"] })).toEqual(["ai"]);
    expect(communityCategories(entry, manifest({ categories: ["home"] }))).toEqual(["home"]);
    expect(communityCategories(entry)).toEqual(["integrations", "developer"]);
  });

  it("places customizations by what they change, or their own choice", () => {
    const look = newLayer("chat:1", "Paper", { source: "assistant", tokens: { light: { bg: "#fff" }, dark: {} } });
    expect(layerCategories(look)).toEqual(["appearance"]);
    expect(layerCategories({ ...look, categories: ["templates"] })).toEqual(["templates"]);
  });

  it("counts per category", () => {
    const counts = countCategories([["ai"], ["ai", "home"]] as const, (ids) => ids);
    expect(counts.get("ai")).toBe(2);
    expect(counts.get("home")).toBe(1);
  });
});
