import { createContext, useContext, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: "small" | "medium" | "large";
  labelledBy?: string;
  className?: string;
  bodyClassName?: string;
  style?: CSSProperties;
  /** No header: the content draws its own (title stays for screen readers). */
  bare?: boolean;
}

const focusableSelector = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** Open modals, bottom first. Only the top one answers keys and backdrop clicks. */
const openModals: symbol[] = [];
/** The modal each modal is rendered inside, if any. */
const parentOf = new Map<symbol, symbol | null>();
const ModalParent = createContext<symbol | null>(null);

const isTopModal = (me: symbol) => openModals[openModals.length - 1] === me;

function isInside(token: symbol, ancestor: symbol) {
  for (let at = parentOf.get(token); at; at = parentOf.get(at)) if (at === ancestor) return true;
  return false;
}

/** A modal opened in the same render as one nested inside it stays below that one. */
function pushModal(me: symbol) {
  const firstChild = openModals.findIndex((token) => isInside(token, me));
  if (firstChild < 0) openModals.push(me);
  else openModals.splice(firstChild, 0, me);
}

export function Modal({ open, title, subtitle, onClose, children, footer, width = "medium", labelledBy, className, bodyClassName, style, bare }: ModalProps) {
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const parent = useContext(ModalParent);
  const token = useRef<symbol | null>(null);
  token.current ??= Symbol("modal");

  useEffect(() => {
    if (!open) return;
    const me = token.current!;
    parentOf.set(me, parent);
    pushModal(me);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (event: KeyboardEvent) => {
      if (!isTopModal(me)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter(
        (element) => element.getClientRects().length > 0,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        panel.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!panel.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === panel.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const timer = setTimeout(() => {
      const input = panel.current?.querySelector<HTMLElement>(
        ".modal-body input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='range']), .modal-body textarea, .modal-body select",
      );
      const footerAction = panel.current?.querySelector<HTMLElement>(
        ".modal-footer .primary-button, .modal-footer .secondary-button",
      );
      const bodyAction = panel.current?.querySelector<HTMLElement>(
        ".modal-body button, .modal-body [tabindex]:not([tabindex='-1'])",
      );
      (input ?? footerAction ?? bodyAction ?? panel.current)?.focus();
    }, 30);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
      const index = openModals.indexOf(me);
      if (index >= 0) openModals.splice(index, 1);
      parentOf.delete(me);
      previous?.focus();
    };
  }, [open, parent]);

  if (!open) return null;
  const headingId = labelledBy ?? `modal-${title.replace(/\W+/g, "-").toLowerCase()}`;
  const subtitleId = subtitle ? `${headingId}-description` : undefined;

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && isTopModal(token.current!) && closeRef.current()}>
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={subtitleId}
        tabIndex={-1}
        className={`modal modal-${width} ${className ?? ""}`}
        style={style}
      >
        {bare ? (
          <h2 id={headingId} className="sr-only">
            {title}
          </h2>
        ) : null}
        <header className="modal-header" hidden={bare}>
          <div className="modal-header-copy">
            <h2 id={headingId}>{title}</h2>
            {subtitle ? <p id={subtitleId}>{subtitle}</p> : null}
          </div>
          <button type="button" className="icon-button" onClick={() => closeRef.current()} aria-label="Close dialog" title="Close">
            <X size={17} />
          </button>
        </header>
        <ModalParent.Provider value={token.current}>
          <div className={`modal-body ${bodyClassName ?? ""}`}>{children}</div>
          {footer ? <footer className="modal-footer">{footer}</footer> : null}
        </ModalParent.Provider>
      </section>
    </div>,
    document.body,
  );
}
