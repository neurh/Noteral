import { describe, expect, it } from "vitest";
import { askQuestionsOf } from "../lib/dialogs";
import { combineRounds } from "../components/AskRounds";
import { layoutReply } from "./Activity";
import { SHOW_FILES_TOOL, parseMode, parseShownFiles, safeFileName, shownFilesOf, switchModeToolDef } from "./builtins";
import type { ToolPart } from "./types";

describe("assistant.showFiles", () => {
  it("validates files, guesses types and measures size", () => {
    const [csv, png] = parseShownFiles({
      files: [
        { name: "report.csv", content: "a,b\n1,2" },
        { name: "dot.png", content: "iVBORw0KGgo=", encoding: "base64" },
      ],
    });
    expect(csv).toMatchObject({ name: "report.csv", encoding: "text", mimeType: "text/csv", size: 7 });
    expect(png).toMatchObject({ encoding: "base64", mimeType: "image/png", size: 8 });
  });

  it("rejects bad input with messages the model can act on", () => {
    expect(() => parseShownFiles({})).toThrow(/at least one file/);
    expect(() => parseShownFiles({ files: [{ name: "x.bin", content: "not base64!", encoding: "base64" }] })).toThrow(/base64/);
    expect(() => parseShownFiles({ files: [{ content: "x" }] })).toThrow(/name is required/);
  });

  it("strips paths and unsafe characters from names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName('a<b>:c?.txt')).toBe("abc.txt");
    expect(safeFileName("...")).toBe("file.txt");
  });

  it("puts finished calls' files in the reply layout", () => {
    const tool: ToolPart = { type: "tool", id: "t1", name: SHOW_FILES_TOOL, args: { files: [{ name: "a.md", content: "# A" }] }, status: "done" };
    const layout = layoutReply([tool, { type: "text", text: "Here it is." }]);
    expect(layout.files).toEqual([tool]);
    expect(shownFilesOf(tool)).toHaveLength(1);
    expect(shownFilesOf({ ...tool, status: "error" })).toHaveLength(0);
  });
});

describe("assistant.switchMode", () => {
  it("offers only the other modes", () => {
    const def = switchModeToolDef("ask");
    const mode = (def.parameters as { properties: { mode: { enum: string[] } } }).properties.mode;
    expect(mode.enum).toEqual(["edit", "creator"]);
  });

  it("parses mode ids", () => {
    expect(parseMode("creator")).toBe("creator");
    expect(parseMode("admin")).toBeNull();
  });
});

describe("ui.ask rounds", () => {
  it("reads several questions, or the single top-level one", () => {
    expect(askQuestionsOf({ question: "Name?" })).toHaveLength(1);
    const rounds = askQuestionsOf({ questions: [{ question: "Color?", options: [{ label: "Red" }, { label: " " }] }, { question: "" }, { question: "Size?", allowText: false }] });
    expect(rounds.map((item) => item.question)).toEqual(["Color?", "Size?"]);
    expect(rounds[0].options).toEqual([{ id: "0", label: "Red" }]);
    // No options: typing is always allowed.
    expect(rounds[1].allowText).toBe(true);
  });

  it("combines round answers", () => {
    const answer = combineRounds([
      { question: "Color?", answer: "Red", choices: ["Red"], cancelled: false },
      { question: "Size?", answer: "", choices: [], cancelled: true },
    ]);
    expect(answer.answer).toBe("Color?: Red\nSize?: (skipped)");
    expect(answer.choices).toEqual(["Red"]);
    expect(answer.cancelled).toBe(false);
    expect(answer.answers).toHaveLength(2);
  });
});
