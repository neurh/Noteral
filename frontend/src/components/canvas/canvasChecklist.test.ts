import { describe, expect, it } from "vitest";
import { formatChecklist, parseChecklist, taskProgress, toggleTask } from "./canvasModel";

describe("to-do cards", () => {
  it("reads a new to-do card as a titled list with one empty item", () => {
    expect(parseChecklist("**To do**\n- [ ] ")).toEqual({ title: "To do", items: [{ checked: false, text: "", indent: 0 }] });
  });

  it("reads plain, bold and heading titles, ticks and nesting", () => {
    expect(parseChecklist("Groceries\n- [x] Milk\n  - [ ] Oat\n- [ ] Bread")).toEqual({
      title: "Groceries",
      items: [
        { checked: true, text: "Milk", indent: 0 },
        { checked: false, text: "Oat", indent: 1 },
        { checked: false, text: "Bread", indent: 0 },
      ],
    });
    expect(parseChecklist("## Trip\n- [X] Pack")?.title).toBe("Trip");
    expect(parseChecklist("- [ ] untitled")?.title).toBe("");
  });

  it("leaves any other card to the Markdown editor", () => {
    expect(parseChecklist("Just a thought")).toBeNull();
    expect(parseChecklist("**To do**\n- [ ] a\nsome prose")).toBeNull();
    expect(parseChecklist("- plain bullet")).toBeNull();
    expect(parseChecklist("```\n- [ ] code\n```")).toBeNull();
    expect(parseChecklist("")).toBeNull();
  });

  it("writes the list back as Markdown that ticks and counts the same", () => {
    const text = formatChecklist({
      title: "Launch",
      items: [
        { checked: true, text: "Draft post", indent: 0 },
        { checked: false, text: "Review", indent: 1 },
        { checked: false, text: "", indent: 0 },
      ],
    });
    expect(text).toBe("**Launch**\n- [x] Draft post\n  - [ ] Review\n- [ ] ");
    expect(parseChecklist(text)?.items).toHaveLength(3);
    expect(taskProgress(text)).toEqual({ done: 1, total: 3 });
    expect(toggleTask(text, 1)).toBe("**Launch**\n- [x] Draft post\n  - [x] Review\n- [ ] ");
  });

  it("keeps the trailing space a user is typing", () => {
    const text = formatChecklist({ title: "", items: [{ checked: false, text: "buy ", indent: 0 }] });
    expect(text).toBe("- [ ] buy ");
  });
});
