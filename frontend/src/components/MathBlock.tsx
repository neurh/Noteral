import { createReactBlockSpec } from "@blocknote/react";
import type { BlockNoteEditor } from "@blocknote/core";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Sigma } from "lucide-react";
import katex from "katex";
import "katex/dist/katex.min.css";
import "../styles/math.css";

type AnyEditor = BlockNoteEditor<any, any, any>;

/** TeX → KaTeX HTML. Bad TeX shows as red source instead of throwing. */
export function renderTex(latex: string, output: "htmlAndMathml" | "mathml" = "htmlAndMathml"): string {
  return katex.renderToString(latex, { displayMode: true, throwOnError: false, output, errorColor: "var(--danger)", strict: "ignore", trust: false });
}

// Blocks to open for editing as soon as they render (a fresh one from the slash menu).
const pendingEdit = new Set<string>();
const EDIT_EVENT = "noteral:math-edit";

/** Opens the equation editor of block `id`, now or when it first renders. */
export function editMathBlock(id: string) {
  pendingEdit.add(id);
  window.dispatchEvent(new CustomEvent(EDIT_EVENT, { detail: id }));
}

function MathView({ editor, id, latex }: { editor: AnyEditor; id: string; latex: string }) {
  const editable = editor.isEditable;
  const [editing, setEditing] = useState(() => editable && pendingEdit.delete(id));
  const [draft, setDraft] = useState(latex);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onEdit = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id || !editor.isEditable) return;
      pendingEdit.delete(id);
      setDraft(latex);
      setEditing(true);
    };
    window.addEventListener(EDIT_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_EVENT, onEdit);
  }, [editor, id, latex]);

  useEffect(() => {
    if (!editing) return;
    const field = area.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [editing]);

  // A locked page closes the editor without saving anything.
  useEffect(() => {
    if (!editable) setEditing(false);
  }, [editable]);

  const shown = editing ? draft : latex;
  const html = useMemo(() => (shown.trim() ? renderTex(shown) : ""), [shown]);

  const commit = (backToText: boolean) => {
    setEditing(false);
    const current = editor.getBlock(id);
    const next = draft.trim();
    if (current && editor.isEditable && next !== String((current.props as { latex?: string }).latex ?? "")) {
      editor.updateBlock(current, { props: { latex: next } } as never);
    }
    if (backToText && editor.getBlock(id)) {
      try {
        editor.setTextCursorPosition(id, "end");
      } catch {
        /* the cursor stays where the browser put it */
      }
      editor.focus();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Keep the editor's own keys (Enter, Backspace, arrows, Tab) inside the field.
    event.stopPropagation();
    if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
      event.preventDefault();
      commit(true);
    }
  };

  const startEditing = () => {
    if (!editor.isEditable) return;
    setDraft(latex);
    setEditing(true);
  };

  const preview = html ? (
    <div className="math-render" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <div className="math-empty">
      <Sigma size={16} aria-hidden="true" />
      <span>{editable ? "Add a TeX equation" : "Empty equation"}</span>
    </div>
  );

  if (!editing) {
    return (
      <div
        className={`math-block${editable ? " is-editable" : ""}`}
        contentEditable={false}
        role={editable ? "button" : undefined}
        tabIndex={editable ? 0 : undefined}
        aria-label={editable ? (latex.trim() ? "Edit equation" : "Add a TeX equation") : undefined}
        title={editable ? "Click to edit" : undefined}
        // The editor must not select the block; a click opens the TeX instead.
        onMouseDown={(event) => {
          if (editable) event.preventDefault();
        }}
        onClick={startEditing}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          event.stopPropagation();
          startEditing();
        }}
      >
        {preview}
      </div>
    );
  }

  return (
    <div className="math-block is-editing" contentEditable={false}>
      <textarea
        ref={area}
        className="math-source"
        value={draft}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        rows={Math.min(Math.max(draft.split("\n").length, 2), 12)}
        placeholder={"\\int_0^1 x^2\\,dx"}
        aria-label="TeX source"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={(event) => event.stopPropagation()}
        onCut={(event) => event.stopPropagation()}
        onCopy={(event) => event.stopPropagation()}
        onBlur={() => commit(false)}
      />
      <div className="math-preview" aria-live="polite">
        {preview}
      </div>
      <div className="math-hint">
        <kbd>Ctrl/⌘</kbd> <kbd>Enter</kbd> or <kbd>Esc</kbd> to finish
      </div>
    </div>
  );
}

/** A display equation written in TeX and typeset with KaTeX. Click it to edit the source. */
export const mathBlockSpec = createReactBlockSpec(
  { type: "math", propSchema: { latex: { default: "" } }, content: "none" },
  {
    render: ({ block, editor }) => <MathView editor={editor as AnyEditor} id={block.id} latex={String((block.props as { latex?: string }).latex ?? "")} />,
    // MathML needs no stylesheet, so copies and HTML exports stay readable.
    toExternalHTML: ({ block }) => {
      const latex = String((block.props as { latex?: string }).latex ?? "").trim();
      if (!latex) return <p />;
      return <div data-latex={latex} dangerouslySetInnerHTML={{ __html: renderTex(latex, "mathml") }} />;
    },
  },
);
