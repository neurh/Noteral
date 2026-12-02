// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { markdownToBlocks } from "./markdownDoc";
import {
  dropTitleHeading,
  buildImportPlan,
  finishBlocks,
  frontMatterToPage,
  ImportResolver,
  parseFrontMatter,
  placeholderUrl,
  prepareNote,
  runImport,
  type ImportDeps,
  type ImportSource,
  type JsonBlock,
} from "./markdownImport";

function source(path: string, text = "", size = text.length): ImportSource {
  return { path, size, text: async () => text, base64: async () => btoa(text || "bin") };
}

describe("buildImportPlan", () => {
  it("uses the picked folder as the root, skips hidden files and makes folder notes", () => {
    const plan = buildImportPlan([
      source("Vault/Home.md"),
      source("Vault/.obsidian/app.json"),
      source("Vault/Projects/Projects.md"),
      source("Vault/Projects/Alpha.md"),
      source("Vault/Projects/Beta.md"),
      source("Vault/assets/pic.png"),
      source("Vault/Empty/only.png"),
    ]);
    expect(plan.root.name).toBe("Vault");
    expect(plan.skipped).toBe(1);
    expect(plan.notes.map((n) => n.path)).toEqual(["Home.md", "Projects/Projects.md", "Projects/Alpha.md", "Projects/Beta.md"]);
    expect(plan.root.notes.map((n) => n.name)).toEqual(["Home"]);
    const projects = plan.root.folders.find((f) => f.name === "Projects")!;
    expect(projects.note?.name).toBe("Projects");
    expect(projects.notes.map((n) => n.name)).toEqual(["Alpha", "Beta"]);
    // Folders with only attachments aren't created.
    expect(plan.root.folders.map((f) => f.name)).toEqual(["Projects"]);
    expect(plan.folderCount).toBe(1);
    expect(plan.attachments.map((a) => a.path)).toEqual(["assets/pic.png", "Empty/only.png"]);
  });

  it("names loose files 'Imported notes'", () => {
    const plan = buildImportPlan([source("a.md"), source("b.md")]);
    expect(plan.root.name).toBe("Imported notes");
    expect(plan.root.notes).toHaveLength(2);
  });
});

describe("ImportResolver", () => {
  const plan = buildImportPlan([source("V/Ideas.md"), source("V/Work/Ideas.md"), source("V/Work/Plan.md"), source("V/img/a.png"), source("V/Work/a.png")]);
  const resolver = new ImportResolver(plan.notes, plan.attachments);
  const plan_ = plan.notes.find((n) => n.path === "Work/Plan.md")!;

  it("prefers the note next to the linking note when names clash", () => {
    expect(resolver.note("Ideas", plan_.path)?.path).toBe("Work/Ideas.md");
    expect(resolver.note("ideas#Heading", "Other.md")?.path).toBe("Ideas.md");
    expect(resolver.note("Work/Ideas", "Ideas.md")?.path).toBe("Work/Ideas.md");
    expect(resolver.note("Missing", "Ideas.md")).toBeUndefined();
  });

  it("finds attachments relative to the note, then by name", () => {
    expect(resolver.file("a.png", plan_.path)?.path).toBe("Work/a.png");
    expect(resolver.file("../img/a.png", plan_.path)?.path).toBe("img/a.png");
    expect(resolver.file("img/a.png", "Ideas.md")?.path).toBe("img/a.png");
  });
});

describe("front matter", () => {
  it("parses the YAML notes use and maps it to page properties", () => {
    const { body, fields } = parseFrontMatter(
      "---\ntitle: \"Real title\"\ntags: [book, '#reading']\naliases:\n  - Alt name\nrating: 4\ndone: true\ncreated: 2024-03-05T10:00\nsource: https://example.com/x\ncssclasses: wide\nsummary: |\n  line one\n  line two\n---\n# Body\n",
    );
    expect(body).toBe("# Body\n");
    const page = frontMatterToPage(fields);
    expect(page.title).toBe("Real title");
    expect(page.aliases).toEqual(["Alt name"]);
    const data = JSON.parse(page.data) as { properties: { id: string; name: string; type: string; options?: { id: string; name: string }[] }[]; values: Record<string, unknown> };
    const byName = Object.fromEntries(data.properties.map((p) => [p.name, p]));
    expect(Object.keys(byName)).toEqual(["tags", "aliases", "rating", "done", "created", "source", "summary"]);
    expect(byName.tags.type).toBe("multiSelect");
    expect(byName.tags.options?.map((o) => o.name)).toEqual(["book", "reading"]);
    expect(data.values[byName.tags.id]).toEqual(byName.tags.options?.map((o) => o.id));
    expect(byName.rating.type).toBe("number");
    expect(data.values[byName.done.id]).toBe(true);
    expect(data.values[byName.created.id]).toEqual({ start: "2024-03-05" });
    expect(byName.source.type).toBe("url");
    expect(data.values[byName.summary.id]).toBe("line one\nline two");
  });

  it("leaves documents without front matter alone", () => {
    expect(parseFrontMatter("# Hi\n---\n")).toEqual({ body: "# Hi\n---\n", fields: [] });
    expect(frontMatterToPage([]).data).toBe("");
  });

  it("splits space-separated tag strings", () => {
    const data = JSON.parse(frontMatterToPage([["tags", "a b, c"]]).data);
    expect(data.properties[0].options.map((o: { name: string }) => o.name)).toEqual(["a", "b", "c"]);
  });
});

