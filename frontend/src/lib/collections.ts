import type { LibraryItem, PageMeta, PageTasks, TagInfo } from "./api";
import type { Collection } from "./collectionTab";
import { isTemplate } from "./templates";
import { isDailyNote, parseDailyNoteTitle } from "./dailyNotes";
import { daysUntil, dueLabel, findTaskDate } from "./taskDates";
import { withoutTemplates } from "./databaseTemplates";

// Turns the workspace (pages, tasks, tags and the Library scan) into the
// entries a collection tab lists, and sorts, filters and groups them.

export type EntryType = "page" | "task" | "tag" | "item";

export interface Entry {
  /** Unique within the collection. */
  key: string;
  type: EntryType;
  title: string;
  /** The page the entry lives on (or is). */
  pageId: string;
  blockId?: string;
  /** Lower-cased text the search looks in. */
  search: string;
  /** ISO time used for sorting by date and grouping by when. */
  date: string;
  created?: string;
  /** The kind of page, file type, language, domain, plugin block kind, task state… */
  facet: string;
  page?: PageMeta;
  item?: LibraryItem;
  /** `text` is for display (without the date); `raw` is the task as written. */
  task?: { checked: boolean; text: string; raw: string; due: string };
  tag?: TagInfo;
  /** Count shown with the entry (pages inside, tag uses, canvas cards). */
  count?: number;
  /** What `count` counts, singular ("page" when unset). */
  countUnit?: string;
}

export type SortKey = "recent" | "oldest" | "title" | "page" | "count" | "due";
export type GroupKey = "none" | "page" | "location" | "when" | "facet";

export interface CollectionSource {
  pages: readonly PageMeta[];
  tasks: readonly PageTasks[] | null;
  tags: readonly TagInfo[] | null;
  items: readonly LibraryItem[] | null;
  today?: Date;
}

const ITEM_KINDS: Partial<Record<Collection, readonly string[]>> = {
  notes: ["note"],
  images: ["image"],
  files: ["file", "pdf", "video", "audio"],
  links: ["link", "bookmark"],
  code: ["code"],
  math: ["math"],
  blocks: ["custom"],
};

/** The collections that need the Library scan of the pages' text. */
export function needsScan(collection: Collection): boolean {
  return collection in ITEM_KINDS;
}

