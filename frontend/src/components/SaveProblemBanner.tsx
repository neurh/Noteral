import { useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { asSentence, readableSaveError } from "../lib/saveErrors";
import { confirmDiscard, useAppStore, type LoadedDocument } from "../store";

/**
 * The page-level notice for a save that did not go through. A conflict asks
 * which version to keep; any other failure says what went wrong and offers to
 * retry now instead of waiting for the next automatic attempt.
 */
export function SaveProblemBanner({ page }: { page: LoadedDocument }) {
  const resolveConflict = useAppStore((state) => state.resolveConflict);
  const reloadPage = useAppStore((state) => state.reloadPage);
  const saveNow = useAppStore((state) => state.saveNow);
  const [busy, setBusy] = useState(false);
  if (!page.error && !page.conflict) return null;

  const run = async (task: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  if (page.conflict) {
    return (
      <div className="save-problem is-conflict" role="alert" data-save-problem="conflict">
        <AlertTriangle size={15} className="save-problem-icon" aria-hidden="true" />
        <div className="save-problem-copy">
          <strong>This page changed somewhere else (another window or tab) while you were editing.</strong>
          <span>The one you don't keep stays in Page history.</span>
        </div>
        <div className="save-problem-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(() => resolveConflict(page.id, false))}>
            Use the other version
          </button>
          <button type="button" className="primary-button" disabled={busy} onClick={() => void run(() => resolveConflict(page.id, true))}>
            Keep my version
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="save-problem" role="alert" data-save-problem="error">
      <AlertTriangle size={15} className="save-problem-icon" aria-hidden="true" />
      <div className="save-problem-copy">
        <strong>This page couldn't be saved.</strong>
        <span>{asSentence(readableSaveError(page.error))} Your edits are still here, and saving is tried again on its own.</span>
      </div>
      <div className="save-problem-actions">
        <button
          type="button"
          className="text-button"
          disabled={busy}
          title="Discard unsaved edits and load the saved page"
          onClick={() => {
            void (async () => {
              if (await confirmDiscard(page.id)) void run(() => reloadPage(page.id));
            })();
          }}
        >
          <RefreshCw size={13} /> Reload
        </button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(() => saveNow(page.id))}>
          Retry now
        </button>
      </div>
    </div>
  );
}
