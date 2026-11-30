import { useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { isGraphTab, isWebTab, useAppStore, type LeftTab, type Overlay } from "../store";
import { openGraph } from "./graph/graphState";
import { dailyNoteTitle, isDailyNote } from "../lib/dailyNotes";
import { showBrowser } from "../browser/open";
import { popups } from "../lib/popups";
import type { PopupMenuItem } from "../lib/popups";
import { RAIL_LOCKED_KEY, railMovePatch, railPlacePatch } from "../lib/railLayout";
import { RailCustomizeDialog, RailIcon, useRail, useRailCustomized } from "./RailCustomizer";
import type { RailButtonSlot } from "./RailCustomizer";
import { railTabKey, resetRailLayout, runRailItem, saveRailLayout, setRailItemHidden } from "./railActions";

// Search lives in the top bar (and Ctrl+K), the library in Settings and the command
// palette, so by default the rail keeps the page tree, the browser and the graph up top
// and the app-level destinations at the foot. Users rearrange it from the right-click
// menu or Settings → Appearance; plugins through the rail.* SDK methods.

// The page-tree button mirrors the sidebar's page-tree tab: it opens a closed
// sidebar, switches an open sidebar to the tree, and hides the sidebar when the
// tree is already showing. Exported for unit tests.
export function nextTreeAction(leftOpen: boolean, leftTab: LeftTab): "open" | "switch" | "hide" {
  if (!leftOpen) return "open";
  return leftTab === "tree" ? "hide" : "switch";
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
  const onToday = useAppStore((state) => {
    const page = state.pages.find((item) => item.id === state.activePageId);
    return !!page && page.title.trim() === dailyNoteTitle(new Date()) && isDailyNote(state.pages, page);
  });
  const openDailyNote = useAppStore((state) => state.openDailyNote);
  const { slots, layout, resolved } = useRail();
  const customized = useRailCustomized();
  const [customizing, setCustomizing] = useState(false);

  const treeVisible = leftOpen && leftTab === "tree";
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
  const describe = (slot: RailButtonSlot) => {
    if (slot.builtin === "tree") return { selected: treeVisible, label: "Page tree", title: treeVisible ? "Hide page tree" : "Show page tree" };
    if (slot.builtin === "browser") return { current: browsing, label: "Browser", title: "Browser (Ctrl+Shift+O)" };
    if (slot.builtin === "graph") return { current: graphing, label: slot.title, title: slot.title };
    if (slot.builtin === "today") return { current: onToday, label: slot.title, title: "Today's note (Ctrl+Shift+D)" };
    if (slot.builtin) return { selected: overlay === OVERLAY_BUTTONS[slot.builtin], label: slot.title, title: slot.title };
    const item = slot.item!;
    const tab = item.tab ? railTabKey(item) : undefined;
    const selected = Boolean(item.active) || Boolean(tab && rightOpen && rightTab === tab);
    return { selected, label: item.title, title: item.tooltip ?? item.title };
  };

  const activate = (slot: RailButtonSlot) => {
    if (slot.builtin === "tree") toggleTree();
    else if (slot.builtin === "browser") showBrowser();
    else if (slot.builtin === "graph") openGraph();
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
    const item = slot.item;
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
        aria-label={item?.badge ? `${state.label} (${item.badge})` : state.label}
        aria-pressed={Boolean(state.selected || state.current)}
        title={state.title}
        onClick={() => activate(slot)}
        onContextMenu={(event) => openMenu(event, slot)}
      >
        <RailIcon slot={slot} />
        {item?.badge ? (
          <span className={`rail-badge${item.tone ? ` tone-${item.tone}` : ""}`} aria-hidden="true">
            {item.badge}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <>
      <nav className="rail" aria-label="Primary" onContextMenu={(event) => openMenu(event)}>
        <div className="rail-items">{resolved.top.map(button)}</div>
        <div className="rail-bottom">{resolved.bottom.map(button)}</div>
      </nav>
      {/* Outside the nav so right-clicks in the dialog don't reach the rail's menu. */}
      {customizing ? <RailCustomizeDialog open onClose={() => setCustomizing(false)} /> : null}
    </>
  );
}
