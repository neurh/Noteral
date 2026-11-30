/**
 * What rail buttons do, and how the user's rail layout is saved. Shared by the rail, its
 * right-click menu and the "Customize rail" list (Settings → Appearance and the dialog).
 */
import { commandRegistry } from "../lib/commands";
import { contributions } from "../lib/contributions";
import type { RailItemContribution } from "../lib/contributions";
import { BUILTIN_SIDEBAR_TABS, customizations } from "../lib/customizations";
import { mergeRailLayout, normalizeRailLayout } from "../lib/railLayout";
import type { RailLayout } from "../lib/railLayout";
import { popups } from "../lib/popups";
import type { PopupRect } from "../lib/popups";
import { activateSidebarTab, availableTabs } from "../lib/sidebarLayout";
import { pluginRuntime } from "../plugins/runtime";
import { useAppStore } from "../store";

/**
 * Change the user's own customization document, loading it first: writing before the saved
 * document is in memory would save an empty document over the user's themes and layers.
 */
function editUserDoc(change: (draft: ReturnType<typeof customizations.get>) => void) {
  if (customizations.isLoaded()) {
    customizations.update(change);
    return;
  }
  void customizations.load().then(() => customizations.update(change));
}

/** Merge a change into the user's own rail layout (which wins over layers'). */
export function saveRailLayout(patch: RailLayout | undefined) {
  if (!patch) return;
  editUserDoc((draft) => {
    const next = normalizeRailLayout(mergeRailLayout(draft.rail, patch));
    if (next) draft.rail = next;
    else delete draft.rail;
  });
}

/** Forget the user's own rail layout (layouts from enabled layers or running plugins still apply). */
export function resetRailLayout() {
  editUserDoc((draft) => {
    delete draft.rail;
  });
}

export function setRailItemHidden(key: string, hidden: boolean) {
  saveRailLayout({ items: { [key]: { hidden } } });
}

function railRect(key: string): PopupRect | undefined {
  const element = document.querySelector(`[data-rail-key="${CSS.escape(key)}"]`);
  if (!element) return undefined;
  const r = element.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/** The sidebar tab key a button's `tab` names: a key, a built-in id, or a tab id (the owner's own first). */
export function railTabKey(item: Pick<RailItemContribution, "tab" | "owner">): string | undefined {
  const ref = item.tab;
  if (!ref) return undefined;
  const tabs = contributions.current().sidebarTabs;
  if ((BUILTIN_SIDEBAR_TABS as readonly string[]).includes(ref) || tabs.some((tab) => tab.key === ref)) return ref;
  const named = tabs.filter((tab) => tab.id === ref);
  const own = named.find((tab) => tab.owner.kind === item.owner.kind && tab.owner.id === item.owner.id);
  return (own ?? named[0])?.key;
}

function fail(error: unknown) {
  useAppStore.getState().notify(error instanceof Error ? error.message : String(error), "error");
}

/** Click on a contributed button: run its command, toggle its popover or toggle its sidebar tab. */
export function runRailItem(item: RailItemContribution) {
  const state = useAppStore.getState();
  if (item.command) {
    const own = item.owner.kind === "plugin" ? commandRegistry.get(`plugin:${item.owner.id}:${item.command}`) : undefined;
    if (own) {
      const anchor = railRect(item.key);
      void pluginRuntime.runMenuCommand(item.owner.id, item.command, { source: "rail", item: item.id, ...(anchor ? { anchor } : {}) }).catch(fail);
      return;
    }
    const command = commandRegistry.get(item.command);
    if (!command) {
      state.notify(`${item.owner.name}: no command "${item.command}".`, "error");
      return;
    }
    void Promise.resolve(command.run()).catch(fail);
    return;
  }
  if (item.popup) {
    const anchor = railRect(item.key);
    void popups
      .popover(
        {
          owner: item.owner,
          permissions: item.permissions,
          html: item.popup.html,
          data: item.popup.data ?? null,
          name: `rail:${item.id}`,
          ...(anchor ? { anchor } : {}),
          placement: item.popup.placement ?? "right-start",
          ...(item.popup.width ? { width: item.popup.width } : {}),
          ...(item.popup.height ? { height: item.popup.height } : {}),
          ...(item.popup.bare ? { bare: true } : {}),
          ...(item.popup.persistent ? { persistent: true } : {}),
          ignore: `[data-rail-key="${item.key.replace(/["\\]/g, "")}"]`,
        },
        { toggle: true },
      )
      .catch(fail);
    return;
  }
  const key = railTabKey(item);
  if (!key) {
    if (item.tab) state.notify(`${item.owner.name}: no sidebar tab "${item.tab}".`, "error");
    return;
  }
  if (state.settings.rightOpen && state.rightTab === key) {
    state.updateSettings({ rightOpen: false });
    return;
  }
  activateSidebarTab(key, availableTabs(contributions.current().sidebarTabs.map((tab) => tab.key)));
  if (!state.settings.rightOpen) state.updateSettings({ rightOpen: true });
  state.setRightTab(key);
}
