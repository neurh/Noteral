import { ChevronDown, PanelLeft, PanelRight, Search, Sparkles } from "lucide-react";
import { useMemo } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { toggleAssistant } from "../assistant/open";
import { assistantQuickActions } from "../assistant/quickActions";
import { useContributions } from "../lib/contributions";
import type { TopBarItemContribution } from "../lib/contributions";
import { useTopBarLayout } from "../lib/customizations";
import { popups } from "../lib/popups";
import type { PopupMenuItem } from "../lib/popups";
import { TOPBAR_SIDES, resolveTopBar, topBarMovePatch, topBarPlacePatch, topBarSlots } from "../lib/topBarLayout";
import type { TopBarSide, TopBarSlot } from "../lib/topBarLayout";
import { useAppStore } from "../store";
import { PageIcon } from "./PageIcon";
import { resetTopBarLayout, runContributedButton, saveTopBarLayout } from "./railActions";
import { WindowControls } from "./WindowControls";

type Slot = TopBarSlot<TopBarItemContribution>;

const SIDE_LABEL: Record<TopBarSide, string> = { left: "left", center: "middle", right: "right" };

function hideItem(key: string) {
  saveTopBarLayout({ items: { [key]: { hidden: true } } });
}

function runTopBarItem(item: TopBarItemContribution) {
  runContributedButton(item, { source: "topBar", attr: "data-topbar-key", placement: "bottom-end" });
}

/**
 * The window's top bar: sidebar toggles on the left, search in the middle, view and window
 * controls on the right. It is transparent, spans the full width, and stays the
 * drag region for the frameless window.
 *
 * Every item but the window controls can be moved between the three sides, reordered or
 * hidden (right-click, or topBar.configure from the SDK), and plugins add their own
 * buttons with topBar.setItem. The look (height, colors, padding) comes from the chrome
 * variables in styles.css (layout.setChrome).
 */
