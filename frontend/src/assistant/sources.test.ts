import { describe, expect, it } from "vitest";
import { searchResults, sourcesOf } from "./sources";
import type { ChatMessage, ToolPart } from "./types";

const search = (id: string, urls: string[]): ToolPart =>
  ({ type: "tool", id, name: "web.search", args: { query: "q" }, status: "done", result: JSON.stringify({ results: urls.map((url) => ({ title: url, url })) }) }) as ToolPart;

describe("sources", () => {
  it("parses a search result once and gives the same answer again", () => {
    const result = JSON.stringify({ results: [{ title: "A", url: "https://a.com/x" }] });
    const first = searchResults(result);
    expect(first).toEqual([{ title: "A", url: "https://a.com/x", snippet: undefined }]);
    expect(searchResults(result)).toBe(first);
    expect(searchResults(undefined)).toEqual([]);
  });

  it("lists every source of a reply as it grows", () => {
    const one = search("t1", ["https://a.com/1"]);
    const message = { id: "m", role: "assistant", createdAt: 0, parts: [one] } as ChatMessage;
    expect(sourcesOf(message).map((source) => source.url)).toEqual(["https://a.com/1"]);
    const grown = { ...message, parts: [one, search("t2", ["https://b.com/2", "https://a.com/1"])] } as ChatMessage;
    expect(sourcesOf(grown).map((source) => source.url)).toEqual(["https://a.com/1", "https://b.com/2"]);
  });
});
