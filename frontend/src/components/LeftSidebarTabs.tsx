import { CalendarDays, Clock, LayoutGrid, ListTree, Star, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import { CalendarPanel } from "./CalendarPanel";
import { CollectionsPanel } from "./collections/CollectionsPanel";
import { PageList } from "./PageList";
import { PageTree } from "./PageTree";
import type { SidebarTabMeta } from "./SidebarStack";
import { TrashView } from "./TrashView";

const LEFT_TABS: Record<string, { title: string; icon: typeof ListTree }> = {
  tree: { title: "Page tree", icon: ListTree },
  collections: { title: "Library", icon: LayoutGrid },
  favorites: { title: "Favorites", icon: Star },
  recent: { title: "Recent", icon: Clock },
  calendar: { title: "Calendar", icon: CalendarDays },
  trash: { title: "Trash", icon: Trash2 },
};

export function isLeftTab(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(LEFT_TABS, key);
}

/** Title and icon of a left sidebar tab. */
export function leftTabMeta(key: string): SidebarTabMeta {
  const info = LEFT_TABS[key] ?? { title: key, icon: ListTree };
  const Icon = info.icon;
  return { key, title: info.title, icon: <Icon size={15} /> };
}

/** The body of a page tab (tree, collections, favorites, recent, calendar, trash), in whichever sidebar shows it. */
export function LeftTabBody({ tabKey }: { tabKey: string }) {
  if (tabKey === "tree") return <PageTree />;
  if (tabKey === "collections") return <CollectionsPanel />;
  if (tabKey === "favorites") return <FavoritesList />;
  if (tabKey === "recent") return <RecentList />;
  if (tabKey === "calendar") return <CalendarPanel />;
  if (tabKey === "trash") return <TrashView />;
  return null;
}

function FavoritesList() {
  const favorites = useAppStore((state) => state.favorites);
  // Only the starred pages: PageList shows their edit times, so they still
  // follow saves, but saves to other pages don't re-render the list.
  const pages = useAppStore(useShallow((state) => state.pages.filter((page) => favorites.includes(page.id))));
  return <PageList pages={pages} empty="Star pages you want close at hand." />;
}

function RecentList() {
  const recent = useAppStore((state) => state.recent);
  return <PageList pages={recent} empty="Pages you open will appear here." />;
}
