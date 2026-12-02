/**
 * Links to pages (and blocks) in this workspace. The app writes
 * `noteral://page/<id>[#<blockId>]`; Markdown import and older documents use
 * `noteral-page://<id>`. Both open the page; the backend counts both as
 * backlinks (internal/blocknote PageLinkTarget, which this mirrors).
 */

const PAGE_LINK = /^\s*(?:noteral:\/\/page\/|noteral-page:\/\/)([\w-]+)\/?(?:\?[^#]*)?(?:#([\w-]+))?/i;

export interface PageHrefTarget {
  pageId: string;
  blockId?: string;
}

/** The page (and block) a link points at, or null for any other link. */
export function parsePageHref(href: string | null | undefined): PageHrefTarget | null {
  if (!href) return null;
  const match = PAGE_LINK.exec(href);
  if (!match) return null;
  return match[2] ? { pageId: match[1], blockId: match[2] } : { pageId: match[1] };
}

/** A link to a page, or to one block on it. */
export function pageHref(pageId: string, blockId?: string): string {
  return `noteral://page/${pageId}${blockId ? `#${blockId}` : ""}`;
}
