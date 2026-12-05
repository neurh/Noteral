import { useEffect, useState, type ReactNode } from "react";
import { AlertCircle, ArrowUpRight, Check, CheckCircle2, Copy, Download, LoaderCircle, RefreshCw, RotateCw, Sparkles } from "lucide-react";
import { openMarkdownLink } from "../lib/links";
import {
  downloadPercent,
  formatBytes,
  lastCheckedLabel,
  releaseDate,
  releaseNoteBlocks,
  updates,
  useUpdates,
  type NoteBlock,
  type UpdateStatus,
} from "../lib/updates";
import "../styles/updates.css";

/** Notes longer than this many blocks fold behind "Show all". */
const NOTES_PREVIEW = 6;

/**
 * Settings › About: whether a newer Noteral exists, and the way to get it —
 * download and restart where this copy can replace itself, or the right
 * instructions where a package manager or the system owns it.
 */
export function UpdateSettings() {
  const status = useUpdates((state) => state.status);
  const actionError = useUpdates((state) => state.actionError);
  // Re-render once a minute so "Checked 3 minutes ago" stays true.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!status.supported) return null;
  return (
    <section className="update-panel" aria-labelledby="update-panel-title" aria-busy={busy(status)}>
      <UpdateCard status={status} actionError={actionError} now={now} />
      <div className="settings-row update-auto">
        <div className="settings-row-copy">
          <span className="settings-row-title" id="update-auto-label">Check for updates automatically</span>
          <span className="settings-row-desc">
            Twice a day, Noteral asks GitHub for the newest version. Nothing about you or your notes is sent.
          </span>
        </div>
        <span className="switch">
          <input
            type="checkbox"
            role="switch"
            aria-labelledby="update-auto-label"
            checked={status.autoCheck}
            onChange={(event) => void updates.setAutoCheck(event.target.checked)}
          />
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
        </span>
      </div>
    </section>
  );
}

function busy(status: UpdateStatus) {
  return ["checking", "downloading", "verifying", "restarting"].includes(status.state);
}

function UpdateCard({ status, actionError, now }: { status: UpdateStatus; actionError: string; now: number }) {
  const latest = status.latest;
  const offered = latest && ["available", "downloading", "verifying", "ready", "restarting"].includes(status.state);
  const failedOffer = latest && status.state === "error" && status.errorStage !== "check";
  if (offered || failedOffer) return <OfferCard status={status} actionError={actionError} />;
  return <CheckCard status={status} actionError={actionError} now={now} />;
}

