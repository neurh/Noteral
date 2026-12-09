import { describe, expect, it } from "vitest";
import { parseShownFiles, showFilesResult, shownFilesOf } from "./builtins";
import { buildTree, delimiterFor, findMatches, formatBytes, hexLines, kindLabel, kindOf, languageOf, lockedHtml, looksLikeText, parseDelimited } from "./fileKinds";
import { parseRunResult, runResultText, textToBase64, base64ToBytes, uploadPath } from "./sandbox";
import { bytesToBase64, memberDoc, sandboxDoc, shownDoc, useFileViewer, zipNameFor } from "./viewer";
import { toolHint } from "./tools";
import type { ToolPart } from "./types";

describe("file kinds", () => {
  it("picks a previewer from the name, the type or the bytes", () => {
    expect(kindOf("notes.md")).toBe("markdown");
    expect(kindOf("main.go")).toBe("code");
    expect(kindOf("data.csv")).toBe("csv");
    expect(kindOf("data.tsv")).toBe("csv");
    expect(kindOf("config.json")).toBe("json");
    expect(kindOf("logo.svg")).toBe("svg");
    expect(kindOf("photo.JPG")).toBe("image");
    expect(kindOf("bundle.zip")).toBe("archive");
    expect(kindOf("site.tar.gz")).toBe("archive");
    expect(kindOf("paper.pdf")).toBe("pdf");
    expect(kindOf("page.html")).toBe("html");
    expect(kindOf("song.mp3")).toBe("audio");
    expect(kindOf("clip.mp4")).toBe("video");
    expect(kindOf("README", "", new TextEncoder().encode("plain words\n"))).toBe("text");
    expect(kindOf("blob.bin", "", new Uint8Array([0, 1, 2, 255, 0]))).toBe("binary");
    expect(kindOf("noext", "image/png")).toBe("image");
  });

  it("tells text from binary", () => {
    expect(looksLikeText(new TextEncoder().encode("héllo – ünïcode\n"))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d]))).toBe(false);
  });

  it("maps code to a highlighter language", () => {
    expect(languageOf("app.tsx")).toBe("tsx");
    expect(languageOf("script.py")).toBe("python");
  });

  it("formats sizes and labels", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(-1)).toBe("");
    expect(kindLabel("csv", "a.csv")).toBe("CSV table");
    expect(kindLabel("archive", "a.zip")).toBe("ZIP archive");
  });

  it("parses CSV with quotes, escaped quotes and newlines in cells", () => {
    const { rows, more } = parseDelimited('name,note\n"Smith, J","said ""hi""\nthen left"\nLee,ok\n', ",");
    expect(rows).toEqual([
      ["name", "note"],
      ["Smith, J", 'said "hi"\nthen left'],
      ["Lee", "ok"],
    ]);
    expect(more).toBe(false);
    expect(parseDelimited("a\nb\nc\nd", ",", 2)).toEqual({ rows: [["a"], ["b"]], more: true });
    expect(delimiterFor("x.tsv", "a\tb")).toBe("\t");
    expect(delimiterFor("x.csv", "a;b;c\n1;2;3")).toBe(";");
  });

  it("dumps bytes as hex with an ASCII column", () => {
    const [line] = hexLines(new TextEncoder().encode("Hi!"));
    expect(line.startsWith("00000000  48 69 21")).toBe(true);
    expect(line.endsWith("Hi!")).toBe(true);
  });

  it("finds every match, case-insensitively", () => {
    expect(findMatches("Foo foo FOO", "foo")).toEqual([
      [0, 3],
      [4, 7],
      [8, 11],
    ]);
    expect(findMatches("abc", "")).toEqual([]);
  });

  it("locks HTML previews down so they can't load app files or the network", () => {
    const page = lockedHtml('<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body>x</body></html>');
    expect(page.startsWith("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'")).toBe(true);
    expect(lockedHtml("<!DOCTYPE html><p>x</p>")).toMatch(/^<!DOCTYPE html><meta http-equiv/);
    expect(lockedHtml("<p>x</p>")).toMatch(/^<meta http-equiv="Content-Security-Policy"/);
  });

  it("builds a sorted tree with folders first and made-up parents", () => {
    const tree = buildTree([
      { path: "b.txt", dir: false, size: 3 },
      { path: "out/report.csv", dir: false, size: 10 },
      { path: "out/img/2.png", dir: false, size: 5 },
      { path: "a.txt", dir: false, size: 1 },
    ]);
    expect(tree.map((node) => node.name)).toEqual(["out", "a.txt", "b.txt"]);
    expect(tree[0].size).toBe(15);
    expect(tree[0].children.map((node) => node.name)).toEqual(["img", "report.csv"]);
  });
});

