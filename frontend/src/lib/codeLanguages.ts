import { createCodeBlockSpec } from "@blocknote/core";

/**
 * The languages a code block can be labelled with. Labels only: Noteral ships
 * no highlighter, but the language travels with the block into Markdown
 * (```ts) and back, and pasted fences keep theirs through the aliases.
 */
export const CODE_LANGUAGES: Record<string, { name: string; aliases?: string[] }> = {
  text: { name: "Plain text", aliases: ["txt", "plaintext", "plain", "none"] },
  bash: { name: "Bash", aliases: ["sh", "shell", "zsh", "console"] },
  c: { name: "C", aliases: ["h"] },
  cpp: { name: "C++", aliases: ["c++", "cc", "hpp"] },
  csharp: { name: "C#", aliases: ["cs", "c#"] },
  css: { name: "CSS" },
  diff: { name: "Diff", aliases: ["patch"] },
  dockerfile: { name: "Dockerfile", aliases: ["docker"] },
  go: { name: "Go", aliases: ["golang"] },
  graphql: { name: "GraphQL", aliases: ["gql"] },
  html: { name: "HTML", aliases: ["htm", "xhtml"] },
  java: { name: "Java" },
  javascript: { name: "JavaScript", aliases: ["js", "mjs", "cjs"] },
  json: { name: "JSON", aliases: ["jsonc", "json5"] },
  jsx: { name: "JSX" },
  kotlin: { name: "Kotlin", aliases: ["kt", "kts"] },
  lua: { name: "Lua" },
  markdown: { name: "Markdown", aliases: ["md", "mdx"] },
  php: { name: "PHP" },
  powershell: { name: "PowerShell", aliases: ["ps1", "pwsh"] },
  python: { name: "Python", aliases: ["py"] },
  ruby: { name: "Ruby", aliases: ["rb"] },
  rust: { name: "Rust", aliases: ["rs"] },
  scss: { name: "SCSS", aliases: ["sass"] },
  sql: { name: "SQL", aliases: ["postgres", "mysql", "sqlite"] },
  swift: { name: "Swift" },
  toml: { name: "TOML" },
  tsx: { name: "TSX" },
  typescript: { name: "TypeScript", aliases: ["ts", "mts", "cts"] },
  xml: { name: "XML", aliases: ["svg", "plist"] },
  yaml: { name: "YAML", aliases: ["yml"] },
};

/**
 * The list key a stored language label maps to: the key itself, one of its
 * aliases, or plain text for anything the list does not know.
 */
export function codeLanguageId(language: unknown): string {
  const name = typeof language === "string" ? language.trim().toLowerCase() : "";
  if (!name) return "text";
  if (Object.prototype.hasOwnProperty.call(CODE_LANGUAGES, name)) return name;
  for (const [id, { aliases }] of Object.entries(CODE_LANGUAGES)) if (aliases?.includes(name)) return id;
  return "text";
}

/**
 * The code block with the language picker. BlockNote throws while drawing a
 * block whose language is not a key of the list, and that takes the whole
 * editor down, so pages saved with `js`, `py` or a language the list lacks are
 * drawn with the matching key (or plain text). The stored label is left as it
 * was until the reader picks another one.
 */
export function codeBlockSpec() {
  const spec = createCodeBlockSpec({ defaultLanguage: "text", supportedLanguages: CODE_LANGUAGES });
  const render = spec.implementation.render;
  if (!render) return spec;
  spec.implementation.render = function (block, editor) {
    const language = codeLanguageId(block.props.language);
    const shown = language === block.props.language ? block : { ...block, props: { ...block.props, language } };
    return render.call(this, shown, editor);
  };
  return spec;
}
