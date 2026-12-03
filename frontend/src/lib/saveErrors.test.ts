import { describe, expect, it } from "vitest";
import { asSentence, conflictRevision, isConflictError, readableSaveError, retryDelay } from "./saveErrors";

const conflict = "ERR_CONFLICT: note was changed by another writer (expected revision 3, found 5)";

describe("save errors", () => {
  it("tells a conflict from other failures", () => {
    expect(isConflictError(conflict)).toBe(true);
    expect(isConflictError("Error: ERR_CONFLICT: note was changed")).toBe(true);
    expect(isConflictError("database is locked")).toBe(false);
    expect(isConflictError("")).toBe(false);
    expect(isConflictError(undefined)).toBe(false);
  });

  it("reads the revision a conflict found", () => {
    expect(conflictRevision(conflict)).toBe(5);
    expect(conflictRevision("ERR_CONFLICT: something else")).toBeNull();
    expect(conflictRevision(null)).toBeNull();
  });

  it("backs off 2s, 5s, 15s, then every 30s", () => {
    expect([1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([2000, 5000, 15000, 30000, 30000, 30000]);
    expect(retryDelay(0)).toBe(2000);
    expect(retryDelay(Number.NaN)).toBe(2000);
  });

  it("drops the machine prefix for people", () => {
    expect(readableSaveError("ERR_LOCKED: page is locked")).toBe("page is locked");
    expect(readableSaveError("disk is full")).toBe("disk is full");
    expect(readableSaveError(undefined)).toBe("");
  });

  it("turns an error into a sentence", () => {
    expect(asSentence("disk I/O error")).toBe("Disk I/O error.");
    expect(asSentence("Already done!")).toBe("Already done!");
    expect(asSentence("  ")).toBe("");
  });
});
