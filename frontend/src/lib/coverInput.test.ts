import { describe, expect, it } from "vitest";
import { coverStyle, normalizeCoverInput } from "./covers";

describe("normalizeCoverInput", () => {
  it("keeps stored values and clears on empty", () => {
    expect(normalizeCoverInput("color:#4b7187")).toBe("color:#4b7187");
    expect(normalizeCoverInput("image:coastline")).toBe("image:coastline");
    expect(normalizeCoverInput("  ")).toBe("");
  });

  it("maps built-in names and ids", () => {
    expect(normalizeCoverInput("Ocean wave")).toBe("image:ocean-wave");
    expect(normalizeCoverInput("first-light")).toBe("gradient:first-light");
    expect(normalizeCoverInput("gradient-midnight")).toBe("gradient:midnight");
  });

  it("accepts colors, gradients and links the way people write them", () => {
    expect(normalizeCoverInput("#ABC")).toBe("color:#aabbcc");
    expect(normalizeCoverInput("#4B7187")).toBe("color:#4b7187");
    expect(normalizeCoverInput("https://example.com/a.jpg")).toBe("link:https://example.com/a.jpg");
    expect(normalizeCoverInput('url("https://example.com/a.jpg")')).toBe("link:https://example.com/a.jpg");
    const gradient = "linear-gradient(135deg, #f6d5b8, #bf6b62)";
    expect(normalizeCoverInput(gradient)).toBe(`css:${gradient}`);
    expect(coverStyle(`css:${gradient}`)).toEqual({ backgroundImage: gradient, backgroundSize: "cover" });
    expect(coverStyle("css:rgb(10, 20, 30)")).toEqual({ backgroundColor: "rgb(10, 20, 30)" });
  });

  it("rejects what it can't show safely", () => {
    expect(normalizeCoverInput("linear-gradient(red, blue); background: url(x)")).toBeUndefined();
    expect(normalizeCoverInput("javascript:alert(1)")).toBeUndefined();
    expect(normalizeCoverInput("not a cover at all")).toBeUndefined();
    expect(coverStyle("css:url(https://x)")).toBeUndefined();
  });
});
