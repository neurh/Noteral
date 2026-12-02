import type { HighlighterGeneric, LanguageRegistration } from "@shikijs/core";

/** Language and theme names are plain strings here: the set is decided at run time by `CODE_GRAMMARS`. */
export type NoteralHighlighter = HighlighterGeneric<string, string>;

/**
 * Grammar loaders for every language key a code block can be labelled with
 * (`CODE_LANGUAGES`, minus plain text). Each is a dynamic import so Vite puts
 * the grammars in lazy chunks that load with the first code block, not with
 * the app. Every key is a shiki grammar name or alias (`bash` is shiki's
 * alias file for `shellscript`), so the grammar's own aliases (`js`, `py`,
 * `sh`, …) come with it.
 *
 * They must all be loaded up front: BlockNote asks a highlighter that lacks a
 * language to `loadLanguage("<name>")`, which a core highlighter rejects, and
 * BlockNote then gives that language up for the rest of the session.
 */
export const CODE_GRAMMARS: Record<string, () => Promise<{ default: LanguageRegistration[] }>> = {
  bash: () => import("@shikijs/langs/bash"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  css: () => import("@shikijs/langs/css"),
  diff: () => import("@shikijs/langs/diff"),
  dockerfile: () => import("@shikijs/langs/dockerfile"),
  go: () => import("@shikijs/langs/go"),
  graphql: () => import("@shikijs/langs/graphql"),
  html: () => import("@shikijs/langs/html"),
  java: () => import("@shikijs/langs/java"),
  javascript: () => import("@shikijs/langs/javascript"),
  json: () => import("@shikijs/langs/json"),
  jsx: () => import("@shikijs/langs/jsx"),
  kotlin: () => import("@shikijs/langs/kotlin"),
  lua: () => import("@shikijs/langs/lua"),
  markdown: () => import("@shikijs/langs/markdown"),
  php: () => import("@shikijs/langs/php"),
  powershell: () => import("@shikijs/langs/powershell"),
  python: () => import("@shikijs/langs/python"),
  ruby: () => import("@shikijs/langs/ruby"),
  rust: () => import("@shikijs/langs/rust"),
  scss: () => import("@shikijs/langs/scss"),
  sql: () => import("@shikijs/langs/sql"),
  swift: () => import("@shikijs/langs/swift"),
  toml: () => import("@shikijs/langs/toml"),
  tsx: () => import("@shikijs/langs/tsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  xml: () => import("@shikijs/langs/xml"),
  yaml: () => import("@shikijs/langs/yaml"),
};

/** The two themes; BlockNote renders both as `--shiki-light` / `--shiki-dark` because one name has "light" and one "dark". */
export const CODE_THEMES = { light: "github-light", dark: "github-dark" } as const;

let highlighter: Promise<NoteralHighlighter> | null = null;

/**
 * The editor's shared shiki highlighter, made once on first use. The core
 * build with the JavaScript regex engine keeps WebAssembly out of the bundle.
 */
export function createNoteralHighlighter(): Promise<NoteralHighlighter> {
  if (!highlighter) {
    highlighter = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
        import("@shikijs/core"),
        import("@shikijs/engine-javascript"),
      ]);
      const core = await createHighlighterCore({
        themes: [import("@shikijs/themes/github-light"), import("@shikijs/themes/github-dark")],
        langs: Object.values(CODE_GRAMMARS).map((load) => load()),
        // Forgiving: a grammar pattern the JS engine cannot translate is
        // skipped rather than failing the whole language.
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
      return core as unknown as NoteralHighlighter;
    })();
    // A failed load (offline chunk, bad grammar) should not stick for good.
    highlighter.catch(() => {
      highlighter = null;
    });
  }
  return highlighter;
}
