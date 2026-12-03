// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { escapeHtml, renderTemplate, sanitizeCss, sanitizeHtml, TemplateError } from "./cellTemplate";

describe("renderTemplate", () => {
  it("prints escaped values and nested paths", () => {
    expect(renderTemplate("{{value}} / {{config.max}}", { value: "<b>", config: { max: 5 } })).toBe("&lt;b&gt; / 5");
    expect(renderTemplate("{{missing.deep}}|", {})).toBe("|");
  });

  it("supports if / else / unless with comparisons", () => {
    const t = "{{#if value >= 3}}high{{else}}low{{/if}}{{#unless empty}}!{{/unless}}";
    expect(renderTemplate(t, { value: 4, empty: false })).toBe("high!");
    expect(renderTemplate(t, { value: 1, empty: true })).toBe("low");
    expect(renderTemplate("{{#if a and !b}}y{{/if}}", { a: true, b: false })).toBe("y");
  });

  it("repeats with @number and compares to outer data", () => {
    const t = `{{#repeat config.max}}<i class="{{#if @number <= value}}on{{/if}}"></i>{{/repeat}}`;
    expect(renderTemplate(t, { value: 2, config: { max: 3 } })).toBe(`<i class="on"></i><i class="on"></i><i class=""></i>`);
  });

  it("iterates arrays with locals and else", () => {
    expect(renderTemplate("{{#each value}}{{@index}}:{{this}}{{#unless @last}},{{/unless}}{{/each}}", { value: ["a", "b"] })).toBe("0:a,1:b");
    expect(renderTemplate("{{#each value}}x{{else}}none{{/each}}", { value: [] })).toBe("none");
  });

  it("applies filters", () => {
    expect(renderTemplate("{{value | percent}}", { value: 0.425 })).toMatch(/^4[23]%$/);
    expect(renderTemplate("{{value | fixed:1}}", { value: 3.14159 })).toBe("3.1");
    expect(renderTemplate(`{{value | default:"—"}}`, { value: "" })).toBe("—");
    expect(renderTemplate("{{value | upper}}", { value: "ab" })).toBe("AB");
    expect(renderTemplate(`{{value | join:", "}}`, { value: [1, 2] })).toBe("1, 2");
  });

  it("rejects unbalanced blocks", () => {
    expect(() => renderTemplate("{{#if a}}x", {})).toThrow(TemplateError);
  });
});

describe("sanitizeHtml", () => {
  it("drops scripts, handlers and unsafe urls", () => {
    const out = sanitizeHtml(`<span onclick="x()">a</span><script>bad()</script><a href="javascript:x">l</a><img src="https://e.com/t.png">`);
    expect(out).not.toMatch(/onclick|script|javascript|e\.com/);
    expect(out).toContain("<span>a</span>");
  });

  it("keeps data attributes and safe links", () => {
    const out = sanitizeHtml(`<button data-value="3" data-toggle>★</button><a href="https://example.com">x</a>`);
    expect(out).toContain(`data-value="3"`);
    expect(out).toContain(`href="https://example.com"`);
    expect(out).toContain(`rel="noreferrer"`);
  });
});

describe("sanitizeCss", () => {
  it("removes imports and remote urls", () => {
    const out = sanitizeCss(`@import url(https://x.com/a.css); .a{background:url(https://x.com/i.png);color:red}`);
    expect(out).not.toContain("x.com");
    expect(out).toContain("color:red");
  });
});

// The tests run under Node, whose process.env.TZ sets the zone Date uses.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

describe("date filter", () => {
  it("shows a stored YYYY-MM-DD as that day west of UTC", () => {
    const previous = env.TZ;
    env.TZ = "America/New_York";
    try {
      const expected = new Date(2026, 11, 2).toLocaleDateString();
      // The timezone took effect: UTC midnight is still the 1st here.
      expect(new Date(Date.UTC(2026, 11, 2)).getDate()).toBe(1);
      expect(renderTemplate("{{value | date}}", { value: "2026-12-02" })).toBe(escapeHtml(expected));
      // Date property values carry their day in `start`.
      expect(renderTemplate("{{value | date}}", { value: { start: "2026-12-02", end: "2026-12-04" } })).toBe(escapeHtml(expected));
      expect(renderTemplate("{{value | date:\"long\"}}", { value: "2026-12-02" })).toBe(
        escapeHtml(new Date(2026, 11, 2).toLocaleDateString(undefined, { dateStyle: "long" })),
      );
      // Full timestamps are still parsed as written.
      const stamp = "2026-12-02T15:30:00Z";
      expect(renderTemplate("{{value | date}}", { value: stamp })).toBe(escapeHtml(new Date(Date.parse(stamp)).toLocaleDateString()));
      expect(renderTemplate("{{value | date}}", { value: "not a date" })).toBe("not a date");
      expect(renderTemplate("{{value | date}}", { value: { start: "" } })).toBe("");
    } finally {
      if (previous === undefined) delete env.TZ;
      else env.TZ = previous;
    }
  });
});
