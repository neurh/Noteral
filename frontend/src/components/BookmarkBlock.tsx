import { createReactBlockSpec } from "@blocknote/react";
import type { BlockNoteEditor } from "@blocknote/core";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bookmark, Copy, Globe, Link2, Loader2, Pencil, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { openPageLink } from "../browser/open";
import { useAppStore } from "../store";

/** Accepts "example.com/x" as well as full links; returns "" for anything that is not a web link. */
export function normalizeBookmarkUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return "";
    return url.toString();
  } catch {
    return "";
  }
}

export function bookmarkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type BookmarkProps = { url: string; title: string; description: string };
type AnyEditor = BlockNoteEditor<any, any, any>;

function update(editor: AnyEditor, id: string, props: Partial<BookmarkProps>) {
  const current = editor.getBlock(id);
  if (current) editor.updateBlock(current, { props } as never);
}

/** Reads the page's title and description; keeps the host name when the page can't be fetched. */
async function fetchMeta(editor: AnyEditor, id: string, url: string) {
  try {
    const page = await api.webFetch(url, 600);
    const current = editor.getBlock(id);
    if (!current || (current.props as BookmarkProps).url !== url) return;
    update(editor, id, {
      title: (page.title || "").trim().slice(0, 300) || bookmarkHost(url),
      description: (page.description || "").trim().slice(0, 400),
    });
  } catch {
    /* Offline or blocked: the card keeps the host name. */
  }
}

function BookmarkEmpty({ editor, id }: { editor: AnyEditor; id: string }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A bookmark inserted while writing is ready for the paste; one that
    // merely loads with the page leaves the focus where it was.
    const root = editor.domElement;
    if (root && root.contains(document.activeElement)) input.current?.focus();
  }, [editor, id]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const url = normalizeBookmarkUrl(value);
    if (!url) {
      setError("Enter a web link, like example.com/article.");
      return;
    }
    update(editor, id, { url, title: bookmarkHost(url), description: "" });
    void fetchMeta(editor, id, url);
  }

  return (
    <form className="bookmark-empty" onSubmit={submit}>
      <span className="bookmark-empty-icon" aria-hidden="true">
        <Bookmark size={16} />
      </span>
      <input
        ref={input}
        className="bookmark-input"
        value={value}
        placeholder="Paste a link to bookmark…"
        aria-label="Bookmark link"
        onChange={(event) => {
          setValue(event.target.value);
          setError("");
        }}
        onKeyDown={(event) => {
          // Keep editor shortcuts (Backspace, Enter, arrows) inside the field.
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            editor.setTextCursorPosition(id, "end");
            editor.focus();
          }
        }}
        onPaste={(event) => event.stopPropagation()}
      />
      <button type="submit" className="bookmark-submit" disabled={!value.trim()}>
        Add
      </button>
      {error ? <p className="bookmark-error">{error}</p> : null}
    </form>
  );
}

function BookmarkCard({ editor, id, props }: { editor: AnyEditor; id: string; props: BookmarkProps }) {
  const notify = useAppStore((state) => state.notify);
  const [loading, setLoading] = useState(false);
  const host = bookmarkHost(props.url);
  const title = props.title || host;

  async function refresh() {
    setLoading(true);
    await fetchMeta(editor, id, props.url);
    setLoading(false);
  }

  return (
    <div className="bookmark-card">
      <a
        className="bookmark-main"
        href={props.url}
        title={props.url}
        draggable={false}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.preventDefault();
          openPageLink(props.url, { external: event.metaKey || event.ctrlKey });
        }}
      >
        <span className="bookmark-title">{title}</span>
        {props.description ? <span className="bookmark-description">{props.description}</span> : null}
        <span className="bookmark-url">
          <Globe size={12} aria-hidden="true" />
          <span>{host}</span>
        </span>
      </a>
      <span className="bookmark-mark" aria-hidden="true">
        {host.slice(0, 1).toUpperCase() || <Link2 size={18} />}
      </span>
      {editor.isEditable ? (
        <div className="bookmark-actions">
          <button type="button" title="Refresh title and description" aria-label="Refresh title and description" onMouseDown={(event) => event.preventDefault()} onClick={() => void refresh()}>
            {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
          </button>
          <button
            type="button"
            title="Copy link"
            aria-label="Copy link"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              void navigator.clipboard?.writeText(props.url).then(() => notify("Link copied."), () => notify("Couldn't copy the link.", "error"));
            }}
          >
            <Copy size={13} />
          </button>
          <button type="button" title="Change link" aria-label="Change link" onMouseDown={(event) => event.preventDefault()} onClick={() => update(editor, id, { url: "", title: "", description: "" })}>
            <Pencil size={13} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** A web link shown as a card with its title, description and site. */
export const bookmarkBlockSpec = createReactBlockSpec(
  {
    type: "bookmark",
    propSchema: { url: { default: "" }, title: { default: "" }, description: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const props = block.props as BookmarkProps;
      const anyEditor = editor as AnyEditor;
      return (
        <div className="bookmark-block" contentEditable={false}>
          {props.url ? (
            <BookmarkCard editor={anyEditor} id={block.id} props={props} />
          ) : anyEditor.isEditable ? (
            <BookmarkEmpty editor={anyEditor} id={block.id} />
          ) : null}
        </div>
      );
    },
    toExternalHTML: ({ block }) => {
      const props = block.props as BookmarkProps;
      if (!props.url) return <p />;
      return (
        <p>
          <a href={props.url}>{props.title || bookmarkHost(props.url)}</a>
        </p>
      );
    },
  },
);
