/**
 * A new chat's starters and the examples gallery behind "Browse examples". Starters send
 * right away; gallery picks (and starters with a [placeholder]) go into the composer so
 * they can be adjusted first.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ChevronRight,
  File,
  FolderTree,
  Globe,
  Image,
  Languages,
  LayoutGrid,
  LayoutPanelLeft,
  Link2,
  ListChecks,
  Mail,
  Palette,
  PenLine,
  Puzzle,
  ScrollText,
  Search,
  Sparkles,
  SquareTerminal,
  Table2,
  Tag,
  Timer,
  Type,
  Workflow,
  X,
} from "lucide-react";
import { useAppStore } from "../store";
import { useAssistant } from "./store";
import { useComposer } from "./Composer";
import { MODES } from "./tools";
import { EXAMPLES, EXAMPLE_CATEGORIES, available, modeFor, needsMode, placeholderRange, searchExamples, startersFor } from "./examples";
import type { Example, ExampleCategory, ExampleIcon } from "./examples";

const ICONS: Record<ExampleIcon, typeof Search> = {
  summary: ScrollText,
  search: Search,
  link: Link2,
  calendar: CalendarDays,
  check: ListChecks,
  pen: PenLine,
  sparkles: Sparkles,
  table: Table2,
  folder: FolderTree,
  globe: Globe,
  image: Image,
  palette: Palette,
  layout: LayoutPanelLeft,
  puzzle: Puzzle,
  terminal: SquareTerminal,
  file: File,
  chart: ChartColumn,
  book: BookOpen,
  flow: Workflow,
  timer: Timer,
  type: Type,
  languages: Languages,
  mail: Mail,
  tag: Tag,
};

const MODE_LABEL = Object.fromEntries(MODES.map((mode) => [mode.id, mode.label]));

/** Puts a prompt in the composer and selects its first [placeholder]. */
function fillComposer(prompt: string) {
  useComposer.getState().setDraft(prompt);
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLTextAreaElement>(".assistant-input textarea");
    if (!input) return;
    input.focus();
    const range = placeholderRange(prompt);
    if (range) input.setSelectionRange(range[0], range[1]);
    else input.setSelectionRange(prompt.length, prompt.length);
  });
}

function useStarterContext() {
  const mode = useAssistant((state) => state.settings.mode);
  const webAccess = useAssistant((state) => state.settings.webAccess);
  const hasPage = useAppStore((state) => Boolean(state.activePageId));
  return { mode, webAccess, hasPage };
}

/** Chooses an example: raises the mode if it needs more, then sends or fills the composer. */
function useChoose() {
  const setMode = useAssistant((state) => state.setMode);
  const send = useAssistant((state) => state.send);
  const mode = useAssistant((state) => state.settings.mode);
  return (example: Example, how: "send" | "fill") => {
    const next = modeFor(example, mode);
    if (next !== mode) setMode(next);
    if (how === "send" && !placeholderRange(example.prompt)) void send(example.prompt);
    else fillComposer(example.prompt);
  };
}

