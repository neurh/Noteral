/**
 * The AI button's ⌄ menu (top bar, right of the search box): one-click prompts for the
 * open page, starters that prefill the composer, chat shortcuts, and items plugins add to
 * the "assistant" menu slot.
 */
import { contributedMenuEntries } from "../components/ContributedMenuItems";
import { CANVAS_AI_ACTIONS } from "../components/canvas/canvasAi";
import { canvasHost } from "../components/canvas/canvasBridge";
import type { PopupMenuItem } from "../lib/popups";
import { useAppStore } from "../store";
import { useComposer } from "./Composer";
import { toggleAssistant } from "./open";
import { useAssistant } from "./store";
import type { Mention } from "./mentions";
import type { AssistantMode } from "./types";

function focusComposer(caretAtEnd = true) {
  window.setTimeout(() => {
    const input = document.querySelector<HTMLTextAreaElement>(".assistant-input textarea");
    if (!input) return;
    input.focus();
    if (caretAtEnd) input.setSelectionRange(input.value.length, input.value.length);
  }, 80);
}

function needMode(mode: AssistantMode) {
  const assistant = useAssistant.getState();
  const rank: Record<AssistantMode, number> = { ask: 0, edit: 1, creator: 2 };
  if (rank[assistant.settings.mode] < rank[mode]) assistant.setMode(mode);
}

/** Open the assistant and send a prompt right away. */
export function sendToAssistant(prompt: string, mode: AssistantMode = "ask", mentions: Mention[] = []) {
  toggleAssistant(true);
  void (async () => {
    await useAssistant.getState().init();
    needMode(mode);
    await useAssistant.getState().send(prompt, mentions);
  })().catch((error: unknown) => useAppStore.getState().notify(error instanceof Error ? error.message : String(error), "error"));
}

/** Open the assistant with the composer prefilled, for the user to finish. */
export function draftInAssistant(text: string, mode?: AssistantMode, mentions: Mention[] = []) {
  toggleAssistant(true);
  if (mode) needMode(mode);
  if (mentions.length) useComposer.getState().addMentions(mentions);
  useComposer.getState().setDraft(text);
  focusComposer();
}

/** Icons (lucide names) for the canvas actions, shared by this menu and the canvas's AI menu. */
export const CANVAS_AI_ICONS: Record<string, string> = {
  brainstorm: "lightbulb",
  mindmap: "network",
  flow: "workflow",
  kanban: "columns-3",
  timeline: "chart-gantt",
  swot: "grid-2x2",
  template: "layout-template",
  "save-template": "bookmark-plus",
  "summarize-all": "align-left",
  "organize-all": "frame",
  "connect-all": "waypoints",
  "next-all": "list-todo",
};

const canvasHasCards = (pageId: string) => (canvasHost(pageId)?.read().nodes.length ?? 0) > 0;

/** The top-bar menu's section for a canvas: board-wide actions and topic starters. */
function canvasItems(empty: boolean): PopupMenuItem[] {
  const board = CANVAS_AI_ACTIONS.filter((action) => !action.selection && !action.draft);
  const make = CANVAS_AI_ACTIONS.filter((action) => action.draft);
  return [
    { type: "header", label: "This canvas" },
    ...board.map((action): PopupMenuItem => ({ id: `canvas-${action.id}`, label: action.label, icon: CANVAS_AI_ICONS[action.id], disabled: empty, run: () => sendToAssistant(action.prompt, "edit") })),
    { type: "separator" },
    { type: "header", label: "Make on the canvas" },
    ...make.map((action): PopupMenuItem => ({ id: `canvas-${action.id}`, label: action.label, icon: CANVAS_AI_ICONS[action.id], run: () => draftInAssistant(action.prompt, "edit") })),
  ];
}