export function domainOf(url: string): string {
  if (url.toLowerCase().startsWith("mailto:")) return "Email";
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

const KIND_FACET: Record<string, string> = { page: "Page", folder: "Folder", database: "Collection", canvas: "Canvas", custom: "Custom page" };

/** "3 pages", "1 card": an entry's count with its unit. */
export function countText(entry: Pick<Entry, "count" | "countUnit">): string {
  const n = entry.count ?? 0;
  const unit = entry.countUnit ?? "page";
  return `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}`;
}

export function buildEntries(collection: Collection, source: CollectionSource): Entry[] {
  const byId = new Map(source.pages.map((page) => [page.id, page]));
  const isRow = (page: PageMeta) => !!page.parentId && byId.get(page.parentId)?.kind === "database";
  const pageEntry = (page: PageMeta, facet = KIND_FACET[page.kind] ?? "Page"): Entry => ({
    key: page.id,
    type: "page",
    title: page.title || "Untitled",
    pageId: page.id,
    search: (page.title || "Untitled").toLocaleLowerCase(),
    date: page.updatedAt,
    created: page.createdAt,
    facet: isRow(page) ? "Collection item" : facet,
    page,
  });
  // Database templates are not content: they never show up as pages or items.
  const live = withoutTemplates(source.pages).filter((page) => !page.deletedAt);
  const kids = new Map<string, number>();
  for (const page of live) if (page.parentId) kids.set(page.parentId, (kids.get(page.parentId) ?? 0) + 1);

  switch (collection) {
    case "pages":
      return live.filter((page) => page.kind !== "folder" && page.kind !== "database").map((page) => pageEntry(page));
    case "folders":
      return live.filter((page) => page.kind === "folder").map((page) => ({ ...pageEntry(page), count: kids.get(page.id) ?? 0 }));
    case "databases":
      return live.filter((page) => page.kind === "database").map((page) => ({ ...pageEntry(page), count: kids.get(page.id) ?? 0 }));
    case "canvases": {
      // The Library scan carries each canvas's card count; until it is in,
      // canvases are listed without one.
      const cards = new Map<string, number>();
      for (const item of source.items ?? []) if (item.kind === "canvas") cards.set(item.pageId, Number(item.detail) || 0);
      return live
        .filter((page) => page.kind === "canvas")
        .map((page) => ({ ...pageEntry(page), count: source.items ? (cards.get(page.id) ?? 0) : undefined, countUnit: "card" }));
    }
    case "templates":
      return live.filter((page) => isTemplate(source.pages, page)).map((page) => pageEntry(page));
    case "journal":
      return live
        .filter((page) => isDailyNote(source.pages, page))
        .map((page) => {
          // Daily notes sort and group by the day they are for.
          const day = parseDailyNoteTitle(page.title);
          const iso = day ? day.toISOString() : page.createdAt || page.updatedAt;
          return { ...pageEntry(page), date: iso, created: iso, facet: "Daily note" };
        });
    case "tasks": {
      const today = source.today ?? new Date();
      const out: Entry[] = [];
      for (const group of source.tasks ?? []) {
        const page = byId.get(group.page.id) ?? group.page;
        for (const task of group.tasks ?? []) {
          const found = findTaskDate(task.text);
          const due = found?.date ?? "";
          const days = due ? daysUntil(due, today) : null;
          const facet = task.checked ? "Done" : days === null ? "No date" : days < 0 ? "Overdue" : days === 0 ? "Today" : days <= 7 ? "This week" : "Later";
          const raw = task.text.trim() || "Empty task";
          // The due chip shows the date, so the title leaves it out.
          const shown = found ? `${task.text.slice(0, found.start)} ${task.text.slice(found.end)}`.replace(/\s+/g, " ").trim() : "";
          const text = shown || raw;
          out.push({
            key: `${page.id}:${task.blockId}`,
            type: "task",
            title: text,
            pageId: page.id,
            blockId: task.blockId,
            search: `${raw} ${page.title}`.toLocaleLowerCase(),
            date: page.updatedAt,
            facet,
            page,
            task: { checked: task.checked, text, raw: task.text, due },
          });
        }
      }
      return out;
    }
    case "tags":
      return (source.tags ?? []).map((tag) => {
        const pages = tag.pages ?? [];
        const latest = pages.reduce((max, p) => (p.page.updatedAt > max ? p.page.updatedAt : max), "");
        const uses = pages.reduce((sum, p) => sum + Math.max(1, p.count), 0);
        return {
          key: tag.name.toLocaleLowerCase(),
          type: "tag" as const,
          title: tag.name,
          pageId: pages[0]?.page.id ?? "",
          search: tag.name.toLocaleLowerCase(),
          date: latest,
          facet: pages.length >= 10 ? "Used a lot" : pages.length >= 3 ? "Used on a few pages" : "Used once or twice",
          tag,
          count: uses,
        };
      });
    default: {
      const kinds = ITEM_KINDS[collection] ?? [];
      const out: Entry[] = [];
      const seen = new Map<string, number>();
      for (const item of source.items ?? []) {
        if (!kinds.includes(item.kind)) continue;
        const page = byId.get(item.pageId);
        if (!page || page.deletedAt) continue;
        const base = `${item.pageId}:${item.blockId}:${item.kind}:${item.url ?? ""}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        out.push({
          key: n ? `${base}#${n}` : base,
          type: "item",
          title: itemTitle(item),
          pageId: item.pageId,
          blockId: item.blockId,
          search: [item.title, item.text, item.url, item.detail, page.title].filter(Boolean).join(" ").toLocaleLowerCase(),
          date: page.updatedAt,
          created: page.createdAt,
          facet: itemFacet(item),
          page,
          item,
        });
      }
      return out;
    }
  }
}

