import { AlertTriangle, FileText } from "lucide-react";
import { api } from "../lib/api";
import { asSentence, readableSaveError } from "../lib/saveErrors";
import { leaveWithoutSaving, pageHasUnsavedChanges, useAppStore } from "../store";
import { Modal } from "./Modal";

/** Shown when the window was asked to close but some pages could not be saved. */
export function CloseBlockedDialog() {
  const open = useAppStore((state) => state.closeBlocked);
  const documents = useAppStore((state) => state.documents);
  const pages = useAppStore((state) => state.pages);
  const setCloseBlocked = useAppStore((state) => state.setCloseBlocked);
  if (!open) return null;

  const unsaved = Object.values(documents)
    .filter((doc) => doc.saveState === "error" || pageHasUnsavedChanges(doc.id, { documents }))
    .map((doc) => ({
      id: doc.id,
      title: pages.find((page) => page.id === doc.id)?.title || doc.title || "Untitled",
      reason: doc.conflict ? "Changed somewhere else while you were editing." : asSentence(readableSaveError(doc.error)) || "Not saved yet.",
    }));

  const goBack = (pageId?: string) => {
    setCloseBlocked(false);
    const target = pageId ?? unsaved[0]?.id;
    if (target) void useAppStore.getState().selectPage(target);
  };

  return (
    <Modal
      open
      title="Some changes aren't saved"
      subtitle="Closing now loses them. Go back to fix the problem or copy what you need."
      onClose={() => setCloseBlocked(false)}
      width="small"
      className="close-blocked"
      footer={
        <>
          <button type="button" className="text-button danger" onClick={() => {
              leaveWithoutSaving();
              void api.closeAnyway();
            }}>
            Close without saving
          </button>
          <button type="button" className="primary-button" onClick={() => goBack()} autoFocus>
            Go back
          </button>
        </>
      }
    >
      {unsaved.length ? (
        <ul className="close-blocked-list">
          {unsaved.map((item) => (
            <li key={item.id}>
              <button type="button" className="close-blocked-page" onClick={() => goBack(item.id)} title="Open this page">
                <FileText size={14} aria-hidden="true" />
                <span className="close-blocked-text">
                  <strong>{item.title}</strong>
                  <span>{item.reason}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="close-blocked-empty">
          <AlertTriangle size={14} aria-hidden="true" /> Your settings or open tabs couldn't be saved.
        </p>
      )}
    </Modal>
  );
}
