/**
 * What a new chat offers: three starters picked for the mode and for what is open, and a
 * gallery of examples grouped by what people come to the assistant for. Picking one fills
 * the composer (raising the mode when the example needs more), so it can be adjusted
 * before it is sent; a [placeholder] in the prompt is selected, ready to type over.
 */
import type { AssistantMode } from "./types";

export type ExampleIcon =
  | "summary"
  | "search"
  | "link"
  | "calendar"
  | "check"
  | "pen"
  | "sparkles"
  | "table"
  | "folder"
  | "globe"
  | "image"
  | "palette"
  | "layout"
  | "puzzle"
  | "terminal"
  | "file"
  | "chart"
  | "book"
  | "flow"
  | "timer"
  | "type"
  | "languages"
  | "mail"
  | "tag";

export interface Example {
  id: string;
  category: ExampleCategory;
  title: string;
  prompt: string;
  /** The least mode that can do it. */
  mode: AssistantMode;
  icon: ExampleIcon;
  /** Only makes sense with a page open. */
  page?: boolean;
  /** Needs web access. */
  web?: boolean;
}

export type ExampleCategory = "understand" | "write" | "organize" | "plan" | "research" | "databases" | "look" | "build" | "files";

export const EXAMPLE_CATEGORIES: { id: ExampleCategory; label: string; blurb: string }[] = [
  { id: "understand", label: "Understand", blurb: "Ask about your notes" },
  { id: "write", label: "Write", blurb: "Draft, rewrite, polish" },
  { id: "organize", label: "Organize", blurb: "Tidy pages and the tree" },
  { id: "plan", label: "Plan", blurb: "Days, weeks, projects" },
  { id: "research", label: "Research", blurb: "Search and read the web" },
  { id: "databases", label: "Databases", blurb: "Tables, boards, charts" },
  { id: "look", label: "Look & feel", blurb: "Themes, fonts, layout" },
  { id: "build", label: "Build", blurb: "Plugins, widgets, tools" },
  { id: "files", label: "Files & data", blurb: "CSV, archives, exports" },
];

