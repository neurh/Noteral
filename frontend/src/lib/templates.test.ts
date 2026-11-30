import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import {
  dailyNoteTemplate,
  fillTemplateDoc,
  fillTemplateText,
  isTemplate,
  templatePageTitle,
  templatePages,
  templateValues,
} from "./templates";

function page(id: string, title: string, parentId = "", kind = "page", position = 0): PageMeta {
  return { id, title, parentId, kind, position, icon: "", cover: "", data: "", createdAt: "", updatedAt: "" } as unknown as PageMeta;
}

const pages = [
  page("f_t", "Templates", "", "folder", 1),
  page("t_meeting", "Meeting {{date}}", "f_t", "page", 2),
  page("t_daily", "Daily note", "f_t", "page", 1),
  page("t_db", "Tasks", "f_t", "database", 3),
  page("p_other", "Notes", "", "page", 2),
  page("p_nested", "Not a template", "t_meeting", "page", 0),
];

describe("templates", () => {
  it("lists pages directly inside the Templates folder in order", () => {
    expect(templatePages(pages).map((item) => item.id)).toEqual(["t_daily", "t_meeting"]);
    expect(templatePages(pages.filter((item) => item.id !== "f_t"))).toEqual([]);
  });

  it("finds the daily note template and tells templates apart", () => {
    expect(dailyNoteTemplate(pages)?.id).toBe("t_daily");
    expect(isTemplate(pages, pages[1])).toBe(true);
    expect(isTemplate(pages, pages[4])).toBe(false);
    expect(isTemplate(pages, pages[5])).toBe(false);
    expect(isTemplate(pages, undefined)).toBe(false);
  });

  it("fills placeholders and leaves unknown ones", () => {
    const values = templateValues(new Date(2026, 10, 30, 9, 5), new Date(2026, 0, 1));
    expect(values.date).toBe("2026-01-01");
    expect(values.yesterday).toBe("2025-12-31");
    expect(values.tomorrow).toBe("2026-01-02");
    expect(values.time).toBe("09:05");
    expect(fillTemplateText("Day {{ DATE }} · {{nope}}", values)).toBe("Day 2026-01-01 · {{nope}}");
  });

  it("titles a new page from the template title", () => {
    const values = { date: "2026-11-30" };
    expect(templatePageTitle(pages[1], values)).toBe("Meeting 2026-11-30");
    expect(templatePageTitle(pages[2], values)).toBe("Daily note");
  });

  it("copies a document with filled text and fresh block ids", () => {
    const doc = JSON.stringify([
      {
        id: "a",
        type: "heading",
        props: { level: 2 },
        content: [{ type: "text", text: "Notes for {{date}}", styles: {} }],
        children: [{ id: "b", type: "paragraph", props: {}, content: [{ type: "text", text: "{{title}}", styles: {} }], children: [] }],
      },
    ]);
    let n = 0;
    const out = JSON.parse(fillTemplateDoc(doc, { date: "2026-11-30", title: "Standup" }, () => `new${++n}`));
    expect(out[0].id).toBe("new1");
    expect(out[0].content[0].text).toBe("Notes for 2026-11-30");
    expect(out[0].props.level).toBe(2);
    expect(out[0].children[0].id).toBe("new2");
    expect(out[0].children[0].content[0].text).toBe("Standup");
  });

  it("returns an empty doc for unreadable JSON", () => {
    expect(fillTemplateDoc("{not json", {})).toBe("");
    expect(fillTemplateDoc('{"a":1}', {})).toBe("");
  });
});
