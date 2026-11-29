import { describe, expect, it } from "vitest";
import { codeLanguageId } from "./codeLanguages";

describe("code block languages", () => {
  it("maps stored labels onto the picker's keys", () => {
    expect(codeLanguageId("javascript")).toBe("javascript");
    expect(codeLanguageId("js")).toBe("javascript");
    expect(codeLanguageId(" TS ")).toBe("typescript");
    expect(codeLanguageId("py")).toBe("python");
  });

  it("falls back to plain text for unknown or missing labels", () => {
    expect(codeLanguageId("elixir")).toBe("text");
    expect(codeLanguageId("")).toBe("text");
    expect(codeLanguageId(undefined)).toBe("text");
    expect(codeLanguageId("constructor")).toBe("text");
  });
});