function itemTitle(item: LibraryItem): string {
  switch (item.kind) {
    case "link":
    case "bookmark":
      return item.title?.trim() || domainOf(item.url ?? "") || "Link";
    case "code":
      return firstLine(item.text ?? "") || "Code";
    case "math":
      return item.text ?? "Equation";
    case "custom":
      return item.title || prettyKind(item.detail ?? "") || "Custom block";
    case "note":
      return item.title?.trim() || firstLine(item.text ?? "") || "Empty note";
    default:
      return item.title?.trim() || "Untitled file";
  }
}

function itemFacet(item: LibraryItem): string {
  switch (item.kind) {
    case "link":
    case "bookmark":
      return domainOf(item.url ?? "");
    case "code":
      return item.detail ? prettyLanguage(item.detail) : "Plain text";
    case "custom":
      return prettyKind(item.detail ?? "") || "Custom";
    case "math":
      return "Equation";
    case "note":
      return item.detail === "text" ? "Text card" : "Sticky note";
    case "image":
      return item.detail ? item.detail.toUpperCase() : "Image";
    case "video":
      return "Video";
    case "audio":
      return "Audio";
    case "pdf":
      return "PDF";
    default:
      return item.detail ? item.detail.toUpperCase() : "File";
  }
}

function firstLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 120) ?? "";
}

const LANGUAGE_NAMES: Record<string, string> = {
  js: "JavaScript", javascript: "JavaScript", ts: "TypeScript", typescript: "TypeScript", tsx: "TSX", jsx: "JSX",
  py: "Python", python: "Python", go: "Go", rust: "Rust", rs: "Rust", sh: "Shell", bash: "Bash", shell: "Shell",
  json: "JSON", html: "HTML", css: "CSS", sql: "SQL", yaml: "YAML", yml: "YAML", md: "Markdown", markdown: "Markdown",
  c: "C", cpp: "C++", "c++": "C++", csharp: "C#", cs: "C#", java: "Java", kotlin: "Kotlin", swift: "Swift", php: "PHP",
  ruby: "Ruby", rb: "Ruby", text: "Plain text", plaintext: "Plain text", txt: "Plain text",
};

export function prettyLanguage(lang: string): string {
  const key = lang.trim().toLowerCase();
  return LANGUAGE_NAMES[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : "Plain text");
}

export function prettyKind(kind: string): string {
  const text = kind.replace(/^[a-z0-9-]+[:/.]/i, "").replace(/[-_]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

export function filterEntries(entries: readonly Entry[], query: string, facets: ReadonlySet<string>): Entry[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => (facets.size === 0 || facets.has(entry.facet)) && words.every((word) => entry.search.includes(word)));
}

export function sortEntries(entries: readonly Entry[], sort: SortKey, pages: ReadonlyMap<string, PageMeta>): Entry[] {
  const list = [...entries];
  const title = (e: Entry) => e.title.toLocaleLowerCase();
  const pageTitle = (e: Entry) => (pages.get(e.pageId)?.title || "").toLocaleLowerCase();
  list.sort((a, b) => {
    switch (sort) {
      case "oldest":
        return (a.created || a.date).localeCompare(b.created || b.date) || title(a).localeCompare(title(b));
      case "title":
        return title(a).localeCompare(title(b), undefined, { numeric: true });
      case "page":
        return pageTitle(a).localeCompare(pageTitle(b)) || title(a).localeCompare(title(b));
      case "count":
        return (b.count ?? 0) - (a.count ?? 0) || title(a).localeCompare(title(b));
      case "due": {
        // Open before done, dated (soonest first) before undated.
        const rank = (e: Entry) => (e.task?.checked ? 2 : e.task?.due ? 0 : 1);
        return rank(a) - rank(b) || (a.task?.due ?? "").localeCompare(b.task?.due ?? "") || b.date.localeCompare(a.date);
      }
      default:
        return b.date.localeCompare(a.date) || title(a).localeCompare(title(b));
    }
  });
  return list;
}

export interface EntryGroup {
  key: string;
  label: string;
  entries: Entry[];
}

const WHEN_ORDER = ["Today", "Yesterday", "This week", "This month", "Earlier this year", "Older", "No date"];

export function whenLabel(iso: string, today: Date = new Date()): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return "No date";
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const day = 86_400_000;
  const t = date.getTime();
  if (t >= start) return "Today";
  if (t >= start - day) return "Yesterday";
  if (t >= start - 6 * day) return "This week";
  if (date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth()) return "This month";
  if (date.getFullYear() === today.getFullYear()) return "Earlier this year";
  return "Older";
}

