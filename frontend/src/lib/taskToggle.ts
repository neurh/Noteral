import { api, type TaskItem } from "./api";
import { editorBridge } from "./editorBridge";
import { parseRecurrence } from "./taskRecurrence";
import { useAppStore } from "../store";

/**
 * What happened after a tick: "done" when the change is saved, "reload" when it
 * is saved and the task list changed shape (a recurring task added its next
 * copy), "failed" when nothing was changed.
 */
export type TaskToggleResult = "done" | "reload" | "failed";

/**
 * Ticks or unticks one checklist item on its page. When the page is open in an
 * editor the tick goes through the editor (so undo works there) and is saved;
 * otherwise the page is updated on disk. Throws when the save fails.
 */
export async function toggleTask(workspaceId: string, pageId: string, task: TaskItem): Promise<TaskToggleResult> {
  const checked = !task.checked;
  const store = useAppStore.getState();
  const handle = editorBridge.get(pageId);
  const repeats = checked && !!parseRecurrence(task.text);
  if (handle?.updateBlock) {
    await handle.updateBlock(task.blockId, { props: { checked } });
    // A recurring task's next copy is added by the editor's change hook; let it land before saving.
    await Promise.resolve();
    await useAppStore.getState().saveNow(pageId);
    return repeats ? "reload" : "done";
  }
  if (repeats) return (await store.completeRecurringTask(pageId, task.blockId)) ? "reload" : "failed";
  await api.setTaskChecked(workspaceId, pageId, task.blockId, checked);
  if (useAppStore.getState().documents[pageId]) await useAppStore.getState().reloadPage(pageId);
  return "done";
}
