/** How far below the top of the scroll area a heading still counts as "where you are". */
export const READING_LINE = 96;

/**
 * The heading being read: the last one whose top is at or above the reading
 * line (`scrollTop + line`). `tops` are the headings' offsets from the top of
 * the scroll content, in document order (so ascending). Before the first
 * heading it is the first one; with no headings, -1.
 */
export function currentHeading(tops: readonly number[], scrollTop: number, line = READING_LINE): number {
  if (!tops.length) return -1;
  const target = scrollTop + line;
  let low = 0;
  let high = tops.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (tops[mid] <= target) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

/**
 * How far past the reading line a heading must travel before the outline
 * moves to it (or back off it). Without it a heading resting on the line, as a
 * trackpad settles or a fling ends, flips the highlight between it and its
 * neighbour.
 */
export const READING_SLACK = 24;

/**
 * `currentHeading` with hysteresis: while the reading line is within `slack`
 * of the boundary between `previous` and a neighbour, `previous` stays.
 */
export function readingHeading(
  tops: readonly number[],
  scrollTop: number,
  previous: number,
  line = READING_LINE,
  slack = READING_SLACK,
): number {
  const index = currentHeading(tops, scrollTop, line);
  if (previous < 0 || previous >= tops.length || previous === index) return index;
  const earliest = currentHeading(tops, scrollTop, line - slack);
  const latest = currentHeading(tops, scrollTop, line + slack);
  return previous >= earliest && previous <= latest ? previous : index;
}

/** The scroll offset of `element` within `container`'s content. */
export function offsetWithin(element: HTMLElement, container: HTMLElement): number {
  return element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
}

/**
 * The outline's headings drawn in `root` (an editor), with their offsets in
 * `container`, top to bottom. Headings inside a collapsed toggle are left out.
 */
export function headingOffsets(root: HTMLElement, container: HTMLElement, ids: Iterable<string>): { id: string; top: number }[] {
  const wanted = new Set(ids);
  const found: { id: string; top: number }[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]")) {
    const id = element.dataset.id ?? "";
    if (!wanted.has(id) || element.offsetParent === null) continue;
    found.push({ id, top: offsetWithin(element, container) });
  }
  return found.sort((a, b) => a.top - b.top);
}
