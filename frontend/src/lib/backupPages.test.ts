import { describe, expect, it } from "vitest";
import type { BackupInfo, BackupPage } from "./api";
import {
  backupPageExplanation,
  backupPageRestoreLabel,
  backupPageRestoreMessage,
  backupPageStateLabel,
  filterBackupPages,
  initialBackupTarget,
  recoverableCount,
} from "./backupPages";

function page(id: string, title: string, live: string, path: string[] = [], descendants = 0): BackupPage {
  return { id, parentId: "", title, icon: "", kind: "page", updatedAt: "2026-11-30T10:00:00Z", path, descendants, live };
}

function backup(id: string, workspaces: string[]): BackupInfo {
  return {
    id,
    createdAt: "2026-11-30T10:00:00Z",
    manual: false,
    sizeBytes: 1,
    workspaces: workspaces.map((ws) => ({ id: ws, name: ws, pageCount: 1, exists: true, attachments: 0 })),
  } as BackupInfo;
}

describe("backup pages", () => {
  const pages = [
    page("a", "Recipes", "missing", [], 2),
    page("b", "Apple pie", "missing", ["Recipes"]),
    page("c", "Plan", "changed"),
    page("d", "Index", "same"),
    page("e", "", "trashed"),
  ];

  it("labels states", () => {
    expect(backupPageStateLabel("missing")).toBe("Deleted");
    expect(backupPageStateLabel("trashed")).toBe("In trash");
    expect(backupPageStateLabel("changed")).toBe("Edited since");
    expect(backupPageStateLabel("same")).toBe("Unchanged");
  });

  it("filters to recoverable pages and matches parent titles", () => {
    expect(filterBackupPages(pages, "recoverable", "").map((p) => p.id)).toEqual(["a", "b", "c", "e"]);
    expect(filterBackupPages(pages, "all", "").length).toBe(5);
    expect(filterBackupPages(pages, "all", "recipes").map((p) => p.id)).toEqual(["a", "b"]);
    expect(filterBackupPages(pages, "recoverable", "untitled").map((p) => p.id)).toEqual(["e"]);
    expect(recoverableCount(pages)).toBe(4);
  });

  it("explains what a restore does", () => {
    expect(backupPageExplanation(pages[0], true)).toBe("This page was deleted. Restoring brings it back and the 2 pages under it, and links to it work again.");
    expect(backupPageExplanation(pages[2], true)).toContain("your current page is not changed");
    expect(backupPageExplanation(pages[1], false)).toBe("Restoring adds this page to the workspace you have open.");
    expect(backupPageRestoreLabel(pages[0], true)).toBe("Restore page");
    expect(backupPageRestoreLabel(pages[0], false)).toBe("Restore a copy");
    expect(backupPageRestoreLabel(pages[2], true)).toBe("Restore a copy");
  });

  it("opens on the newest backup holding the open workspace", () => {
    const list = [backup("new", ["ws_other"]), backup("old", ["ws_default", "ws_other"])];
    expect(initialBackupTarget(list, "ws_default")).toEqual({ backupId: "old", workspaceId: "ws_default" });
    expect(initialBackupTarget(list, "ws_default", { backupId: "new", workspaceId: "ws_other" })).toEqual({ backupId: "new", workspaceId: "ws_other" });
    expect(initialBackupTarget(list, "ws_default", { backupId: "gone", workspaceId: "ws_other" })).toEqual({ backupId: "old", workspaceId: "ws_default" });
    expect(initialBackupTarget(list, "ws_missing")).toEqual({ backupId: "new", workspaceId: "ws_other" });
    expect(initialBackupTarget([], "ws_default")).toBeNull();
  });

  it("describes a finished restore", () => {
    expect(backupPageRestoreMessage({ title: "Recipes", pages: 3, attachments: 1, keptId: true })).toBe("Brought back “Recipes” with 2 sub-pages and 1 attachment.");
    expect(backupPageRestoreMessage({ title: "Plan (from Nov 30 backup)", pages: 1, attachments: 0, keptId: false })).toBe("Restored “Plan (from Nov 30 backup)”.");
  });
});
