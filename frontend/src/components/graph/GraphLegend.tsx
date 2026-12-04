// The key to the graph: the colour groups (clickable, to call a group out)
// and the node shapes, drawn with CSS so it matches the canvas tokens.

import { toneColor, type GraphColorGroup } from "./graphData";

export interface GraphLegendProps {
  folders: boolean;
  collections: boolean;
  /** Colour groups to list; without any, only the shapes are shown. */
  groups?: GraphColorGroup[];
  /** The group called out, by key. */
  activeGroup?: string | null;
  onToggleGroup?: (key: string) => void;
  hint?: string;
  /** Names of the shapes; default "Page" and "Folder" (e.g. "Row" and "Group" in a database graph). */
  pageLabel?: string;
  folderLabel?: string;
  /** Title of the colour list, read by screen readers. */
  groupsLabel?: string;
}

export function GraphLegend({ folders, collections, groups = [], activeGroup = null, onToggleGroup, hint, pageLabel = "Page", folderLabel = "Folder", groupsLabel = "Colours" }: GraphLegendProps) {
  const shapes = folders || collections;
  return (
    <div className="graph-legend">
      {groups.length > 0 ? (
        <ul className="graph-legend-groups" aria-label={groupsLabel}>
          {groups.map((group) => {
            const active = activeGroup === group.key;
            return (
              <li key={group.key || "other"}>
                <button
                  type="button"
                  className={`graph-legend-group${active ? " is-active" : ""}${activeGroup !== null && !active ? " is-muted" : ""}`}
                  aria-pressed={active}
                  title={active ? `Show every ${pageLabel.toLowerCase()} again` : `Call out ${group.label}`}
                  onClick={() => onToggleGroup?.(group.key)}
                >
                  <span className="graph-swatch is-tone" style={{ background: toneColor(group.tone) }} aria-hidden="true" />
                  <span className="graph-legend-label">{group.label}</span>
                  <span className="graph-legend-count">{group.count.toLocaleString()}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {shapes ? (
        <div className="graph-legend-shapes">
          <span className="graph-legend-item">
            <span className="graph-swatch is-page" aria-hidden="true" />
            {pageLabel}
          </span>
          {folders ? (
            <span className="graph-legend-item">
              <span className="graph-swatch is-folder" aria-hidden="true" />
              {folderLabel}
            </span>
          ) : null}
          {collections ? (
            <span className="graph-legend-item">
              <span className="graph-swatch is-database" aria-hidden="true" />
              Collection
            </span>
          ) : null}
        </div>
      ) : null}
      {hint ? <span className="graph-legend-hint">{hint}</span> : null}
    </div>
  );
}
