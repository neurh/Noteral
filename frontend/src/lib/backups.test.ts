import { describe, expect, it } from "vitest";
import { attachmentCountLabel, backupSummary, backupWhen, externalBackupSummary, formatBytes, markdownExportSummary, pageCountLabel } from "./backups";

describe("formatBytes", () => {
  it("rounds to readable units", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(300)).toBe("0.3 KB");
    expect(formatBytes(1536)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024 + 300 * 1024)).toBe("5.3 MB");
    expect(formatBytes(250 * 1024 * 1024)).toBe("250 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3 GB");
  });
});

describe("backupWhen", () => {
  const now = new Date(2026, 10, 30, 15, 0);
  it("names today and yesterday", () => {
    expect(backupWhen({ createdAt: new Date(2026, 10, 30, 9, 5).toISOString(), manual: false }, now)).toMatch(/^Today, /);
    expect(backupWhen({ createdAt: new Date(2026, 10, 29, 9, 5).toISOString(), manual: false }, now)).toBe("Yesterday");
    expect(backupWhen({ createdAt: new Date(2026, 10, 29, 9, 5).toISOString(), manual: true }, now)).toMatch(/^Yesterday, /);
  });
  it("shows the year only for older years and survives bad dates", () => {
    expect(backupWhen({ createdAt: new Date(2026, 10, 20).toISOString(), manual: false }, now)).not.toMatch(/2026/);
    expect(backupWhen({ createdAt: new Date(2025, 10, 20).toISOString(), manual: false }, now)).toMatch(/2025/);
    expect(backupWhen({ createdAt: "nope", manual: false }, now)).toBe("Unknown date");
  });
});

describe("backupSummary and pageCountLabel", () => {
  it("describes a backup", () => {
    const ws = { id: "ws_a", name: "A", pageCount: 1, sizeBytes: 1, attachments: 0, exists: true };
    expect(backupSummary({ manual: false, sizeBytes: 2048, workspaces: [ws] })).toBe("Daily backup · 1 workspace · 2 KB");
    expect(backupSummary({ manual: true, sizeBytes: 2048, workspaces: [ws, ws] })).toBe("Manual backup · 2 workspaces · 2 KB");
    expect(pageCountLabel(1)).toBe("1 page");
    expect(pageCountLabel(12)).toBe("12 pages");
    expect(pageCountLabel(-1)).toBe("");
  });
});

describe("attachmentCountLabel", () => {
  it("counts attachments and hides none or unknown", () => {
    expect(attachmentCountLabel(1)).toBe("1 attachment");
    expect(attachmentCountLabel(12)).toBe("12 attachments");
    expect(attachmentCountLabel(0)).toBe("");
    expect(attachmentCountLabel(-1)).toBe("");
    expect(attachmentCountLabel(undefined)).toBe("");
  });
});

describe("externalBackupSummary", () => {
  it("lists what the copy holds", () => {
    expect(externalBackupSummary({ workspaces: 2, pages: 14, attachments: 3, sizeBytes: 2048 })).toBe(
      "2 workspaces · 14 pages · 3 attachments · 2 KB",
    );
    expect(externalBackupSummary({ workspaces: 1, pages: 1, attachments: 0, sizeBytes: 2048 })).toBe(
      "1 workspace · 1 page · 2 KB",
    );
  });
});

describe("markdownExportSummary", () => {
  it("counts pages and attachments and flags missing files", () => {
    expect(markdownExportSummary({ pages: 14, attachments: 3, missing: 0 })).toBe("14 pages · 3 attachments");
    expect(markdownExportSummary({ pages: 1, attachments: 0, missing: 1 })).toBe("1 page · 1 attachment missing");
  });
});