export function assistantQuickActions(): PopupMenuItem[] {
  const state = useAppStore.getState();
  const page = state.pages.find((item) => item.id === state.activePageId);
  const onCanvas = page?.kind === "canvas";
  const onPage = Boolean(page && page.kind !== "database" && page.kind !== "folder" && !onCanvas);
  const onDatabase = page?.kind === "database";
  const items: PopupMenuItem[] = [
    { id: "new", label: "New chat", icon: "square-pen", run: () => {
      useAssistant.getState().newChat();
      toggleAssistant(true);
    } },
    { id: "ask", label: onCanvas ? "Ask about this canvas…" : "Ask about this page…", icon: "message-circle-question", disabled: !page, run: () => draftInAssistant(onCanvas ? "About the open canvas: " : "About this page: ", onCanvas ? "edit" : undefined) },
    { type: "separator" },
    ...(onCanvas ? [...canvasItems(!canvasHasCards(page.id)), { type: "separator" } as PopupMenuItem] : []),
    { type: "header", label: "This page" },
    { id: "summarize", label: "Summarize", icon: "align-left", disabled: !onPage, run: () => sendToAssistant("Summarize the open page in a few short bullet points.") },
    { id: "todos", label: "Pull out action items", icon: "list-todo", disabled: !onPage, run: () => sendToAssistant("List every action item in the open page as a checklist, with owners and dates when they're mentioned.") },
    { id: "fix", label: "Fix spelling and grammar", icon: "spell-check", disabled: !onPage, run: () => sendToAssistant("Fix spelling and grammar in the open page. Keep the wording and formatting otherwise unchanged.", "edit") },
    {
      label: "Rewrite…",
      icon: "replace",
      disabled: !onPage,
      children: [
        { id: "rewrite-short", label: "Shorter", run: () => sendToAssistant("Rewrite the open page to be about half as long, keeping every key point.", "edit") },
        { id: "rewrite-clear", label: "Clearer", run: () => sendToAssistant("Rewrite the open page in plainer, clearer language. Keep its structure.", "edit") },
        { id: "rewrite-formal", label: "More formal", run: () => sendToAssistant("Rewrite the open page in a more formal, professional tone.", "edit") },
        { id: "rewrite-casual", label: "More casual", run: () => sendToAssistant("Rewrite the open page in a friendlier, more casual tone.", "edit") },
        { type: "separator" },
        { id: "rewrite-custom", label: "Custom…", run: () => draftInAssistant("Rewrite the open page so that ", "edit") },
      ],
    },
    { id: "translate", label: "Translate…", icon: "languages", disabled: !onPage, run: () => draftInAssistant("Translate the open page into ", "edit") },
    { id: "continue", label: "Continue writing", icon: "pen-line", disabled: !onPage, run: () => sendToAssistant("Continue writing the open page from where it ends, in the same voice. Add a few paragraphs at the end.", "edit") },
    ...(onDatabase
      ? [
          { id: "db-insights", label: "Find patterns in this collection", icon: "chart-no-axes-column", run: () => sendToAssistant("Look through the open database and tell me the notable patterns, outliers and totals.") },
        ]
      : []),
    { type: "separator" },
    { type: "header", label: "Create" },
    { id: "outline", label: "Draft an outline…", icon: "list-tree", run: () => draftInAssistant("Draft an outline into the page about ", "edit") },
    { id: "table", label: "Create a collection…", icon: "table-2", run: () => draftInAssistant("Create a collection for ", "edit") },
    { id: "widget", label: "Build a widget…", icon: "layout-panel-left", run: () => draftInAssistant("Add a widget that ", "creator") },
    { id: "theme", label: "Restyle the app…", icon: "palette", run: () => draftInAssistant("Restyle the app to look ", "creator") },
    { id: "background", label: "Give this page a background…", icon: "image", disabled: !page, run: () => draftInAssistant("Give the open page a background: ", "creator") },
  ];
  const contributed = contributedMenuEntries({ menu: "assistant", ...(page ? { pageId: page.id, kind: page.kind ?? "page" } : {}) });
  if (contributed.length) items.push({ type: "separator" }, ...contributed);
  items.push(
    { type: "separator" },
    { id: "history", label: "Chat history", icon: "history", run: () => {
      toggleAssistant(true);
      useAssistant.getState().setView("history");
    } },
    { id: "settings", label: "Assistant settings", icon: "sliders-horizontal", run: () => {
      toggleAssistant(true);
      useAssistant.getState().setView("providers");
    } },
  );
  return items;
}
