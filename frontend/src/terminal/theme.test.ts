import { describe, expect, it } from "vitest";
import { luminance, mixColors, terminalTheme } from "./theme";

const tokens = (values: Record<string, string>) => (name: string) => values[name] ?? "";

describe("terminalTheme", () => {
  it("maps the light tokens", () => {
    const theme = terminalTheme(tokens({ "--bg": "#f7f3ec", "--text": "#2c2822", "--accent": "#b1533d", "--danger": "#b33d3d", "--selection": "#e8d5c8" }));
    expect(theme).toMatchObject({ background: "#f7f3ec", foreground: "#2c2822", cursor: "#b1533d", red: "#b33d3d", selectionBackground: "#e8d5c8" });
    // Light base: the ANSI "white" stays readable on the light page.
    expect(luminance(theme.white!)).toBeLessThan(luminance("#f7f3ec"));
  });

  it("switches to the dark palette on a dark background", () => {
    const light = terminalTheme(tokens({ "--bg": "#f7f3ec" }));
    const dark = terminalTheme(tokens({ "--bg": "#1d1b18", "--text": "#eee8de" }));
    expect(dark.background).toBe("#1d1b18");
    expect(dark.foreground).toBe("#eee8de");
    expect(dark.blue).not.toBe(light.blue);
  });

  it("mixes to hex", () => {
    expect(mixColors("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixColors("rgb(255, 0, 0)", "#000000", 1)).toBe("#ff0000");
  });
});
