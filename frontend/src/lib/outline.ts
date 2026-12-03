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

/** The scroll offset of `element` within `container`'s content. */
export function offsetWithin(element: HTMLElement, container: HTMLElement): number {
  return element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
}
