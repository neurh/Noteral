/**
 * "Customize rail": every rail button per group with a show/hide switch, drag-to-reorder
 * (or the arrow buttons), moving between the top and bottom groups, and Reset. Used in
 * Settings → Appearance and in the dialog the rail's right-click menu opens.
 */
import { ArrowDown, ArrowUp, CalendarDays, FileText, Globe, GripVertical, Layers, PanelBottom, PanelTop, Puzzle, RotateCcw, Settings, SquareTerminal, Waypoints } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { DragEvent } from "react";
import { useContributions } from "../lib/contributions";
import type { RailItemContribution } from "../lib/contributions";
import { useCustomizations, useRailLayout } from "../lib/customizations";
import { RAIL_LOCKED_KEY, railMovePatch, railPlacePatch, railRows, railSlots, resolveRail } from "../lib/railLayout";
import type { BuiltinRailId, RailGroup, RailSlot } from "../lib/railLayout";
import { Modal } from "./Modal";
import { PageIcon } from "./PageIcon";
import { resetRailLayout, saveRailLayout, setRailItemHidden } from "./railActions";

export type RailButtonSlot = RailSlot<RailItemContribution>;

export const BUILTIN_RAIL_ICONS: Record<BuiltinRailId, LucideIcon> = {
  tree: FileText,
  today: CalendarDays,
  browser: Globe,
  graph: Waypoints,
  terminal: SquareTerminal,
  plugins: Puzzle,
  settings: Settings,
  workspaces: Layers,
};

/** The rail's buttons, the layout in effect, and both resolved views of them. */
export function useRail() {
  const { railItems } = useContributions();
  const layout = useRailLayout();
  return useMemo(() => {
    const slots = railSlots(railItems);
    return { slots, layout, resolved: resolveRail(slots, layout), rows: railRows(slots, layout) };
  }, [railItems, layout]);
}

