// A small graph of one page and its neighbours, for the right sidebar.

import { useRef } from "react";
import { ArrowLeft, ArrowRight, Scan, Waypoints } from "lucide-react";
import { GraphCanvas, useGraphModel, type GraphCanvasHandle } from "./GraphCanvas";
import { toggleDirection } from "./graphData";
import { openGraph, useGraphUi } from "./graphState";
import "../../styles/graph.css";

export { toggleDirection };

export interface LocalGraphProps {
  pageId: string;
  /** Height of the drawing area in px. Ignored with `fill`. */
  height?: number;
  /** Fill the parent's height (the parent must be a flex column or have a height). */
  fill?: boolean;
}

const depths = [1, 2, 3] as const;

export function LocalGraph({ pageId, height = 240, fill = false }: LocalGraphProps) {
  const { localDepth, localDirection, showFolders, showCollections, setPrefs } = useGraphUi();
  const canvas = useRef<GraphCanvasHandle>(null);
  const depth = Math.min(localDepth, 3);
  const direction = localDirection;
  const { model, loaded, error } = useGraphModel({ showOrphans: true, showFolders, showCollections, focusId: pageId, depth, direction });
  // Whether the page has any link at all, whatever the direction filter.
  const { model: whole, loaded: wholeLoaded } = useGraphModel({ showOrphans: true, showFolders, showCollections, focusId: pageId, depth: 1 }, direction !== "both");
  const unlinked = direction === "both" ? loaded && model.nodes.length <= 1 : wholeLoaded && whole.nodes.length <= 1;
  const noneThisWay = !unlinked && loaded && model.nodes.length <= 1;
  const count = Math.max(0, model.nodes.length - 1);
  const showIn = direction !== "out";
  const showOut = direction !== "in";

  return (
    <section className={`local-graph${fill ? " is-fill" : ""}`} aria-label="Local graph">
      <div className="local-graph-head">
        <div className="segmented local-graph-depth" role="group" aria-label="Hops shown">
          {depths.map((value) => (
            <button
              key={value}
              type="button"
              className={value === depth ? "active" : ""}
              aria-pressed={value === depth}
              title={`${value} ${value === 1 ? "hop" : "hops"} out`}
              onClick={() => setPrefs({ localDepth: value })}
            >
              {value}
            </button>
          ))}
        </div>
        <div className="local-graph-direction" role="group" aria-label="Links shown">
          <button
            type="button"
            className={`icon-button tiny${showIn ? " is-on" : ""}`}
            aria-pressed={showIn}
            title={showIn ? "Hide pages that link here" : "Show pages that link here"}
            aria-label="Pages that link here"
            onClick={() => setPrefs({ localDirection: toggleDirection(direction, "in") })}
          >
            <ArrowLeft size={13} />
          </button>
          <button
            type="button"
            className={`icon-button tiny${showOut ? " is-on" : ""}`}
            aria-pressed={showOut}
            title={showOut ? "Hide pages this links to" : "Show pages this links to"}
            aria-label="Pages this links to"
            onClick={() => setPrefs({ localDirection: toggleDirection(direction, "out") })}
          >
            <ArrowRight size={13} />
          </button>
        </div>
        <span className="local-graph-spacer" />
        <button type="button" className="icon-button tiny" onClick={() => canvas.current?.fit()} aria-label="Fit to view" title="Fit to view">
          <Scan size={13} />
        </button>
      </div>
      <div className={`local-graph-stage${(unlinked || noneThisWay) && !error ? " is-unlinked" : ""}`} style={fill ? undefined : { height }}>
        <GraphCanvas
          ref={canvas}
          model={model}
          focusPageId={pageId}
          depth={depth}
          wheel="modifier"
          arrows={direction !== "both"}
          compact
          aria-label={`Pages linked with this page, ${depth} ${depth === 1 ? "hop" : "hops"} out: ${count}`}
        />
        {error ? (
          <div className="local-graph-empty" role="status">
            <p>Couldn’t load links.</p>
          </div>
        ) : unlinked ? (
          <div className="local-graph-empty" role="status">
            <Waypoints size={18} aria-hidden="true" />
            <p className="local-graph-empty-title">No links yet</p>
            <p>
              Type <kbd>@</kbd> or <kbd>/link</kbd> to connect pages.
            </p>
          </div>
        ) : noneThisWay ? (
          <div className="local-graph-empty" role="status">
            <p>{direction === "in" ? "Nothing links to this page." : "This page links nowhere yet."}</p>
          </div>
        ) : null}
      </div>
      <div className="local-graph-foot">
        <p className="local-graph-meta" aria-live="polite">
          {loaded && count > 0
            ? `${count.toLocaleString()} ${count === 1 ? "page" : "pages"} within ${depth} ${depth === 1 ? "hop" : "hops"}`
            : " "}
        </p>
        <button type="button" className="local-graph-open" onClick={() => openGraph(pageId)}>
          Open full graph
        </button>
      </div>
    </section>
  );
}
