/**
 * Quick capture: turns what was typed in the capture box into BlockNote blocks appended to
 * today's daily note. One block per line; blank lines at the start and end are dropped, blank
 * lines in between are kept as empty paragraphs. A line written as a task (`[ ] `, `[] `,
 * `- [ ] `, `[x] `, `- [x] `), or any line when `asTask` is set, becomes a checklist item.
 * Every block gets an id, which the Tasks view needs to tick a task off later.
 */

const TASK_PREFIX = /^(?:[-*+]\s+)?\[( |x|X)?\]\s+/;

export interface CaptureBlock {
  id: string;
  type: "paragraph" | "checkListItem";
  props: Record<string, unknown>;
  content: { type: "text"; text: string; styles: Record<string, never> }[];
  children: [];
}

function newBlockId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

function inline(text: string): CaptureBlock["content"] {
  return text ? [{ type: "text", text, styles: {} }] : [];
}

export function captureBlocks(text: string, asTask: boolean): CaptureBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end).map((raw): CaptureBlock => {
    const line = raw.trimEnd();
    const task = TASK_PREFIX.exec(line);
    if (task || (asTask && line.trim())) {
      const label = task ? line.slice(task[0].length) : line.trim();
      return { id: newBlockId(), type: "checkListItem", props: { checked: Boolean(task && task[1] && task[1] !== " ") }, content: inline(label), children: [] };
    }
    return { id: newBlockId(), type: "paragraph", props: {}, content: inline(line), children: [] };
  });
}
