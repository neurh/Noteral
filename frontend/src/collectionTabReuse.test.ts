import { describe, expect, it, vi } from "vitest";

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return { ...actual, api: { ...actual.api, saveTabs: async () => undefined, getBacklinks: async () => [] } };
});

import { useAppStore } from "./store";
import { collectionTabId } from "./lib/collectionTab";

const paneTabs = () => useAppStore.getState().tabs;

describe("opening a Library kind", () => {
  it("swaps the Library tab in front instead of adding another", () => {
    useAppStore.getState().openCollectionTab("code");
    const before = paneTabs().length;
    expect(useAppStore.getState().activeTabId).toBe(collectionTabId("code"));

    useAppStore.getState().openCollectionTab("tags");
    expect(paneTabs()).toHaveLength(before);
    expect(paneTabs()).not.toContain(collectionTabId("code"));
    expect(useAppStore.getState().activeTabId).toBe(collectionTabId("tags"));
  });

  it("selects a kind that is already open", () => {
    useAppStore.getState().openCollectionTab("images");
    useAppStore.getState().openCollectionTab("images");
    expect(paneTabs().filter((id) => id === collectionTabId("images"))).toHaveLength(1);
  });
});
