// The tab panels of a sidebar (left or right): a stack of groups, each with an icon tab strip.
// Tabs are dragged to reorder, onto another strip to move, or onto the top/bottom half of a
// panel to split it, and into the other sidebar to move it there. The tabs menu lists every
// tab (both sidebars share one catalog) to reorder, hide and show them; right-click on a tab
// icon gives the same actions for one tab. Built-in tabs can show in both sidebars at once.
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Menu,
  PanelBottom,
  PanelBottomOpen,
  PanelLeft,
  PanelRight,
  PanelTop,
  PanelTopOpen,
  Rows2,
  RotateCcw,
} from "lucide-react";
import { errorMessage } from "../lib/api";
import { customizations, type SidebarGroup, type SidebarLayout } from "../lib/customizations";
import {
  MAX_SIDEBAR_GROUPS,
  activateSidebarTab,
  groupOfTab,
  hiddenSidebarTabs,
  hideSidebarTab,
  isNativeTab,
  isSharedTab,
  moveSidebarTab,
  otherSide,
  placeSidebarTab,
  resetSidebar,
  resizeSidebarGroups,
  resolveSidebar,
  setSidebarGroups,
  showSidebarTab,
  splitSidebarTab,
  storedSidebar,
  transferSidebarTab,
  type SidebarPlace,
  type SidebarSide,
} from "../lib/sidebarLayout";
import { useAppStore } from "../store";
import { Popover } from "./database/Popover";

export interface SidebarTabMeta {
  key: string;
  title: string;
  icon: ReactNode;
  /** Who added the tab (a plugin or layer name), shown next to the title. */
  owner?: string;
}

interface Props {
  side: SidebarSide;
  available: readonly string[];
  layout: SidebarLayout | undefined;
  meta: (key: string) => SidebarTabMeta;
  renderBody: (key: string) => ReactNode;
  /** The tab the rest of the app asked for, and a counter that bumps on every request. */
  focused: string;
  focusSeq: number;
  onFocus: (key: string) => void;
  contentClassName: string;
  label: string;
}

const TAB_MIME = "application/x-noteral-sidebar-tab";
const ROW_MIME = "application/x-noteral-sidebar-row";

/** The last request each sidebar acted on, kept across unmounts (a closed sidebar unmounts). */
const handledSeq: Record<SidebarSide, number> = { left: 0, right: 0 };

type Zone = "above" | "below" | "into";

// The tab being dragged, shared by both sidebars so the other one can offer its drop zones.
type TabDrag = { side: SidebarSide; key: string };
let tabDrag: TabDrag | null = null;
const dragListeners = new Set<() => void>();
function setTabDrag(next: TabDrag | null) {
  if (tabDrag === next || (tabDrag && next && tabDrag.side === next.side && tabDrag.key === next.key)) return;
  tabDrag = next;
  dragListeners.forEach((listener) => listener());
}
function useTabDrag(): TabDrag | null {
  return useSyncExternalStore(
    (listener) => {
      dragListeners.add(listener);
      return () => {
        dragListeners.delete(listener);
      };
    },
    () => tabDrag,
  );
}

function readDrag(event: ReactDragEvent): TabDrag | null {
  try {
    const value = JSON.parse(event.dataTransfer.getData(TAB_MIME)) as Partial<TabDrag>;
    if ((value.side === "left" || value.side === "right") && typeof value.key === "string" && value.key) return { side: value.side, key: value.key };
  } catch {
    // Not one of ours.
  }
  return null;
}

const SIDE_NAME: Record<SidebarSide, string> = { left: "left sidebar", right: "right sidebar" };

/** Open a sidebar and ask it to show a tab. */
function revealIn(side: SidebarSide, key: string) {
  const state = useAppStore.getState();
  if (side === "left") {
    if (!state.settings.leftOpen) state.updateSettings({ leftOpen: true });
    state.setLeftTab(key);
  } else {
    if (!state.settings.rightOpen) state.updateSettings({ rightOpen: true });
    state.setRightTab(key);
  }
}

function hasType(event: ReactDragEvent, type: string): boolean {
  return event.dataTransfer.types.includes(type);
}

/** Which part of a panel a drag is over: the top or bottom third splits, the middle moves. */
export function dropZoneAt(y: number, top: number, height: number): Zone {
  const at = (y - top) / Math.max(1, height);
  if (at < 0.34) return "above";
  if (at > 0.66) return "below";
  return "into";
}