export function TopBar() {
  const platform = useAppStore((state) => state.bootstrap?.platform ?? "");
  const leftOpen = useAppStore((state) => state.settings.leftOpen);
  const rightOpen = useAppStore((state) => state.settings.rightOpen);
  const assistantOpen = useAppStore((state) => state.settings.rightOpen && state.rightTab === "assistant");
  const updateSettings = useAppStore((state) => state.updateSettings);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const focusMode = useAppStore((state) => state.focusMode);
  const toggleFocusMode = useAppStore((state) => state.toggleFocusMode);
  const { topBarItems } = useContributions();
  const layout = useTopBarLayout();
  const isMac = platform === "darwin";

  const slots = useMemo(() => topBarSlots(topBarItems), [topBarItems]);
  const resolved = useMemo(() => resolveTopBar(slots, layout), [slots, layout]);
  const customized = Boolean(layout?.items && Object.keys(layout.items).length);

  const barItems = (): PopupMenuItem[] => [
    ...(resolved.hidden.length
      ? [
          {
            label: "Show hidden item",
            icon: "eye",
            children: resolved.hidden.map((slot) => ({ label: slot.title, icon: slot.icon, run: () => saveTopBarLayout({ items: { [slot.key]: { hidden: false } } }) })),
          },
        ]
      : []),
    { label: "Reset top bar", icon: "rotate-ccw", disabled: !customized, run: resetTopBarLayout },
  ];

  const openMenu = (event: ReactMouseEvent, slot?: Slot) => {
    // Only the bar itself and its own items: inputs and popovers keep their own menus.
    if (!slot && event.target !== event.currentTarget && !(event.target as Element).matches?.(".topbar-left, .topbar-center, .topbar-right")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!slot) {
      popups.contextMenu(event, [{ type: "header", label: "Top bar" }, ...barItems()], { placement: "bottom-start" });
      return;
    }
    const list = resolved[slot.side];
    const index = list.findIndex((item) => item.key === slot.key);
    popups.contextMenu(
      event,
      [
        { type: "header", label: slot.title },
        { label: "Move left", icon: "arrow-left", disabled: index <= 0, run: () => saveTopBarLayout(topBarMovePatch(slots, layout, slot.key, -1)) },
        { label: "Move right", icon: "arrow-right", disabled: index < 0 || index >= list.length - 1, run: () => saveTopBarLayout(topBarMovePatch(slots, layout, slot.key, 1)) },
        {
          label: "Move to",
          icon: "move",
          children: TOPBAR_SIDES.map((side) => ({
            label: `The ${SIDE_LABEL[side]}`,
            checked: side === slot.side,
            disabled: side === slot.side,
            run: () => saveTopBarLayout(topBarPlacePatch(slots, layout, slot.key, { side })),
          })),
        },
        { type: "separator" },
        { label: "Hide", icon: "eye-off", run: () => hideItem(slot.key) },
        { type: "separator" },
        ...barItems(),
      ],
      { placement: "bottom-start" },
    );
  };

  const assistantGroup = (slot: Slot, inline: boolean) => (
    <div
      key={slot.key}
      className={`topbar-ai ${assistantOpen ? "is-on" : ""}${inline ? "" : " is-standalone"}`}
      role="group"
      aria-label="Assistant"
      data-topbar-key={slot.key}
      onContextMenu={(event) => openMenu(event, slot)}
    >
      <button
        type="button"
        className="topbar-ai-main"
        aria-pressed={assistantOpen}
        aria-label={assistantOpen ? "Hide assistant" : "Show assistant"}
        title={`${assistantOpen ? "Hide" : "Show"} assistant (${isMac ? "⌘J" : "Ctrl+J"})`}
        onClick={() => toggleAssistant()}
      >
        <Sparkles size={13} />
        <span className="topbar-ai-label">AI</span>
      </button>
      <button
        type="button"
        className="topbar-ai-more"
        aria-label="Assistant actions"
        aria-haspopup="menu"
        title="Assistant actions"
        onClick={(event) => {
          const group = event.currentTarget.parentElement ?? event.currentTarget;
          void popups.menuAt(group, assistantQuickActions(), { placement: "bottom-end", width: 250 });
        }}
      >
        <ChevronDown size={13} />
      </button>
    </div>
  );

  const contributed = (slot: Slot, item: TopBarItemContribution) => {
    const badge = item.badge;
    const dot = badge === "•" || badge === "dot";
    const tip = item.tooltip ?? item.title;
    return (
      <button
        key={slot.key}
        type="button"
        className={`icon-button topbar-item${item.label ? " has-label" : ""}${item.active ? " is-on" : ""}`}
        data-topbar-key={slot.key}
        aria-label={badge && !dot ? `${item.title} (${badge})` : item.title}
        aria-pressed={item.active ? true : undefined}
        title={tip}
        onClick={() => runTopBarItem(item)}
        onContextMenu={(event) => openMenu(event, slot)}
      >
        <PageIcon value={item.icon} size={16} fallback={<span className="topbar-item-letter">{item.title.slice(0, 1).toUpperCase()}</span>} />
        {item.label ? <span className="topbar-item-label">{item.label}</span> : null}
        {badge ? <span className={`topbar-badge${dot ? " is-dot" : ""}${item.tone ? ` tone-${item.tone}` : ""}`} aria-hidden="true">{dot ? null : badge}</span> : null}
      </button>
    );
  };

  /** One side's items. Search and the assistant share a box while they sit next to each other. */
  const renderSide = (list: Slot[]) => {
    const out: ReactNode[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const slot = list[i];
      if (slot.item) {
        out.push(contributed(slot, slot.item));
        continue;
      }
      switch (slot.builtin) {
        case "sidebarLeft":
          out.push(
            <button
              key={slot.key}
              type="button"
              className={`icon-button topbar-toggle-left ${leftOpen ? "is-on" : ""}`}
              data-topbar-key={slot.key}
              aria-label={leftOpen ? "Hide sidebar" : "Show sidebar"}
              aria-pressed={leftOpen}
              title={leftOpen ? "Hide sidebar (Ctrl+B)" : "Show sidebar (Ctrl+B)"}
              onClick={() => updateSettings({ leftOpen: !leftOpen })}
              onContextMenu={(event) => openMenu(event, slot)}
            >
              <PanelLeft size={17} />
            </button>,
          );
          break;
        case "sidebarRight":
          out.push(
            <button
              key={slot.key}
              type="button"
              className={`icon-button topbar-toggle-right ${rightOpen ? "is-on" : ""}`}
              data-topbar-key={slot.key}
              aria-label={rightOpen ? "Hide inspector" : "Show inspector"}
              aria-pressed={rightOpen}
              title={rightOpen ? "Hide inspector (Ctrl+Shift+B)" : "Show inspector (Ctrl+Shift+B)"}
              onClick={() => updateSettings({ rightOpen: !rightOpen })}
              onContextMenu={(event) => openMenu(event, slot)}
            >
              <PanelRight size={17} />
            </button>,
          );
          break;
        case "search": {
          const next = list[i + 1];
          const joined = next?.builtin === "assistant";
          out.push(
            <div
              key={slot.key}
              className={`topbar-search-box${slot.side === "center" ? "" : " is-side"}`}
              data-topbar-key={slot.key}
              onContextMenu={(event) => openMenu(event, slot)}
            >
              <button
                type="button"
                className="topbar-search"
                aria-label="Search notes and commands"
                title="Search notes and commands (Ctrl/⌘ K)"
                onClick={() => setOverlay("palette")}
              >
                <Search size={14} />
                <span className="topbar-search-label">Search notes and commands</span>
                <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              {joined ? assistantGroup(next, true) : null}
            </div>,
          );
          if (joined) i += 1;
          break;
        }
        case "assistant":
          out.push(assistantGroup(slot, false));
          break;
      }
    }
    return out;
  };

  return (
    <header className="topbar" onContextMenu={(event) => openMenu(event)}>
      <div className="topbar-left">{renderSide(resolved.left)}</div>
      <div className="topbar-center">
        {focusMode ? (
          // In focus mode the bar only shows on hover; its middle becomes the
          // way out (the right end keeps the window controls).
          <button type="button" className="focus-exit" onClick={() => toggleFocusMode(false)} title={`Exit focus mode (${isMac ? "⌘." : "Ctrl+."} or Esc)`}>
            Exit focus mode
            <kbd>{isMac ? "⌘." : "Ctrl ."}</kbd>
          </button>
        ) : null}
        {renderSide(resolved.center)}
      </div>
      <div className="topbar-right">
        {renderSide(resolved.right)}
        {!isMac ? <WindowControls /> : null}
      </div>
    </header>
  );
}
