// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { embedMarkdown, embeddableBlocks, embedsItself, findEmbedSource } from "./blockEmbed";
import { docJsonToMarkdown, markdownToDocJson } from "./markdownDoc";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const titles: Record<string, string> = { src: "Project status", other: "Glossary" };
const titleOf = (id: string) => titles[id];

const source = JSON.stringify([
  { id: "h", type: "heading", props: { level: 2 }, content: [text("Status")], children: [] },
  {
    id: "list",
    type: "checkListItem",
    props: { checked: true },
    content: [text("Ship the beta")],
    children: [{ id: "child", type: "paragraph", content: [text("Notes on the beta")], children: [] }],
  },
  { id: "empty", type: "paragraph", content: [], children: [] },
  { id: "nest", type: "paragraph", content: [text("Has an embed")], children: [{ id: "e2", type: "blockEmbed", props: { pageId: "other", blockId: "x" }, children: [] }] },
  { id: "eq", type: "math", props: { latex: "e = mc^2" }, children: [] },
  { id: "db", type: "database", props: { databaseId: "d" }, children: [] },
  { id: "e1", type: "blockEmbed", props: { pageId: "other", blockId: "y" }, children: [] },
]);

describe("findEmbedSource", () => {
  it("finds top-level and nested blocks", () => {
    expect(findEmbedSource(source, "list")?.type).toBe("checkListItem");
    expect(findEmbedSource(source, "child")?.content).toEqual([text("Notes on the beta")]);
  });

  it("returns null for missing blocks and bad documents", () => {
    expect(findEmbedSource(source, "nope")).toBeNull();
    expect(findEmbedSource(source, "")).toBeNull();
    expect(findEmbedSource("not json", "list")).toBeNull();
  });
});

describe("embedMarkdown", () => {
  it("shows the block and its children", () => {
    const state = embedMarkdown(source, "list", titleOf);
    expect(state.kind).toBe("ok");
    const markdown = state.kind === "ok" ? state.markdown : "";
    expect(markdown).toMatch(/\[x\] Ship the beta/);
    expect(markdown).toContain("Notes on the beta");
  });

  it("turns a nested embed into one line, so embeds never recurse", () => {
    const state = embedMarkdown(source, "nest", titleOf);
    expect(state.kind === "ok" && state.markdown).toContain("[Embedded block from: Glossary]");
  });

  it("reports a deleted block", () => {
    expect(embedMarkdown(source, "gone", titleOf)).toEqual({ kind: "missing-block" });
  });
});

describe("embeddableBlocks", () => {
  it("lists blocks with text, skipping empty paragraphs, databases and embeds", () => {
    expect(embeddableBlocks(source, titleOf)).toEqual([
      { id: "h", type: "heading", text: "Status" },
      { id: "list", type: "checkListItem", text: "Ship the beta" },
      { id: "nest", type: "paragraph", text: "Has an embed" },
      { id: "eq", type: "math", text: "Equation: e = mc^2" },
    ]);
  });
});

describe("embedsItself", () => {
  it("only refuses the very same block on its own page", () => {
    expect(embedsItself("src", "list", "src", "list")).toBe(true);
    expect(embedsItself("src", "h", "src", "list")).toBe(false);
    expect(embedsItself("src", undefined, "src", "list")).toBe(false);
    expect(embedsItself("dash", "list", "src", "list")).toBe(false);
  });
});

describe("page Markdown", () => {
  it("keeps a top-level embed through a Markdown round trip", () => {
    const doc = JSON.stringify([
      { id: "p", type: "paragraph", content: [text("Dashboard")], children: [] },
      { id: "emb", type: "blockEmbed", props: { pageId: "src", blockId: "list" }, children: [] },
    ]);
    const markdown = docJsonToMarkdown(doc, titleOf);
    expect(markdown).toContain("<!-- block:emb embedded block from Project status -->");
    const back = JSON.parse(markdownToDocJson(markdown, doc));
    expect(back[1]).toMatchObject({ type: "blockEmbed", props: { pageId: "src", blockId: "list" } });
  });

  it("writes a nested embed as a placeholder line", () => {
    const doc = JSON.stringify([
      { id: "p", type: "bulletListItem", content: [text("Links")], children: [{ id: "emb", type: "blockEmbed", props: { pageId: "src", blockId: "list" }, children: [] }] },
    ]);
    expect(docJsonToMarkdown(doc, titleOf)).toContain("[Embedded block from: Project status]");
  });
});
