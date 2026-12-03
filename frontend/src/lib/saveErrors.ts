/** Save failures: telling a conflict from a passing fault, and when to try again. */

/** The page was changed by another writer since this editor loaded it. Retrying cannot fix that. */
export function isConflictError(message: string | undefined | null): boolean {
  return !!message && message.includes("ERR_CONFLICT");
}

/** The stored revision a conflict reported ("… found 7)"), or null when the message has none. */
export function conflictRevision(message: string | undefined | null): number | null {
  if (!message) return null;
  const match = /found (\d+)\)/.exec(message);
  if (!match) return null;
  const revision = Number(match[1]);
  return Number.isSafeInteger(revision) ? revision : null;
}

const RETRY_DELAYS = [2000, 5000, 15000];
const RETRY_CEILING = 30000;

/** How long to wait before retry number `attempt` (1 is the first retry): 2s, 5s, 15s, then every 30s. */
export function retryDelay(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 1) return RETRY_DELAYS[0];
  return RETRY_DELAYS[Math.floor(attempt) - 1] ?? RETRY_CEILING;
}

/** The error text without the machine prefix, for showing to people. */
export function readableSaveError(message: string | undefined | null): string {
  if (!message) return "";
  return message.replace(/^ERR_[A-Z_]+:\s*/, "");
}

/** "disk I/O error" reads as "Disk I/O error." next to the sentences around it. */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}
