import { describe, expect, it } from "vitest";
import { CODE_GRAMMARS, CODE_THEMES, createNoteralHighlighter } from "./codeHighlighter";
import { CODE_LANGUAGES, codeLanguageId } from "./codeLanguages";

describe("createNoteralHighlighter", () => {
  it("has a grammar for every language a block can be labelled with", () => {
    const keys = Object.keys(CODE_LANGUAGES).filter((key) => key !== "text").sort();
    expect(Object.keys(CODE_GRAMMARS).sort()).toEqual(keys);
  });

  it("preloads every language, with shiki's aliases", async () => {
    const highlighter = await createNoteralHighlighter();
    const loaded = highlighter.getLoadedLanguages();
    for (const key of Object.keys(CODE_LANGUAGES)) {
      if (key !== "text") expect(loaded, key).toContain(key);
    }
    expect(loaded).toContain("bash");
    expect(loaded).toContain("js");
    expect(loaded).toContain("py");
    expect(highlighter.getLoadedThemes()).toEqual(expect.arrayContaining([CODE_THEMES.light, CODE_THEMES.dark]));
  }, 30_000);

  it("is made once", async () => {
    expect(createNoteralHighlighter()).toBe(createNoteralHighlighter());
  });

  it("colours code in both themes", async () => {
    const highlighter = await createNoteralHighlighter();
    for (const lang of ["typescript", "go", "python", "bash"]) {
      const { tokens } = highlighter.codeToTokens(lang === "go" ? "func main() { x := 1 }" : "const a = 1", { lang, themes: CODE_THEMES, defaultColor: false });
      // BlockNote asks for the same output: both themes as variables, no fixed colour.
      const light = new Set(tokens.flat().map((token) => token.htmlStyle?.["--shiki-light"]));
      const dark = new Set(tokens.flat().map((token) => token.htmlStyle?.["--shiki-dark"]));
      expect(light.size, lang).toBeGreaterThan(1);
      expect(dark.size, lang).toBeGreaterThan(1);
    }
  });

  it("maps the list's own aliases to a grammar BlockNote has loaded", async () => {
    const loaded = (await createNoteralHighlighter()).getLoadedLanguages();
    for (const label of ["golang", "docker", "ps1", "kt", "yml", "c++"]) expect(loaded, label).toContain(codeLanguageId(label));
  });
});