const TASK_ORDER = ["Overdue", "Today", "This week", "Later", "No date", "Done"];

/** Top-level folder (or "Top level") a page sits in. */
export function locationOf(pages: ReadonlyMap<string, PageMeta>, pageId: string): { key: string; label: string } {
  let page = pages.get(pageId);
  const seen = new Set<string>();
  let top: PageMeta | undefined;
  while (page && page.parentId && !seen.has(page.id)) {
    seen.add(page.id);
    const parent = pages.get(page.parentId);
    if (!parent) break;
    top = parent;
    page = parent;
  }
  return top ? { key: top.id, label: top.title || "Untitled" } : { key: "", label: "Top level" };
}

export function groupEntries(entries: readonly Entry[], group: GroupKey, pages: ReadonlyMap<string, PageMeta>, today: Date = new Date()): EntryGroup[] {
  if (group === "none") return [{ key: "", label: "", entries: [...entries] }];
  const groups = new Map<string, EntryGroup>();
  for (const entry of entries) {
    let key: string;
    let label: string;
    if (group === "page") {
      key = entry.pageId;
      label = pages.get(entry.pageId)?.title || "Untitled";
    } else if (group === "location") {
      ({ key, label } = locationOf(pages, entry.pageId));
    } else if (group === "when") {
      key = label = whenLabel(entry.date, today);
    } else {
      key = label = entry.facet || "Other";
    }
    const existing = groups.get(key);
    if (existing) existing.entries.push(entry);
    else groups.set(key, { key, label, entries: [entry] });
  }
  const list = [...groups.values()];
  if (group === "when") list.sort((a, b) => WHEN_ORDER.indexOf(a.key) - WHEN_ORDER.indexOf(b.key));
  else if (group === "facet" && list.every((g) => TASK_ORDER.includes(g.key))) list.sort((a, b) => TASK_ORDER.indexOf(a.key) - TASK_ORDER.indexOf(b.key));
  else if (group === "location") list.sort((a, b) => (a.key === "" ? -1 : b.key === "" ? 1 : a.label.localeCompare(b.label)));
  else list.sort((a, b) => b.entries.length - a.entries.length || a.label.localeCompare(b.label));
  return list;
}

/** Facet values with how many entries have each, most common first. */
export function facetCounts(entries: readonly Entry[]): { facet: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.facet, (counts.get(entry.facet) ?? 0) + 1);
  const order = [...counts.keys()];
  const taskLike = order.every((facet) => TASK_ORDER.includes(facet));
  return [...counts.entries()]
    .map(([facet, count]) => ({ facet, count }))
    .sort((a, b) => (taskLike ? TASK_ORDER.indexOf(a.facet) - TASK_ORDER.indexOf(b.facet) : b.count - a.count || a.facet.localeCompare(b.facet)));
}

export function taskDueText(due: string, today: Date = new Date()): string {
  return due ? dueLabel(due, today) : "";
}