export const EXAMPLES: Example[] = [
  // ── understand ──
  { id: "sum-page", category: "understand", mode: "ask", icon: "summary", page: true, title: "Summarize this page", prompt: "Summarize this page in five bullet points, then list any open questions or to-dos it mentions." },
  { id: "related", category: "understand", mode: "ask", icon: "link", page: true, title: "Find related notes", prompt: "Find my other notes that relate to this page and say in one line how each one connects." },
  { id: "week-recap", category: "understand", mode: "ask", icon: "calendar", title: "Catch me up on my week", prompt: "What did I write or change in the last 7 days? Group it by topic, with links to the pages." },
  { id: "open-todos", category: "understand", mode: "ask", icon: "check", title: "Collect my open to-dos", prompt: "Find every unchecked to-do across my notes and list them by page, oldest first." },
  { id: "ask-notes", category: "understand", mode: "ask", icon: "search", title: "Answer from my notes", prompt: "Using only my notes, what do I know about [topic]? Cite the pages you used." },
  { id: "explain", category: "understand", mode: "ask", icon: "book", page: true, title: "Explain it simply", prompt: "Explain the hardest idea on this page as if to a smart friend who is new to the subject, with one concrete example." },

  // ── write ──
  { id: "polish", category: "write", mode: "edit", icon: "pen", page: true, title: "Polish this page", prompt: "Fix spelling and grammar on this page and add clear headings where they help. Keep my wording and tone otherwise." },
  { id: "tldr", category: "write", mode: "edit", icon: "sparkles", page: true, title: "Add a TL;DR and next steps", prompt: "Add a three-line TL;DR at the top of this page and a \"Next steps\" checklist at the bottom, based on what it says." },
  { id: "draft-post", category: "write", mode: "edit", icon: "pen", title: "Draft a blog post", prompt: "Write a blog post draft about [topic] as a new page: a strong title, an outline as headings, then a first draft of each section." },
  { id: "email", category: "write", mode: "edit", icon: "mail", page: true, title: "Turn notes into an email", prompt: "Turn this page into a short, friendly email update I can send to my team. Put it in a new page called \"Email draft\"." },
  { id: "translate", category: "write", mode: "edit", icon: "languages", page: true, title: "Translate this page", prompt: "Make a copy of this page translated into [language], keeping the formatting, links and headings." },

  // ── organize ──
  { id: "cover", category: "organize", mode: "edit", icon: "image", page: true, web: true, title: "Give this page a cover and icon", prompt: "Pick a fitting emoji icon for this page and find a calm landscape photo for its cover." },
  { id: "split", category: "organize", mode: "edit", icon: "folder", page: true, title: "Split a long page", prompt: "This page is long. Split it into sub-pages by section, keep a short index with links on the original page." },
  { id: "tag-tree", category: "organize", mode: "edit", icon: "tag", title: "Tidy my page tree", prompt: "Look at my page tree and suggest a cleaner folder structure. Show me the plan first, then move the pages once I agree." },
  { id: "dedupe", category: "organize", mode: "ask", icon: "search", title: "Find duplicate notes", prompt: "Find notes that cover the same thing or are near-duplicates, and suggest which to merge." },

  // ── plan ──
  { id: "plan-week", category: "plan", mode: "edit", icon: "calendar", title: "Plan my week", prompt: "Create a page for this week with three goals, a day-by-day plan and a checklist. Pull in my open to-dos where they fit." },
  { id: "meeting", category: "plan", mode: "edit", icon: "file", title: "Meeting notes for today", prompt: "Create a meeting notes page for today with sections for attendees, agenda, decisions and action items." },
  { id: "project", category: "plan", mode: "edit", icon: "flow", title: "Kick off a project", prompt: "Set up a project for [project]: an overview page, a tasks database with Status, Owner and Due date, and a board view grouped by Status." },
  { id: "habits", category: "plan", mode: "edit", icon: "check", title: "Start a habit tracker", prompt: "Make a habit tracker database for this month with a checkbox per habit (exercise, reading, sleep by 11) and a calendar view." },

  // ── research ──
  { id: "brief", category: "research", mode: "edit", icon: "globe", web: true, title: "Research brief", prompt: "Research [topic] on the web and write a one-page brief with key facts, open debates and linked sources." },
  { id: "news", category: "research", mode: "ask", icon: "globe", web: true, title: "What's new on a topic", prompt: "What are the most important developments on [topic] in the last month? Cite your sources." },
  { id: "compare", category: "research", mode: "edit", icon: "table", web: true, title: "Compare options", prompt: "Compare [option A], [option B] and [option C] for me: put a table on a new page with price, strengths, weaknesses and a recommendation." },
  { id: "open-site", category: "research", mode: "ask", icon: "globe", web: true, title: "Open the official docs", prompt: "Find the official documentation for [tool] and open it in the browser." },

  // ── databases ──
  { id: "reading", category: "databases", mode: "edit", icon: "book", title: "Build a reading list", prompt: "Create a reading list database with Title, Author, Status (To read, Reading, Done), Rating and Notes, plus a gallery view with covers." },
  { id: "page-db", category: "databases", mode: "edit", icon: "table", page: true, title: "Turn this page into a database", prompt: "Turn the list or table on this page into a database with sensible properties, and embed it in place." },
  { id: "chart", category: "databases", mode: "edit", icon: "chart", title: "Chart a database", prompt: "Add a chart view to my [database] database that shows the count of rows by Status." },
  { id: "formula", category: "databases", mode: "edit", icon: "sparkles", title: "Add a smart formula", prompt: "In my [database] database, add a formula property that shows how many days are left until the due date, or \"Done\" when it's checked off." },

  // ── look & feel ──
  { id: "theme", category: "look", mode: "creator", icon: "palette", title: "A calm, warm theme", prompt: "Give the app a calm, warm look: soft paper background, a muted terracotta accent and a little more line spacing for reading." },
  { id: "serif", category: "look", mode: "creator", icon: "type", title: "Serif fonts for reading", prompt: "Use a serif font for page text and keep a clean sans-serif for the interface." },
  { id: "rail", category: "look", mode: "creator", icon: "layout", title: "Tidy the rail", prompt: "Show me the buttons on the left rail and help me keep only the ones I use." },
  { id: "focus", category: "look", mode: "creator", icon: "layout", title: "Focus mode for writing", prompt: "Make a focus mode for writing: a command that hides the sidebars and the tab bar and widens the page, and toggles back." },

  // ── build ──
  { id: "pomodoro", category: "build", mode: "creator", icon: "timer", title: "A Pomodoro timer", prompt: "Build a Pomodoro timer plugin: a status bar widget with the remaining time and a popover to start, pause and reset 25/5 minute sessions." },
  { id: "word-goal", category: "build", mode: "creator", icon: "type", title: "Daily word goal", prompt: "Add a status bar widget that shows today's word count against a goal of 1,000 words, with a progress bar." },
  { id: "home-widget", category: "build", mode: "creator", icon: "layout", title: "A Home widget", prompt: "Add a Home widget that shows a random quote from my [Quotes] page each day." },
  { id: "slash", category: "build", mode: "creator", icon: "puzzle", title: "A custom slash command", prompt: "Create a /standup command that inserts Yesterday, Today and Blockers headings with empty checklists." },

  // ── files & data ──
  { id: "csv", category: "files", mode: "edit", icon: "table", title: "Import a CSV", prompt: "I'll attach a CSV. Turn it into a database with the right property types and a table view." },
  { id: "export", category: "files", mode: "ask", icon: "file", page: true, title: "Export this page", prompt: "Export this page as a clean Markdown file I can download." },
  { id: "archive", category: "files", mode: "ask", icon: "folder", title: "Look inside a zip", prompt: "I'll attach a zip file. List what's inside and summarize the most important files." },
  { id: "script", category: "files", mode: "ask", icon: "terminal", title: "Crunch numbers", prompt: "I'll attach a spreadsheet. Work out totals and averages per month and show them as a table." },
];

