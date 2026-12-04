import { describe, expect, it } from "vitest";
import type { LibraryItem, PageMeta, PageTasks, TagInfo } from "./api";
import { buildEntries, domainOf, facetCounts, filterEntries, groupEntries, prettyKind, prettyLanguage, sortEntries, whenLabel } from "./collections";

const today = new Date(2026, 11, 3, 15, 0);

function page(id: string, patch: Partial<PageMeta> = {}): PageMeta {
  return { id, parentId: "", title: id, icon: "", cover: "", position: 0, updatedAt: "2026-12-01T10:00:00Z", kind: "page", data: "", createdAt: "2026-11-01T10:00:00Z", ...patch };
}

const pages: PageMeta[] = [
  page("Projects", { kind: "folder" }),
  page("Plan", { parentId: "Projects", updatedAt: "2026-12-03T09:00:00Z" }),
  page("Notes", { parentId: "Projects", updatedAt: "2026-11-20T09:00:00Z" }),
  page("Reading", { kind: "database" }),
  page("Dune", { parentId: "Reading" }),
  page("Gone", { deletedAt: "2026-12-02T00:00:00Z" }),
];
const byId = new Map(pages.map((p) => [p.id, p]));

describe("collections", () => {
  it("lists pages without folders, databases or trashed pages", () => {
    const entries = buildEntries("pages", { pages, tasks: null, tags: null, items: null });
    expect(entries.map((e) => e.title).sort()).toEqual(["Dune", "Notes", "Plan"]);
    expect(entries.find((e) => e.title === "Dune")?.facet).toBe("Collection item");
    const folders = buildEntries("folders", { pages, tasks: null, tags: null, items: null });
    expect(folders).toHaveLength(1);
    expect(folders[0].count).toBe(2);
    expect(buildEntries("databases", { pages, tasks: null, tags: null, items: null })[0].count).toBe(1);
  });

  it("buckets tasks by due date and sorts open dated tasks first", () => {
    const tasks: PageTasks[] = [
      {
        page: byId.get("Plan")!,
        open: 3,
        done: 1,
        tasks: [
          { blockId: "a", text: "Ship it 2026-12-01", checked: false },
          { blockId: "b", text: "Call 2026-12-03", checked: false },
          { blockId: "c", text: "Someday", checked: false },
          { blockId: "d", text: "Done thing 2026-11-01", checked: true },
          { blockId: "e", text: "Review 2026-12-20", checked: false },
        ],
      },
    ];
    const entries = buildEntries("tasks", { pages, tasks, tags: null, items: null, today });
    expect(Object.fromEntries(entries.map((e) => [e.blockId, e.facet]))).toEqual({ a: "Overdue", b: "Today", c: "No date", d: "Done", e: "Later" });
    expect(entries[0].title).toBe("Ship it");
    expect(entries[0].task?.raw).toBe("Ship it 2026-12-01");
    expect(sortEntries(entries, "due", byId).map((e) => e.blockId)).toEqual(["a", "b", "e", "c", "d"]);
    expect(facetCounts(entries).map((f) => f.facet)).toEqual(["Overdue", "Today", "Later", "No date", "Done"]);
    expect(groupEntries(entries, "facet", byId, today).map((g) => g.key)).toEqual(["Overdue", "Today", "Later", "No date", "Done"]);
  });

  it("counts tag uses", () => {
    const tags: TagInfo[] = [{ name: "Idea", pages: [{ page: byId.get("Plan")!, count: 3 } as never, { page: byId.get("Notes")!, count: 1 } as never] }];
    const [entry] = buildEntries("tags", { pages, tasks: null, tags, items: null });
    expect(entry).toMatchObject({ title: "Idea", count: 4, date: "2026-12-03T09:00:00Z", facet: "Used once or twice" });
  });

  it("keeps library items of the collection's kinds on live pages, with unique keys", () => {
    const items: LibraryItem[] = [
      { kind: "link", pageId: "Plan", blockId: "x", url: "https://www.example.com/a", title: "" },
      { kind: "link", pageId: "Plan", blockId: "x", url: "https://www.example.com/a", title: "Again" },
      { kind: "image", pageId: "Plan", blockId: "y", url: "/__assets/w/p.png", title: "p.png" },
      { kind: "link", pageId: "Gone", blockId: "z", url: "https://gone.dev" },
      { kind: "code", pageId: "Notes", blockId: "c", text: "\n  const x = 1\nmore", detail: "ts" },
    ];
    const links = buildEntries("links", { pages, tasks: null, tags: null, items });
    expect(links.map((e) => e.title)).toEqual(["example.com", "Again"]);
    expect(new Set(links.map((e) => e.key)).size).toBe(2);
    const [code] = buildEntries("code", { pages, tasks: null, tags: null, items });
    expect(code).toMatchObject({ title: "const x = 1", facet: "TypeScript" });
    expect(buildEntries("images", { pages, tasks: null, tags: null, items })).toHaveLength(1);
  });

  it("filters by every word and by facet", () => {
    const entries = buildEntries("pages", { pages, tasks: null, tags: null, items: null });
    expect(filterEntries(entries, "pl", new Set()).map((e) => e.title)).toEqual(["Plan"]);
    expect(filterEntries(entries, "", new Set(["Collection item"])).map((e) => e.title)).toEqual(["Dune"]);
    expect(filterEntries(entries, "pl zz", new Set())).toEqual([]);
  });

  it("groups by when and by top-level location", () => {
    expect(whenLabel("2026-12-03T09:00:00", today)).toBe("Today");
    expect(whenLabel("2026-12-02T09:00:00", today)).toBe("Yesterday");
    expect(whenLabel("2026-11-29T09:00:00", today)).toBe("This week");
    expect(whenLabel("2026-01-02T09:00:00", today)).toBe("Earlier this year");
    expect(whenLabel("2024-01-02T09:00:00", today)).toBe("Older");
    expect(whenLabel("", today)).toBe("No date");
    const entries = buildEntries("pages", { pages, tasks: null, tags: null, items: null });
    const groups = groupEntries(entries, "location", byId, today);
    expect(groups.map((g) => [g.label, g.entries.length])).toEqual([["Projects", 2], ["Reading", 1]]);
  });

  it("formats names", () => {
    expect(domainOf("mailto:a@b.c")).toBe("Email");
    expect(domainOf("not a url")).toBe("not a url");
    expect(prettyLanguage("py")).toBe("Python");
    expect(prettyLanguage("")).toBe("Plain text");
    expect(prettyKind("acme.kanban-board")).toBe("Kanban board");
  });
});
