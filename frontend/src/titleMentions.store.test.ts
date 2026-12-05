import { beforeEach, describe, expect, it, vi } from "vitest";

const renamePageApi = vi.fn();
const setPageDataApi = vi.fn();

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      renamePage: (...args: unknown[]) => renamePageApi(...args),
      setPageData: (...args: unknown[]) => setPageDataApi(...args),
      getBacklinks: async () => [],
    },
  };
});

import { useAppStore } from "./store";
import { titleMentionsOf } from "./lib/titleMentions";

function meta(id: string, title: string, data = "") {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, kind: "page", data, updatedAt: "", createdAt: "" };
}

const mentioning = (start: number, text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...extra, titleMentions: [{ pageId: "px", start, text }] });

const page = (id: string) => useAppStore.getState().pages.find((item) => item.id === id)!;

beforeEach(() => {
  renamePageApi.mockReset();
  setPageDataApi.mockReset();
  const byId = new Map<string, ReturnType<typeof meta>>();
  renamePageApi.mockImplementation(async (_ws: string, id: string, title: string) => ({ ...(byId.get(id) ?? page(id)), title }));
  setPageDataApi.mockImplementation(async (_ws: string, id: string, data: string) => ({ ...page(id), data }));
  useAppStore.setState({
    workspace: { id: "ws" } as never,
    pages: [meta("px", "Project X"), meta("a", "Notes on Project X today", mentioning(9, "Project X")), meta("b", "Plain")] as never,
    documents: {},
    recent: [],
    activePageId: null,
    notify: vi.fn(),
  } as never);
});

describe("title mentions in the store", () => {
  it("rewrites the titles that mention a renamed page", async () => {
    await useAppStore.getState().renamePage("px", "Project Y2");
    await vi.waitFor(() => expect(page("a").title).toBe("Notes on Project Y2 today"));
    await vi.waitFor(() => expect(titleMentionsOf(page("a").title, page("a").data)).toEqual([{ pageId: "px", start: 9, text: "Project Y2" }]));
    expect(page("b").title).toBe("Plain");
    expect(renamePageApi).toHaveBeenCalledWith("ws", "a", "Notes on Project Y2 today");
  });

  it("leaves a locked page's saved title alone", async () => {
    useAppStore.setState({ pages: [meta("px", "Project X"), meta("a", "Project X", mentioning(0, "Project X", { readOnly: true }))] as never });
    await useAppStore.getState().renamePage("px", "Project Y");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(renamePageApi).toHaveBeenCalledTimes(1);
  });

  it("keeps the title's mentions when another writer replaces the data", async () => {
    await useAppStore.getState().setPageData("a", JSON.stringify({ values: { p: 1 } }));
    const sent = JSON.parse(setPageDataApi.mock.calls[0][2] as string);
    expect(sent).toEqual({ values: { p: 1 }, titleMentions: [{ pageId: "px", start: 9, text: "Project X" }] });
  });
});
