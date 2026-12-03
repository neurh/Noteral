import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, accentColors, isDefaultAppearance, normalizeAppearance, renderAppearance } from "./appearance";
import { normalizeCustomizations, renderCustomizations } from "./customizations";

describe("appearance", () => {
  it("drops the defaults and bad values", () => {
    expect(normalizeAppearance(undefined)).toBeUndefined();
    expect(normalizeAppearance({ ...DEFAULT_APPEARANCE })).toBeUndefined();
    expect(normalizeAppearance({ accent: "nope", light: "neon", corners: "huge", contrast: "yes" })).toBeUndefined();
    expect(normalizeAppearance({ accent: "#3E63DD" })).toMatchObject({ accent: "#3e63dd", light: "paper" });
    expect(normalizeAppearance({ accent: "blue", panels: "flush" })).toMatchObject({ accent: "blue", panels: "flush" });
    expect(normalizeAppearance({ accent: "red; }" })).toBeUndefined();
    expect(isDefaultAppearance(undefined)).toBe(true);
  });

  it("renders nothing at the defaults", () => {
    expect(renderAppearance(undefined)).toBe("");
    expect(renderAppearance({ ...DEFAULT_APPEARANCE })).toBe("");
  });

  it("renders accent, palette and shape picks", () => {
    const css = renderAppearance({ ...DEFAULT_APPEARANCE, accent: "blue", dark: "black", corners: "round", spacing: "compact", panels: "flush", contrast: true });
    expect(css).toContain(":root[data-theme=\"dark\"]");
    expect(css).toContain(":root:not([data-theme=\"dark\"])");
    expect(css).toContain(`--accent: ${accentColors("blue").light}`);
    expect(css).toContain(`--accent-on-dark: ${accentColors("blue").dark}`);
    expect(css).toMatch(/--radius-md: 14px/);
    expect(css).toMatch(/--topbar-h: 40px/);
    expect(css).toContain(".app-body");
    expect(css).not.toMatch(/[<>]|url\(/);
  });

  it("gives a custom colour a lighter dark shade", () => {
    const colors = accentColors("#336699");
    expect(colors.light).toBe("#336699");
    expect(colors.dark).toContain("color-mix");
  });

  it("lives in the customizations document, under the user's own tokens", () => {
    const doc = normalizeCustomizations({ appearance: { accent: "green" }, tokens: { light: { accent: "#123456" }, dark: {} } });
    expect(doc.appearance?.accent).toBe("green");
    const css = renderCustomizations(doc);
    expect(css.indexOf(accentColors("green").light)).toBeLessThan(css.indexOf("#123456"));
    expect(normalizeCustomizations({}).appearance).toBeUndefined();
  });
});
