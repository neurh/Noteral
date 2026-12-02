// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { blocksById, databaseMarker, databaseMarkerIds, embedsToMarkdown, markdownToEmbedBlocks, type EmbedBlock } from "./markdownEmbeds";
import { docJsonToMarkdown, markdownToDocJson } from "./markdownDoc";

// A stand-in for BlockNote: one paragraph per Markdown paragraph.
const toMd = (blocks: EmbedBlock[]) => blocks.map((block) => String((block.content as { text: string }[] | undefined)?.[0]?.text ?? "")).join("\n\n");
const parse = (markdown: string): EmbedBlock[] =>
  markdown
    .split(/\n{2,}/)
    .filter((part) => part.trim())
    .map((part) => ({ type: "paragraph", content: [{ type: "text", text: part.trim() }] }));
const para = (text: string, id?: string): EmbedBlock => ({ id, type: "paragraph", content: [{ type: "text", text }] });
const titles: Record<string, string> = { db_1: "Tasks", db_2: "Reading -- list" };
const titleOf = (id: string) => titles[id];

describe("markdownEmbeds", () => {
  it("writes database and custom blocks as marker lines", () => {
    const blocks: EmbedBlock[] = [para("Intro"), { id: "b1", type: "database", props: { databaseId: "db_1" } }, para("Outro"), { id: "b2", type: "custom", props: { kind: "kanban", data: "{}" } }];
    expect(embedsToMarkdown(blocks, toMd, titleOf)).toBe("Intro\n\n<!-- database:db_1 Tasks -->\n\nOutro\n\n<!-- block:b2 kanban -->");
  });

  it("keeps a multi-source database block by id so its views survive", () => {
    const views = JSON.stringify([{ db: "db_1", view: "v1" }, { db: "db_2", view: "v2" }]);
    const block: EmbedBlock = { id: "b9", type: "database", props: { databaseId: "db_1", views }, children: [] };
    const markdown = embedsToMarkdown([para("Intro"), block], toMd, titleOf);
    expect(markdown).toBe("Intro\n\n<!-- block:b9 database Tasks -->");
    const back = markdownToEmbedBlocks(markdown, parse, { lookup: (id) => (id === "b9" ? block : undefined) });
    expect(back[1]).toMatchObject({ type: "database", props: { databaseId: "db_1", views } });
  });

  it("keeps titles comment-safe", () => {
    expect(databaseMarker("db_2", titles.db_2)).toBe("<!-- database:db_2 Reading – list -->");
  });

  it("reads markers back into blocks and restores custom blocks by id", () => {
    const custom: EmbedBlock = { id: "b2", type: "custom", props: { kind: "kanban", data: '{"a":1}' }, children: [] };
    const blocks = markdownToEmbedBlocks("Intro\n\n<!-- database:db_1 Tasks -->\n<!-- block:b2 kanban -->\n\n<!-- block:gone x -->\nOutro", parse, { lookup: (id) => (id === "b2" ? custom : undefined) });
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "database", "custom", "paragraph"]);
    expect(blocks[1].props).toEqual({ databaseId: "db_1" });
    expect(blocks[2].props).toEqual(custom.props);
    expect(blocks[2].id).toBeUndefined();
  });

  it("ignores markers inside code fences and inline", () => {
    const markdown = "```html\n<!-- database:db_1 -->\n```\n\nSee <!-- database:db_2 --> here";
    const blocks = markdownToEmbedBlocks(markdown, parse);
    expect(blocks.every((block) => block.type === "paragraph")).toBe(true);
    expect(databaseMarkerIds(markdown)).toEqual(["db_1", "db_2"]);
  });

  it("writes an equation block as display math", () => {
    const blocks: EmbedBlock[] = [para("Area"), { id: "m1", type: "math", props: { latex: "\\int_0^1 x^2\\,dx" } }, para("Done")];
    expect(embedsToMarkdown(blocks, toMd, titleOf)).toBe("Area\n\n$$\n\\int_0^1 x^2\\,dx\n$$\n\nDone");
  });

  it("reads display math back into equation blocks", () => {
    const blocks = markdownToEmbedBlocks("Area\n$$\n\\int_0^1 x^2\\,dx\n\\quad + 1\n$$\nDone", parse);
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "math", "paragraph"]);
    expect(blocks[1].props).toEqual({ latex: "\\int_0^1 x^2\\,dx\n\\quad + 1" });
    expect(blocks[0].content).toEqual([{ type: "text", text: "Area" }]);
  });

  it("reads display math written on one line", () => {
    const blocks = markdownToEmbedBlocks("$$ E = mc^2 $$\n\nAfter", parse, { newId: () => "new" });
    expect(blocks[0]).toEqual({ id: "new", type: "math", props: { latex: "E = mc^2" }, children: [] });
    expect(blocks[1].type).toBe("paragraph");
  });

  it("leaves $$ inside fenced code alone", () => {
    const markdown = "```tex\n$$\nx^2\n$$\n```";
    const blocks = markdownToEmbedBlocks(markdown, parse);
    expect(blocks.map((block) => block.type)).toEqual(["paragraph"]);
    expect((blocks[0].content as { text: string }[])[0].text).toBe(markdown);
  });

  it("keeps an unclosed $$ as text", () => {
    const blocks = markdownToEmbedBlocks("Costs $$\n\n$$\nnot closed\n\nstill text", parse);
    expect(blocks.every((block) => block.type === "paragraph")).toBe(true);
    expect(blocks.map((block) => (block.content as { text: string }[])[0].text)).toEqual(["Costs $$", "$$\nnot closed", "still text"]);
  });

  it("round-trips an equation through markdownDoc", () => {
    const doc = JSON.stringify([{ id: "m1", type: "math", props: { latex: "a^2 + b^2 = c^2" }, children: [] }]);
    const markdown = docJsonToMarkdown(doc);
    expect(markdown).toContain("$$\na^2 + b^2 = c^2\n$$");
    const back = JSON.parse(markdownToDocJson(markdown, doc)) as EmbedBlock[];
    expect(back.find((block) => block.type === "math")?.props).toMatchObject({ latex: "a^2 + b^2 = c^2" });
  });

  it("indexes nested blocks", () => {
    expect([...blocksById([{ id: "a", children: [{ id: "b" }] }]).keys()]).toEqual(["a", "b"]);
  });
});

