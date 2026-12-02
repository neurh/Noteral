import { api, errorMessage } from "./api";
import { editorBridge } from "./editorBridge";

type Notify = (message: string, kind?: "info" | "success" | "error") => void;

/**
 * Saves an open page as one self-contained HTML file. The body comes from the
 * page's editor (so it needs to be open); the backend embeds its images.
 */
export async function exportPageAsHtml(workspaceId: string, pageId: string, notify: Notify): Promise<void> {
  const handle = editorBridge.get(pageId);
  if (!handle?.getHTML) {
    notify("Open the page to export it as HTML.", "error");
    return;
  }
  try {
    const result = await api.exportHtml(workspaceId, pageId, handle.getHTML());
    if (result?.path) notify(`Exported to ${result.path}`, "success");
  } catch (error) {
    notify(errorMessage(error), "error");
  }
}