describe("sandbox helpers", () => {
  it("round-trips run results", () => {
    const raw = runResultText({ command: "ls", output: "a\nb\n", exitCode: 0, truncated: true, changed: ["a"], cwd: "", millis: 3, shell: "builtin", confined: true });
    expect(parseRunResult(raw)).toEqual({ exitCode: 0, output: "a\nb\n", truncated: true, changed: ["a"] });
    const system = runResultText({ command: "pip install x", output: "ok\n", exitCode: 0, truncated: false, changed: [], cwd: "", millis: 9, shell: "system", confined: true, confinement: "confined (bubblewrap)" });
    expect(parseRunResult(system)).toEqual({ exitCode: 0, output: "ok\n", truncated: false, changed: [], shell: "system", confinement: "confined (bubblewrap)" });
    expect(parseRunResult("not json")).toBeNull();
    expect(parseRunResult(JSON.stringify({ output: "x" }))).toBeNull();
  });

  it("puts attachments under uploads/ with safe names", () => {
    expect(uploadPath("report.pdf")).toBe("uploads/report.pdf");
    expect(uploadPath("../../etc/passwd")).toBe("uploads/passwd");
    expect(uploadPath("C:\\Users\\me\\a:b.txt")).toBe("uploads/a_b.txt");
    expect(uploadPath(".hidden")).toBe("uploads/_hidden");
  });

  it("encodes unicode text as base64 and back", () => {
    const text = "zip → ünïcode ✓";
    expect(new TextDecoder().decode(base64ToBytes(textToBase64(text)))).toBe(text);
    expect(bytesToBase64(new Uint8Array([0, 255, 16]))).toBe("AP8Q");
  });
});

describe("assistant.showFiles with sandbox paths", () => {
  it("accepts a sandbox path without content", () => {
    const [file] = parseShownFiles({ files: [{ path: "./out/report.csv", description: "The cleaned table" }] });
    expect(file).toMatchObject({ name: "report.csv", path: "out/report.csv", mimeType: "text/csv", size: -1, description: "The cleaned table" });
  });

  it("refuses paths that leave the sandbox", () => {
    expect(() => parseShownFiles({ files: [{ path: "../secret.txt" }] })).toThrow(/inside the sandbox/);
    expect(() => parseShownFiles({ files: [{ path: "C:/Windows/win.ini" }] })).toThrow(/inside the sandbox/);
  });

  it("tells the model to use the sandbox for big files", () => {
    const big = "x".repeat(8 * 1024 * 1024 + 1);
    expect(() => parseShownFiles({ files: [{ name: "big.txt", content: big }] })).toThrow(/sandbox folder/);
  });

  it("names sandbox files in the step hint", () => {
    expect(toolHint("assistant.showFiles", { files: [{ path: "out/summary.md" }, { name: "a.txt", content: "x" }] })).toBe("summary.md, a.txt");
  });

  it("takes sizes and folders from the call's result", () => {
    const files = parseShownFiles({ files: [{ path: "site" }, { name: "a.txt", content: "hi" }] });
    const result = showFilesResult(files, [{ size: 4096, dir: true }, undefined]);
    const tool = { id: "t1", name: "assistant.showFiles", status: "done", args: { files: [{ path: "site" }, { name: "a.txt", content: "hi" }] }, result } as unknown as ToolPart;
    const shown = shownFilesOf(tool);
    expect(shown[0]).toMatchObject({ path: "site", size: 4096, folder: true });
    expect(shown[1]).toMatchObject({ name: "a.txt", size: 2 });
  });
});

describe("viewer documents", () => {
  it("keys sandbox files by path so cards and the tree share tabs", () => {
    const [file] = parseShownFiles({ files: [{ path: "out/a.csv" }] });
    expect(shownDoc(file, "t1:0").key).toBe(sandboxDoc("out/a.csv", 1).key);
    const member = memberDoc(sandboxDoc("site.zip", 100), { name: "docs/index.html", size: 12, dir: false } as never);
    expect(member).toMatchObject({ name: "index.html", where: "site.zip › docs/index.html" });
  });

  it("names the zip after the files", () => {
    expect(zipNameFor([sandboxDoc("report.csv", 1)])).toBe("report.zip");
    expect(zipNameFor([sandboxDoc("report.csv", 1), sandboxDoc("report.json", 1)])).toBe("report.zip");
    expect(zipNameFor([sandboxDoc("a.csv", 1), sandboxDoc("b.csv", 1)])).toBe("files.zip");
  });

  it("opens, dedupes and closes tabs", () => {
    const viewer = useFileViewer.getState();
    const a = sandboxDoc("a.txt", 1);
    const b = sandboxDoc("b.txt", 1);
    viewer.openViewer("chat-1234", { shown: [a], select: a });
    useFileViewer.getState().openTab(b);
    useFileViewer.getState().openTab(a);
    expect(useFileViewer.getState().tabs.map((tab) => tab.key)).toEqual([a.key, b.key]);
    expect(useFileViewer.getState().active).toBe(a.key);
    useFileViewer.getState().closeTab(a.key);
    expect(useFileViewer.getState().active).toBe(b.key);
    useFileViewer.getState().prune(new Set());
    expect(useFileViewer.getState().tabs).toEqual([]);
    useFileViewer.getState().close();
    expect(useFileViewer.getState().open).toBe(false);
  });
});
