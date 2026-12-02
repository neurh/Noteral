import { formatMentionDate } from "./mentionSearch";
import { findTaskDate } from "./taskDates";

/**
 * Sets, moves or clears a task's due date by rewriting the date in its text (a task's due
 * date is the first date written in it, see taskDates.ts). The task's label is read the way
 * the backend builds it (text, link text, page-link titles) so the date found here is the
 * one the Tasks view shows.
 */

export interface TaskDueOptions {
  locale?: string;
  /** A page's title, for page links (a mention of a daily note is a link titled YYYY-MM-DD). */
  titleOf: (pageId: string) => string | undefined;
  /** The daily note for a YYYY-MM-DD day, when one exists, so a linked date can point at the new day. */
  dailyNoteFor?: (iso: string) => string | undefined;
}

export interface TaskDueResult {
  docJson: string;
  changed: boolean;
  problem?: string;
}

export const TASK_GONE = "That task is no longer on the page.";
export const EDIT_ON_PAGE = "Edit this date on the page.";

type Json = Record<string, unknown>;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findBlock(blocks: unknown, id: string, depth = 0): Json | null {
  if (!Array.isArray(blocks) || depth > 80) return null;
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (block.id === id) return block;
    const inner = findBlock(block.children, id, depth + 1);
    if (inner) return inner;
  }
  return null;
}

/** The date as the task should show it: ISO when the old one was written that way, else the "@" menu's style. */
export function formatDue(iso: string, locale: string | undefined, likeIso = false): string {
  if (likeIso) return iso;
  const [year, month, day] = iso.split("-").map(Number);
  return formatMentionDate({ label: "", date: new Date(year, month - 1, day) }, locale);
}

interface Segment {
  /** Index in the block's top-level content. */
  node: number;
  kind: "text" | "link" | "pageLink" | "other";
  start: number;
  end: number;
}

/** The task label as one string, with where each top-level inline node sits in it. */
function flatten(content: unknown[], titleOf: TaskDueOptions["titleOf"]): { text: string; segments: Segment[] } {
  let text = "";
  const segments: Segment[] = [];
  const push = (node: number, kind: Segment["kind"], value: string) => {
    segments.push({ node, kind, start: text.length, end: text.length + value.length });
    text += value;
  };
  const inner = (value: unknown, depth: number): string => {
    if (depth > 40) return "";
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map((item) => inner(item, depth)).join("");
    if (!isObject(value)) return "";
    if (value.type === "pageLink" || value.type === "noteralPageLink") {
      const props = isObject(value.props) ? value.props : {};
      return titleOf(String(props.pageId ?? "")) || "Untitled";
    }
    return (typeof value.text === "string" ? value.text : "") + ("content" in value ? inner(value.content, depth + 1) : "");
  };
  content.forEach((node, index) => {
    if (typeof node === "string") push(index, "other", node);
    else if (!isObject(node)) return;
    else if (node.type === "text" && typeof node.text === "string") push(index, "text", node.text);
    else if (node.type === "pageLink" || node.type === "noteralPageLink") push(index, "pageLink", inner(node, 0));
    else if (node.type === "link") push(index, "link", inner(node.content, 1));
    else push(index, "other", inner(node, 0));
  });
  return { text, segments };
}

/** A checklist item's label as the backend and the Tasks view read it (page links by title). */
export function taskLabel(content: unknown, titleOf: TaskDueOptions["titleOf"]): string {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? flatten(content, titleOf).text : "";
}

function textOf(node: unknown): string {
  return isObject(node) && node.type === "text" && typeof node.text === "string" ? node.text : "";
}

/** After a date is removed: no empty text nodes, no doubled spaces where pieces meet, no space at either end. */
function tidy(content: unknown[]): unknown[] {
  const nonEmpty = (node: unknown) => !(isObject(node) && node.type === "text" && node.text === "");
  let out = content.filter(nonEmpty);
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1];
    const node = out[i];
    if (isObject(node) && node.type === "text" && /\s$/.test(textOf(prev)) && /^\s/.test(textOf(node))) {
      out[i] = { ...node, text: textOf(node).replace(/^\s+/, "") };
    }
  }
  out = out.filter(nonEmpty);
  const first = out[0];
  if (isObject(first) && first.type === "text") out[0] = { ...first, text: textOf(first).replace(/^\s+/, "") };
  const last = out[out.length - 1];
  if (isObject(last) && last.type === "text") out[out.length - 1] = { ...last, text: textOf(last).replace(/\s+$/, "") };
  return out.filter(nonEmpty);
}

