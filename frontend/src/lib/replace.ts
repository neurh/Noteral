import type { ReplacePreview, ReplaceResult } from "./api";

/** The longest text the find and replace dialog searches for or writes, as the backend allows. */
export const REPLACE_TEXT_CAP = 200;

/** Pages whose matches the dialog would replace: the previewed pages the user kept ticked. Locked pages never count. */
export function chosenPages(previews: ReplacePreview[], skipped: ReadonlySet<string>): ReplacePreview[] {
  return previews.filter((preview) => !preview.locked && !skipped.has(preview.pageId));
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "12 matches on 4 pages", for the preview's header. */
export function matchSummary(previews: ReplacePreview[]): string {
  const places = previews.reduce((sum, preview) => sum + preview.count, 0);
  return `${plural(places, "match", "matches")} on ${plural(previews.length, "page")}`;
}

/** The replace button's label for the pages that are ticked. */
export function replaceButtonLabel(chosen: ReplacePreview[]): string {
  if (!chosen.length) return "Replace";
  const places = chosen.reduce((sum, preview) => sum + preview.count, 0);
  return `Replace ${places === 1 ? "1 match" : `${places} matches`}${chosen.length > 1 ? ` on ${chosen.length} pages` : ""}`;
}

/** "Skipped 2 locked pages.", or "" when none were. */
export function skippedLockedMessage(skipped: readonly string[] | null | undefined): string {
  const count = skipped?.length ?? 0;
  return count ? `Skipped ${plural(count, "locked page")}.` : "";
}

/** The toast after a replace. */
export function replaceMessage(result: ReplaceResult): string {
  const pages = result.pages?.length ?? 0;
  const skipped = skippedLockedMessage(result.skipped);
  if (!result.places) {
    return skipped ? `Nothing replaced. ${skipped} Unlock them to replace there.` : "Nothing to replace: the text is no longer on those pages.";
  }
  const done = `Replaced ${plural(result.places, "match", "matches")} on ${plural(pages, "page")}.`;
  return `${done}${skipped ? ` ${skipped}` : ""} Each page's history has the old text.`;
}
