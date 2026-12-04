import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Copy, CornerDownRight, X } from "lucide-react";
import type { PageMeta } from "../../lib/api";
import type { Entry } from "../../lib/collections";
import { pathOf } from "./CollectionItems";

// A full-window look at one image from the Images collection, stepping
// through the others with the arrow keys.

export function ImageLightbox({
  entries,
  index,
  pages,
  onIndex,
  onClose,
  onOpenPage,
  onCopy,
}: {
  entries: readonly Entry[];
  index: number;
  pages: ReadonlyMap<string, PageMeta>;
  onIndex: (index: number) => void;
  onClose: () => void;
  onOpenPage: (entry: Entry) => void;
  onCopy: (text: string, what: string) => void;
}) {
  const entry = entries[index];
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = entries.length;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowRight" && count > 1) {
        event.preventDefault();
        onIndex((index + 1) % count);
      } else if (event.key === "ArrowLeft" && count > 1) {
        event.preventDefault();
        onIndex((index - 1 + count) % count);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, count, onIndex, onClose]);

  // Warm the neighbours so stepping feels instant.
  useEffect(() => {
    for (const step of [1, -1]) {
      const url = entries[(index + step + count) % count]?.item?.url;
      if (url) new Image().src = url;
    }
  }, [index, count, entries]);

  if (!entry?.item) return null;
  const item = entry.item;
  const page = pages.get(entry.pageId);
  const name = item.text || item.title || entry.title;

  return createPortal(
    <div className="col-lightbox" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <div className="col-lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <div className="col-lightbox-meta">
          <span className="col-lightbox-name">{name}</span>
          <span className="col-lightbox-where">{pathOf(pages, entry.pageId, true) || page?.title || "Untitled"}</span>
        </div>
        <span className="col-lightbox-count">
          {index + 1} of {count}
        </span>
        <button type="button" className="col-lightbox-btn" onClick={() => item.url && onCopy(item.url, "image address")} title="Copy image address">
          <Copy size={15} />
        </button>
        <button type="button" className="col-lightbox-btn text" onClick={() => onOpenPage(entry)} title="Open the page this image is on">
          <CornerDownRight size={15} />
          <span>Show on page</span>
        </button>
        <button ref={closeRef} type="button" className="col-lightbox-btn" onClick={onClose} title="Close (Esc)">
          <X size={16} />
        </button>
      </div>
      <div className="col-lightbox-stage">
        {count > 1 ? (
          <button
            type="button"
            className="col-lightbox-step prev"
            title="Previous image (←)"
            onClick={(event) => {
              event.stopPropagation();
              onIndex((index - 1 + count) % count);
            }}
          >
            <ChevronLeft size={22} />
          </button>
        ) : null}
        <img key={entry.key} src={item.url} alt={name} onClick={(event) => event.stopPropagation()} />
        {count > 1 ? (
          <button
            type="button"
            className="col-lightbox-step next"
            title="Next image (→)"
            onClick={(event) => {
              event.stopPropagation();
              onIndex((index + 1) % count);
            }}
          >
            <ChevronRight size={22} />
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