describe("prepareNote + finishBlocks", () => {
  const plan = buildImportPlan([source("V/Home.md"), source("V/Other note.md"), source("V/pic.png"), source("V/doc.pdf")]);
  const resolver = new ImportResolver(plan.notes, plan.attachments);
  const home = plan.notes[0];
  const index = (kind: "note" | "file", item: unknown) => (kind === "note" ? plan.notes.indexOf(item as never) : plan.attachments.indexOf(item as never));

  it("rewrites wikilinks, embeds and relative links but not code", () => {
    const md = [
      "See [[Other note|the other]] and [[Missing]].",
      "![[pic.png]]",
      "Inline ![[pic.png|200]] here",
      "![[doc.pdf]]",
      "[md link](Other%20note.md) and [web](https://example.com)",
      "`[[Other note]]`",
      "```",
      "[[Other note]]",
      "```",
    ].join("\n");
    const prepared = prepareNote(md, home, resolver, index);
    const lines = prepared.markdown.split("\n");
    expect(lines[0]).toBe(`See [the other](${placeholderUrl("page", 1)}) and [[Missing]].`);
    expect(lines[1]).toBe(`![pic.png](${placeholderUrl("file", 0)})`);
    expect(lines[2]).toBe(`Inline [pic.png](${placeholderUrl("file", 0)}) here`);
    expect(lines[3]).toBe(`[doc.pdf](${placeholderUrl("embed", 1)})`);
    expect(lines[4]).toBe(`[md link](${placeholderUrl("page", 1)}) and [web](https://example.com)`);
    expect(lines.slice(5)).toEqual(["`[[Other note]]`", "```", "[[Other note]]", "```"]);
    expect(prepared.links).toEqual([1]);
    expect(prepared.files.sort()).toEqual([0, 1]);
    expect(prepared.unresolved).toBe(1);
  });

  it("turns placeholders into page links, assets, file blocks and callouts with the real parser", () => {
    const md = [
      `Link to [x](${placeholderUrl("page", 1)}) and [gone](${placeholderUrl("page", 9)}).`,
      "",
      `![pic](${placeholderUrl("file", 0)})`,
      "",
      `[doc.pdf](${placeholderUrl("embed", 1)})`,
      "",
      "> [!warning] Careful now",
      "> body text",
    ].join("\n");
    const blocks = finishBlocks(markdownToBlocks(md), {
      pageId: (i) => (i === 1 ? "pg_other" : undefined),
      asset: (i) => (i === 0 ? { url: "/assets/ws/pic.png", name: "pic.png" } : { url: "/assets/ws/doc.pdf", name: "doc.pdf" }),
    }) as JsonBlock[];
    expect(blocks[0].content).toEqual([
      { type: "text", text: "Link to ", styles: {} },
      { type: "pageLink", props: { pageId: "pg_other" } },
      { type: "text", text: " and ", styles: {} },
      { type: "text", text: "gone", styles: {} },
      { type: "text", text: ".", styles: {} },
    ]);
    expect(blocks[1]).toMatchObject({ type: "image", props: { url: "/assets/ws/pic.png", name: "pic" } });
    expect(blocks[2]).toMatchObject({ type: "pdf", props: { url: "/assets/ws/doc.pdf", name: "doc.pdf" } });
    expect(blocks[3]).toMatchObject({ type: "callout", props: { icon: "⚠️", tone: "yellow" } });
    expect(blocks[3].content).toEqual([
      { type: "text", text: "Careful now", styles: { bold: true } },
      { type: "text", text: "\nbody text", styles: {} },
    ]);
  });

  it("drops images whose attachment could not be copied", () => {
    const blocks = finishBlocks(markdownToBlocks(`![pic](${placeholderUrl("file", 0)})`), { pageId: () => undefined, asset: () => undefined });
    expect(blocks).toEqual([]);
  });

  it("turns display math into equation blocks and keeps comments as text", () => {
    const blocks = finishBlocks(markdownToBlocks("Before\n\n$$\ne^{i\\pi} + 1 = 0\n$$\n\n<!-- database:db_1 -->"), { pageId: () => undefined, asset: () => undefined });
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "math", "paragraph"]);
    expect(blocks[1].props).toEqual({ latex: "e^{i\\pi} + 1 = 0" });
    expect(typeof blocks[1].id).toBe("string");
  });
});

