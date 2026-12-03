import type { PopupMenuItem } from "../lib/popups";

/** What was under the pointer when someone right-clicked a page (sent by frame_bridge.js, or read from Reader). */
export interface PageTarget {
  /** Selected text, if the click was on or inside a selection. */
  selection?: string;
  link?: { url: string; text?: string };
  media?: { kind: "img" | "video" | "audio" | string; url: string; alt?: string };
  /** A text field or editable region. */
  editable?: { password?: boolean; empty?: boolean };
}

/** What the menu can do. Each is optional: a missing action hides its item. */
export interface PageMenuActions {
  /** "⌘" or "Ctrl", for the shortcut hints. */
  mod: string;
  engineName: string;
  reader: boolean;
  bookmarked: boolean;
  canBack: boolean;
  canForward: boolean;
  /** The page's address. */
  location: string;
  openTab: (url: string, background: boolean) => void;
  openExternal: (url: string) => void;
  copy: (text: string) => void;
  search: (text: string) => void;
  back: () => void;
  forward: () => void;
  reload: () => void;
  toggleBookmark: () => void;
  setReader: (on: boolean) => void;
  clipPage: () => void;
  clipSelection?: () => void;
  clipLink: (url: string, title: string) => void;
  /** Editing commands for a field inside the page (live page only). */
  edit?: (command: "undo" | "redo" | "cut" | "paste" | "selectAll") => void;
  /** Select everything on the page. */
  selectAll?: () => void;
}

const SEARCH_PREVIEW = 20;

/** A short, one-line quote of selected text for a menu label. */
export function quoteSelection(text: string, max = SEARCH_PREVIEW): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function sep(items: PopupMenuItem[]) {
  if (items.length && items[items.length - 1].type !== "separator") items.push({ type: "separator" });
}

/**
 * The browser's right-click menu, built for what was clicked, most specific
 * first: a text field, a link, an image, selected text, then the page itself.
 * Like a desktop browser, a link or image menu leaves out page navigation.
 */
export function pageMenuItems(target: PageTarget, a: PageMenuActions): PopupMenuItem[] {
  const items: PopupMenuItem[] = [];
  const selection = (target.selection ?? "").trim();
  const mod = a.mod;
  const copy = (text: string) => () => a.copy(text);

  if (target.editable && a.edit) {
    const edit = a.edit;
    const secret = Boolean(target.editable.password);
    items.push(
      { id: "undo", label: "Undo", icon: "undo-2", hint: `${mod}+Z`, run: () => edit("undo") },
      { id: "redo", label: "Redo", icon: "redo-2", hint: mod === "⌘" ? "⇧⌘Z" : `${mod}+Y`, run: () => edit("redo") },
      { type: "separator" },
      { id: "cut", label: "Cut", icon: "scissors", hint: `${mod}+X`, disabled: !selection || secret, run: () => {
        a.copy(selection);
        edit("cut");
      } },
      { id: "copy", label: "Copy", icon: "copy", hint: `${mod}+C`, disabled: !selection || secret, run: copy(selection) },
      { id: "paste", label: "Paste", icon: "clipboard-paste", hint: `${mod}+V`, run: () => edit("paste") },
      { type: "separator" },
      { id: "select-all", label: "Select all", icon: "text-select", hint: `${mod}+A`, disabled: Boolean(target.editable.empty), run: () => edit("selectAll") },
    );
    if (selection && !secret) {
      sep(items);
      items.push({ id: "search", label: `Search ${a.engineName} for “${quoteSelection(selection)}”`, icon: "search", run: () => a.search(selection) });
    }
    return items;
  }

  if (target.link) {
    const { url } = target.link;
    const text = (target.link.text ?? "").trim();
    items.push(
      { id: "link-tab", label: "Open link in new tab", icon: "square-arrow-out-up-right", run: () => a.openTab(url, false) },
      { id: "link-background", label: "Open link in background tab", icon: "layers", run: () => a.openTab(url, true) },
      { id: "link-external", label: "Open link in system browser", icon: "external-link", run: () => a.openExternal(url) },
      { type: "separator" },
      { id: "link-copy", label: "Copy link address", icon: "link", run: copy(url) },
    );
    if (text && text !== url) items.push({ id: "link-copy-text", label: "Copy link text", icon: "type", run: copy(text) });
    items.push({ id: "link-clip", label: "Clip link to Web clips", icon: "bookmark-plus", run: () => a.clipLink(url, text || url) });
  }

  if (target.media) {
    const { url, kind } = target.media;
    const noun = kind === "video" ? "video" : kind === "audio" ? "audio" : "image";
    sep(items);
    items.push(
      { id: "media-tab", label: `Open ${noun} in new tab`, icon: noun === "image" ? "image" : "film", run: () => a.openTab(url, false) },
      { id: "media-copy", label: `Copy ${noun} address`, icon: "link", run: copy(url) },
      { id: "media-external", label: `Open ${noun} in system browser`, icon: "external-link", run: () => a.openExternal(url) },
    );
  }

  if (selection) {
    sep(items);
    items.push(
      { id: "copy", label: "Copy", icon: "copy", hint: `${mod}+C`, run: copy(selection) },
      { id: "search", label: `Search ${a.engineName} for “${quoteSelection(selection)}”`, icon: "search", run: () => a.search(selection) },
    );
    if (a.clipSelection) items.push({ id: "clip-selection", label: "Clip selection", icon: "text-select", run: a.clipSelection });
  }

  if (target.link || target.media) return items;

  sep(items);
  items.push(
    { id: "back", label: "Back", icon: "arrow-left", hint: "Alt+←", disabled: !a.canBack, run: a.back },
    { id: "forward", label: "Forward", icon: "arrow-right", hint: "Alt+→", disabled: !a.canForward, run: a.forward },
    { id: "reload", label: "Reload", icon: "rotate-cw", hint: `${mod}+R`, run: a.reload },
    { type: "separator" },
    { id: "bookmark", label: a.bookmarked ? "Remove bookmark" : "Bookmark this page", icon: "star", run: a.toggleBookmark },
    { id: "clip-page", label: "Clip page", icon: "scissors", run: a.clipPage },
    { id: "reader", label: a.reader ? "Show the page" : "Open in Reader", icon: a.reader ? "globe" : "book-open", run: () => a.setReader(!a.reader) },
    { type: "separator" },
    { id: "copy-address", label: "Copy page address", icon: "link", run: copy(a.location) },
    { id: "external", label: "Open in system browser", icon: "external-link", run: () => a.openExternal(a.location) },
  );
  if (a.selectAll && !selection) items.push({ type: "separator" }, { id: "select-all", label: "Select all", icon: "text-select", hint: `${mod}+A`, run: a.selectAll });
  return items;
}