describe("markdownDoc round-trip", () => {
  const doc = JSON.stringify([
    { id: "p1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Plan", styles: {} }], children: [] },
    { id: "d1", type: "database", props: { databaseId: "db_1" }, children: [] },
    { id: "c1", type: "custom", props: { kind: "kanban", data: '{"cols":3}' }, children: [] },
    { id: "p2", type: "paragraph", content: [{ type: "text", text: "Notes", styles: {} }], children: [] },
  ]);

  it("keeps embedded databases and custom blocks through Markdown", () => {
    const markdown = docJsonToMarkdown(doc, titleOf);
    expect(markdown).toContain("<!-- database:db_1 Tasks -->");
    expect(markdown).toContain("<!-- block:c1 kanban -->");
    const edited = markdown.replace("Notes", "More notes");
    const blocks = JSON.parse(markdownToDocJson(edited, doc)) as EmbedBlock[];
    expect(blocks.map((block) => block.type)).toEqual(["heading", "database", "custom", "paragraph"]);
    expect(blocks[1].props).toMatchObject({ databaseId: "db_1" });
    expect(blocks[2].props).toMatchObject({ kind: "kanban", data: '{"cols":3}' });
    expect(blocks.every((block) => typeof block.id === "string" && block.id)).toBe(true);
  });

  it("adds a database from a marker line in new Markdown", () => {
    const blocks = JSON.parse(markdownToDocJson("Before\n\n<!-- database:db_9 -->\n\nAfter")) as EmbedBlock[];
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "database", "paragraph"]);
  });
});
