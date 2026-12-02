import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { CornerDownLeft, LoaderCircle } from "lucide-react";
import { useAppStore } from "../store";
import { Modal } from "./Modal";
import "../styles/capture.css";

const AS_TASK_KEY = "noteral.capture.asTask";

function readAsTask(): boolean {
  try {
    return localStorage.getItem(AS_TASK_KEY) === "1";
  } catch {
    return false;
  }
}

function writeAsTask(value: boolean) {
  try {
    if (value) localStorage.setItem(AS_TASK_KEY, "1");
    else localStorage.removeItem(AS_TASK_KEY);
  } catch {
    // Remembering the choice is a convenience only.
  }
}

/**
 * Quick capture (Ctrl/⌘ Shift A): a box from anywhere that appends what you type to the end
 * of today's daily note without opening it or moving you off the page you are on.
 */
export function QuickCaptureDialog() {
  const open = useAppStore((state) => state.overlay === "capture");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const capture = useAppStore((state) => state.captureToDailyNote);
  const [text, setText] = useState("");
  const [asTask, setAsTask] = useState(readAsTask);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setAsTask(readAsTask());
  }, [open]);

  const close = () => {
    if (busy) return;
    setOverlay(null);
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    const ok = await capture(text, asTask);
    setBusy(false);
    // On failure the text stays, so nothing typed is lost.
    if (ok) {
      setText("");
      if (useAppStore.getState().overlay === "capture") setOverlay(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    void submit();
  };

  const toggleTask = (value: boolean) => {
    setAsTask(value);
    writeAsTask(value);
  };

  const footer = (
    <>
      <button type="button" className="secondary-button" onClick={close} disabled={busy}>Cancel</button>
      <button type="submit" form="capture-form" className="primary-button" disabled={busy || !text.trim()}>
        {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <CornerDownLeft size={14} aria-hidden="true" />}
        {busy ? "Adding…" : "Add to today"}
      </button>
    </>
  );

  return (
    <Modal open={open} title="Quick capture" subtitle="Goes to the end of today's note" onClose={close} width="small" footer={footer} className="capture-modal">
      <form id="capture-form" className="capture-form" onSubmit={(event) => void submit(event)}>
        <textarea
          className="capture-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={asTask ? "A task for today" : "A thought, a link, a to-do"}
          aria-label="Text to add to today's note"
          rows={4}
          readOnly={busy}
        />
        <div className="capture-options">
          <label className="capture-task">
            <input type="checkbox" checked={asTask} onChange={(event) => toggleTask(event.target.checked)} />
            Add as task
          </label>
          <span className="capture-hint">
            <kbd>Enter</kbd> adds · <kbd>Shift</kbd> <kbd>Enter</kbd> new line
          </span>
        </div>
      </form>
    </Modal>
  );
}
