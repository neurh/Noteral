/**
 * Interface zoom (Ctrl/⌘ + plus, minus, 0). In the desktop app this zooms the
 * whole webview; in a browser the browser's own zoom already does this, so the
 * keys are left to it.
 */
import { useSyncExternalStore } from "react";
import { Events } from "@wailsio/runtime";

export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export const MIN_ZOOM = ZOOM_LEVELS[0];
export const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
const STORAGE_KEY = "noteral.zoom";

/** True inside the desktop app's webview (not a plain browser tab). */
export function isNativeWebview(): boolean {
  const w = window as any;
  try {
    return Boolean(w.chrome?.webview?.postMessage || w.webkit?.messageHandlers?.external?.postMessage);
  } catch {
    return false;
  }
}

/** Snaps any number into range, to two decimals. */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
}

/** The next level up (step 1) or down (step -1) from `current`. */
export function stepZoom(current: number, step: 1 | -1): number {
  const value = clampZoom(current);
  if (step > 0) return ZOOM_LEVELS.find((level) => level > value + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_LEVELS].reverse().find((level) => level < value - 0.001) ?? MIN_ZOOM;
}

/** Which zoom a key press asks for, or null when it is not a zoom key. */
export function zoomKey(event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">): "in" | "out" | "reset" | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const { key, code } = event;
  if (key === "+" || key === "=" || code === "NumpadAdd") return "in";
  if (key === "-" || key === "_" || code === "NumpadSubtract") return "out";
  if (key === "0" || code === "Numpad0") return "reset";
  return null;
}

let zoom = readStored();
const listeners = new Set<() => void>();

function readStored(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_KEY));
    return raw ? clampZoom(raw) : 1;
  } catch {
    return 1;
  }
}

/**
 * Asks the app window to zoom. The app does this itself (not Window.SetZoom),
 * because Wails will not zoom a frameless window below 100%.
 */
function applyNative(value: number) {
  if (isNativeWebview()) void Events.Emit("noteral:zoom", value).catch(() => undefined);
}

export function getZoom(): number {
  return zoom;
}

export function setZoom(value: number): number {
  zoom = clampZoom(value);
  try {
    if (zoom === 1) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(zoom));
  } catch {
    // Not saved; it still applies for this session.
  }
  applyNative(zoom);
  listeners.forEach((listener) => listener());
  return zoom;
}

export const zoomIn = () => setZoom(stepZoom(zoom, 1));
export const zoomOut = () => setZoom(stepZoom(zoom, -1));
export const resetZoom = () => setZoom(1);

export function useZoom(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => zoom,
  );
}

/**
 * Restores the saved zoom and listens for the zoom keys. Desktop only: a
 * browser handles these keys itself. Returns a cleanup function.
 */
export function startZoom(onChange?: (zoom: number) => void): () => void {
  if (!isNativeWebview()) return () => undefined;
  if (zoom !== 1) applyNative(zoom);
  const onKeyDown = (event: KeyboardEvent) => {
    const action = zoomKey(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    const next = action === "in" ? zoomIn() : action === "out" ? zoomOut() : resetZoom();
    onChange?.(next);
  };
  // Capture, so the editor (Ctrl+Alt+0 style keys aside) never swallows them first.
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
