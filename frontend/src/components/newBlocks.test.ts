import { describe, expect, it } from "vitest";
import { tocEntries } from "./TocBlock";
import { bookmarkHost, normalizeBookmarkUrl } from "./BookmarkBlock";

describe("table of contents", () => {
  it("lists headings in reading order, nested ones included, skipping empty ones", () => {
    const entries = tocEntries([
      { id: "a", type: "heading", props: { level: 1 }, content: [{ type: "text", text: "Intro" }] },
      { id: "b", type: "paragraph", content: [{ type: "text", text: "Body" }] },
      {
        id: "c",
        type: "toggleListItem",
        content: [],
        children: [{ id: "d", type: "heading", props: { level: 3 }, content: [{ type: "link", content: [{ type: "text", text: "Linked" }] }] }],
      },
      { id: "e", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "  " }] },
    ]);
    expect(entries).toEqual([
      { id: "a", text: "Intro", level: 1 },
      { id: "d", text: "Linked", level: 3 },
    ]);
  });
});

describe("bookmark links", () => {
  it("adds https to bare domains and rejects non-web links", () => {
    expect(normalizeBookmarkUrl("example.com/a")).toBe("https://example.com/a");
    expect(normalizeBookmarkUrl(" http://example.com ")).toBe("http://example.com/");
    expect(normalizeBookmarkUrl("javascript:alert(1)")).toBe("");
    expect(normalizeBookmarkUrl("not a link")).toBe("");
    expect(normalizeBookmarkUrl("")).toBe("");
  });

  it("shows the host without www", () => {
    expect(bookmarkHost("https://www.example.com/a")).toBe("example.com");
  });
});
