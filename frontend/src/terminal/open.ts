import { isTerminalTab, useAppStore } from "../store";
import { paneList } from "../lib/panes";

/** Asks the terminal in a tab to take the keyboard focus. */
export const FOCUS_TERMINAL_EVENT = "noteral:terminal-focus";

function focusTerminal(tabId: string) {
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(FOCUS_TERMINAL_EVENT, { detail: { tabId } })));
}

/**
 * The rail's terminal button and Ctrl+`: shows the terminal used last
 * (the focused pane's first), or opens one in the home folder when there is
 * none.
 */
export function showTerminal() {
  const app = useAppStore.getState();
  if (isTerminalTab(app.activeTabId)) {
    focusTerminal(app.activeTabId);
    return;
  }
  const focused = paneList(app.layout).find((pane) => pane.id === app.focusedPaneId);
  const inPane = focused?.tabs.filter(isTerminalTab) ?? [];
  const anywhere = app.tabs.filter(isTerminalTab);
  const target = inPane[inPane.length - 1] ?? anywhere[anywhere.length - 1];
  if (target) {
    app.selectTab(target);
    focusTerminal(target);
    return;
  }
  newTerminal();
}

/** Opens a new terminal tab (Ctrl+Shift+`). */
export function newTerminal(paneId?: string): string {
  const tabId = useAppStore.getState().openTerminalTab(paneId);
  focusTerminal(tabId);
  return tabId;
}
