// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TITLE_ID, defaultSchema, parseSchema, propertyIconValue, serializeSchema, type Property } from "../../lib/database";
import { boardColumnTint } from "./BoardView";
import { PropertyIcon } from "./parts";

afterEach(cleanup);

describe("property icons", () => {
  it("keeps a usable icon and drops anything else", () => {
    expect(propertyIconValue("  🚀 ")).toBe("🚀");
    expect(propertyIconValue("lucide:star")).toBe("lucide:star");
    expect(propertyIconValue("")).toBeUndefined();
    expect(propertyIconValue("   ")).toBeUndefined();
    expect(propertyIconValue(42)).toBeUndefined();
    expect(propertyIconValue(null)).toBeUndefined();
    expect(propertyIconValue("x".repeat(3000))).toBeUndefined();
  });

  it("parses icons from a stored schema and round-trips them", () => {
    const schema = defaultSchema();
    const raw = JSON.parse(serializeSchema(schema));
    raw.properties[0].icon = " lucide:flag ";
    if (raw.properties[1]) raw.properties[1].icon = 7;
    const parsed = parseSchema(JSON.stringify(raw));
    expect(parsed.properties[0].icon).toBe("lucide:flag");
    if (parsed.properties[1]) expect("icon" in parsed.properties[1]).toBe(false);
    expect(parseSchema(serializeSchema(parsed)).properties[0].icon).toBe("lucide:flag");
  });

  it("older schemas without icons still parse", () => {
    const parsed = parseSchema(JSON.stringify({ titleName: "Name", properties: [{ id: "p1", name: "Tags", type: "multiSelect", options: [] }], views: [] }));
    expect(parsed.properties[0].icon).toBeUndefined();
  });

  it("PropertyIcon shows the chosen icon, or the type icon when asked", () => {
    const property: Property = { id: "p1", name: "Mood", type: "text", icon: "🙂" };
    const { container, rerender } = render(<PropertyIcon property={property} />);
    expect(container.querySelector(".db-prop-icon.is-custom")?.textContent).toContain("🙂");
    rerender(<PropertyIcon property={property} typeOnly />);
    expect(container.querySelector(".is-custom")).toBeNull();
    expect(container.querySelector("svg.db-prop-icon")).not.toBeNull();
    rerender(<PropertyIcon property={{ id: TITLE_ID, name: "Name", type: "text" }} />);
    expect(container.querySelector(".is-custom")).toBeNull();
  });
});

describe("board column tint", () => {
  it("adds nothing when colour columns is off", () => {
    expect(boardColumnTint(false, "blue")).toBe("");
    expect(boardColumnTint(undefined, "red")).toBe("");
  });

  it("tints coloured columns and their cards", () => {
    expect(boardColumnTint(true, "blue").split(" ")).toEqual(["is-tinted", "tone-blue", "has-card-tint"]);
  });

  it("keeps cards neutral in the default / no-value column", () => {
    const classes = boardColumnTint(true, "default").split(" ");
    expect(classes).toContain("is-tinted");
    expect(classes).not.toContain("has-card-tint");
  });
});
