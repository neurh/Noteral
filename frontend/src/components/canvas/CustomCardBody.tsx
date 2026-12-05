import { Puzzle } from "lucide-react";
import { memo, useMemo } from "react";
import { useContributions } from "../../lib/contributions";
import { ViewFrame } from "../ViewFrame";
import type { CanvasNode } from "./canvasModel";

/**
 * A card drawn by a plugin (canvas.registerCardType). The view fills the card
 * and saves with noteral.setData; each save is one undo step on the canvas.
 * When the type is gone (plugin removed or off) the card keeps its data and
 * shows a placeholder.
 *
 * Like any card it is selected, dragged and resized from anywhere on it: the
 * view ignores the pointer (`is-idle`) until the card is opened for use
 * (double-click or Enter, the canvas's "editing"), and clicking off it ends that.
 */
export const CustomCardBody = memo(function CustomCardBody({
  node,
  canvasId,
  selected,
  editing = false,
  onPatch,
}: {
  node: CanvasNode;
  canvasId: string;
  selected: boolean;
  /** Open for use: the view takes the pointer. */
  editing?: boolean;
  onPatch?: (id: string, patch: Partial<CanvasNode>) => void;
}) {
  const { cardTypeMap } = useContributions();
  const def = node.cardType ? cardTypeMap.get(node.cardType) : undefined;
  const props = useMemo(
    () => ({
      data: node.data ?? {},
      cardId: node.id,
      pageId: canvasId,
      width: node.width,
      height: node.height,
      color: node.color,
      selected,
      editable: !node.locked,
    }),
    [canvasId, node.color, node.data, node.height, node.id, node.locked, node.width, selected],
  );
  if (!def) {
    return (
      <div className="canvas-custom-missing">
        <Puzzle size={18} />
        <strong>{node.cardType || "Custom card"}</strong>
        <span>The plugin that draws this card is off or was removed. Its data is kept.</span>
      </div>
    );
  }
  return (
    <div className={`canvas-custom-card${editing ? " is-live" : " is-idle"}`}>
      <ViewFrame
        viewKey={`${def.key}#${canvasId}#${node.id}`}
        surface="card"
        fill
        html={def.html}
        owner={def.owner}
        permissions={def.permissions}
        props={props}
        title={def.title}
        onData={(data) => {
          if (!data || typeof data !== "object" || Array.isArray(data)) return;
          onPatch?.(node.id, { data: data as Record<string, unknown> });
        }}
      />
    </div>
  );
});