const RANK: Record<AssistantMode, number> = { ask: 0, edit: 1, creator: 2 };

/** The mode to switch to for an example: the current one when it is enough. */
export function modeFor(example: Example, current: AssistantMode): AssistantMode {
  return RANK[example.mode] > RANK[current] ? example.mode : current;
}

/** True when the example needs more than the current mode. */
export function needsMode(example: Example, current: AssistantMode): boolean {
  return RANK[example.mode] > RANK[current];
}

const STARTERS: Record<AssistantMode, { page: string[]; none: string[] }> = {
  ask: { page: ["sum-page", "related", "week-recap"], none: ["week-recap", "open-todos", "ask-notes"] },
  edit: { page: ["polish", "tldr", "cover"], none: ["plan-week", "meeting", "reading"] },
  creator: { page: ["theme", "pomodoro", "word-goal"], none: ["theme", "pomodoro", "word-goal"] },
};

export interface StarterContext {
  mode: AssistantMode;
  hasPage: boolean;
  webAccess: boolean;
}

/** Usable with the current settings (web examples need web access). */
export function available(example: Example, ctx: Pick<StarterContext, "hasPage" | "webAccess">): boolean {
  return (!example.page || ctx.hasPage) && (!example.web || ctx.webAccess);
}

/** The three starters a new chat shows. */
export function startersFor(ctx: StarterContext): Example[] {
  const picks = STARTERS[ctx.mode][ctx.hasPage ? "page" : "none"];
  const byId = new Map(EXAMPLES.map((example) => [example.id, example]));
  const out: Example[] = [];
  for (const id of picks) {
    const example = byId.get(id);
    if (example && available(example, ctx)) out.push(example);
  }
  // Fill from the same mode when a pick doesn't apply (no web access, no page).
  for (const example of EXAMPLES) {
    if (out.length >= 3) break;
    if (example.mode === ctx.mode && available(example, ctx) && !out.includes(example)) out.push(example);
  }
  return out.slice(0, 3);
}

/** Examples matching a search, in gallery order. */
export function searchExamples(query: string, category: ExampleCategory | "all"): Example[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return EXAMPLES.filter((example) => {
    if (category !== "all" && example.category !== category) return false;
    if (!words.length) return true;
    const hay = `${example.title} ${example.prompt} ${example.category}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

/** Where the first [placeholder] is, to select it in the composer. */
export function placeholderRange(prompt: string): [number, number] | null {
  const match = /\[[^\]\n]{1,40}\]/.exec(prompt);
  return match ? [match.index, match.index + match[0].length] : null;
}
