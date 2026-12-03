import { useEffect, useId, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { dialogs } from "../lib/dialogs";
import { relativeTime } from "../lib/format";
import { TRASH_RETENTION_CHOICES, trashRemovalHint } from "../lib/trashRetention";
import { useAppStore } from "../store";
import { PageIcon } from "./PageIcon";
import { KindIcon } from "./KindIcon";

export function TrashView() {
  const trash = useAppStore((state) => state.trash);
  const restorePage = useAppStore((state) => state.restorePage);
  const deletePagePermanently = useAppStore((state) => state.deletePagePermanently);
  const emptyTrash = useAppStore((state) => state.emptyTrash);
  const [pending, setPending] = useState<string | null>(null);
  const retention = useTrashRetention();

  async function restore(pageId: string) {
    setPending(pageId);
    try {
      await restorePage(pageId);
    } finally {
      setPending(null);
    }
  }

  async function deleteForever(pageId: string, title: string) {
    const confirmed = await dialogs.confirm({
      title: `Delete “${title}” forever?`,
      message: "Its child pages in the trash are deleted too. This can't be undone.",
      confirmLabel: "Delete forever",
      danger: true,
    });
    if (!confirmed) return;
    setPending(pageId);
    try {
      await deletePagePermanently(pageId);
    } finally {
      setPending(null);
    }
  }

  async function empty() {
    const count = useAppStore.getState().trash.length;
    const confirmed = await dialogs.confirm({
      title: "Empty the trash?",
      message: `${count === 1 ? "The 1 page" : `All ${count} pages`} in the trash ${count === 1 ? "is" : "are"} deleted for good, with their child pages. This can't be undone.`,
      confirmLabel: "Empty trash",
      danger: true,
    });
    if (!confirmed) return;
    setPending("empty");
    try {
      await emptyTrash();
    } finally {
      setPending(null);
    }
  }

  if (trash.length === 0) {
    return (
      <div className="trash-view">
        <div className="sidebar-section-heading"><span>Trash</span></div>
        <div className="empty-hint trash-empty">
          <Trash2 size={20} />
          <p>Trash is empty.</p>
          <span>Pages you move to trash will appear here.</span>
        </div>
        <div className="trash-note">
          <RetentionPicker retention={retention} />
        </div>
      </div>
    );
  }

  return (
    <div className="trash-view">
      <div className="sidebar-section-heading">
        <span>Trash</span>
        <button
          type="button"
          className="text-button danger"
          onClick={() => void empty()}
          disabled={pending !== null}
        >
          Empty trash
        </button>
      </div>
      <div className="page-list trash-list" role="list">
        {trash.map((page) => (
          <div key={page.id} className="page-list-row trash-row" role="listitem">
            <div className="page-list-main trash-main">
              <span className="tree-icon" aria-hidden="true"><PageIcon value={page.icon} size={14} fallback={<KindIcon page={page} size={14} />} /></span>
              <span className="page-list-copy">
                <span className="page-list-title">{page.title}</span>
                <span className="page-list-time">
                  Deleted {relativeTime(page.deletedAt)}
                  <RemovalHint deletedAt={page.deletedAt} days={retention.days} />
                </span>
              </span>
            </div>
            <button
              type="button"
              className="icon-button tiny trash-action"
              aria-label={`Restore ${page.title}`}
              title="Restore"
              disabled={pending !== null}
              onClick={() => void restore(page.id)}
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="icon-button tiny trash-action trash-delete"
              aria-label={`Delete ${page.title} permanently`}
              title="Delete forever"
              disabled={pending !== null}
              onClick={() => void deleteForever(page.id, page.title)}
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="trash-note">
        <RetentionPicker retention={retention} />
        <p>Restore a page to put it back with its child pages.</p>
      </div>
    </div>
  );
}

interface TrashRetention {
  /** Days before trashed pages are deleted for good; 0 is never. */
  days: number;
  loaded: boolean;
  saving: boolean;
  set: (days: number) => void;
}

function useTrashRetention(): TrashRetention {
  const [days, setDays] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .getTrashRetention()
      .then((value) => {
        if (live) setDays(value);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);
  const set = (next: number) => {
    const previous = days;
    setDays(next);
    setSaving(true);
    api
      .setTrashRetention(next)
      .then((saved) => {
        setDays(saved);
        const { notify } = useAppStore.getState();
        if (saved > 0) notify(`Pages in the trash are now deleted after ${saved} days.`, "success");
        else notify("The trash is no longer emptied automatically.", "success");
      })
      .catch((error: unknown) => {
        setDays(previous);
        useAppStore.getState().notify(errorMessage(error), "error");
      })
      .finally(() => setSaving(false));
  };
  return { days, loaded, saving, set };
}

function RetentionPicker({ retention }: { retention: TrashRetention }) {
  const id = useId();
  return (
    <div className="trash-retention">
      <label htmlFor={id}>Empty automatically</label>
      <select
        id={id}
        className="db-select trash-retention-select"
        value={retention.days}
        disabled={!retention.loaded || retention.saving}
        onChange={(event) => retention.set(Number(event.target.value))}
        title="Pages are removed after the day's backup, which keeps a copy"
      >
        {TRASH_RETENTION_CHOICES.map((choice) => (
          <option key={choice.days} value={choice.days}>{choice.label}</option>
        ))}
      </select>
    </div>
  );
}

/** " · removed in 27 days", kept on one line so a narrow sidebar wraps it as a whole. */
function RemovalHint({ deletedAt, days }: { deletedAt?: string; days: number }) {
  const hint = trashRemovalHint(deletedAt, days);
  if (!hint) return null;
  return <> · <span className="trash-removal">{hint}</span></>;
}