export function RailIcon({ slot, size = 19 }: { slot: RailButtonSlot; size?: number }) {
  if (slot.builtin) {
    const Icon = BUILTIN_RAIL_ICONS[slot.builtin];
    return <Icon size={size} strokeWidth={1.8} />;
  }
  const letter = (
    <span className="rail-letter" aria-hidden="true">
      {slot.title.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
  return <PageIcon value={slot.icon} size={size} fallback={letter} />;
}

const GROUP_LABEL: Record<RailGroup, string> = { top: "Top", bottom: "Bottom" };

function ownerLabel(slot: RailButtonSlot): string {
  if (slot.builtin) return "Built in";
  const owner = slot.item?.owner;
  if (!owner) return "";
  return owner.kind === "plugin" ? `Plugin · ${owner.name}` : `Layer · ${owner.name}`;
}

type Drop = { group: RailGroup; index: number };

export function RailCustomizer() {
  const { slots, layout, rows } = useRail();
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  const place = (key: string, to: { group?: RailGroup; index?: number }) => saveRailLayout(railPlacePatch(slots, layout, key, to, { hidden: true }));
  const move = (key: string, delta: -1 | 1) => saveRailLayout(railMovePatch(slots, layout, key, delta, { hidden: true }));

  // Index among the group's rows without the dragged one, before or after the row under the pointer.
  const dropAt = (event: DragEvent, group: RailGroup, rowKey?: string): Drop => {
    const others = rows[group].filter((row) => row.key !== dragKey);
    if (!rowKey) return { group, index: others.length };
    const at = others.findIndex((row) => row.key === rowKey);
    if (at < 0) return { group, index: rows[group].findIndex((row) => row.key === rowKey) };
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return { group, index: event.clientY > rect.top + rect.height / 2 ? at + 1 : at };
  };
  const over = (event: DragEvent, group: RailGroup, rowKey?: string) => {
    if (!dragKey) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const next = dropAt(event, group, rowKey);
    if (next.group !== drop?.group || next.index !== drop.index) setDrop(next);
  };
  const finish = (event: DragEvent) => {
    event.preventDefault();
    if (dragKey && drop) place(dragKey, drop);
    setDragKey(null);
    setDrop(null);
  };

  return (
    <div className="rail-customizer">
      {(["top", "bottom"] as const).map((group) => {
        const list = rows[group];
        const others = list.filter((row) => row.key !== dragKey);
        return (
          <section
            key={group}
            className="rail-customizer-group"
            aria-label={`${GROUP_LABEL[group]} of the rail`}
            onDragOver={(event) => over(event, group)}
            onDrop={finish}
          >
            <h5 className="rail-customizer-head">{GROUP_LABEL[group]}</h5>
            {list.length ? null : <p className="rail-customizer-empty">No buttons. Drag one here.</p>}
            <ul className="rail-customizer-list">
              {list.map((row, index) => {
                const locked = row.key === RAIL_LOCKED_KEY;
                const before = drop && dragKey && drop.group === group && others[drop.index]?.key === row.key;
                const after = drop && dragKey && drop.group === group && drop.index === others.length && others[others.length - 1]?.key === row.key;
                const other = group === "top" ? "bottom" : "top";
                return (
                  <li
                    key={row.key}
                    className={[
                      "rail-customizer-row",
                      row.hidden ? "is-hidden" : "",
                      dragKey === row.key ? "is-dragging" : "",
                      before ? "drop-before" : "",
                      after ? "drop-after" : "",
                    ].join(" ")}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", row.key);
                      setDragKey(row.key);
                    }}
                    onDragEnd={() => {
                      setDragKey(null);
                      setDrop(null);
                    }}
                    onDragOver={(event) => over(event, group, row.key)}
                    onDrop={finish}
                  >
                    <span className="rail-customizer-grip" aria-hidden="true">
                      <GripVertical size={14} />
                    </span>
                    <span className="rail-customizer-icon" aria-hidden="true">
                      <RailIcon slot={row} size={16} />
                    </span>
                    <span className="rail-customizer-copy">
                      <span className="rail-customizer-title">{row.title}</span>
                      <span className="rail-customizer-owner">{locked ? "Always shown" : ownerLabel(row)}</span>
                    </span>
                    <span className="rail-customizer-actions">
                      <button type="button" className="icon-button" aria-label={`Move ${row.title} up`} title="Move up" disabled={index === 0} onClick={() => move(row.key, -1)}>
                        <ArrowUp size={14} />
                      </button>
                      <button type="button" className="icon-button" aria-label={`Move ${row.title} down`} title="Move down" disabled={index === list.length - 1} onClick={() => move(row.key, 1)}>
                        <ArrowDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Move ${row.title} to the ${other} group`}
                        title={`Move to the ${other} group`}
                        onClick={() => place(row.key, { group: other })}
                      >
                        {other === "bottom" ? <PanelBottom size={14} /> : <PanelTop size={14} />}
                      </button>
                    </span>
                    <label className="switch" title={locked ? "Settings always stays on the rail" : row.hidden ? "Show on the rail" : "Hide from the rail"}>
                      <input
                        type="checkbox"
                        checked={!row.hidden}
                        disabled={locked}
                        onChange={(event) => setRailItemHidden(row.key, !event.target.checked)}
                        aria-label={`Show ${row.title} on the rail`}
                      />
                      <span className="switch-track">
                        <span className="switch-thumb" />
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Whether the user has changed the rail themselves (so Reset has something to do). */
export function useRailCustomized(): boolean {
  return Boolean(useCustomizations().rail);
}

export function RailResetButton({ label = "Reset rail" }: { label?: string }) {
  const customized = useRailCustomized();
  return (
    <button type="button" className="secondary-button" disabled={!customized} onClick={resetRailLayout} title="Put every built-in button back in its place and show it again">
      <RotateCcw size={14} /> {label}
    </button>
  );
}

export function RailCustomizeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      title="Customize rail"
      subtitle="Choose which buttons the rail shows and in what order. Drag a row to move it."
      onClose={onClose}
      width="small"
      className="rail-customize-dialog"
      footer={
        <>
          <RailResetButton label="Reset" />
          <button type="button" className="primary-button" onClick={onClose} autoFocus>
            Done
          </button>
        </>
      }
    >
      <RailCustomizer />
    </Modal>
  );
}
