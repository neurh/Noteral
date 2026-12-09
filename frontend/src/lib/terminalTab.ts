// Terminal tabs. Each terminal tab's id is also its shell session's id, so a
// view that remounts (a reload, a move to another pane) reattaches to the
// same shell and redraws its screen. Closing the tab ends the shell.

import { TerminalClose } from "../../bindings/noteral/internal/service/appservice";
import { useTerminalStore } from "../terminal/state";

export const TERMINAL_TAB_PREFIX = "term:";
let terminalSequence = 0;

/** A terminal tab. */
export function isTerminalTab(tabId: string): boolean {
  return tabId.startsWith(TERMINAL_TAB_PREFIX);
}

export function createTerminalTabId(): string {
  terminalSequence += 1;
  return `${TERMINAL_TAB_PREFIX}${Date.now().toString(36)}-${terminalSequence.toString(36)}`;
}

/** Ends the shell behind a terminal tab that was closed. */
export function closeTerminalSession(tabId: string): void {
  if (!isTerminalTab(tabId)) return;
  void TerminalClose(tabId).catch(() => undefined);
  useTerminalStore.getState().dropTab(tabId);
}
