// The graph view lives in a workspace tab with one fixed id, so opening the
// graph a second time focuses the tab that is already open.

export const GRAPH_TAB_PREFIX = "graph:";
export const GRAPH_TAB_ID = `${GRAPH_TAB_PREFIX}main`;

/** The workspace graph tab. */
export function isGraphTab(tabId: string): boolean {
  return tabId.startsWith(GRAPH_TAB_PREFIX);
}