describe("runImport", () => {
  function fakeDeps() {
    const created: { kind: string; parentId: string; title: string; data?: string; id: string }[] = [];
    const saved = new Map<string, JsonBlock[]>();
    const assets: string[] = [];
    let n = 0;
    const deps: ImportDeps = {
      createItems: async (kind, parentId, items) =>
        items.map((item) => {
          const id = `pg_${++n}`;
          created.push({ kind, parentId, title: item.title, data: item.data, id });
          return id;
        }),
      savePage: async (pageId, docJson) => {
        saved.set(pageId, JSON.parse(docJson));
      },
      saveAsset: async (_pageId, filename) => {
        assets.push(filename);
        if (filename === "broken.png") throw new Error("disk full");
        return { url: `/assets/${filename}`, name: filename };
      },
      markdownToBlocks,
    };
    return { deps, created, saved, assets };
  }

  it("imports a vault into one new folder with links, properties and attachments", async () => {
    const plan = buildImportPlan([
      source("Vault/Index.md", "---\ntags: [hub]\n---\nStart at [[Projects]] or [[Alpha]].\n\n![[cover.png]]"),
      source("Vault/Projects/Projects.md", "All projects. Back to [[Index]]."),
      source("Vault/Projects/Alpha.md", "---\ntitle: Alpha project\n---\n![[cover.png]]\n\n![[broken.png]]\n\n[[Nowhere]]"),
      source("Vault/cover.png", "png"),
      source("Vault/broken.png", "png"),
      source("Vault/huge.png", "", 60 << 20),
    ]);
    const { deps, created, saved, assets } = fakeDeps();
    const progress: number[] = [];
    const result = await runImport(plan, deps, (p) => progress.push(p.done));

    const root = created[0];
    expect(root).toMatchObject({ kind: "folder", parentId: "", title: "Vault" });
    expect(result.rootId).toBe(root.id);
    const byTitle = Object.fromEntries(created.map((c) => [c.title, c]));
    expect(byTitle.Projects).toMatchObject({ kind: "page", parentId: root.id });
    expect(byTitle.Index).toMatchObject({ kind: "page", parentId: root.id });
    expect(byTitle["Alpha project"]).toMatchObject({ kind: "page", parentId: byTitle.Projects.id });
    expect(JSON.parse(byTitle.Index.data!).properties[0]).toMatchObject({ name: "tags", type: "multiSelect" });

    const index = saved.get(byTitle.Index.id)!;
    expect(index[0].content).toContainEqual({ type: "pageLink", props: { pageId: byTitle.Projects.id } });
    expect(index[0].content).toContainEqual({ type: "pageLink", props: { pageId: byTitle["Alpha project"].id } });
    expect(index[1]).toMatchObject({ type: "image", props: { url: "/assets/cover.png" } });
    expect(saved.get(byTitle.Projects.id)![0].content).toContainEqual({ type: "pageLink", props: { pageId: byTitle.Index.id } });

    // cover.png is shared by two notes but uploaded once; broken.png fails without stopping the import.
    expect(assets.sort()).toEqual(["broken.png", "cover.png"]);
    const alpha = saved.get(byTitle["Alpha project"].id)!;
    expect(alpha.map((b) => b.type)).toEqual(["image", "paragraph"]);
    expect(result).toMatchObject({ pages: 3, folders: 1, links: 3, attachments: 1, unresolved: 1 });
    expect(result.failures).toEqual([{ path: "broken.png", message: "Attachment not copied: disk full" }]);
    expect(progress[progress.length - 1]).toBe(3);
    expect(saved.size).toBe(3);
  });

  it("keeps going when a note can't be read", async () => {
    const bad: ImportSource = { path: "V/bad.md", size: 1, text: async () => Promise.reject(new Error("denied")), base64: async () => "" };
    const plan = buildImportPlan([bad, source("V/good.md", "Hello")]);
    const { deps, created, saved } = fakeDeps();
    const result = await runImport(plan, deps);
    expect(created.map((c) => c.title)).toEqual(["V", "good"]);
    expect(saved.size).toBe(1);
    expect(result.failures).toEqual([{ path: "bad.md", message: "Could not read the file: denied" }]);
  });
});

describe("dropTitleHeading", () => {
  it("drops a leading H1 that repeats the title", () => {
    expect(dropTitleHeading("# Lisbon trip\n\nFour days.", "Lisbon trip")).toBe("Four days.");
    expect(dropTitleHeading("\n#  lisbon   TRIP  #\nFour days.", "Lisbon trip")).toBe("Four days.");
    expect(dropTitleHeading("# Q1 \\*plan\\*\n\nBody", "Q1 *plan*")).toBe("Body");
  });

  it("keeps headings that say something else", () => {
    expect(dropTitleHeading("# Day 1\n\nCastle.", "Lisbon trip")).toBe("# Day 1\n\nCastle.");
    expect(dropTitleHeading("Intro\n# Lisbon trip", "Lisbon trip")).toBe("Intro\n# Lisbon trip");
    expect(dropTitleHeading("## Lisbon trip\nBody", "Lisbon trip")).toBe("## Lisbon trip\nBody");
  });
});
