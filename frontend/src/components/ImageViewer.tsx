import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ImageOff, Minus, Plus, X } from "lucide-react";
import "../styles/image-viewer.css";

export interface ViewerImage {
  src: string;
  caption: string;
  blockId: string;
}

/**
 * The page's images in reading order, as the editor shows them. Images that
 * failed to load are left out, and so are images inside embeds and collection
 * cards: they belong to another page.
 */
export function collectImages(root: ParentNode | null | undefined, captionOf: (blockId: string) => string = () => ""): ViewerImage[] {
  if (!root) return [];
  const out: ViewerImage[] = [];
  for (const img of root.querySelectorAll<HTMLImageElement>('[data-content-type="image"] img.bn-visual-media')) {
    if (img.closest(".block-embed, .database-view, .database-block")) continue;
    if (img.complete && img.naturalWidth === 0) continue;
    const src = img.currentSrc || img.src;
    const blockId = img.closest<HTMLElement>(".bn-block-outer[data-id]")?.dataset.id ?? "";
    if (!src || !blockId) continue;
    out.push({ src, caption: captionOf(blockId), blockId });
  }
  return out;
}

const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8];
const DRAG_SLOP = 4;

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("button:not([disabled]), [tabindex]:not([tabindex='-1'])")];
}

/**
 * A full-window view of one image at a time: arrows step through the page's
 * images, a click toggles between fit and actual size, dragging pans a zoomed
 * image, and Escape (or a click on the backdrop) closes.
 */
export function ImageViewer({ images, index, onClose, onIndex }: { images: ViewerImage[]; index: number; onClose: () => void; onIndex: (index: number) => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null);
  const count = images.length;
  const current = images[Math.min(Math.max(index, 0), count - 1)];
  const many = count > 1;

  // Each image starts fitted, centred and without an earlier error.
  useLayoutEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setFailed(false);
  }, [current?.src]);

  // Focus moves into the viewer and comes back to where it was on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  /** How much larger than its fitted size the image is at 100%. */
  const actualScale = () => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth || !img.offsetWidth) return 2;
    const ratio = img.naturalWidth / img.offsetWidth;
    return ratio > 1.05 ? ratio : 2;
  };

  const zoomTo = (next: number) => {
    const clamped = Math.min(8, Math.max(1, next));
    setScale(clamped);
    if (clamped === 1) setPan({ x: 0, y: 0 });
  };
  const zoomIn = () => zoomTo(ZOOMS.find((step) => step > scale + 0.01) ?? 8);
  const zoomOut = () => zoomTo([...ZOOMS].reverse().find((step) => step < scale - 0.01) ?? 1);
  const step = (delta: number) => {
    if (!many) return;
    onIndex((index + delta + count) % count);
  };

  // Keys are taken before the editor (capture), so Escape and the arrows
  // don't also move the cursor or close something behind the viewer.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event: KeyboardEvent) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let handled = true;
    if (event.key === "Escape") onClose();
    else if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
    else if ((event.key === "+" || event.key === "=") && !event.ctrlKey && !event.metaKey) zoomIn();
    else if (event.key === "-" && !event.ctrlKey && !event.metaKey) zoomOut();
    else if (event.key === "0" && !event.ctrlKey && !event.metaKey) zoomTo(1);
    else if (event.key === "Tab") {
      const items = focusables(dialog);
      if (items.length) {
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at === items.length - 1 ? 0 : at + 1;
        items[next].focus();
      }
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLImageElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    start.moved = true;
    if (scale > 1) setPan({ x: start.panX + dx, y: start.panY + dy });
  };
  const onPointerUp = () => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.moved) return;
    // A click (no drag) toggles between fit and actual size.
    if (scale > 1) zoomTo(1);
    else zoomTo(actualScale());
  };

  if (!current) return null;
  const label = current.caption || `Image ${index + 1} of ${count}`;

  return createPortal(
    <div
      ref={dialogRef}
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Image viewer: ${label}`}
      onMouseDown={(event) => {
        // The backdrop closes; the image, caption and controls don't.
        if (event.target === event.currentTarget || (event.target as HTMLElement).classList.contains("image-viewer-stage")) onClose();
      }}
    >
      <div className="image-viewer-bar">
        <span className="image-viewer-count" aria-live="polite">{many ? `${index + 1} / ${count}` : ""}</span>
        <div className="image-viewer-tools">
          <button type="button" className="image-viewer-button" onClick={zoomOut} disabled={failed || scale <= 1} aria-label="Zoom out" title="Zoom out (−)">
            <Minus size={16} />
          </button>
          <span className="image-viewer-zoom" aria-hidden="true">{scale === 1 ? "Fit" : `${Math.round(scale * 100)}%`}</span>
          <button type="button" className="image-viewer-button" onClick={zoomIn} disabled={failed || scale >= 8} aria-label="Zoom in" title="Zoom in (+)">
            <Plus size={16} />
          </button>
          <button ref={closeRef} type="button" className="image-viewer-button" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="image-viewer-stage">
        {failed ? (
          <div className="image-viewer-error" role="status">
            <ImageOff size={28} aria-hidden="true" />
            <span>Couldn't load this image</span>
          </div>
        ) : (
          <img
            ref={imgRef}
            key={current.src}
            className={`image-viewer-img ${scale > 1 ? "zoomed" : ""}`}
            src={current.src}
            alt={current.caption}
            draggable={false}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
            onError={() => setFailed(true)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (drag.current = null)}
          />
        )}
        {many ? (
          <>
            <button type="button" className="image-viewer-button image-viewer-nav prev" onClick={() => step(-1)} aria-label="Previous image" title="Previous (←)">
              <ChevronLeft size={22} />
            </button>
            <button type="button" className="image-viewer-button image-viewer-nav next" onClick={() => step(1)} aria-label="Next image" title="Next (→)">
              <ChevronRight size={22} />
            </button>
          </>
        ) : null}
      </div>
      {current.caption ? <p className="image-viewer-caption">{current.caption}</p> : null}
    </div>,
    document.body,
  );
}
