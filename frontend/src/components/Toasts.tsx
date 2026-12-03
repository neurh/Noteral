import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { editorBridge } from "../lib/editorBridge";
import { useAppStore, type Toast } from "../store";
import { modKeyLabel } from "../lib/toastUndo";

/**
 * Notifications. Both live regions are always in the page, empty or not, so
 * screen readers have registered them before the first message arrives:
 * errors go to an assertive alert region, everything else to a polite status
 * region. A toast stays while the pointer is over it or focus is inside it.
 */
export function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  const errors = toasts.filter((toast) => toast.kind === "error");
  const others = toasts.filter((toast) => toast.kind !== "error");
  return (
    <div className="toast-stack">
      <div className="toast-region" role="status" aria-live="polite">
        {others.map((toast) => <ToastItem key={toast.id} toast={toast} />)}
      </div>
      <div className="toast-region" role="alert" aria-live="assertive">
        {errors.map((toast) => <ToastItem key={toast.id} toast={toast} />)}
      </div>
    </div>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useAppStore((state) => state.dismissToast);
  const pause = useAppStore((state) => state.pauseToast);
  const resume = useAppStore((state) => state.resumeToast);
  const mod = useAppStore((state) => modKeyLabel(state.bootstrap?.platform));

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(toast.id);
    returnFocus();
  }

  return (
    <div
      className={`toast toast-${toast.kind}`}
      onPointerEnter={() => pause(toast.id)}
      onPointerLeave={() => resume(toast.id)}
      onFocus={() => pause(toast.id)}
      onBlur={() => resume(toast.id)}
      onKeyDown={onKeyDown}
    >
      <span className="toast-icon" aria-hidden="true">
        {toast.kind === "error" ? <AlertCircle size={16} /> : toast.kind === "success" ? <CheckCircle2 size={16} /> : <Info size={16} />}
      </span>
      <span>{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          className="toast-action"
          aria-keyshortcuts={toast.action.undo ? (mod === "⌘" ? "Meta+Z" : "Control+Z") : undefined}
          title={toast.action.undo ? `${toast.action.label} (${mod === "⌘" ? "⌘Z" : "Ctrl+Z"})` : undefined}
          onClick={() => {
            dismiss(toast.id);
            toast.action?.run();
          }}
        >
          {toast.action.label}
          {toast.action.undo ? (
            <kbd className="toast-kbd" aria-hidden="true">
              {mod === "⌘" ? "⌘Z" : "Ctrl Z"}
            </kbd>
          ) : null}
        </button>
      ) : null}
      <button
        type="button"
        className="icon-button tiny"
        aria-label="Dismiss notification"
        title="Dismiss notification (Esc)"
        onClick={() => {
          dismiss(toast.id);
          returnFocus();
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}

/** After a toast closes from the keyboard, put focus back in the open page, or on the body. */
function returnFocus() {
  const pageId = useAppStore.getState().activePageId;
  const editor = pageId ? editorBridge.get(pageId) : undefined;
  if (editor) {
    editor.focus();
    return;
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
