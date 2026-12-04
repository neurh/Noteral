import { LayoutTemplate } from "lucide-react";
import { useAppStore } from "../../store";
import { parseSchema } from "../../lib/database";
import { isDatabaseTemplate, setDefaultTemplate } from "../../lib/databaseTemplates";
import { pageFromState } from "../../lib/pageSelectors";
import { PageIcon } from "../PageIcon";
import { updateSchemaOf } from "./useDatabase";

/**
 * Shown on a page that is one of its database's templates, so it is never mistaken
 * for a row: names the database and offers to make it the default.
 */
export function DatabaseTemplateBanner({ pageId, databaseId }: { pageId: string; databaseId: string }) {
  const database = useAppStore((state) => pageFromState(state, databaseId));
  const page = useAppStore((state) => pageFromState(state, pageId));
  if (!database || !isDatabaseTemplate(page, database)) return null;
  const schema = parseSchema(database.data);
  const isDefault = schema.defaultTemplate === pageId;
  const name = database.title.trim() || "Untitled";
  return (
    <div className="db-template-banner" role="note">
      <LayoutTemplate size={15} aria-hidden />
      <span className="db-template-banner-text">
        You're editing a template in{" "}
        <button type="button" className="db-template-banner-db" onClick={() => void useAppStore.getState().selectPage(databaseId)} title={`Open ${name}`}>
          {database.icon ? <PageIcon value={database.icon} size={14} /> : null}
          {name}
        </button>
        . New rows made from it start with its properties and content.
      </span>
      <button
        type="button"
        className={`db-template-banner-action ${isDefault ? "is-on" : ""}`}
        aria-pressed={isDefault}
        title={isDefault ? "New rows start from this template. Click to start from an empty page instead." : "Start new rows in every view from this template"}
        onClick={() => updateSchemaOf(databaseId, (draft) => setDefaultTemplate(draft, isDefault ? "" : pageId))}
      >
        {isDefault ? "Default template" : "Set as default"}
      </button>
    </div>
  );
}