export function SidebarStack({ side, available, layout, meta, renderBody, focused, focusSeq, onFocus, contentClassName, label }: Props) {
  const groups = useMemo(() => resolveSidebar(layout, available, side), [layout, available, side]);
  const hidden = useMemo(() => hiddenSidebarTabs(layout, available, side), [layout, available, side]);
  const [tabMenu, setTabMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  const [listMenu, setListMenu] = useState<HTMLElement | null>(null);
  const drag = useTabDrag();
  const dragKey = drag?.side === side ? drag.key : null;
  const [stripDrop, setStripDrop] = useState<{ group: number; index: number } | null>(null);
  const [zone, setZone] = useState<{ group: number; zone: Zone } | null>(null);
  const splitDrag = useRef<{ y: number; index: number; heights: number[] } | null>(null);
  const groupRefs = useRef<(HTMLElement | null)[]>([]);
  const menuButton = useRef<HTMLButtonElement | null>(null);

  // Requests from elsewhere ("open the assistant") land here: show the tab, unhiding it if
  // needed. On first mount an old request does not unhide anything.
  useEffect(() => {
    if (!focused || !available.includes(focused)) return;
    const fresh = focusSeq !== handledSeq[side];
    handledSeq[side] = focusSeq;
    const isHidden = hidden.includes(focused);
    if (isHidden && !fresh) return;
    const group = groups[groupOfTab(groups, focused)];
    if (isHidden || (group && group.active !== focused)) activateSidebarTab(focused, available, side);
  }, [focused, focusSeq, available, groups, hidden, side]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const split = splitDrag.current;
      if (!split) return;
      const heights = [...split.heights];
      const a = split.index;
      const total = heights[a] + heights[a + 1];
      heights[a] = Math.max(90, Math.min(total - 90, split.heights[a] + event.clientY - split.y));
      heights[a + 1] = total - heights[a];
      const sum = heights.reduce((acc, value) => acc + value, 0) || 1;
      resizeSidebarGroups(heights.map((value) => value / sum), available, side);
    };
    const onUp = () => {
      if (!splitDrag.current) return;
      splitDrag.current = null;
      document.body.classList.remove("resizing", "resizing-rows");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [available, side]);

  const run = (action: () => void) => {
    try {
      action();
    } catch (error) {
      useAppStore.getState().notify(errorMessage(error), "error");
    }
  };

  const select = (key: string) => {
    activateSidebarTab(key, available, side);
    onFocus(key);
  };
  const move = (key: string, group: number, index?: number) => run(() => {
    moveSidebarTab(key, group, index, available, side);
    onFocus(key);
  });
  const split = (key: string, at: number) => run(() => {
    splitSidebarTab(key, at, available, side);
    onFocus(key);
  });
  const hide = (key: string) => run(() => {
    const groupIndex = groupOfTab(groups, key);
    hideSidebarTab(key, available, side);
    // Keep "the tab the app asked for" pointing at something that is showing.
    const next = resolveSidebar(storedSidebar(customizations.get(), side), available, side);
    const replacement = next[Math.min(Math.max(0, groupIndex), next.length - 1)]?.active ?? next[0]?.active;
    if (focused === key && replacement) onFocus(replacement);
  });
  const show = (key: string, group = 0) => run(() => {
    showSidebarTab(key, available, side, group);
    onFocus(key);
  });
  // After a tab left this side, keep "the tab the app asked for" pointing at one that shows.
  const refocus = () => {
    const now = resolveSidebar(storedSidebar(customizations.get(), side), available, side);
    if (!now.some((group) => group.tabs.includes(focused)) && now[0]?.active) onFocus(now[0].active);
  };
  const place = (key: string, where: SidebarPlace, from: SidebarSide) => run(() => {
    if (from === side) placeSidebarTab(key, where, available, side);
    else transferSidebarTab(key, from, where, available);
    onFocus(key);
  });
  const sendTo = (key: string, copy: boolean) => run(() => {
    const target = otherSide(side);
    if (copy) showSidebarTab(key, available, target);
    else transferSidebarTab(key, side, { group: 0 }, available);
    revealIn(target, key);
    refocus();
  });
  const merge = () => run(() => {
    const active = groups[0]?.active;
    setSidebarGroups([{ tabs: groups.flatMap((group) => group.tabs), active }], available, side);
  });

  const onStripDragOver = (event: ReactDragEvent<HTMLElement>, groupIndex: number) => {
    if (!hasType(event, TAB_MIME)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-tab-key]")];
    let index = buttons.length;
    for (let i = 0; i < buttons.length; i++) {
      const rect = buttons[i].getBoundingClientRect();
      if (event.clientX < rect.left + rect.width / 2) {
        index = i;
        break;
      }
    }
    setZone(null);
    setStripDrop({ group: groupIndex, index });
  };

  const endDrag = () => {
    setTabDrag(null);
    setStripDrop(null);
    setZone(null);
  };

  const onStripDrop = (event: ReactDragEvent<HTMLElement>, groupIndex: number) => {
    const payload = readDrag(event);
    const target = stripDrop?.group === groupIndex ? stripDrop.index : undefined;
    endDrag();
    if (!payload) return;
    event.preventDefault();
    place(payload.key, { group: groupIndex, index: target }, payload.side);
  };

  const onZoneDragOver = (event: ReactDragEvent<HTMLElement>, groupIndex: number) => {
    if (!hasType(event, TAB_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const next = dropZoneAt(event.clientY, rect.top, rect.height);
    setStripDrop(null);
    if (zone?.group !== groupIndex || zone.zone !== next) setZone({ group: groupIndex, zone: next });
  };

  const onZoneDrop = (event: ReactDragEvent<HTMLElement>, groupIndex: number) => {
    const payload = readDrag(event);
    const where = zone?.group === groupIndex ? zone.zone : "into";
    endDrag();
    if (!payload) return;
    event.preventDefault();
    const { key } = payload;
    const splittable = groups.length < MAX_SIDEBAR_GROUPS;
    if (where === "above" && splittable) place(key, { split: groupIndex }, payload.side);
    else if (where === "below" && splittable) place(key, { split: groupIndex + 1 }, payload.side);
    else if (payload.side !== side || groupOfTab(groups, key) !== groupIndex) place(key, { group: groupIndex }, payload.side);
  };

  const startSplitResize = (event: ReactPointerEvent, index: number) => {
    const heights = groupRefs.current.slice(0, groups.length).map((node) => node?.getBoundingClientRect().height ?? 200);
    splitDrag.current = { y: event.clientY, index, heights };
    document.body.classList.add("resizing", "resizing-rows");
    event.preventDefault();
    try { (event.currentTarget as Element).setPointerCapture(event.pointerId); } catch { /* not capturable */ }
  };

  const visibleCount = groups.reduce((sum, group) => sum + group.tabs.length, 0);
  const canSplit = groups.length < MAX_SIDEBAR_GROUPS;
  const menuMeta = tabMenu ? meta(tabMenu.key) : null;
  const menuGroup = tabMenu ? groupOfTab(groups, tabMenu.key) : -1;
  const menuIndex = tabMenu && menuGroup >= 0 ? groups[menuGroup].tabs.indexOf(tabMenu.key) : -1;
  const draggingAlone = dragKey ? groups[groupOfTab(groups, dragKey)]?.tabs.length === 1 : false;
  const other = otherSide(side);
  const otherGroups = tabMenu ? resolveSidebar(storedSidebar(customizations.get(), other), available, other) : [];
  const inOther = tabMenu ? groupOfTab(otherGroups, tabMenu.key) >= 0 : false;
  // A tab shown in both sidebars can be dragged across: the copy here stays put.
  const foreign = drag && drag.side !== side ? drag : null;

  return (
    <div className={`sidebar-stack${groups.length > 1 ? " is-split" : ""}${drag ? " is-dragging-tab" : ""}${foreign ? " is-drop-side" : ""}`}>
      {groups.map((group, groupIndex) => {
        const zoneHere = zone?.group === groupIndex ? zone.zone : null;
        const ownGroup = dragKey ? groupOfTab(groups, dragKey) === groupIndex : false;
        const arriving = foreign ? (groupOfTab(groups, foreign.key) >= 0 ? "Move here" : `Move to the ${SIDE_NAME[side]}`) : null;
        // Splitting a panel's only tab off next to itself changes nothing, so no zone is offered.
        const splitHere = canSplit && !(ownGroup && draggingAlone);
        return (
          <Fragment key={group.id}>
            {groupIndex > 0 ? (
              <div
                className="sidebar-split-handle"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize panels"
                onPointerDown={(event) => startSplitResize(event, groupIndex - 1)}
              />
            ) : null}
            <section
              className="sidebar-group"
              ref={(node) => {
                groupRefs.current[groupIndex] = node;
              }}
              style={{ flexGrow: groups.length > 1 ? Math.max(0.05, group.size || 1) : 1 }}
              aria-label={group.active ? meta(group.active).title : label}
            >
              <div className={`sidebar-tabs ${side}-sidebar-tabs`}>
                <div
                  className={`sidebar-tabs-views${stripDrop?.group === groupIndex ? " is-drop-target" : ""}`}
                  role="tablist"
                  aria-label={`${label} views`}
                  onDragOver={(event) => onStripDragOver(event, groupIndex)}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setStripDrop(null);
                  }}
                  onDrop={(event) => onStripDrop(event, groupIndex)}
                >
                  {group.tabs.map((key, index) => {
                    const info = meta(key);
                    const selected = group.active === key;
                    return (
                      <Fragment key={key}>
                        {stripDrop?.group === groupIndex && stripDrop.index === index ? <span className="sidebar-tab-caret" aria-hidden="true" /> : null}
                        <button
                          type="button"
                          role="tab"
                          data-tab-key={key}
                          aria-selected={selected}
                          aria-label={info.title}
                          title={info.owner ? `${info.title} · ${info.owner}` : info.title}
                          className={`sidebar-tab ${side}-tab ${selected ? "active" : ""}${dragKey === key ? " is-dragging" : ""}`}
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.setData(TAB_MIME, JSON.stringify({ side, key }));
                            event.dataTransfer.effectAllowed = "move";
                            // Mount the drop zones after the browser has taken its drag image.
                            window.setTimeout(() => setTabDrag({ side, key }), 0);
                          }}
                          onDragEnd={() => {
                            endDrag();
                            refocus();
                          }}
                          onClick={() => select(key)}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            setTabMenu({ key, anchor: event.currentTarget });
                          }}
                        >
                          {info.icon}
                        </button>
                      </Fragment>
                    );
                  })}
                  {stripDrop?.group === groupIndex && stripDrop.index === group.tabs.length ? <span className="sidebar-tab-caret" aria-hidden="true" /> : null}
                </div>
                {groupIndex === 0 ? (
                  <button
                    type="button"
                    ref={menuButton}
                    className={`sidebar-tab sidebar-tabs-menu${listMenu ? " active" : ""}`}
                    title="Tabs"
                    aria-label={`${label} tabs`}
                    aria-haspopup="menu"
                    aria-expanded={Boolean(listMenu)}
                    onClick={(event) => setListMenu(listMenu ? null : event.currentTarget)}
                  >
                    <Menu size={14} />
                  </button>
                ) : null}
              </div>
              <div className={contentClassName}>
                {group.active ? renderBody(group.active) : null}
                {drag ? (
                  <div
                    className={`sidebar-drop-zones${zoneHere ? ` over-${zoneHere}` : ""}`}
                    onDragOver={(event) => onZoneDragOver(event, groupIndex)}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setZone(null);
                    }}
                    onDrop={(event) => onZoneDrop(event, groupIndex)}
                  >
                    {zoneHere === "above" && splitHere ? <span className="sidebar-drop-hint"><PanelTopOpen size={14} /> Split up</span> : null}
                    {zoneHere === "below" && splitHere ? <span className="sidebar-drop-hint"><PanelBottomOpen size={14} /> Split down</span> : null}
                    {zoneHere && (!splitHere || zoneHere === "into") ? (
                      <span className="sidebar-drop-hint">{arriving ?? (ownGroup ? "Drop on a panel edge to split" : "Move to this panel")}</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>
          </Fragment>
        );
      })}

      {tabMenu && menuMeta ? (
        <Popover anchor={tabMenu.anchor} onClose={() => setTabMenu(null)} width={228} label={`${menuMeta.title} tab`}>
          <div className="db-menu sidebar-tab-menu" role="menu">
            <div className="db-menu-label">
              <span className="sidebar-menu-icon" aria-hidden="true">{menuMeta.icon}</span>
              {menuMeta.title}
              {menuMeta.owner ? <small> · {menuMeta.owner}</small> : null}
            </div>
            {groups[menuGroup]?.active !== tabMenu.key ? (
              <MenuItem icon={<Eye size={14} />} label="Open" onClick={() => { setTabMenu(null); select(tabMenu.key); }} />
            ) : null}
            {canSplit && (groups[menuGroup]?.tabs.length ?? 0) > 1 ? (
              <>
                <MenuItem icon={<PanelTopOpen size={14} />} label="Split up" onClick={() => { setTabMenu(null); split(tabMenu.key, menuGroup); }} />
                <MenuItem icon={<PanelBottomOpen size={14} />} label="Split down" onClick={() => { setTabMenu(null); split(tabMenu.key, menuGroup + 1); }} />
              </>
            ) : null}
            {menuGroup > 0 ? (
              <MenuItem icon={<PanelTop size={14} />} label="Move to panel above" onClick={() => { setTabMenu(null); move(tabMenu.key, menuGroup - 1); }} />
            ) : null}
            {menuGroup >= 0 && menuGroup < groups.length - 1 ? (
              <MenuItem icon={<PanelBottom size={14} />} label="Move to panel below" onClick={() => { setTabMenu(null); move(tabMenu.key, menuGroup + 1); }} />
            ) : null}
            {menuIndex > 0 ? (
              <MenuItem icon={<ArrowLeft size={14} />} label="Move left" onClick={() => { setTabMenu(null); move(tabMenu.key, menuGroup, menuIndex - 1); }} />
            ) : null}
            {menuIndex >= 0 && menuIndex < groups[menuGroup].tabs.length - 1 ? (
              <MenuItem icon={<ArrowRight size={14} />} label="Move right" onClick={() => { setTabMenu(null); move(tabMenu.key, menuGroup, menuIndex + 1); }} />
            ) : null}
            <div className="db-menu-sep" />
            <MenuItem
              icon={other === "left" ? <PanelLeft size={14} /> : <PanelRight size={14} />}
              label={`Move to ${SIDE_NAME[other]}`}
              onClick={() => { setTabMenu(null); sendTo(tabMenu.key, false); }}
            />
            {isSharedTab(tabMenu.key) && !inOther ? (
              <MenuItem icon={<Copy size={14} />} label={`Also show in ${SIDE_NAME[other]}`} onClick={() => { setTabMenu(null); sendTo(tabMenu.key, true); }} />
            ) : null}
            <div className="db-menu-sep" />
            <MenuItem
              icon={<EyeOff size={14} />}
              label="Hide tab"
              disabled={visibleCount <= 1}
              onClick={() => { setTabMenu(null); hide(tabMenu.key); }}
            />
            {groups.length > 1 ? <MenuItem icon={<Rows2 size={14} />} label="Merge panels" onClick={() => { setTabMenu(null); merge(); }} /> : null}
            <MenuItem
              icon={<Menu size={14} />}
              label="Manage tabs…"
              onClick={() => {
                setTabMenu(null);
                if (menuButton.current) setListMenu(menuButton.current);
              }}
            />
          </div>
        </Popover>
      ) : null}

      {listMenu ? (
        <Popover anchor={listMenu} onClose={() => setListMenu(null)} width={248} placement="bottom-end" label={`${label} tabs`}>
          <TabsMenu
            groups={groups}
            hidden={hidden}
            side={side}
            elsewhere={(key) => {
              const there = resolveSidebar(storedSidebar(customizations.get(), other), available, other);
              return groupOfTab(there, key) >= 0;
            }}
            meta={meta}
            canSplit={canSplit}
            onSelect={(key) => { setListMenu(null); select(key); }}
            onMove={move}
            onHide={hide}
            onShow={show}
            onMerge={merge}
            onReset={() => run(() => resetSidebar(side))}
            visibleCount={visibleCount}
          />
        </Popover>
      ) : null}
    </div>
  );
}

