import { describe, expect, it } from "vitest";
import { convertValue } from "./handlers";
import type { Property } from "../lib/database";

const images = { id: "p1", name: "Photos", type: "images" } as Property;
const files = { id: "p2", name: "Docs", type: "files" } as Property;

describe("convertValue for upload properties", () => {
  it("keeps a files list structured instead of stringifying it", () => {
    const value = [{ url: "/__assets/w/0123456789abcdef-a.pdf", name: "a.pdf", size: 10 }, "/__assets/w/b.txt"];
    expect(convertValue(files, value).value).toEqual([
      { url: "/__assets/w/0123456789abcdef-a.pdf", name: "a.pdf", size: 10 },
      { url: "/__assets/w/b.txt", name: "b.txt" },
    ]);
  });
  it("keeps only images in an images property and clears when none are left", () => {
    expect(convertValue(images, ["/__assets/w/x.png", "/__assets/w/y.pdf"]).value).toEqual([{ url: "/__assets/w/x.png", name: "x.png" }]);
    expect(convertValue(images, ["/__assets/w/y.pdf"]).value).toBeUndefined();
  });
});
