import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { buildTrashTree, filterTrash, insideLabel } from "./trashTree";

function page(id: string, parentId = "", title = id, position = 0): PageMeta {
  return { id, parentId, title, icon: "", cover: "", position, updatedAt: "", kind: "page", data: "", createdAt: "", deletedAt: "2026-12-01T10:00:00Z" } as PageMeta;
}

const roots = [page("folder", "", "Projects"), page("solo", "", "Loose note")];
const contents = [page("b", "folder", "Beta", 2), page("a", "folder", "Alpha", 1), page("b1", "b", "Beta notes")];

describe("buildTrashTree", () => {
  it("nests contents under their trashed parents, in order, with counts", () => {
    const tree = buildTrashTree(roots, contents);
    expect(tree.children.get("folder")?.map((p) => p.id)).toEqual(["a", "b"]);
    expect(tree.children.get("b")?.map((p) => p.id)).toEqual(["b1"]);
    expect(tree.inside.get("folder")).toBe(3);
    expect(tree.inside.get("b")).toBe(1);
    expect(tree.inside.get("solo")).toBe(0);
  });

  it("ignores pages whose parent is not in the trash", () => {
    const tree = buildTrashTree(roots, [page("x", "elsewhere")]);
    expect(tree.children.get("elsewhere")).toBeUndefined();
  });
});

describe("filterTrash", () => {
  it("keeps matches with their parents and opens the way to them", () => {
    const tree = buildTrashTree(roots, contents);
    const result = filterTrash(roots, tree, "note");
    expect(result?.matches).toBe(2);
    expect([...(result?.shown ?? [])].sort()).toEqual(["b", "b1", "folder", "solo"]);
    expect([...(result?.open ?? [])].sort()).toEqual(["b", "folder"]);
    expect(filterTrash(roots, tree, "  ")).toBeNull();
  });
});

it("insideLabel", () => {
  expect(insideLabel(0)).toBe("");
  expect(insideLabel(1)).toBe("1 page inside");
  expect(insideLabel(4)).toBe("4 pages inside");
});
