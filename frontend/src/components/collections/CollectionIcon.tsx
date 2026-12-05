import { Blocks, CalendarDays, Code2, FileText, Folder, Hash, Image, LayoutTemplate, Library, Link2, ListChecks, Paperclip, Presentation, Sigma, StickyNote, Table2, type LucideIcon } from "lucide-react";
import { collectionOf, type Collection } from "../../lib/collectionTab";

export const COLLECTION_ICONS: Record<Collection, LucideIcon> = {
  pages: FileText,
  folders: Folder,
  databases: Table2,
  // The same icon a canvas has in the page tree (KindIcon).
  canvases: Presentation,
  templates: LayoutTemplate,
  journal: CalendarDays,
  tasks: ListChecks,
  tags: Hash,
  notes: StickyNote,
  images: Image,
  files: Paperclip,
  links: Link2,
  code: Code2,
  math: Sigma,
  blocks: Blocks,
};

/** The icon of a collection tab (or of Collections itself). */
export function CollectionTabIcon({ tabId, size = 13, className }: { tabId: string; size?: number; className?: string }) {
  const collection = collectionOf(tabId);
  const Icon = collection ? COLLECTION_ICONS[collection] : Library;
  return <Icon size={size} className={className} />;
}
