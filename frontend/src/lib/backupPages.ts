import type { BackupInfo, BackupPage, BackupPageRestore } from "./api";

/** How a page in a backup compares with the live workspace (mirrors the Go constants). */
export type BackupPageLive = "same" | "changed" | "trashed" | "missing";

export type BackupPageFilter = "recoverable" | "all";

const STATE_LABEL: Record<BackupPageLive, string> = {
  missing: "Deleted",
  trashed: "In trash",
  changed: "Edited since",
  same: "Unchanged",
};

export function backupPageStateLabel(live: string): string {
  return STATE_LABEL[live as BackupPageLive] ?? "Unchanged";
}

/** What restoring this page will do, in one sentence. */
export function backupPageExplanation(page: Pick<BackupPage, "live" | "descendants">, sameWorkspace: boolean): string {
  const children = page.descendants > 0 ? ` and the ${page.descendants === 1 ? "page" : `${page.descendants} pages`} under it` : "";
  if (!sameWorkspace) return `Restoring adds this page${children} to the workspace you have open.`;
  switch (page.live) {
    case "missing":
      return `This page was deleted. Restoring brings it back${children}, and links to it work again.`;
    case "trashed":
      return `This page is in the trash. Restoring adds the backup's copy${children} as a new page; the one in the trash stays there.`;
    case "changed":
      return `This page has been edited since. Restoring adds the backup's copy${children} as a new page; your current page is not changed.`;
    default:
      return `This page is the same as it is now. Restoring adds a copy${children}.`;
  }
}

export function backupPageRestoreLabel(page: Pick<BackupPage, "live">, sameWorkspace: boolean): string {
  return sameWorkspace && page.live === "missing" ? "Restore page" : "Restore a copy";
}

/**
 * The pages to list: "recoverable" keeps the ones that differ from the live
 * workspace (deleted, trashed or edited since); a query matches the title or
 * any parent's title.
 */
export function filterBackupPages(pages: BackupPage[], filter: BackupPageFilter, query: string): BackupPage[] {
  const needle = query.trim().toLocaleLowerCase();
  return pages.filter((page) => {
    if (filter === "recoverable" && page.live === "same") return false;
    if (!needle) return true;
    const haystack = [page.title || "Untitled", ...(page.path ?? [])].join(" ").toLocaleLowerCase();
    return haystack.includes(needle);
  });
}

export function recoverableCount(pages: BackupPage[]): number {
  return pages.reduce((count, page) => count + (page.live === "same" ? 0 : 1), 0);
}

/** The backup and workspace to open on: the given one, else the newest backup holding the open workspace. */
export function initialBackupTarget(
  backups: BackupInfo[],
  currentWorkspaceId: string,
  focus?: { backupId: string; workspaceId: string } | null,
): { backupId: string; workspaceId: string } | null {
  if (focus && backups.some((backup) => backup.id === focus.backupId && (backup.workspaces ?? []).some((ws) => ws.id === focus.workspaceId))) {
    return { backupId: focus.backupId, workspaceId: focus.workspaceId };
  }
  for (const backup of backups) {
    if ((backup.workspaces ?? []).some((ws) => ws.id === currentWorkspaceId)) return { backupId: backup.id, workspaceId: currentWorkspaceId };
  }
  const first = backups.find((backup) => (backup.workspaces ?? []).length > 0);
  const workspace = first?.workspaces?.[0];
  return first && workspace ? { backupId: first.id, workspaceId: workspace.id } : null;
}

export function backupPageRestoreMessage(result: Pick<BackupPageRestore, "title" | "pages" | "attachments" | "keptId">): string {
  const title = result.title || "Untitled";
  const extra: string[] = [];
  if (result.pages > 1) extra.push(`${result.pages - 1} sub-page${result.pages === 2 ? "" : "s"}`);
  if (result.attachments > 0) extra.push(`${result.attachments} attachment${result.attachments === 1 ? "" : "s"}`);
  const tail = extra.length ? ` with ${extra.join(" and ")}` : "";
  return result.keptId ? `Brought back “${title}”${tail}.` : `Restored “${title}”${tail}.`;
}