function MenuItem({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" className="db-menu-item" onClick={onClick} disabled={disabled}>
      {icon} {label}
    </button>
  );
}

interface TabsMenuProps {
  groups: SidebarGroup[];
  hidden: string[];
  side: SidebarSide;
  /** Whether a tab is showing in the other sidebar. */
  elsewhere: (key: string) => boolean;
  meta: (key: string) => SidebarTabMeta;
  canSplit: boolean;
  visibleCount: number;
  onSelect: (key: string) => void;
  onMove: (key: string, group: number, index?: number) => void;
  onHide: (key: string) => void;
  onShow: (key: string, group?: number) => void;
  onMerge: () => void;
  onReset: () => void;
}

/** Every tab of the sidebar: drag rows to reorder or move between panels, eye to hide/show. */
function TabsMenu({ groups, hidden, side, elsewhere, meta, visibleCount, onSelect, onMove, onHide, onShow, onMerge, onReset }: TabsMenuProps) {
  const [over, setOver] = useState<{ group: number; index: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const own = hidden.filter((key) => isNativeTab(key, side));
  const more = hidden.filter((key) => !isNativeTab(key, side));

  const onRowDragOver = (event: ReactDragEvent<HTMLElement>, group: number, index: number) => {
    if (!hasType(event, ROW_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const at = event.clientY < rect.top + rect.height / 2 ? index : index + 1;
    if (over?.group !== group || over.index !== at) setOver({ group, index: at });
  };

  const onDrop = (event: ReactDragEvent<HTMLElement>) => {
    const key = event.dataTransfer.getData(ROW_MIME);
    const target = over;
    setOver(null);
    setDragging(null);
    if (!key || !target) return;
    event.preventDefault();
    if (hidden.includes(key)) {
      onShow(key, target.group);
      return;
    }
    const from = groupOfTab(groups, key);
    const own = from === target.group ? groups[from].tabs.indexOf(key) : -1;
    onMove(key, target.group, own >= 0 && own < target.index ? target.index - 1 : target.index);
  };

  const row = (key: string, group: number, index: number, isHidden: boolean) => {
    const info = meta(key);
    const active = !isHidden && groups[group]?.active === key;
    return (
      <Fragment key={key}>
        {!isHidden && over?.group === group && over.index === index ? <div className="sidebar-menu-caret" aria-hidden="true" /> : null}
        <div
          className={`sidebar-menu-row${isHidden ? " is-hidden" : ""}${active ? " is-active" : ""}${dragging === key ? " is-dragging" : ""}`}
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(ROW_MIME, key);
            event.dataTransfer.effectAllowed = "move";
            setDragging(key);
          }}
          onDragEnd={() => {
            setDragging(null);
            setOver(null);
          }}
          onDragOver={(event) => (isHidden ? undefined : onRowDragOver(event, group, index))}
          onDrop={onDrop}
        >
          <GripVertical className="sidebar-menu-grip" size={13} aria-hidden="true" />
          <button
            type="button"
            className="sidebar-menu-open"
            onClick={() => (isHidden ? onShow(key) : onSelect(key))}
            title={isHidden ? `Show ${info.title}` : `Open ${info.title}`}
          >
            <span className="sidebar-menu-icon" aria-hidden="true">{info.icon}</span>
            <span className="sidebar-menu-title">{info.title}</span>
            {isHidden && elsewhere(key) ? (
              <span className="sidebar-menu-owner" title={`Showing in the ${SIDE_NAME[otherSide(side)]}`}>{otherSide(side) === "left" ? "Left" : "Right"}</span>
            ) : info.owner ? <span className="sidebar-menu-owner">{info.owner}</span> : null}
          </button>
          <button
            type="button"
            className="sidebar-menu-eye"
            aria-label={isHidden ? `Show ${info.title}` : `Hide ${info.title}`}
            title={isHidden ? "Show here" : visibleCount <= 1 ? "Keep at least one tab" : "Hide"}
            disabled={!isHidden && visibleCount <= 1}
            onClick={() => (isHidden ? onShow(key) : onHide(key))}
          >
            {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
      </Fragment>
    );
  };

  return (
    <div className="db-menu sidebar-tabs-list" onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
    }}>
      <div className="db-menu-label db-menu-label-row">
        <span>Tabs</span>
        <small>Drag to reorder</small>
      </div>
      {groups.map((group, groupIndex) => (
        <div key={group.id} className="sidebar-menu-group">
          {groups.length > 1 ? <div className="sidebar-menu-panel">Panel {groupIndex + 1}</div> : null}
          {group.tabs.map((key, index) => row(key, groupIndex, index, false))}
          {over?.group === groupIndex && over.index === group.tabs.length ? <div className="sidebar-menu-caret" aria-hidden="true" /> : null}
        </div>
      ))}
      {own.length ? (
        <div className="sidebar-menu-group">
          <div className="sidebar-menu-panel">Hidden</div>
          {own.map((key, index) => row(key, -1, index, true))}
        </div>
      ) : null}
      {more.length ? (
        <div className="sidebar-menu-group">
          <div className="sidebar-menu-panel">{side === "left" ? "From the right sidebar" : "From the left sidebar"}</div>
          {more.map((key, index) => row(key, -1, index, true))}
        </div>
      ) : null}
      <div className="db-menu-sep" />
      {groups.length > 1 ? <MenuItem icon={<Rows2 size={14} />} label="Merge panels" onClick={onMerge} /> : null}
      <MenuItem icon={<RotateCcw size={14} />} label="Reset tabs" onClick={onReset} />
      <p className="sidebar-menu-tip">Drag a tab icon onto the top or bottom of a panel to split it, or into the other sidebar to move it.</p>
    </div>
  );
}
