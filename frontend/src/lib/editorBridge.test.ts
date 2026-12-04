import { describe, expect, it } from "vitest";
import { editorBridge, type EditorHandle } from "./editorBridge";

const stats = { wordCount: 2, blockCount: 1, text: "hello world", outline: [] };

function handle(): EditorHandle {
  return {
    getJSON: () => "[]",
    getStats: () => stats,
    insertBlocks: async () => undefined,
    insertPageLink: async () => undefined,
    openPagePicker: () => undefined,
    scrollToBlock: () => undefined,
    focus: () => undefined,
    focusTitle: () => undefined,
  };
}

describe("editor bridge", () => {
  it("registers and disposes handles", () => {
    const first = handle();
    const dispose = editorBridge.register("pg_test", first);
    expect(editorBridge.has("pg_test")).toBe(true);
    expect(editorBridge.get("pg_test")?.getStats()).toBe(stats);
    dispose();
    expect(editorBridge.has("pg_test")).toBe(false);
  });

  it("does not let an old dispose remove a newer handle", () => {
    const oldHandle = handle();
    const newHandle = handle();
    const disposeOld = editorBridge.register("pg_replace", oldHandle);
    const disposeNew = editorBridge.register("pg_replace", newHandle);
    expect(editorBridge.get("pg_replace")).toBe(newHandle);
    disposeOld();
    expect(editorBridge.get("pg_replace")).toBe(newHandle);
    disposeNew();
  });

  it("hands the page back to the older editor when a second one closes", () => {
    const pane = handle();
    const peek = handle();
    const disposePane = editorBridge.register("pg_two", pane, { loadVersion: 1 });
    const disposePeek = editorBridge.register("pg_two", peek, { loadVersion: 1 });
    expect(editorBridge.get("pg_two")).toBe(peek);
    disposePeek();
    expect(editorBridge.get("pg_two")).toBe(pane);
    disposePane();
    expect(editorBridge.has("pg_two")).toBe(false);
    editorBridge.forget("pg_two");
  });

  it("remembers the last text of an editor that went away, for the same load only", () => {
    let text = '[{"id":"a"}]';
    const live = { ...handle(), getJSON: () => text };
    const dispose = editorBridge.register("pg_gone", live, { loadVersion: 2 });
    text = '[{"id":"b"}]';
    expect(editorBridge.latestJSON("pg_gone", 2)).toBe(text);
    dispose();
    text = "never read again";
    expect(editorBridge.latestJSON("pg_gone", 2)).toBe('[{"id":"b"}]');
    expect(editorBridge.latestJSON("pg_gone", 3)).toBeUndefined();
    editorBridge.forget("pg_gone");
    expect(editorBridge.latestJSON("pg_gone", 2)).toBeUndefined();
  });
});
