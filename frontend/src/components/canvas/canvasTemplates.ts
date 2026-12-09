/**
 * Starting layouts a canvas can drop in: boards, maps and diagrams built from
 * the ordinary card types, so everything stays editable afterwards.
 */
import { newId, type CanvasEdge, type CanvasNode, type Side } from "./canvasModel";

export interface CanvasTemplate {
  id: string;
  name: string;
  description: string;
  build: () => { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

type Draft = Omit<CanvasNode, "id"> & { key?: string };

function assemble(drafts: Draft[], links: [string, string, Side?, Side?, string?][] = []) {
  const ids = new Map<string, string>();
  const nodes = drafts.map(({ key, ...rest }) => {
    const id = newId(rest.type === "group" ? "g" : "n");
    if (key) ids.set(key, id);
    return { id, ...rest } as CanvasNode;
  });
  const edges: CanvasEdge[] = links.map(([from, to, fromSide, toSide, label]) => ({
    id: newId("e"),
    fromNode: ids.get(from)!,
    toNode: ids.get(to)!,
    ...(fromSide ? { fromSide } : {}),
    ...(toSide ? { toSide } : {}),
    ...(label ? { label } : {}),
  }));
  return { nodes, edges };
}

const group = (x: number, y: number, width: number, height: number, label: string, color?: CanvasNode["color"]): Draft => ({ type: "group", x, y, width, height, label, ...(color ? { color } : {}) });
const note = (x: number, y: number, text: string, color: CanvasNode["color"] = "yellow"): Draft => ({ type: "note", x, y, width: 200, height: 130, text, color });
const card = (x: number, y: number, width: number, height: number, text: string, extra: Partial<CanvasNode> = {}): Draft => ({ type: "text", x, y, width, height, text, ...extra });

export const TEMPLATES: CanvasTemplate[] = [
  {
    id: "kanban",
    name: "Kanban board",
    description: "To do, doing and done columns with sticky notes.",
    build: () =>
      assemble([
        group(0, 0, 260, 520, "To do", "gray"),
        group(290, 0, 260, 520, "Doing", "blue"),
        group(580, 0, 260, 520, "Done", "green"),
        note(30, 50, "Draft the brief"),
        note(30, 200, "Collect references", "orange"),
        note(320, 50, "Interview three readers", "blue"),
        note(610, 50, "Pick the launch date", "green"),
      ]),
  },
  {
    id: "mindmap",
    name: "Mind map",
    description: "A central idea with four branches to grow.",
    build: () =>
      assemble(
        [
          { key: "c", type: "shape", shape: "ellipse", x: 300, y: 190, width: 220, height: 110, text: "**Central idea**", size: 3, color: "purple" },
          { key: "a", ...card(0, 40, 220, 70, "Branch one") },
          { key: "b", ...card(600, 40, 220, 70, "Branch two") },
          { key: "d", ...card(0, 380, 220, 70, "Branch three") },
          { key: "e", ...card(600, 380, 220, 70, "Branch four") },
        ],
        [
          ["c", "a", "left", "right"],
          ["c", "b", "right", "left"],
          ["c", "d", "left", "right"],
          ["c", "e", "right", "left"],
        ],
      ),
  },
  {
    id: "flow",
    name: "Flowchart",
    description: "Start, steps, a decision and two outcomes.",
    build: () =>
      assemble(
        [
          { key: "s", type: "shape", shape: "ellipse", x: 270, y: 0, width: 200, height: 64, text: "Start", color: "green" },
          { key: "p", type: "shape", shape: "rounded", x: 270, y: 130, width: 200, height: 84, text: "Do the step" },
          { key: "d", type: "shape", shape: "diamond", x: 260, y: 280, width: 220, height: 140, text: "Did it work?", color: "yellow" },
          { key: "y", type: "shape", shape: "rounded", x: 0, y: 490, width: 200, height: 84, text: "Ship it", color: "blue" },
          { key: "n", type: "shape", shape: "rounded", x: 540, y: 490, width: 200, height: 84, text: "Try again", color: "red" },
        ],
        [
          ["s", "p", "bottom", "top"],
          ["p", "d", "bottom", "top"],
          ["d", "y", "left", "top", "Yes"],
          ["d", "n", "right", "top", "No"],
        ],
      ),
  },
  {
    id: "swot",
    name: "SWOT analysis",
    description: "Strengths, weaknesses, opportunities and threats.",
    build: () =>
      assemble([
        group(0, 0, 400, 300, "Strengths", "green"),
        group(430, 0, 400, 300, "Weaknesses", "orange"),
        group(0, 330, 400, 300, "Opportunities", "blue"),
        group(430, 330, 400, 300, "Threats", "red"),
        card(30, 50, 340, 90, "- What do we do well?\n- What do others see as our strengths?"),
        card(460, 50, 340, 90, "- Where do we fall short?\n- What should we avoid?"),
        card(30, 380, 340, 90, "- What trends could we use?\n- What is changing in our favor?"),
        card(460, 380, 340, 90, "- What is the competition doing?\n- What could get in the way?"),
      ]),
  },
  {
    id: "retro",
    name: "Retrospective",
    description: "What went well, what to improve, and next actions.",
    build: () =>
      assemble([
        group(0, 0, 260, 460, "Went well", "green"),
        group(290, 0, 260, 460, "To improve", "orange"),
        group(580, 0, 260, 460, "Actions", "purple"),
        note(30, 50, "Shipped on time", "green"),
        note(320, 50, "Too many meetings", "orange"),
        note(610, 50, "- [ ] Try a no-meeting day", "purple"),
      ]),
  },
  {
    id: "timeline",
    name: "Timeline",
    description: "Five milestones in order, joined left to right.",
    build: () => {
      const steps = ["Kickoff", "Research", "Design", "Build", "Launch"];
      return assemble(
        steps.map((label, i) => ({ key: `s${i}`, ...card(i * 260, i % 2 ? 90 : 0, 210, 100, `**${label}**\nWeek ${i * 2 + 1}`, { color: i === steps.length - 1 ? "green" : undefined }) })),
        steps.slice(1).map((_, i) => [`s${i}`, `s${i + 1}`, "right", "left"] as [string, string, Side, Side]),
      );
    },
  },
  {
    id: "system",
    name: "System map",
    description: "Users, an app, services and a database, wired up.",
    build: () =>
      assemble(
        [
          { key: "u", type: "shape", shape: "ellipse", x: 0, y: 120, width: 170, height: 80, text: "**Users**", color: "purple" },
          { key: "a", type: "shape", shape: "rounded", x: 250, y: 110, width: 200, height: 100, text: "**App**\nWeb & mobile", color: "blue" },
          { key: "api", type: "shape", shape: "hexagon", x: 530, y: 110, width: 200, height: 100, text: "**API**", color: "green" },
          { key: "q", type: "shape", shape: "parallelogram", x: 820, y: 0, width: 210, height: 84, text: "Events", color: "orange" },
          { key: "db", type: "shape", shape: "cylinder", x: 840, y: 160, width: 170, height: 140, text: "**Database**", color: "gray" },
        ],
        [
          ["u", "a", "right", "left", "uses"],
          ["a", "api", "right", "left", "calls"],
          ["api", "q", "right", "left", "publishes"],
          ["api", "db", "right", "left", "reads/writes"],
        ],
      ),
  },
  {
    id: "matrix",
    name: "Priority matrix",
    description: "Urgent and important: do, plan, delegate, drop.",
    build: () =>
      assemble([
        group(0, 0, 400, 300, "Do now · urgent & important", "red"),
        group(430, 0, 400, 300, "Plan · important, not urgent", "blue"),
        group(0, 330, 400, 300, "Delegate · urgent, not important", "orange"),
        group(430, 330, 400, 300, "Drop · neither", "gray"),
        note(30, 50, "Fix the release blocker", "red"),
        note(460, 50, "Write the Q3 plan", "blue"),
        note(30, 380, "Reply to vendor emails", "orange"),
        note(460, 380, "Reorganize old files", "gray"),
      ]),
  },
  {
    id: "week",
    name: "Weekly plan",
    description: "Five day columns with a goal for the week.",
    build: () => {
      const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
      return assemble([
        card(0, 0, days.length * 250 - 30, 90, "## Goal for the week\nOne sentence on what matters most.", { color: "purple" }),
        ...days.map((day, i) => group(i * 250, 120, 220, 420, day, i === 4 ? "green" : "blue")),
        ...days.map((_, i) => card(i * 250 + 15, 170, 190, 120, "- [ ] First task\n- [ ] Second task")),
      ]);
    },
  },
  {
    id: "journey",
    name: "User journey",
    description: "Stages of an experience with what people do, feel and need.",
    build: () => {
      const stages = ["Discover", "Try", "Buy", "Use", "Recommend"];
      return assemble(
        [
          ...stages.map((label, i) => ({ key: `j${i}`, type: "shape" as const, shape: "parallelogram" as const, x: i * 250, y: 0, width: 220, height: 70, text: `**${label}**`, color: "blue" as const })),
          ...stages.map((_, i) => note(i * 250 + 10, 110, "Does…", "yellow")),
          ...stages.map((_, i) => note(i * 250 + 10, 270, "Feels…", i === 2 ? "red" : "green")),
          ...stages.map((_, i) => note(i * 250 + 10, 430, "Needs…", "purple")),
        ],
        stages.slice(1).map((_, i) => [`j${i}`, `j${i + 1}`, "right", "left"] as [string, string, Side, Side]),
      );
    },
  },
];

/** Moves a built template so its top-left corner sits at `at`. */
export function placeTemplate(built: { nodes: CanvasNode[]; edges: CanvasEdge[] }, at: { x: number; y: number }) {
  const minX = Math.min(...built.nodes.map((n) => n.x));
  const minY = Math.min(...built.nodes.map((n) => n.y));
  return { nodes: built.nodes.map((n) => ({ ...n, x: Math.round(n.x - minX + at.x), y: Math.round(n.y - minY + at.y) })), edges: built.edges };
}

export function templateSize(built: { nodes: CanvasNode[] }): { width: number; height: number } {
  const minX = Math.min(...built.nodes.map((n) => n.x));
  const minY = Math.min(...built.nodes.map((n) => n.y));
  return { width: Math.max(...built.nodes.map((n) => n.x + n.width)) - minX, height: Math.max(...built.nodes.map((n) => n.y + n.height)) - minY };
}
