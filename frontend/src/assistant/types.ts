import type { Mention } from "./mentions";
import type { ModelConfig, ThinkingLevel } from "./models";

export type AssistantMode = "ask" | "edit" | "creator";

/** "awaiting": waiting for approval. "asking": the assistant asked the user a question (ui.ask). */
export type ToolStatus = "pending" | "awaiting" | "asking" | "running" | "done" | "error" | "declined";

export interface TextPart {
  type: "text";
  text: string;
}

/** Model reasoning shown collapsed; never sent back to the provider. */
export interface ThinkingPart {
  type: "thinking";
  text: string;
  /** Claude: signature that must accompany the block when it is sent back during tool use. */
  signature?: string;
  /** Claude: encrypted reasoning (redacted_thinking), echoed back as is. */
  redacted?: string;
  /** When the model started and stopped thinking (stamped by the app, for the timer). */
  startedAt?: number;
  endedAt?: number;
}

export interface ToolPart {
  type: "tool";
  /** Provider tool-call id (generated for providers that don't send one). */
  id: string;
  /** App API method name, e.g. "pages.create". */
  name: string;
  args: Record<string, unknown>;
  status: ToolStatus;
  /** JSON (or text) returned to the model. */
  result?: string;
  error?: string;
  /** Opaque provider data that must be echoed back (Gemini thought signatures). */
  signature?: string;
  startedAt?: number;
  endedAt?: number;
  /** agents.run: the sub-agent's progress and report. */
  agent?: AgentRun;
  /** sandbox.run on the system shell: where and how it runs (for the approval card and the timeline). */
  sandbox?: SystemRunInfo;
}

/** A sandbox.run call on the user's real shell. */
export interface SystemRunInfo {
  shell: "system";
  /** The shell program, e.g. /bin/zsh. */
  program: string;
  /** The chat's folder on disk (the working directory). */
  folder: string;
  confined: boolean;
  /** The confinement state in a sentence. */
  note: string;
}

/** sandbox.run's system shell: "ask" before each command, "always" run without asking, "off" built-in commands only. */
export type ShellAccess = "ask" | "always" | "off";

/** One tool call a sub-agent made (what the timeline shows of it). */
export interface AgentStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: ToolStatus;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  /** web.search: sources it found, for the source list. */
  sources?: { title: string; url: string }[];
}

/** A sub-agent started with agents.run: an independent read-only worker. */
export interface AgentRun {
  title: string;
  task: string;
  status: "running" | "done" | "error" | "stopped";
  steps: AgentStep[];
  /** What it is writing right now (live), then its final report. */
  text: string;
  startedAt: number;
  endedAt?: number;
  usage?: Usage;
}

export type Part = TextPart | ThinkingPart | ToolPart;

export interface Usage {
  input: number;
  output: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: Part[];
  createdAt: number;
  /** Assistant messages: which model answered. */
  model?: string;
  providerId?: string;
  usage?: Usage;
  error?: string;
  /** Set when the user stopped the response. */
  stopped?: boolean;
  /** When the response finished (for "worked for …"). */
  endedAt?: number;
  /** Older chats: the open page and selection sent with the message. */
  context?: { pageId?: string; pageTitle?: string; selection?: string };
  /** User messages: things the user mentioned with @ or by dragging, with the content read at send time. */
  mentions?: Mention[];
  /** User messages: files the user attached. */
  attachments?: Attachment[];
  /** Assistant messages: set while earlier messages are being summarized (auto-compact). */
  compacting?: boolean;
  /** Assistant messages: set while waiting to retry a request that failed (live status). */
  retrying?: { attempt: number; of: number; at: number; reason: "network" | "busy" | "empty"; error: string };
  /** Assistant messages: set while the run is waiting for the user to allow more steps (live status). */
  paused?: { steps: number; more: number };
  /** A summary that replaced earlier messages when the chat was compacted. */
  summary?: { messages: number; at: number; auto: boolean };
}

/**
 * A file attached to a user message. Images and PDFs are base64; text files are their text.
 * "file" is anything else (a zip, a spreadsheet…): it isn't sent to the model, only copied into
 * the chat's sandbox folder, where the assistant opens it with sandbox.run. Every attachment is
 * copied there on send (sandboxPath), and a "file"'s data is dropped once it's copied.
 */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "image" | "pdf" | "text" | "file";
  data: string;
  /** Where the file was copied in the chat's sandbox, e.g. "uploads/site.zip". */
  sandboxPath?: string;
}

export interface Chat {
  id: string;
  title: string;
  mode: AssistantMode;
  createdAt: number;
  updatedAt: number;
  providerId?: string;
  model?: string;
  messages: ChatMessage[];
  /** Methods the model loaded with tools.load (on top of the mode's core tools). */
  tools?: string[];
}

export interface AssistantSettings {
  providerId: string;
  model: string;
  mode: AssistantMode;
  /** Let the assistant search and read the web. */
  webAccess: boolean;
  /** "destructive": ask only for risky actions. "writes": ask before every change. */
  approval: "destructive" | "writes";
  maxSteps: number;
  maxTokens: number;
  temperature: number | null;
  /** Extra instructions appended to every system prompt. */
  instructions: string;
  /** Reasoning effort; models that don't offer the chosen level use their closest default. */
  thinking: ThinkingLevel;
  /** Per-model overrides keyed by "<providerId>/<model>". */
  models: Record<string, ModelConfig>;
  /** Context windows reported by providers, keyed like `models`. */
  discovered: Record<string, number>;
  /** Let the assistant start read-only sub-agents (agents.run) that work in parallel. */
  agents: boolean;
  /** How many sub-agents (and read-only lookups) run at the same time. */
  parallel: number;
  /** "auto": send core tools and let the model load more (cheaper). "all": send every tool each step. */
  toolLoading: "auto" | "all";
  /** Compact the chat automatically when the context is this full (percent; 0 = never). */
  autoCompact: number;
  /** Retry a request this many times when the stream fails for a passing reason (0 = never). */
  retries: number;
  /** Seconds to wait before each automatic retry. */
  retryDelay: number;
  /** Whether sandbox.run may use the real system shell, and whether each command needs approval. */
  shellAccess: ShellAccess;
}

export const DEFAULT_SETTINGS: AssistantSettings = {
  providerId: "",
  model: "",
  mode: "ask",
  webAccess: true,
  approval: "destructive",
  maxSteps: 24,
  maxTokens: 8192,
  temperature: null,
  instructions: "",
  thinking: "auto",
  models: {},
  discovered: {},
  agents: true,
  parallel: 4,
  toolLoading: "auto",
  autoCompact: 80,
  retries: 3,
  retryDelay: 10,
  shellAccess: "ask",
};

/** A tool in provider-neutral form. */
export interface ToolDef {
  /** Wire name (dots replaced), e.g. "pages__create". */
  wireName: string;
  method: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** What one streamed completion produced. */
export interface StepResult {
  parts: Part[];
  usage?: Usage;
  finish?: string;
}