export function ChatStarters() {
  const ctx = useStarterContext();
  const choose = useChoose();
  const [gallery, setGallery] = useState(false);
  const info = MODES.find((item) => item.id === ctx.mode)!;
  const starters = useMemo(() => startersFor(ctx), [ctx.mode, ctx.hasPage, ctx.webAccess]);

  if (gallery) return <ExamplesGallery onClose={() => setGallery(false)} onChoose={(example) => {
    setGallery(false);
    choose(example, "fill");
  }} />;

  return (
    <div className="assistant-empty">
      <h4>{info.label} mode</h4>
      <p>{info.summary}</p>
      <div className="assistant-suggestions">
        {starters.map((example) => {
          const Icon = ICONS[example.icon];
          return (
            <button key={example.id} type="button" className="assistant-suggestion" onClick={() => choose(example, "send")} title={example.prompt}>
              <span className="assistant-suggestion-icon" aria-hidden>
                <Icon size={14} />
              </span>
              <span className="assistant-suggestion-copy">
                <span className="assistant-suggestion-title">{example.title}</span>
                <span className="assistant-suggestion-prompt">{example.prompt}</span>
              </span>
            </button>
          );
        })}
        <button type="button" className="assistant-suggestion is-more" onClick={() => setGallery(true)}>
          <span className="assistant-suggestion-icon" aria-hidden>
            <LayoutGrid size={14} />
          </span>
          <span className="assistant-suggestion-copy">
            <span className="assistant-suggestion-title">Browse examples</span>
            <span className="assistant-suggestion-prompt">{EXAMPLES.length} ideas for notes, planning, research, databases, themes and plugins</span>
          </span>
          <ChevronRight size={14} className="assistant-suggestion-chevron" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function ExamplesGallery({ onClose, onChoose }: { onClose: () => void; onChoose: (example: Example) => void }) {
  const ctx = useStarterContext();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ExampleCategory | "all">("all");
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    search.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const results = useMemo(() => searchExamples(query, category), [query, category]);
  const groups = useMemo(
    () => EXAMPLE_CATEGORIES.map((cat) => ({ ...cat, items: results.filter((example) => example.category === cat.id) })).filter((group) => group.items.length),
    [results],
  );

  return (
    <div className="assistant-gallery" role="region" aria-label="Examples">
      <div className="assistant-gallery-head">
        <button type="button" className="icon-button" onClick={onClose} aria-label="Back" title="Back">
          <ArrowLeft size={15} />
        </button>
        <div className="assistant-gallery-title">
          <h4>Examples</h4>
          <span>Pick one to put it in the message box — edit it, then send.</span>
        </div>
      </div>
      <label className="assistant-gallery-search">
        <Search size={13} aria-hidden />
        <input
          ref={search}
          type="search"
          value={query}
          onChange={(event) => {
            // A new search looks through every category; a chip can narrow it again.
            if (!query.trim() && event.target.value.trim()) setCategory("all");
            setQuery(event.target.value);
          }}
          placeholder="Search examples"
          aria-label="Search examples"
        />
        {query ? (
          <button type="button" className="icon-button" onClick={() => setQuery("")} aria-label="Clear search">
            <X size={12} />
          </button>
        ) : null}
      </label>
      <div className="assistant-gallery-cats" role="tablist" aria-label="Categories">
        {[{ id: "all" as const, label: "All" }, ...EXAMPLE_CATEGORIES].map((cat) => (
          <button key={cat.id} type="button" role="tab" aria-selected={category === cat.id} className={`assistant-gallery-cat${category === cat.id ? " is-active" : ""}`} onClick={() => setCategory(cat.id)}>
            {cat.label}
          </button>
        ))}
      </div>
      {groups.length ? (
        groups.map((group) => (
          <section key={group.id} className="assistant-gallery-group">
            <h5>
              {group.label}
              <span>{group.blurb}</span>
            </h5>
            <div className="assistant-gallery-grid">
              {group.items.map((example) => (
                <ExampleCard key={example.id} example={example} ctx={ctx} onChoose={onChoose} />
              ))}
            </div>
          </section>
        ))
      ) : (
        <p className="assistant-gallery-empty">No examples match “{query}”. Try a broader word, or just ask in your own words.</p>
      )}
    </div>
  );
}

function ExampleCard({ example, ctx, onChoose }: { example: Example; ctx: ReturnType<typeof useStarterContext>; onChoose: (example: Example) => void }) {
  const Icon = ICONS[example.icon];
  const usable = available(example, ctx);
  const why = !usable ? (example.page && !ctx.hasPage ? "Open a page first" : "Needs web access (Assistant settings)") : "";
  const raise = usable && needsMode(example, ctx.mode);
  return (
    <button type="button" className="assistant-example" onClick={() => onChoose(example)} disabled={!usable} title={why || undefined}>
      <span className="assistant-example-head">
        <span className="assistant-suggestion-icon" aria-hidden>
          <Icon size={13} />
        </span>
        <span className="assistant-example-title">{example.title}</span>
      </span>
      <span className="assistant-example-prompt">{example.prompt}</span>
      {why ? <span className="assistant-example-note">{why}</span> : raise ? <span className="assistant-example-note is-mode">Switches to {MODE_LABEL[example.mode]}</span> : null}
    </button>
  );
}
