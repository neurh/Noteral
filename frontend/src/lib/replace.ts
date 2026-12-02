import type { ReplacePreview, ReplaceResult } from "./api";

/** The longest text the find and replace dialog searches for or writes, as the backend allows. */
export const REPLACE_TEXT_CAP = 200;

/** Pages whose matches the dialog would replace: the previewed pages the user kept ticked. */
export function chosenPages(previews: ReplacePreview[], skipped: ReadonlySet<string>): ReplacePreview[] {
  return previews.filter((preview) => !skipped.has(preview.pageId));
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

/** The toast after a replace. */
export function replaceMessage(result: ReplaceResult): string {
  const pages = result.pages?.length ?? 0;
  if (!result.places) return "Nothing to replace: the text is no longer on those pages.";
  return `Replaced ${plural(result.places, "match", "matches")} on ${plural(pages, "page")}. Each page's history has the old text.`;
}
