import { describe, expect, it } from "vitest";
import { DEFAULT_CUSTOM_VIEW, newView, type DatabaseSchema, type Property } from "../../lib/database";
import { KIT_CLASSES } from "../../lib/viewFrame";
import { PRELUDE } from "./CustomView";
import { CUSTOM_VIEW_API, customViewMention, customViewPrompt, customViewReference } from "./customViewApi";

function schema(): DatabaseSchema {
  const value: DatabaseSchema = {
    version: 1,
    titleName: "Name",
    properties: [
      { id: "status", name: "Status", type: "status", options: [{ id: "todo", name: "Todo", color: "gray" }, { id: "done", name: "Done", color: "green" }] },
      { id: "due", name: "Due", type: "date" },
      { id: "score", name: "Score", type: "formula", formula: "1", resultType: "number" },
    ] as Property[],
    views: [],
  };
  const view = newView("custom", value, "Cards");
  view.hidden = ["due"];
  value.views = [view];
  return value;
}

describe("custom view API", () => {
  it("documents exactly what the frame's prelude defines", () => {
    const defined = [...PRELUDE.matchAll(/(?:get )?([a-zA-Z]+)(?:\(\)\{return data\(\)|:function)/g)].map((match) => match[1]);
    expect(new Set(defined)).toEqual(new Set(CUSTOM_VIEW_API.map((entry) => entry.name)));
  });

  it("reads the kit's classes from the kit", () => {
    expect(KIT_CLASSES).toEqual(expect.arrayContaining(["n-btn", "n-card", "n-list", "n-item", "n-chip", "n-muted"]));
    expect(customViewReference()).toContain(`Kit classes: ${KIT_CLASSES.join(", ")}`);
  });

  it("builds a prompt for any AI from the API, the collection and the code", () => {
    const value = schema();
    const prompt = customViewPrompt({ name: "Tasks", schema: value, view: value.views[0], code: "<p>Hi</p>" });
    expect(prompt).toMatch(/^You are helping me build a custom view/);
    expect(prompt).toContain("Before you write any code, ask me what I want");
    for (const entry of CUSTOM_VIEW_API) expect(prompt).toContain(entry.usage);
    expect(prompt).toContain('- "Name": title');
    expect(prompt).toContain('- "Status": status — options: Todo, Done');
    expect(prompt).toContain('- "Due": date (hidden in this view');
    expect(prompt).toContain('- "Score": formula:number (read-only)');
    expect(prompt).toContain("```html\n<p>Hi</p>\n```");
    expect(prompt).toContain("Content-Security-Policy");
    expect(customViewPrompt({ name: "Tasks", schema: value, view: value.views[0], code: DEFAULT_CUSTOM_VIEW })).toContain("still has the starter code");
  });

  it("gives the sidebar assistant the ids, the API and the code as a mention", () => {
    const value = schema();
    const view = value.views[0];
    const mention = customViewMention({ databaseId: "db1", name: "Tasks", schema: value, view, code: "x".repeat(5000) });
    expect(mention.kind).toBe("text");
    expect(mention.label).toBe("Cards (custom view)");
    expect(mention.content).toContain(`databaseId db1, viewId ${view.id}`);
    expect(mention.content).toContain("databases.updateView");
    expect(mention.content).toContain("noteral.database.onChange(fn)");
    expect(mention.content).toContain("first 4000 characters");
    // Fits in a mention's 8000 characters, so nothing important is clipped.
    expect(mention.content!.length).toBeLessThan(8000);
  });
});
