import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  api: new Proxy({}, { get: () => () => Promise.resolve(undefined) }),
  errorMessage: (error: unknown) => String(error),
}));

import { currentLocation } from "./model";
import { useBrowserStore } from "./store";

const browser = () => useBrowserStore.getState();

describe("sites loaded directly", () => {
  let tabId = "";
  beforeEach(() => {
    tabId = browser().open("https://www.google.com/search?q=notes");
  });
  const direct = (url: string, extra: { title?: string; soft?: "push" | "replace" | "title" } = {}) =>
    browser().frameMessage(tabId, { type: "direct", url, ...extra });

  it("follows the frame: the address bar, history and title track the page it shows", () => {
    // The first page is the load the app asked for, with the site's own
    // additions (Google adds &sei=… once the page settles).
    direct("https://www.google.com/search?q=notes&igu=1", { title: "notes - Google Search" });
    direct("https://www.google.com/search?q=notes&igu=1&sei=abc", { soft: "replace" });
    expect(currentLocation(browser().tab(tabId))).toBe("https://www.google.com/search?q=notes&sei=abc");
    expect(browser().tab(tabId).entries).toHaveLength(1);
    expect(browser().tab(tabId).title).toBe("notes");

    // Page two of the results: a new entry, and Back returns to page one.
    direct("https://www.google.com/search?q=notes&start=10&igu=1", { title: "notes - Google Search" });
    expect(currentLocation(browser().tab(tabId))).toBe("https://www.google.com/search?q=notes&start=10");
    expect(browser().views[tabId].location).toBe("https://www.google.com/search?q=notes&start=10");
    expect(browser().tab(tabId).entries).toHaveLength(2);
    browser().back(tabId);
    expect(currentLocation(browser().tab(tabId))).toBe("https://www.google.com/search?q=notes&sei=abc");
  });

  it("loads a result that left the site through the app", () => {
    direct("https://www.google.com/search?q=notes&igu=1");
    direct("https://example.com/article", { title: "" });
    const view = browser().views[tabId];
    expect(currentLocation(browser().tab(tabId))).toBe("https://example.com/article");
    expect(browser().tab(tabId).entries).toEqual(["https://www.google.com/search?q=notes", "https://example.com/article"]);
    expect(view.frameSrc).toBe("https://example.com/article");
  });

  it("goes straight to a result redirect's target", () => {
    direct("https://www.google.com/search?q=notes&igu=1");
    direct("https://www.google.com/url?q=https://example.com/a&sa=U");
    expect(currentLocation(browser().tab(tabId))).toBe("https://example.com/a");
  });

  it("ignores reports once the frame shows something else, and from pages it doesn't own", () => {
    direct("https://www.google.com/search?q=notes&igu=1");
    browser().navigate(tabId, "https://example.com/");
    direct("https://www.google.com/search?q=other&igu=1");
    expect(currentLocation(browser().tab(tabId))).toBe("https://example.com/");
    browser().frameMessage(tabId, { type: "direct", url: "javascript:alert(1)" });
    expect(currentLocation(browser().tab(tabId))).toBe("https://example.com/");
  });

  it("takes titles the page sets later", () => {
    direct("https://www.google.com/search?q=notes&igu=1", { title: "" });
    direct("https://www.google.com/search?q=notes&igu=1", { title: "notes - Google Search", soft: "title" });
    expect(browser().tab(tabId).title).toBe("notes");
    expect(browser().data.history[0]).toMatchObject({ url: "https://www.google.com/search?q=notes", title: "notes" });
  });
});
