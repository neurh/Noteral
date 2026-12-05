import { describe, expect, it } from "vitest";
import {
  IDLE_UPDATE_STATUS,
  downloadPercent,
  formatBytes,
  hasNewVersion,
  lastCheckedLabel,
  releaseNoteBlocks,
  updateNotice,
  type UpdateStatus,
} from "./updates";

const release = { version: "0.2.0", name: "Noteral 0.2.0", notes: "", url: "https://example.test/r", size: 12_000_000, installable: true };

function status(patch: Partial<UpdateStatus>): UpdateStatus {
  return { ...IDLE_UPDATE_STATUS, supported: true, currentVersion: "0.1.2", ...patch };
}

describe("hasNewVersion", () => {
  it("is true for a version that is offered, downloading or ready", () => {
    for (const state of ["available", "downloading", "verifying", "ready", "restarting"]) {
      expect(hasNewVersion(status({ state, latest: release }))).toBe(true);
    }
  });

  it("ignores skipped versions, failed checks and unsupported builds", () => {
    expect(hasNewVersion(status({ state: "available", latest: release, skippedVersion: "0.2.0" }))).toBe(false);
    expect(hasNewVersion(status({ state: "error", errorStage: "check", latest: release }))).toBe(false);
    expect(hasNewVersion(status({ state: "error", errorStage: "download", latest: release }))).toBe(true);
    expect(hasNewVersion(status({ state: "up-to-date" }))).toBe(false);
    expect(hasNewVersion({ ...status({ state: "available", latest: release }), supported: false })).toBe(false);
  });
});

describe("updateNotice", () => {
  it("announces a new version once per session", () => {
    const announced = new Set<string>();
    const found = status({ state: "available", latest: release });
    expect(updateNotice(found, status({ state: "checking" }), announced)).toMatchObject({ kind: "info", action: "details" });
    expect(updateNotice(found, status({ state: "checking" }), announced)).toBeNull();
  });

  it("does not announce a skipped version", () => {
    const found = status({ state: "available", latest: release, skippedVersion: "0.2.0" });
    expect(updateNotice(found, status({ state: "checking" }), new Set())).toBeNull();
  });

  it("offers a restart when the download finishes, and reports a failed one", () => {
    const downloading = status({ state: "downloading", latest: release });
    expect(updateNotice(status({ state: "ready", latest: release }), downloading, new Set())).toMatchObject({ kind: "success", action: "restart" });
    expect(updateNotice(status({ state: "error", errorStage: "download", error: "No space", latest: release }), downloading, new Set())).toMatchObject({
      kind: "error",
      message: "No space",
    });
  });

  it("says nothing when a cancelled download goes back to available", () => {
    const announced = new Set(["0.2.0"]);
    expect(updateNotice(status({ state: "available", latest: release }), status({ state: "downloading", latest: release }), announced)).toBeNull();
  });
});

describe("formatting", () => {
  it("formats sizes", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(300)).toBe("1 KB");
    expect(formatBytes(512 * 1024)).toBe("512 KB");
    expect(formatBytes(12.4 * 1024 * 1024)).toBe("12.4 MB");
    expect(formatBytes(140 * 1024 * 1024)).toBe("140 MB");
  });

  it("computes the download percentage", () => {
    expect(downloadPercent(status({ progress: { written: 50, total: 200 } }))).toBe(25);
    expect(downloadPercent(status({ progress: { written: 50, total: 0 } }))).toBeNull();
    expect(downloadPercent(status({}))).toBeNull();
  });

  it("describes when the last check happened", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(lastCheckedLabel(undefined, now)).toBe("Not checked yet");
    expect(lastCheckedLabel("2026-12-05T11:59:40Z", now)).toBe("Checked just now");
    expect(lastCheckedLabel("2026-12-05T11:55:00Z", now)).toBe("Checked 5 minutes ago");
    expect(lastCheckedLabel("2026-12-05T11:00:00Z", now)).toBe("Checked 1 hour ago");
    expect(lastCheckedLabel("2026-12-03T12:00:00Z", now)).toBe("Checked 2 days ago");
  });
});

describe("releaseNoteBlocks", () => {
  it("keeps headings, items and paragraphs as plain text", () => {
    const notes = [
      "## What's new",
      "- **Faster** search in [big](https://x.test) workspaces",
      "* Fixed `code` blocks",
      "",
      "Thanks to everyone",
      "who reported bugs.",
      "```",
      "ignored code",
      "```",
      "<img src=x onerror=alert(1)> Images",
    ].join("\n");
    expect(releaseNoteBlocks(notes)).toEqual([
      { kind: "heading", text: "What's new" },
      { kind: "item", text: "Faster search in big workspaces" },
      { kind: "item", text: "Fixed code blocks" },
      { kind: "text", text: "Thanks to everyone who reported bugs." },
      { kind: "text", text: "Images" },
    ]);
  });

  it("returns nothing for empty notes", () => {
    expect(releaseNoteBlocks("  \n\n")).toEqual([]);
  });
});
