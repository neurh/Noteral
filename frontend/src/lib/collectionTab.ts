// Library: one tab per kind ("col:images", "col:tasks", …) that
// lists everything of one kind across the workspace. Opening a collection a
// second time focuses the tab that is already open.

export const COLLECTION_TAB_PREFIX = "col:";

export const COLLECTIONS = [
  "pages",
  "folders",
  "databases",
  "canvases",
  "templates",
  "journal",
  "tasks",
  "tags",
  "notes",
  "images",
  "files",
  "links",
  "code",
  "math",
  "blocks",
] as const;

export type Collection = (typeof COLLECTIONS)[number];

export function isCollectionTab(tabId: string): boolean {
  return tabId.startsWith(COLLECTION_TAB_PREFIX);
}

export function collectionTabId(collection: Collection): string {
  return `${COLLECTION_TAB_PREFIX}${collection}`;
}

/** The collection a collection tab shows, or null for an unknown one. */
export function collectionOf(tabId: string): Collection | null {
  if (!isCollectionTab(tabId)) return null;
  const name = tabId.slice(COLLECTION_TAB_PREFIX.length);
  return (COLLECTIONS as readonly string[]).includes(name) ? (name as Collection) : null;
}

export const COLLECTION_LABELS: Record<Collection, { title: string; description: string }> = {
  pages: { title: "All pages", description: "Every page in the workspace, wherever it lives." },
  folders: { title: "Folders", description: "The folders that hold your pages." },
  databases: { title: "Collections", description: "Tables of pages with properties and views." },
  canvases: { title: "Canvases", description: "Boards of cards, notes, shapes and connections." },
  templates: { title: "Templates", description: "Pages you start new pages from." },
  journal: { title: "Daily notes", description: "One page for each day you wrote." },
  tasks: { title: "Tasks", description: "Every to-do written on any page." },
  tags: { title: "Tags", description: "Every #tag and the pages that carry it." },
  notes: { title: "Canvas notes", description: "Sticky notes and text cards on your canvases." },
  images: { title: "Images", description: "Every picture placed on a page or canvas." },
  files: { title: "Files & media", description: "Attachments, PDFs, video and audio on your pages." },
  links: { title: "Links", description: "Web links, bookmarks and embeds on your pages and canvases." },
  code: { title: "Code", description: "Every code block, by language." },
  math: { title: "Equations", description: "Every equation written on a page." },
  blocks: { title: "Custom blocks", description: "Blocks added by plugins and custom block types." },
};

export function collectionTitle(tabId: string): string {
  const collection = collectionOf(tabId);
  return collection ? COLLECTION_LABELS[collection].title : "Library";
}
