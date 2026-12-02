import { beforeEach, describe, expect, it, vi } from "vitest";

const openPage = vi.fn();
vi.mock("./api", () => ({ api: { openPage: (...args: unknown[]) => openPage(...args) } }));

import { previewBlocks, readPageDoc } from "./pagePreview";

function para(text: string, children: unknown[] = []) {
  return { id: Math.random().toString(36).slice(2), type: "paragraph", props: {}, content: text ? [{ type: "text", text, styles: {} }] : [], children };
}

describe("previewBlocks", () => {
  it("skips leading empty paragraphs and caps the block count", () => {
    const doc = JSON.stringify([para(""), para(""), ...Array.from({ length: 20 }, (_, i) => para(`Line ${i}`))]);
    const blocks = previewBlocks(doc, 10);
    expect(blocks).toHaveLength(10);
    expect((blocks[0].content as Array<{ text: string }>)[0].text).toBe("Line 0");
  });

  it("cuts by whole blocks at the character limit", () => {
    const doc = JSON.stringify([para("a".repeat(500)), para("b".repeat(500)), para("c".repeat(500)), para("d")]);
    const blocks = previewBlocks(doc, 10, 1200);
    expect(blocks).toHaveLength(2);
    expect((blocks[1].content as Array<{ text: string }>)[0].text).toBe("b".repeat(500));
  });

  it("counts children's text and always keeps the first block", () => {
    const long = para("x".repeat(2000));
    const doc = JSON.stringify([long, para("next")]);
    expect(previewBlocks(doc, 10, 1200)).toHaveLength(1);
    const nested = JSON.stringify([para("top", [para("y".repeat(1300))]), para("after")]);
    expect(previewBlocks(nested, 10, 1200)).toHaveLength(1);
  });

  it("returns nothing for empty or broken documents", () => {
    expect(previewBlocks("")).toEqual([]);
    expect(previewBlocks("not json")).toEqual([]);
    expect(previewBlocks(JSON.stringify([para(""), para("")]))).toEqual([]);
  });
});

describe("readPageDoc", () => {
  beforeEach(() => openPage.mockReset());

  it("shares one read per saved version and drops older versions", async () => {
    openPage.mockImplementation(async (_ws: string, id: string) => ({ docJson: `doc:${id}:${openPage.mock.calls.length}` }));
    const first = readPageDoc("ws", "p1", "t1");
    expect(readPageDoc("ws", "p1", "t1")).toBe(first);
    expect(openPage).toHaveBeenCalledTimes(1);
    expect(await first).toBe("doc:p1:1");

    const second = readPageDoc("ws", "p1", "t2");
    expect(second).not.toBe(first);
    expect(openPage).toHaveBeenCalledTimes(2);
    // t1 was dropped when t2 was read, so asking for it reads again.
    expect(readPageDoc("ws", "p1", "t1")).not.toBe(first);
    expect(openPage).toHaveBeenCalledTimes(3);
  });

  it("forgets a failed read so the next hover tries again", async () => {
    openPage.mockRejectedValueOnce(new Error("offline"));
    const failed = readPageDoc("ws", "p2", "t1");
    await expect(failed).rejects.toThrow("offline");
    await Promise.resolve();
    openPage.mockResolvedValueOnce({ docJson: "[]" });
    expect(await readPageDoc("ws", "p2", "t1")).toBe("[]");
    expect(openPage).toHaveBeenCalledTimes(2);
  });
});