/** The new content for one task, or a problem. Null content means nothing changes. */
function editContent(content: unknown[], due: string | null, opts: TaskDueOptions): { content: unknown[] | null; problem?: string } {
  const { text, segments } = flatten(content, opts.titleOf);
  const found = findTaskDate(text, opts.locale);
  if (!found) {
    if (!due) return { content: null };
    const last = content[content.length - 1];
    const lastText = textOf(last);
    const formatted = formatDue(due, opts.locale);
    if (isObject(last) && last.type === "text" && (lastText === "" || /\s$/.test(lastText))) {
      return { content: [...content.slice(0, -1), { ...last, text: lastText + formatted }] };
    }
    return { content: [...content, { type: "text", text: (content.length ? " " : "") + formatted, styles: {} }] };
  }
  if (found.date === due) return { content: null };
  const hit = segments.filter((segment) => segment.start < found.end && segment.end > found.start);
  if (hit.length !== 1) return { content: null, problem: EDIT_ON_PAGE };
  const [segment] = hit;
  const node = content[segment.node];
  if (segment.kind === "text" && isObject(node)) {
    const value = textOf(node);
    const from = found.start - segment.start;
    const to = found.end - segment.start;
    const before = value.slice(0, from);
    const after = value.slice(to);
    if (due) {
      const next = [...content];
      next[segment.node] = { ...node, text: before + formatDue(due, opts.locale, ISO_DAY.test(value.slice(from, to))) + after };
      return { content: next };
    }
    const joined = /\s$/.test(before) && /^\s/.test(after) ? before + after.replace(/^\s+/, "") : before + after;
    const next = [...content];
    next[segment.node] = { ...node, text: joined };
    return { content: tidy(next) };
  }
  // A mention of a daily note: the whole link is the date.
  if (segment.kind === "pageLink" && found.start === segment.start && found.end === segment.end && ISO_DAY.test(text.slice(found.start, found.end))) {
    const next = [...content];
    if (!due) {
      next.splice(segment.node, 1);
      return { content: tidy(next) };
    }
    const noteId = opts.dailyNoteFor?.(due);
    next[segment.node] = noteId ? { type: "pageLink", props: { pageId: noteId } } : { type: "text", text: formatDue(due, opts.locale), styles: {} };
    return { content: next };
  }
  return { content: null, problem: EDIT_ON_PAGE };
}

/**
 * Sets (`due` as YYYY-MM-DD) or clears (`due` null) the due date of the checklist item
 * `blockId` in a page's BlockNote JSON. `changed` is false when the doc is left as it was,
 * with `problem` saying why when it is not simply already right.
 */
export function setTaskDueInDoc(docJson: string, blockId: string, due: string | null, opts: TaskDueOptions): TaskDueResult {
  let blocks: unknown;
  try {
    blocks = JSON.parse(docJson || "[]");
  } catch {
    return { docJson, changed: false, problem: TASK_GONE };
  }
  const block = findBlock(blocks, blockId);
  if (!block || block.type !== "checkListItem") return { docJson, changed: false, problem: TASK_GONE };
  const content = Array.isArray(block.content) ? block.content : typeof block.content === "string" && block.content ? [{ type: "text", text: block.content, styles: {} }] : [];
  const result = editContent(content, due, opts);
  if (!result.content) return { docJson, changed: false, problem: result.problem };
  block.content = result.content;
  return { docJson: JSON.stringify(blocks), changed: true };
}

/** Applies several due-date edits to one doc. Problems are collected; edits that work still apply. */
export function setTaskDuesInDoc(docJson: string, edits: readonly { blockId: string; due: string | null }[], opts: TaskDueOptions): TaskDueResult & { problems: string[] } {
  let current = docJson;
  let changed = false;
  const problems: string[] = [];
  for (const edit of edits) {
    const result = setTaskDueInDoc(current, edit.blockId, edit.due, opts);
    if (result.problem) problems.push(result.problem);
    if (result.changed) {
      current = result.docJson;
      changed = true;
    }
  }
  return { docJson: current, changed, problem: problems[0], problems };
}
