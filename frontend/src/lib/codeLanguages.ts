import { createCodeBlockSpec } from "@blocknote/core";

/**
 * The languages a code block can be labelled with. The editor highlights each
 * of them (`codeHighlighter.ts` loads one grammar per key), and the language
 * travels with the block into Markdown (```ts) and back; pasted fences keep
 * theirs through the aliases.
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

type Notify = (message: string, kind?: "info" | "success" | "error") => void;

const COPY_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

/** The Copy button drawn in a code block's header strip, beside the language picker. */
export function codeCopyButton(source: () => string, notify?: Notify): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "code-copy";
  button.contentEditable = "false";
  button.title = "Copy code";
  button.setAttribute("aria-label", "Copy code");
  button.innerHTML = COPY_ICON;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keep the editor's selection where it was.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const write = navigator.clipboard?.writeText(source());
    if (!write) {
      notify?.("Couldn't copy the code.", "error");
      return;
    }
    write.then(
      () => {
        notify?.("Code copied", "success");
        button.innerHTML = CHECK_ICON;
        button.dataset.copied = "true";
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.innerHTML = COPY_ICON;
          delete button.dataset.copied;
        }, 1400);
      },
      () => notify?.("Couldn't copy the code.", "error"),
    );
  });
  return button;
}

/**
 * The code block with the language picker, a Copy button and syntax
 * highlighting. BlockNote throws while drawing a block whose language is not a
 * key of the list, and that takes the whole editor down, so pages saved with
 * `js`, `py` or a language the list lacks are drawn with the matching key (or
 * plain text). The stored label is left as it was until the reader picks
 * another one. Highlighting goes through the same mapping, so `golang` or
 * `docker` colour like `go` and `dockerfile`; it is decorations only, so
 * Markdown and HTML exports are unchanged.
 */
export function codeBlockSpec(options: { notify?: Notify } = {}) {
  const spec = createCodeBlockSpec({ defaultLanguage: "text", supportedLanguages: CODE_LANGUAGES });
  const meta = spec.implementation.meta;
  if (meta) spec.implementation.meta = { ...meta, highlight: (block: { props: Record<string, unknown> }) => codeLanguageId(block.props.language) };
  const render = spec.implementation.render;
  if (!render) return spec;
  spec.implementation.render = function (block, editor) {
    const language = codeLanguageId(block.props.language);
    const shown = language === block.props.language ? block : { ...block, props: { ...block.props, language } };
    const view = render.call(this, shown, editor);
    const contentDOM = view.contentDOM;
    if (contentDOM) {
      // Code is not prose: no spelling squiggles.
      contentDOM.spellcheck = false;
      // Shown on locked pages too: copying does not edit.
      view.dom.appendChild(codeCopyButton(() => contentDOM.textContent ?? "", options.notify));
    }
    return view;
  };
  return spec;
}
