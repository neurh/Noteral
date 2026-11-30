import { BUILTIN_SIDEBAR_TABS, customizations } from "../lib/customizations";
import { LEFT_SIDEBAR_TABS, resolveSidebar, storedSidebar, type SidebarSide } from "../lib/sidebarLayout";
import { useAppStore } from "../store";

/**
 * Open the assistant, or close it when it is already showing. It opens in the right sidebar,
 * unless it was moved to the left one.
 */
export function toggleAssistant(force?: boolean) {
  const state = useAppStore.getState();
  const doc = customizations.get();
  const tabs = [...LEFT_SIDEBAR_TABS, ...BUILTIN_SIDEBAR_TABS];
  const groupsOf = (side: SidebarSide) => resolveSidebar(storedSidebar(doc, side), tabs, side);
  const inRight = groupsOf("right").some((group) => group.tabs.includes("assistant"));
  const inLeft = groupsOf("left").some((group) => group.tabs.includes("assistant"));
  const side: SidebarSide = !inRight && inLeft ? "left" : "right";
  const open = side === "left" ? state.settings.leftOpen : state.settings.rightOpen;
  // A hidden assistant tab is not showing even when it was the last tab asked for.
  const showing = open && groupsOf(side).some((group) => group.active === "assistant");
  const next = force ?? !showing;
  if (!next) {
    if (showing) state.updateSettings(side === "left" ? { leftOpen: false } : { rightOpen: false });
    return;
  }
  // Asking for the tab shows it again if it was hidden (see SidebarStack).
  if (side === "left") {
    state.setLeftTab("assistant");
    if (!state.settings.leftOpen) state.updateSettings({ leftOpen: true });
  } else {
    state.setRightTab("assistant");
    if (!state.settings.rightOpen) state.updateSettings({ rightOpen: true });
  }
  // Focus the composer once it has rendered.
  window.setTimeout(() => document.querySelector<HTMLTextAreaElement>(".assistant-input textarea")?.focus(), 60);
}
