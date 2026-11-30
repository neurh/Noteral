import type { PageTasks, TaskItem } from "./api";

/** Which tasks the Tasks view shows. */
export type TaskFilter = "open" | "all";

export interface TaskGroup {
  page: PageTasks["page"];
  tasks: TaskItem[];
  open: number;
  done: number;
}

/**
 * The page groups to show for a filter and a text query (every word must
 * appear in the task text or the page title, case-insensitively). Pages with
 * nothing left to show drop out. `keep` holds `pageId:blockId` keys of tasks
 * ticked in this session, which stay on the open list so a slip can be undone.
 */
export function visibleTaskGroups(pages: PageTasks[], filter: TaskFilter, query: string, keep?: ReadonlySet<string>): TaskGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: TaskGroup[] = [];
  for (const page of pages) {
    const title = (page.page.title || "Untitled").toLowerCase();
    const tasks = (page.tasks ?? []).filter((task) => {
      if (filter === "open" && task.checked && !keep?.has(taskKey(page.page.id, task.blockId))) return false;
      if (!words.length) return true;
      const haystack = `${task.text.toLowerCase()} ${title}`;
      return words.every((word) => haystack.includes(word));
    });
    if (tasks.length) out.push({ page: page.page, tasks, open: page.open, done: page.done });
  }
  return out;
}

export function taskKey(pageId: string, blockId: string): string {
  return `${pageId}:${blockId}`;
}

/** Totals across every page, ignoring filters. */
export function taskTotals(pages: PageTasks[]): { open: number; done: number; pages: number } {
  let open = 0;
  let done = 0;
  let withOpen = 0;
  for (const page of pages) {
    open += page.open;
    done += page.done;
    if (page.open > 0) withOpen += 1;
  }
  return { open, done, pages: withOpen };
}

/** "4 open tasks on 2 pages", "Nothing left to do", or "No tasks yet". */
export function taskSummary(pages: PageTasks[]): string {
  const totals = taskTotals(pages);
  if (totals.open === 0) return totals.done > 0 ? "Nothing left to do" : "No tasks yet";
  const tasks = `${totals.open.toLocaleString()} open ${totals.open === 1 ? "task" : "tasks"}`;
  return `${tasks} on ${totals.pages.toLocaleString()} ${totals.pages === 1 ? "page" : "pages"}`;
}

/** The list with one task ticked or unticked, counts kept in step. */
export function withTaskChecked(pages: PageTasks[], pageId: string, blockId: string, checked: boolean): PageTasks[] {
  return pages.map((page) => {
    if (page.page.id !== pageId) return page;
    let open = page.open;
    let done = page.done;
    const tasks = (page.tasks ?? []).map((task) => {
      if (task.blockId !== blockId || task.checked === checked) return task;
      open += checked ? -1 : 1;
      done += checked ? 1 : -1;
      return { ...task, checked };
    });
    return { ...page, tasks, open, done };
  });
}
