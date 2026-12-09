// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SandboxShellInfo } from "./sandbox";
import type { ToolPart } from "./types";

const respond = vi.fn();
vi.mock("./store", () => ({
  useAssistant: (pick: (state: { respond: typeof respond }) => unknown) => pick({ respond }),
}));

const { ApprovalCard } = await import("./Activity");
const { SANDBOX_RUN_TOOL, SYSTEM_SHELL_KEY, approvalKey, gatesSystemRun, resolveShell, sandboxRunToolDef } = await import("./sandbox");
const { sandboxPromptLine } = await import("./prompt");

afterEach(() => {
  cleanup();
  respond.mockReset();
});

const confined: SandboxShellInfo = {
  available: true,
  shell: "/bin/zsh",
  confined: true,
  method: "bubblewrap",
  note: "confined (bubblewrap): writes only inside this folder; your home folder and the app's data are hidden; network on",
  os: "linux",
  folder: "/data/ai/sandboxes/chat1",
};
const open: SandboxShellInfo = { ...confined, confined: false, method: "", note: "not confined: the command runs with your user account's full access to files", os: "windows", shell: "powershell.exe" };

function systemCall(info: SandboxShellInfo, args: Record<string, unknown> = { command: "pip install requests" }): ToolPart {
  return {
    type: "tool",
    id: "call-1",
    name: SANDBOX_RUN_TOOL,
    args,
    status: "awaiting",
    sandbox: { shell: "system", program: info.shell, folder: info.folder, confined: info.confined, note: info.note },
  };
}

describe("choosing the shell", () => {
  it("defaults to the system shell when it exists and is allowed", () => {
    expect(resolveShell({ command: "ls" }, confined, "ask")).toBe("system");
    expect(resolveShell({ command: "ls" }, confined, "always")).toBe("system");
    expect(resolveShell({ command: "ls", shell: "builtin" }, confined, "ask")).toBe("builtin");
    expect(resolveShell({ command: "ls", shell: "system" }, confined, "off")).toBe("builtin");
    expect(resolveShell({ command: "ls", shell: "system" }, { ...confined, available: false }, "ask")).toBe("builtin");
    expect(resolveShell({ command: "ls" }, null, "ask")).toBe("builtin");
  });

  it("asks before every system command unless the user allowed them", () => {
    expect(gatesSystemRun("ask", [])).toBe(true);
    expect(gatesSystemRun(undefined, [SANDBOX_RUN_TOOL])).toBe(true);
    expect(gatesSystemRun("ask", [SYSTEM_SHELL_KEY])).toBe(false);
    expect(gatesSystemRun("always", [])).toBe(false);
  });

  it("keys 'Always in this chat' for system commands apart from the tool", () => {
    expect(approvalKey(systemCall(confined))).toBe(SYSTEM_SHELL_KEY);
    expect(approvalKey({ name: SANDBOX_RUN_TOOL })).toBe(SANDBOX_RUN_TOOL);
    expect(approvalKey({ name: "pages.create" })).toBe("pages.create");
  });
});

describe("what the model is told", () => {
  it("describes both shells and the confinement", () => {
    const def = sandboxRunToolDef(confined, "ask");
    expect(def.description).toContain('`shell: "system"`');
    expect(def.description).toContain('`shell: "builtin"`');
    expect(def.description).toContain("bubblewrap");
    expect(def.description).toContain("approves every system command");
    expect(def.description).not.toContain("not an OS shell");
    const props = (def.parameters as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props)).toEqual(["command", "stdin", "shell", "timeout"]);
  });

  it("falls back to the built-in commands alone", () => {
    for (const def of [sandboxRunToolDef(confined, "off"), sandboxRunToolDef(null, "ask")]) {
      expect(def.description).toContain("Only the built-in shell is available");
      expect(def.description).not.toContain('`shell: "system"`');
      expect(Object.keys((def.parameters as { properties: Record<string, unknown> }).properties)).toEqual(["command", "stdin"]);
    }
  });

  it("warns when the shell isn't confined", () => {
    expect(sandboxRunToolDef(open, "always").description).toContain("Never change anything outside the folder");
    expect(sandboxRunToolDef(open, "always").description).toContain("without asking");
    const line = sandboxPromptLine({ program: open.shell, os: open.os, confined: false, note: open.note, ask: true });
    expect(line).toContain("never touch anything outside the folder");
    expect(line).toContain("approves each system command");
    expect(sandboxPromptLine(null)).toContain("not an OS shell");
  });
});

describe("approving a system command", () => {
  it("shows the command, the folder and the confinement, and runs on Run", () => {
    render(<ApprovalCard tool={systemCall(confined)} />);
    expect(screen.getByRole("alertdialog", { name: /run a command on your computer/i })).toBeTruthy();
    expect(screen.getByText("pip install requests")).toBeTruthy();
    expect(screen.getByText(confined.folder)).toBeTruthy();
    expect(screen.getByText(/^Confined \(bubblewrap\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(respond).toHaveBeenCalledWith("call-1", true);
  });

  it("allows every system command in the chat, or declines", () => {
    render(<ApprovalCard tool={systemCall(confined)} />);
    fireEvent.click(screen.getByRole("button", { name: "Always in this chat" }));
    expect(respond).toHaveBeenLastCalledWith("call-1", true, true);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(respond).toHaveBeenLastCalledWith("call-1", false);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(respond).toHaveBeenLastCalledWith("call-1", false);
  });

  it("marks an unconfined shell as dangerous", () => {
    render(<ApprovalCard tool={systemCall(open, { command: "npm i -g x", stdin: "a\nb" })} />);
    const card = screen.getByRole("alertdialog");
    expect(card.className).toContain("is-danger");
    expect(screen.getByText("Runs in powershell.exe · not confined")).toBeTruthy();
    expect(screen.getByText(/full access to files/i)).toBeTruthy();
    expect(screen.getByText("Input · 2 lines")).toBeTruthy();
  });
});
