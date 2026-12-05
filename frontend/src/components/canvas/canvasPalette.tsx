/**
 * What the Blocks tab offers while a canvas is open: every kind of card the
 * canvas can add (the tool bar's, the right-click menu's, templates and plugin
 * cards). Click adds one in the middle of the view; drag one onto the canvas
 * to drop it there. The canvas runs the keys (CanvasView's insertPaletteItem).
 */
import { Circle, Diamond, FileText, Frame, Image, LayoutTemplate, Link2, ListTodo, Puzzle, RectangleHorizontal, Smile, Square, StickyNote, Type } from "lucide-react";
import type { BlockMenuEntry } from "../../lib/editorBridge";
import type { CardTypeContribution } from "../../lib/contributions";
import { PageIcon } from "../PageIcon";
import type { ShapeKind } from "./canvasModel";
import { TEMPLATES } from "./canvasTemplates";

export type CanvasPaletteKey =
  | { kind: "card" | "note" | "todo" | "group" | "icon" | "page" | "image" | "link" }
  | { kind: "shape"; shape: ShapeKind }
  | { kind: "template"; id: string }
  | { kind: "custom"; type: string };

const SIMPLE = new Set(["card", "note", "todo", "group", "icon", "page", "image", "link"]);
const SHAPES: ShapeKind[] = ["rect", "rounded", "ellipse", "diamond"];

/** Reads a palette key ("note", "shape:ellipse", "template:kanban", "custom:acme.counter"). */
export function parsePaletteKey(key: string): CanvasPaletteKey | null {
  if (SIMPLE.has(key)) return { kind: key as "card" };
  const at = key.indexOf(":");
  if (at < 0) return null;
  const head = key.slice(0, at);
  const rest = key.slice(at + 1);
  if (!rest) return null;
  if (head === "shape") return (SHAPES as string[]).includes(rest) ? { kind: "shape", shape: rest as ShapeKind } : null;
  if (head === "template") return TEMPLATES.some((template) => template.id === rest) ? { kind: "template", id: rest } : null;
  if (head === "custom") return { kind: "custom", type: rest };
  return null;
}

const ICON = 16;

export function canvasPaletteItems(cardTypes: readonly CardTypeContribution[]): BlockMenuEntry[] {
  const items: BlockMenuEntry[] = [
    { key: "card", title: "Card", subtext: "A card of Markdown text", group: "Cards", aliases: ["text"], icon: <Type size={ICON} /> },
    { key: "note", title: "Sticky note", subtext: "A colored note", group: "Cards", aliases: ["sticky"], icon: <StickyNote size={ICON} /> },
    { key: "todo", title: "To-do list", subtext: "A card of tasks to tick off", group: "Cards", aliases: ["checklist", "task"], icon: <ListTodo size={ICON} /> },
    { key: "group", title: "Group", subtext: "A labeled area that holds cards", group: "Cards", aliases: ["frame", "section"], icon: <Frame size={ICON} /> },
    { key: "icon", title: "Icon or emoji", subtext: "A sticker", group: "Cards", aliases: ["sticker", "emoji"], icon: <Smile size={ICON} /> },
    { key: "shape:rect", title: "Rectangle", group: "Shapes", aliases: ["shape", "box"], icon: <Square size={ICON} /> },
    { key: "shape:rounded", title: "Rounded", group: "Shapes", aliases: ["shape", "box"], icon: <RectangleHorizontal size={ICON} /> },
    { key: "shape:ellipse", title: "Ellipse", group: "Shapes", aliases: ["shape", "circle", "oval"], icon: <Circle size={ICON} /> },
    { key: "shape:diamond", title: "Diamond", group: "Shapes", aliases: ["shape", "decision"], icon: <Diamond size={ICON} /> },
    { key: "page", title: "Page", subtext: "A card for a page in this workspace", group: "Media", aliases: ["link", "database"], icon: <FileText size={ICON} /> },
    { key: "image", title: "Image", subtext: "Upload a picture", group: "Media", aliases: ["picture", "photo"], icon: <Image size={ICON} /> },
    { key: "link", title: "Link", subtext: "A web link or video", group: "Media", aliases: ["url", "embed", "video", "web"], icon: <Link2 size={ICON} /> },
  ];
  for (const def of cardTypes) {
    items.push({
      key: `custom:${def.type}`,
      title: def.title,
      subtext: def.description,
      group: "Plugin cards",
      aliases: [def.owner.name, "plugin", "custom"],
      icon: <PageIcon value={def.icon ?? ""} size={ICON} fallback={<Puzzle size={ICON} />} />,
    });
  }
  for (const template of TEMPLATES) {
    items.push({ key: `template:${template.id}`, title: template.name, subtext: template.description, group: "Templates", aliases: ["template"], icon: <LayoutTemplate size={ICON} /> });
  }
  return items;
}