/** No newer version known: up to date, checking, or a check that failed. */
function CheckCard({ status, actionError, now }: { status: UpdateStatus; actionError: string; now: number }) {
  const checking = status.state === "checking";
  const failed = status.state === "error";
  const skipped = status.latest && status.skippedVersion === status.latest.version ? status.latest.version : "";
  let title = "Noteral is up to date";
  let detail = `Version ${status.currentVersion} is the newest release.`;
  if (checking) {
    title = "Checking for updates…";
    detail = "Asking GitHub for the newest release.";
  } else if (failed) {
    title = "Couldn't check for updates";
    detail = status.error || "Something went wrong. Try again in a moment.";
  } else if (skipped) {
    title = "Noteral is up to date";
    detail = `You skipped version ${skipped}. You'll hear about the next one.`;
  } else if (status.state === "idle" && !status.lastChecked) {
    title = "Updates";
    detail = `You have version ${status.currentVersion}.`;
  }
  return (
    <div className={`update-card${failed ? " is-error" : ""}`}>
      <span className={`update-card-icon${failed ? " tone-danger" : checking ? "" : " tone-success"}`} aria-hidden="true">
        {checking ? <LoaderCircle size={16} className="update-spin" /> : failed ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      </span>
      <div className="update-card-copy">
        <h5 id="update-panel-title">{title}</h5>
        <p role={failed ? "alert" : undefined}>{detail}</p>
        {status.install.hint && !status.install.command && status.install.kind !== "self" ? <p className="update-card-note">{status.install.hint}</p> : null}
        {actionError ? <p className="update-card-error" role="alert">{actionError}</p> : null}
        <p className="update-card-meta">{checking ? " " : lastCheckedLabel(status.lastChecked, now)}</p>
      </div>
      <div className="update-card-actions">
        <button type="button" className="secondary-button" onClick={() => void updates.check()} disabled={checking}>
          <RefreshCw size={13} className={checking ? "update-spin" : undefined} /> {failed ? "Try again" : "Check for updates"}
        </button>
      </div>
    </div>
  );
}

/** A newer version: what's in it, and the way to get it. */
function OfferCard({ status, actionError }: { status: UpdateStatus; actionError: string }) {
  const latest = status.latest!;
  const ready = status.state === "ready";
  const restarting = status.state === "restarting";
  const downloading = status.state === "downloading" || status.state === "verifying";
  const failed = status.state === "error" || Boolean(status.error);
  const date = releaseDate(latest.publishedAt);
  const facts = [date ? `Released ${date}` : "", latest.size && status.canInstall ? formatBytes(latest.size) : ""].filter(Boolean).join(" · ");

  let title = `Noteral ${latest.version} is available`;
  if (ready) title = `Noteral ${latest.version} is ready to install`;
  if (restarting) title = `Installing Noteral ${latest.version}…`;
  if (status.state === "downloading") title = `Downloading Noteral ${latest.version}…`;
  if (status.state === "verifying") title = `Checking the download…`;

  return (
    <div className={`update-card is-offer${ready ? " is-ready" : ""}${failed ? " is-error" : ""}`}>
      <span className={`update-card-icon${ready ? " tone-success" : " tone-accent"}`} aria-hidden="true">
        {ready ? <CheckCircle2 size={16} /> : restarting ? <LoaderCircle size={16} className="update-spin" /> : <Sparkles size={16} />}
      </span>
      <div className="update-card-copy">
        <h5 id="update-panel-title">{title}</h5>
        <p>
          {ready
            ? "Restart Noteral to finish. Your pages are saved first, and it opens again by itself."
            : restarting
              ? "Saving your pages and closing. Noteral will open again in a moment."
              : `You have version ${status.currentVersion}.${facts ? ` ${facts}.` : ""}`}
        </p>

        {downloading ? <DownloadProgress status={status} /> : null}
        {status.error ? (
          <p className="update-card-error" role="alert">
            {status.error}
          </p>
        ) : null}
        {actionError ? (
          <p className="update-card-error" role="alert">
            {actionError}
          </p>
        ) : null}
        {!status.canInstall && !ready ? <ManualInstall status={status} /> : null}

        <div className="update-card-actions is-row">
          <PrimaryAction status={status} />
          {status.state === "available" || (status.state === "error" && status.errorStage === "download") ? (
            <button type="button" className="text-button" onClick={() => void updates.skip(latest.version)}>
              Skip this version
            </button>
          ) : null}
          <button type="button" className="text-button update-link" onClick={() => openMarkdownLink(latest.url || status.releasesUrl)} title={latest.url || status.releasesUrl}>
            Release page <ArrowUpRight size={12} aria-hidden="true" />
          </button>
        </div>

        {!ready && !restarting ? <ReleaseNotes notes={latest.notes} /> : null}
      </div>
    </div>
  );
}

function PrimaryAction({ status }: { status: UpdateStatus }) {
  const latest = status.latest!;
  switch (status.state) {
    case "downloading":
    case "verifying":
      return (
        <button type="button" className="secondary-button" onClick={() => void updates.cancel()} disabled={status.state === "verifying"}>
          Cancel
        </button>
      );
    case "ready":
      return (
        <button type="button" className="primary-button" onClick={() => void updates.restart()}>
          <RotateCw size={13} /> Restart now
        </button>
      );
    case "restarting":
      return (
        <button type="button" className="primary-button" disabled>
          <LoaderCircle size={13} className="update-spin" /> Restarting…
        </button>
      );
  }
  if (!status.canInstall) {
    return (
      <button type="button" className="primary-button" onClick={() => openMarkdownLink(latest.url || status.releasesUrl)}>
        <Download size={13} /> Get {latest.version}
      </button>
    );
  }
  const retry = status.state === "error";
  return (
    <button type="button" className="primary-button" onClick={() => void updates.download()}>
      <Download size={13} /> {retry ? "Try again" : "Download and install"}
    </button>
  );
}

function DownloadProgress({ status }: { status: UpdateStatus }) {
  const percent = downloadPercent(status);
  const progress = status.progress;
  const verifying = status.state === "verifying";
  const label = verifying
    ? "Making sure the file is intact"
    : progress && progress.total
      ? `${formatBytes(progress.written)} of ${formatBytes(progress.total)}`
      : progress?.written
        ? formatBytes(progress.written)
        : "Starting…";
  return (
    <div className="update-progress">
      <div
        className={`update-progress-track${verifying || percent === null ? " is-indeterminate" : ""}`}
        role="progressbar"
        aria-label="Update download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={verifying ? undefined : percent ?? undefined}
        aria-valuetext={label}
      >
        <span className="update-progress-bar" style={verifying || percent === null ? undefined : { width: `${percent}%` }} />
      </div>
      <div className="update-progress-meta">
        <span>{label}</span>
        {!verifying && percent !== null ? <span>{percent}%</span> : null}
      </div>
    </div>
  );
}

/** This copy belongs to a package manager, a read-only place, or is a dev build. */
function ManualInstall({ status }: { status: UpdateStatus }) {
  const [copied, setCopied] = useState(false);
  const { hint, command } = status.install;
  if (!hint && !command) return null;
  const copy = async () => {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="update-manual">
      {hint ? <p>{hint}</p> : null}
      {command ? (
        <div className="update-command">
          <code>{command}</code>
          <button type="button" className="icon-button tiny" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy command"} title={copied ? "Copied" : "Copy command"}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ReleaseNotes({ notes }: { notes: string }) {
  const [open, setOpen] = useState(false);
  // Our own heading names the section, so drop a leading "What's new" from the notes.
  const blocks = releaseNoteBlocks(notes).filter(
    (block, index) => !(index === 0 && block.kind === "heading" && /^what['’]?s new$/i.test(block.text)),
  );
  if (!blocks.length) return null;
  const shown = open ? blocks : blocks.slice(0, NOTES_PREVIEW);
  return (
    <div className="update-notes">
      <h6>What's new</h6>
      <NoteList blocks={shown} />
      {blocks.length > NOTES_PREVIEW ? (
        <button type="button" className="text-button update-notes-more" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Show less" : `Show all (${blocks.length})`}
        </button>
      ) : null}
    </div>
  );
}

/** Headings, paragraphs, and runs of items as real lists. */
function NoteList({ blocks }: { blocks: NoteBlock[] }) {
  const out: ReactNode[] = [];
  let items: string[] = [];
  const flushItems = (key: string) => {
    if (!items.length) return;
    out.push(
      <ul key={`ul-${key}`}>
        {items.map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>,
    );
    items = [];
  };
  blocks.forEach((block, index) => {
    if (block.kind === "item") {
      items.push(block.text);
      return;
    }
    flushItems(String(index));
    out.push(block.kind === "heading" ? <strong key={index} className="update-notes-heading">{block.text}</strong> : <p key={index}>{block.text}</p>);
  });
  flushItems("end");
  return <div className="update-notes-body">{out}</div>;
}
