/** A sandbox command and its output, terminal-style: used in the activity timeline and the file viewer. */
import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import { liveOutputOf, onLiveOutput } from "./sandbox";

export interface TerminalRun {
  command: string;
  stdin?: string;
  output?: string;
  exitCode?: number;
  truncated?: boolean;
  changed?: string[];
  running?: boolean;
  error?: string;
  /** "system": the user's real shell; "builtin" (default): the app's own commands. */
  shell?: "system" | "builtin";
  /** For system runs: the confinement state in a sentence. */
  confinement?: string;
}

/** What a running system command printed so far (streamed as sandbox:output events). */
function useLiveOutput(runId: string | undefined): string | undefined {
  return useSyncExternalStore(onLiveOutput, () => (runId ? liveOutputOf(runId) : undefined));
}

export const TerminalBlock = memo(function TerminalBlock({ run, compact = false, runId }: { run: TerminalRun; compact?: boolean; runId?: string }) {
  const live = useLiveOutput(run.running ? runId : undefined);
  const failed = Boolean(run.error) || (run.exitCode !== undefined && run.exitCode !== 0);
  const output = run.error ?? run.output ?? live ?? "";
  const system = run.shell === "system";
  // Live output follows the end, like a terminal, unless the user scrolled up.
  const outRef = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = outRef.current;
    if (el && live !== undefined && pinned.current) el.scrollTop = el.scrollHeight;
  }, [live]);
  return (
    <div className={`sbx-term${failed ? " is-failed" : ""}${compact ? " is-compact" : ""}${system ? " is-system" : ""}`}>
      <div className="sbx-term-cmd">
        <span className="sbx-term-prompt" aria-hidden="true">
          $
        </span>
        <code>{run.command}</code>
        {system ? (
          <span className="sbx-term-shell" title={run.confinement || "The user's system shell"}>
            system
          </span>
        ) : null}
      </div>
      {run.stdin ? (
        <details className="sbx-term-stdin">
          <summary>stdin · {run.stdin.split("\n").length} lines</summary>
          <pre>{run.stdin.length > 4000 ? `${run.stdin.slice(0, 4000)}\n…` : run.stdin}</pre>
        </details>
      ) : null}
      {output ? (
        <pre
          ref={outRef}
          className="sbx-term-out"
          onScroll={(event) => {
            const el = event.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {output.replace(/\n$/, "")}
        </pre>
      ) : null}
      {run.running ? <div className="sbx-term-note">Running…</div> : null}
      {!run.running && (failed || run.truncated || run.changed?.length) ? (
        <div className="sbx-term-note">
          {failed ? <span className="sbx-term-exit">{run.error ? "error" : `exit ${run.exitCode}`}</span> : null}
          {run.truncated ? <span>output clipped</span> : null}
          {run.changed?.length ? (
            <span title={run.changed.join("\n")}>
              changed {run.changed.length === 1 ? run.changed[0] : `${run.changed.length} files`}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
