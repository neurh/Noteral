import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta } from "./lib/api";

const openPage = vi.fn();
const renamePage = vi.fn();

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return { ...actual, api: { ...actual.api, openPage: (...args: unknown[]) => openPage(...args) } };
});

import { useAppStore } from "./store";
import { editorBridge } from "./lib/editorBridge";

function meta(id: string, title: string, extra: Partial<PageMeta> = {}): PageMeta {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "", ...extra } as PageMeta;
}

const notes: string[] = [];
const setPageAppearance = vi.fn();
let off: (() => void) | undefined;

const templateDoc = JSON.stringify([
  { id: "t1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "{{title}} — {{date}}", styles: {} }], children: [] },
  { id: "t2", type: "checkListItem", props: { checked: false }, content: [{ type: "text", text: "Agenda", styles: {} }], children: [] },
]);

function setup(page: PageMeta, editorJson = '[{"id":"b1","type":"paragraph","content":[],"children":[]}]') {
  const replaceDocument = vi.fn().mockReturnValue(true);
  off?.();
  off = editorBridge.register(page.id, { getJSON: () => editorJson, replaceDocument } as never);
  useAppStore.setState({
    workspace: { id: "ws", name: "W" },
    pages: [page, meta("tp_1", "Meeting", { icon: "📅", parentId: "fd" })],
    saveNow: async () => true,
    renamePage,
    setPageAppearance,
    notify: (message: string) => void notes.push(message),
  } as never);
  return replaceDocument;
}

beforeEach(() => {
  notes.length = 0;
  openPage.mockReset().mockResolvedValue({ docJson: templateDoc });
  renamePage.mockReset().mockResolvedValue(true);
  setPageAppearance.mockReset().mockResolvedValue(undefined);
});

describe("applyTemplate", () => {
  it("fills a blank page with the template, keeping the page's title", async () => {
    const replace = setup(meta("pg_a", "Sprint review"));
    expect(await useAppStore.getState().applyTemplate("tp_1", "pg_a")).toBe(true);
    const blocks = JSON.parse(replace.mock.calls[0][0]);
    expect(blocks[0].content[0].text).toMatch(/^Sprint review — /);
    expect(blocks[0].id).not.toBe("t1");
    expect(blocks[1].content[0].text).toBe("Agenda");
    expect(renamePage).not.toHaveBeenCalled();
    expect(setPageAppearance).toHaveBeenCalledWith("pg_a", "📅", "");
  });

  it("gives an untitled page the template's title", async () => {
    setup(meta("pg_a", ""));
    expect(await useAppStore.getState().applyTemplate("tp_1", "pg_a")).toBe(true);
    expect(renamePage).toHaveBeenCalledWith("pg_a", "Meeting");
  });

  it("keeps a page's own icon", async () => {
    setup(meta("pg_a", "Notes", { icon: "⭐" }));
    await useAppStore.getState().applyTemplate("tp_1", "pg_a");
    expect(setPageAppearance).not.toHaveBeenCalled();
  });

  it("refuses a page that has content or is locked", async () => {
    const replace = setup(meta("pg_a", "Notes"), '[{"id":"b1","type":"paragraph","content":[{"type":"text","text":"hi","styles":{}}],"children":[]}]');
    expect(await useAppStore.getState().applyTemplate("tp_1", "pg_a")).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(notes[0]).toMatch(/already has content/);
    setup(meta("pg_a", "Notes", { data: JSON.stringify({ readOnly: true }) }));
    expect(await useAppStore.getState().applyTemplate("tp_1", "pg_a")).toBe(false);
    expect(notes[1]).toMatch(/locked/);
  });

  it("says so when the editor is not ready", async () => {
    const replace = setup(meta("pg_a", "Notes"));
    replace.mockReturnValue(false);
    expect(await useAppStore.getState().applyTemplate("tp_1", "pg_a")).toBe(false);
    expect(notes[0]).toMatch(/isn't ready/);
  });
});
