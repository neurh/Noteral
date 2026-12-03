import { useCallback } from "react";
import { LayoutTemplate } from "lucide-react";
import { useAppStore } from "../store";
import type { PageMeta } from "../lib/api";
import { isTemplate, templatePages } from "../lib/templates";
import { PagePickerDialog } from "./PagePickerDialog";
import { pageFromState } from "../lib/pageSelectors";

/** "New page from template": pick a page from the Templates folder and start a new page from it. */
export function TemplatePickerDialog() {
  const open = useAppStore((state) => state.overlay === "templates");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const createFromTemplate = useAppStore((state) => state.createFromTemplate);
  const saveAsTemplate = useAppStore((state) => state.saveAsTemplate);
  const active = useAppStore((state) => {
    const page = pageFromState(state, state.activePageId);
    return page && page.kind === "page" && !isTemplate(state.pages, page) ? page : undefined;
  });
  const pages = useAppStore((state) => state.pages);
  const filter = useCallback((page: PageMeta) => isTemplate(pages, page), [pages]);
  // Only offered while there are no templates, so Enter never saves by accident once there are.
  const hasTemplates = templatePages(pages).length > 0;
  if (!open) return null;
  return (
    <PagePickerDialog
      open
      onClose={() => setOverlay(null)}
      onPick={(id) => void createFromTemplate(id)}
      title="New page from template"
      subtitle="Templates are the pages in your Templates folder. {{date}}, {{time}}, {{weekday}} and {{title}} are filled in."
      placeholder="Find a template…"
      filter={filter}
      emptyText="No templates yet. Open a page you'd like to reuse and choose Save as template."
      create={
        active && !hasTemplates
          ? {
              label: `Save "${active.title || "Untitled"}" as a template`,
              hint: "Copies it into the Templates folder",
              icon: <LayoutTemplate size={14} />,
              onCreate: () => void saveAsTemplate(active.id),
            }
          : undefined
      }
    />
  );
}
