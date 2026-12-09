import { useContributions } from "../lib/contributions";
import type { PaneActionContribution, PaneActionSlot } from "../lib/contributions";
import type { PaneNode } from "../lib/panes";
import { isVirtualTab, useAppStore } from "../store";
import { PageIcon } from "./PageIcon";
import { runContributedButton } from "./railActions";

/** What a plugin command gets when one of its pane buttons is clicked. */
export function paneActionContext(pane: Pick<PaneNode, "id" | "activeTabId">): Record<string, unknown> {
  const tabId = pane.activeTabId;
  return { paneId: pane.id, tabId, ...(tabId && !isVirtualTab(tabId) ? { pageId: tabId } : {}) };
}

/**
 * Buttons plugins add to every pane header with paneHeader.setAction: in the action group
 * beside split / maximize ("actions"), or after the + new tab button ("tabs").
 */
export function PaneActions({ pane, slot }: { pane: PaneNode; slot: PaneActionSlot }) {
  const { paneActions } = useContributions();
  const focused = useAppStore((state) => state.focusedPaneId === pane.id);
  const items = paneActions.filter((item) => item.slot === slot && (item.panes !== "focused" || focused));
  if (!items.length) return null;
  const run = (item: PaneActionContribution, element: Element) =>
    runContributedButton(item, {
      source: "paneHeader",
      attr: "data-pane-action-key",
      placement: "bottom-end",
      scope: element.closest(".pane-tabs"),
      context: paneActionContext(pane),
      name: `paneHeader:${item.id}:${pane.id}`,
    });
  const buttons = items.map((item) => {
    const badge = item.badge;
    const dot = badge === "•" || badge === "dot";
    return (
      <button
        key={item.key}
        type="button"
        className={`icon-button pane-action${item.active ? " is-on" : ""}`}
        data-pane-action-key={item.key}
        title={item.tooltip ?? item.title}
        aria-label={badge && !dot ? `${item.title} (${badge})` : item.title}
        aria-pressed={item.active ? true : undefined}
        onClick={(event) => run(item, event.currentTarget)}
      >
        <PageIcon value={item.icon} size={15} fallback={<span className="pane-action-letter">{item.title.slice(0, 1).toUpperCase()}</span>} />
        {badge ? <span className={`pane-action-badge${dot ? " is-dot" : ""}${item.tone ? ` tone-${item.tone}` : ""}`} aria-hidden="true">{dot ? null : badge}</span> : null}
      </button>
    );
  });
  return slot === "tabs" ? <div className="tab-strip-actions">{buttons}</div> : <>{buttons}</>;
}
