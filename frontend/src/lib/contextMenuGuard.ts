/**
 * Keeps the webview's own right-click menu (Back, Reload, Inspect Element…)
 * out of the app. Places with a menu of their own open it and stop here
 * before this runs; text fields, editable text and selected text get the
 * app's edit menu instead (Undo, Cut, Copy, Paste, Select all).
 *
 * Shift+right-click on editable text skips the app's menu for the webview's,
 * which has the spelling suggestions; the page editor does the same. In
 * development builds Shift+right-click anywhere opens it, for "Inspect"
 * (on Linux, run with NOTERAL_INSPECT=1: internal/desktop/appmenu_linux.go
 * otherwise trims the webview's menu to text editing, in every frame).
 * Elements marked [data-native-contextmenu] keep the webview's menu.
 */
import { popups, type PopupMenuItem } from "./popups";
import { readClipboardText, writeClipboardText } from "./editorMenuActions";
import { modKeyLabel } from "./toastUndo";
import { useAppStore } from "../store";

type TextField = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUTS = ["text", "search", "url", "email", "tel", "password", "number", ""];

/** The editable element at target: a text field or editable text, or null. */
export function editableAt(target: EventTarget | null): TextField | HTMLElement | null {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!element) return null;
  if (element instanceof HTMLTextAreaElement) return element.disabled ? null : element;
  if (element instanceof HTMLInputElement) return TEXT_INPUTS.includes(element.type) && !element.disabled ? element : null;
  if (element instanceof HTMLElement && element.isContentEditable) {
    let root: HTMLElement = element;
    while (root.parentElement?.isContentEditable) root = root.parentElement;
    return root;
  }
  return null;
}

/** Whether the webview's own menu opens at target (only where it is asked for). */
export function allowsNativeMenu(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return Boolean(element?.closest("[data-native-contextmenu]"));
}

function isField(element: Element): element is TextField {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

function fieldSelection(field: TextField): string {
  try {
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? 0;
    return end > start ? field.value.slice(start, end) : "";
  } catch {
    // Inputs of type number or email have no selection to read.
    return "";
  }
}

/**
 * The app's edit menu for the editable element (or the selected text, when
 * editable is null), as it is when the pointer opened it.
 */
export function editMenuItems(editable: TextField | HTMLElement | null, selected: string, mod: string): PopupMenuItem[] {
  // Opening the menu moves the focus, and with it the selection of editable
  // text: keep it, to put back before each command.
  const saved = window.getSelection();
  const range = saved && saved.rangeCount ? saved.getRangeAt(0).cloneRange() : null;
  const restore = () => {
    if (!editable) return;
    editable.focus({ preventScroll: true });
    if (!isField(editable) && range) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };
  const command = (name: string, value?: string) => () => {
    restore();
    document.execCommand(name, false, value);
  };
  const secret = editable instanceof HTMLInputElement && editable.type === "password";
  const copy = () => void writeClipboardText(selected);
  if (!editable) return [{ id: "copy", label: "Copy", icon: "copy", hint: `${mod}+C`, run: copy }];
  const empty = isField(editable) ? !editable.value : !(editable.textContent ?? "").trim();
  const readOnly = isField(editable) && editable.readOnly;
  return [
    { id: "undo", label: "Undo", icon: "undo-2", hint: `${mod}+Z`, disabled: readOnly, run: command("undo") },
    { id: "redo", label: "Redo", icon: "redo-2", hint: mod === "⌘" ? "⇧⌘Z" : `${mod}+Y`, disabled: readOnly, run: command("redo") },
    { type: "separator" },
    {
      id: "cut",
      label: "Cut",
      icon: "scissors",
      hint: `${mod}+X`,
      disabled: !selected || secret || readOnly,
      run: () => {
        void writeClipboardText(selected);
        command("delete")();
      },
    },
    { id: "copy", label: "Copy", icon: "copy", hint: `${mod}+C`, disabled: !selected || secret, run: copy },
    {
      id: "paste",
      label: "Paste",
      icon: "clipboard-paste",
      hint: `${mod}+V`,
      disabled: readOnly,
      run: () =>
        void readClipboardText().then((text) => {
          if (!text) return;
          restore();
          if (document.execCommand("insertText", false, text) || !isField(editable)) return;
          const start = editable.selectionStart ?? editable.value.length;
          const end = editable.selectionEnd ?? start;
          editable.setRangeText(text, start, end, "end");
          editable.dispatchEvent(new Event("input", { bubbles: true }));
        }),
    },
    { type: "separator" },
    {
      id: "select-all",
      label: "Select all",
      icon: "text-select",
      hint: `${mod}+A`,
      disabled: empty,
      run: () => {
        editable.focus({ preventScroll: true });
        if (isField(editable)) editable.select();
        else {
          const all = document.createRange();
          all.selectNodeContents(editable);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(all);
        }
      },
    },
  ];
}

/** The selected text, when the selection takes in target. */
function selectionAt(target: EventTarget | null): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !(target instanceof Node)) return "";
  for (let i = 0; i < selection.rangeCount; i++) {
    if (selection.getRangeAt(i).intersectsNode(target)) return selection.toString();
  }
  return "";
}

export function startContextMenuGuard(dev = false): () => void {
  const onContextMenu = (event: MouseEvent) => {
    // An app menu already handled it.
    if (event.defaultPrevented) return;
    if (allowsNativeMenu(event.target)) return;
    const editable = editableAt(event.target);
    if (event.shiftKey && (dev || editable)) return;
    event.preventDefault();
    const { target, clientX: x, clientY: y } = event;
    const open = () => {
      const selected = editable && isField(editable) ? fieldSelection(editable) : selectionAt(target);
      if (!editable && !selected.trim()) return;
      const mod = modKeyLabel(useAppStore.getState().bootstrap?.platform);
      void popups.menu({ items: editMenuItems(editable, selected, mod), x, y, width: 220 });
    };
    // A field that selects its text when the press focuses it (the address
    // bar) does it in the next frame: read the selection after that.
    if (editable) requestAnimationFrame(() => requestAnimationFrame(open));
    else open();
  };
  window.addEventListener("contextmenu", onContextMenu);
  return () => window.removeEventListener("contextmenu", onContextMenu);
}
