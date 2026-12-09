import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { isGraphTab, isTerminalTab, isWebTab, useAppStore, type LeftTab, type Overlay } from "../store";
import { openGraph } from "./graph/graphState";
import { dailyNoteTitle, isDailyNote } from "../lib/dailyNotes";
import { showBrowser } from "../browser/open";
import { showTerminal } from "../terminal/open";
import { popups } from "../lib/popups";
import type { PopupMenuItem } from "../lib/popups";
import { RAIL_LOCKED_KEY, railMovePatch, railPlacePatch } from "../lib/railLayout";
import { RailCustomizeDialog, RailIcon, useRail, useRailCustomized } from "./RailCustomizer";
import type { RailButtonSlot } from "./RailCustomizer";
import { railTabKey, resetRailLayout, runRailItem, saveRailLayout, setRailItemHidden } from "./railActions";
import { pageFromState } from "../lib/pageSelectors";
import { useDueTasks, type DueNow } from "../lib/dueTasks";
import { hasNewVersion, useUpdates } from "../lib/updates";

// Search lives in the top bar (and Ctrl+K), the library in Settings and the command
// palette, so by default the rail keeps the page tree, the graph and Today up top, and
// the tools (browser, terminal) and app-level destinations at the foot. Users rearrange it from the right-click
// menu or Settings → Appearance; plugins through the rail.* SDK methods.

// The page-tree button mirrors the sidebar's page-tree tab: it opens a closed
// sidebar, switches an open sidebar to the tree, and hides the sidebar when the
// tree is already showing. Exported for unit tests.
export function nextTreeAction(leftOpen: boolean, leftTab: LeftTab): "open" | "switch" | "hide" {
  if (!leftOpen) return "open";
  return leftTab === "tree" ? "hide" : "switch";
}

/**
 * The count on the Today button: open tasks that are overdue or due today, red
 * when any are overdue. Null when nothing is due. Exported for unit tests.
 */
export function todayBadge(due: Pick<DueNow, "overdue" | "today">): { badge: string; tone?: "danger"; description: string } | null {
  const count = due.overdue.length + due.today.length;
  if (!count) return null;
  const description = `${count} ${count === 1 ? "task" : "tasks"} due${due.overdue.length ? `, ${due.overdue.length} overdue` : ""}`;
  return { badge: count > 99 ? "99+" : String(count), ...(due.overdue.length ? { tone: "danger" as const } : {}), description };
}

/**
 * The top group scrolls on its own when it has more buttons than fit (the bottom group and
 * Settings always stay put). The edges fade where there is more to scroll to, and the
 * button for where you are is kept in view.
 */
