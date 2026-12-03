import { useMemo, useSyncExternalStore } from "react";
import { api, list, type PageTasks, type TaskItem } from "./api";
import { daysUntil, taskDueDate } from "./taskDates";
import { useAppStore } from "../store";

export interface DueTask {
  page: PageTasks["page"];
  task: TaskItem;
  /** YYYY-MM-DD as written in the task. */
  due: string;
}

export interface DueNow {
  /** Open tasks dated before today, oldest first. */
  overdue: DueTask[];
  /** Open tasks dated today, in page order. */
  today: DueTask[];
}

/** The open (unticked) tasks that are overdue or due today. Ties keep page order. */
export function dueNow(pages: readonly PageTasks[], today: Date = new Date(), locale?: string): DueNow {
  const overdue: DueTask[] = [];
  const due: DueTask[] = [];
  for (const group of pages) {
    for (const task of group.tasks ?? []) {
      if (task.checked) continue;
      const date = taskDueDate(task.text, locale);
      if (!date) continue;
      const days = daysUntil(date, today);
      if (days < 0) overdue.push({ page: group.page, task, due: date });
      else if (days === 0) due.push({ page: group.page, task, due: date });
    }
  }
  overdue.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  return { overdue, today: due };
}

/** Milliseconds from `now` to the next local midnight. */
export function msUntilMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(1, next.getTime() - now.getTime());
}

// One copy of the workspace's task list, shared by everything that shows due
// tasks (the rail's Today button, the home "Due tasks" widget). Listing tasks
// reads every page, so it loads once per workspace and then again only a few
// seconds after the pages stop changing, never on each keystroke.

const RELOAD_DELAY = 3000;

interface DueSnapshot {
  workspaceId: string;
  pages: PageTasks[];
  loaded: boolean;
  /** The day the buckets are counted from; replaced at local midnight. */
  today: Date;
}

let snapshot: DueSnapshot = { workspaceId: "", pages: [], loaded: false, today: new Date() };
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let midnightTimer: ReturnType<typeof setTimeout> | null = null;
let loadSeq = 0;

function publish(next: Partial<DueSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

async function load(workspaceId: string) {
  const seq = ++loadSeq;
  try {
    const pages = list(await api.listTasks(workspaceId));
    if (seq !== loadSeq || snapshot.workspaceId !== workspaceId) return;
    publish({ pages, loaded: true });
  } catch {
    // Keep what was listed before; the next change tries again.
    if (seq === loadSeq && snapshot.workspaceId === workspaceId) publish({ loaded: true });
  }
}

function scheduleMidnight() {
  if (midnightTimer) clearTimeout(midnightTimer);
  midnightTimer = setTimeout(() => {
    publish({ today: new Date() });
    scheduleMidnight();
  }, msUntilMidnight());
}

function clearReload() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = null;
}

function startWatching() {
  const sync = (workspaceId: string) => {
    if (workspaceId === snapshot.workspaceId) return;
    clearReload();
    loadSeq++;
    publish({ workspaceId, pages: [], loaded: false, today: new Date() });
    if (workspaceId) void load(workspaceId);
  };
  sync(useAppStore.getState().workspace?.id ?? "");
  scheduleMidnight();
  const unsubscribe = useAppStore.subscribe((state, previous) => {
    const workspaceId = state.workspace?.id ?? "";
    if (workspaceId !== snapshot.workspaceId) {
      sync(workspaceId);
      return;
    }
    if (workspaceId && state.pages !== previous.pages) {
      clearReload();
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        void load(workspaceId);
      }, RELOAD_DELAY);
    }
  });
  stopWatching = () => {
    unsubscribe();
    clearReload();
    if (midnightTimer) clearTimeout(midnightTimer);
    midnightTimer = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stopWatching) startWatching();
  return () => {
    listeners.delete(listener);
    if (!listeners.size && stopWatching) {
      stopWatching();
      stopWatching = null;
    }
  };
}

function getSnapshot() {
  return snapshot;
}

/** Lists the tasks again now (after a tick, say) instead of waiting for the pages to settle. */
export function refreshDueTasks(): Promise<void> {
  clearReload();
  return snapshot.workspaceId ? load(snapshot.workspaceId) : Promise.resolve();
}

/** Applies a tick locally until the next listing arrives. */
export function markDueTask(pageId: string, blockId: string, checked: boolean) {
  publish({
    pages: snapshot.pages.map((group) =>
      group.page.id !== pageId ? group : { ...group, tasks: (group.tasks ?? []).map((task) => (task.blockId === blockId ? { ...task, checked } : task)) },
    ),
  });
}

/** Overdue and due-today tasks in the current workspace, kept current as pages are saved and at midnight. */
export function useDueTasks(): DueNow & { loaded: boolean } {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(() => ({ ...dueNow(current.pages, current.today), loaded: current.loaded }), [current.pages, current.today, current.loaded]);
}

/** Test hook: forget the shared list. */
export function resetDueTasksForTests() {
  stopWatching?.();
  stopWatching = null;
  listeners.clear();
  loadSeq++;
  snapshot = { workspaceId: "", pages: [], loaded: false, today: new Date() };
}