function useRailScroll(count: number, activeKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ up: false, down: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const up = el.scrollTop > 1;
      const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setEdges((prev) => (prev.up === up && prev.down === down ? prev : { up, down }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [count]);
  useEffect(() => {
    if (!activeKey) return;
    const button = ref.current?.querySelector<HTMLElement>(`[data-rail-key="${CSS.escape(activeKey)}"]`);
    button?.scrollIntoView?.({ block: "nearest" });
  }, [activeKey]);
  return { ref, edges };
}

const OVERLAY_BUTTONS: Partial<Record<string, Exclude<Overlay, null>>> = {
  plugins: "plugins",
  settings: "settings",
  workspaces: "workspaces",
};

export function Rail() {
  const overlay = useAppStore((state) => state.overlay);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const leftOpen = useAppStore((state) => state.settings.leftOpen);
  const leftTab = useAppStore((state) => state.leftTab);
  const setLeftTab = useAppStore((state) => state.setLeftTab);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const rightOpen = useAppStore((state) => state.settings.rightOpen);
  const rightTab = useAppStore((state) => state.rightTab);
  const browsing = useAppStore((state) => isWebTab(state.activeTabId));
  const graphing = useAppStore((state) => isGraphTab(state.activeTabId));
  const inTerminal = useAppStore((state) => isTerminalTab(state.activeTabId));
  const onToday = useAppStore((state) => {
    const page = pageFromState(state, state.activePageId);
    return !!page && page.title.trim() === dailyNoteTitle(new Date()) && isDailyNote(state.pages, page);
  });
  const openDailyNote = useAppStore((state) => state.openDailyNote);
  const due = useDueTasks();
  const dueBadge = todayBadge(due);
  const updateStatus = useUpdates((state) => state.status);
  const newVersion = hasNewVersion(updateStatus) ? updateStatus.latest?.version : undefined;
  const { slots, layout, resolved } = useRail();
  const customized = useRailCustomized();
  const [customizing, setCustomizing] = useState(false);

  const treeVisible = leftOpen && leftTab === "tree";
  const activeTopKey =
    resolved.top.find((slot) => {
      if (slot.builtin === "tree") return treeVisible;
      if (slot.builtin === "browser") return browsing;
      if (slot.builtin === "graph") return graphing;
      if (slot.builtin === "terminal") return inTerminal;
      if (slot.builtin === "today") return onToday;
      if (slot.item?.tab) return rightOpen && rightTab === railTabKey(slot.item);
      return Boolean(slot.item?.active);
    })?.key ?? "";
  const topScroll = useRailScroll(resolved.top.length, activeTopKey);
  const toggleTree = () => {
    const action = nextTreeAction(leftOpen, leftTab);
    if (action === "open") {
      setLeftTab("tree");
      updateSettings({ leftOpen: true });
    } else if (action === "switch") {
      setLeftTab("tree");
    } else {
      updateSettings({ leftOpen: false });
    }
  };

  /** How a button looks and what it says: pressed (`selected`), "you are here" (`current`), label and tooltip. */
  const describe = (slot: RailButtonSlot): { selected?: boolean; current?: boolean; label: string; title: string; badge?: string; tone?: string; badgeLabel?: string; dot?: boolean } => {
    if (slot.builtin === "tree") return { selected: treeVisible, label: "Page tree", title: treeVisible ? "Hide page tree" : "Show page tree" };
    if (slot.builtin === "browser") return { current: browsing, label: "Browser", title: "Browser (Ctrl+Shift+O)" };
    if (slot.builtin === "graph") return { current: graphing, label: slot.title, title: slot.title };
    if (slot.builtin === "terminal") return { current: inTerminal, label: slot.title, title: `${slot.title} (Ctrl+\`)` };
    if (slot.builtin === "today")
      return {
        current: onToday,
        label: slot.title,
        title: dueBadge ? `Today's note (Ctrl+Shift+D) · ${dueBadge.description}` : "Today's note (Ctrl+Shift+D)",
        ...(dueBadge ? { badge: dueBadge.badge, tone: dueBadge.tone, badgeLabel: dueBadge.description } : {}),
      };
    if (slot.builtin === "settings" && newVersion) {
      const ready = updateStatus.state === "ready";
      const note = ready ? `Noteral ${newVersion} is ready to install` : `Noteral ${newVersion} is available`;
      return { selected: overlay === "settings", label: slot.title, title: `${slot.title} · ${note}`, badge: "•", badgeLabel: note, tone: ready ? "success" : undefined, dot: true };
    }
    if (slot.builtin) return { selected: overlay === OVERLAY_BUTTONS[slot.builtin], label: slot.title, title: slot.title };
    const item = slot.item!;
    const tab = item.tab ? railTabKey(item) : undefined;
    const selected = Boolean(item.active) || Boolean(tab && rightOpen && rightTab === tab);
    return { selected, label: item.title, title: item.tooltip ?? item.title, badge: item.badge, tone: item.tone, badgeLabel: item.badge };
  };

  const activate = (slot: RailButtonSlot) => {
    if (slot.builtin === "tree") toggleTree();
    else if (slot.builtin === "browser") showBrowser();
    else if (slot.builtin === "graph") openGraph();
    else if (slot.builtin === "terminal") showTerminal();
    else if (slot.builtin === "today") void openDailyNote(0);
    else if (slot.builtin) setOverlay(OVERLAY_BUTTONS[slot.builtin] ?? null);
    else if (slot.item) runRailItem(slot.item);
  };

  const hiddenItems = (): PopupMenuItem[] =>
    resolved.hidden.length
      ? [
          {
            label: "Show hidden button",
            icon: "eye",
            children: resolved.hidden.map((slot) => ({ label: slot.title, icon: slot.builtin ? undefined : slot.icon, run: () => setRailItemHidden(slot.key, false) })),
          },
        ]
      : [];
  const railItems = (): PopupMenuItem[] => [
    ...hiddenItems(),
    { label: "Customize rail…", icon: "sliders-horizontal", run: () => setCustomizing(true) },
    { label: "Reset rail", icon: "rotate-ccw", disabled: !customized, run: resetRailLayout },
  ];

  const openMenu = (event: ReactMouseEvent, slot?: RailButtonSlot) => {
    event.preventDefault();
    event.stopPropagation();
    if (!slot) {
      popups.contextMenu(event, [{ type: "header", label: "Rail" }, ...railItems()], { placement: "right-start" });
      return;
    }
    const list = resolved[slot.group];
    const index = list.findIndex((item) => item.key === slot.key);
    const other = slot.group === "top" ? "bottom" : "top";
    const locked = slot.key === RAIL_LOCKED_KEY;
    popups.contextMenu(
      event,
      [
        { type: "header", label: slot.title },
        { label: "Move up", icon: "arrow-up", disabled: index <= 0, run: () => saveRailLayout(railMovePatch(slots, layout, slot.key, -1)) },
        { label: "Move down", icon: "arrow-down", disabled: index < 0 || index >= list.length - 1, run: () => saveRailLayout(railMovePatch(slots, layout, slot.key, 1)) },
        {
          label: other === "bottom" ? "Move to bottom group" : "Move to top group",
          icon: other === "bottom" ? "panel-bottom" : "panel-top",
          run: () => saveRailLayout(railPlacePatch(slots, layout, slot.key, { group: other })),
        },
        { type: "separator" },
        {
          label: "Hide",
          icon: "eye-off",
          disabled: locked,
          ...(locked ? { description: "Settings always stays on the rail" } : {}),
          run: () => setRailItemHidden(slot.key, true),
        },
        { type: "separator" },
        ...railItems(),
      ],
      { placement: "right-start" },
    );
  };

  const button = (slot: RailButtonSlot) => {
    const state = describe(slot);
    return (
      <button
        key={slot.key}
        type="button"
        className={[
          "rail-button",
          slot.builtin === "tree" ? "rail-tree-button" : "",
          state.selected ? "selected" : "",
          state.current ? "current" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-rail-key={slot.key}
        aria-label={state.badge ? `${state.label} (${state.badgeLabel ?? state.badge})` : state.label}
        aria-pressed={Boolean(state.selected || state.current)}
        title={state.title}
        onClick={() => activate(slot)}
        onContextMenu={(event) => openMenu(event, slot)}
      >
        <RailIcon slot={slot} />
        {state.badge ? (
          <span className={`rail-badge${state.dot ? " rail-dot" : ""}${state.tone ? ` tone-${state.tone}` : ""}`} aria-hidden="true">
            {state.dot ? null : state.badge}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <>
      <nav className="rail" aria-label="Primary" onContextMenu={(event) => openMenu(event)}>
        <div
          ref={topScroll.ref}
          className={`rail-items${topScroll.edges.up ? " fade-top" : ""}${topScroll.edges.down ? " fade-bottom" : ""}`}
        >
          {resolved.top.map(button)}
        </div>
        <div className="rail-bottom">{resolved.bottom.map(button)}</div>
      </nav>
      {/* Outside the nav so right-clicks in the dialog don't reach the rail's menu. */}
      {customizing ? <RailCustomizeDialog open onClose={() => setCustomizing(false)} /> : null}
    </>
  );
}
