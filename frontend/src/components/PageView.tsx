import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, insertOrUpdateBlockForSlashMenu, type Block, type BlockNoteEditor } from "@blocknote/core";
import { en as englishDictionary } from "@blocknote/core/locales";
import { FilePanelExtension, SideMenuExtension, SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { TextSelection } from "prosemirror-state";
import {
  FormattingToolbarController,
  LinkToolbarController,
  SuggestionMenuController,
  getDefaultReactSlashMenuItems,
  type DefaultReactSuggestionItem,
  useCreateBlockNote,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import { Bookmark, Blocks, Copy, FileSymlink, FileText, ImagePlus, Layers, Lightbulb, ListTree, Move, Puzzle, Sigma, SmilePlus, Table2, X } from "lucide-react";
import { api } from "../lib/api";
import { fileToBase64 } from "../lib/base64";
import { coverPositionOf, coverStyle, dragCoverPosition, isPositionableCover, withCoverPosition, type CoverPosition } from "../lib/covers";
import { commandRegistry } from "../lib/commands";
import { VIEW_IMAGE_EVENT, editorBridge, type BlockSummary, type InsertPosition } from "../lib/editorBridge";
import { embedsToMarkdown, markdownToEmbedBlocks } from "../lib/markdownEmbeds";
import { pageLinksOfDoc, statsOfDoc, type DocNode } from "../lib/docStats";
import { liveLinks } from "../lib/liveLinks";
import { SaveProblemBanner } from "./SaveProblemBanner";
import { PageStarter } from "./PageStarter";
import { isBlankDocument } from "../lib/templates";
import { currentHeading, headingOffsets, readingHeading } from "../lib/outline";
import { kindOf, registerTitleDraft, useAppStore, type LoadedDocument } from "../store";
import { defaultSchema, newView, serializeSchema } from "../lib/database";
import { serializeRefs } from "../lib/databaseRefs";
import { updateSchemaOf } from "./database/useDatabase";
import { databaseBlockSpec } from "./database/DatabaseBlock";
import { CustomNodeView, useNodeType } from "./CustomNodeView";
import { customBlockSpec, parseBlockData, serializeBlockData } from "./CustomBlock";
import { useContributions } from "../lib/contributions";
import { DatabaseView } from "./database/DatabaseView";
import { RowProperties } from "./database/RowProperties";
import { DatabaseTemplateBanner } from "./database/TemplateBanner";
import { FolderView } from "./FolderView";
import { pageLinkSpec } from "./PageLink";
import { PageIcon, parsePageIcon } from "./PageIcon";
import { PageBackdrop } from "./PageBackdrop";
import { usePageBackground } from "../lib/pageBackground";
import { PagePickerDialog } from "./PagePickerDialog";
import { FindBar, type FindRequest } from "./FindBar";
import { arrangeSlashItems, rankSlashItems } from "../lib/slashMenu";
import { calloutBlockSpec } from "./CalloutBlock";
import { dividerBlockSpec } from "./DividerBlock";
import { editorStyleSpecs } from "../lib/editorStyleSpecs";
import { tocBlockSpec } from "./TocBlock";
import { editMathBlock, mathBlockSpec } from "./MathBlock";
import { bookmarkBlockSpec } from "./BookmarkBlock";
import { subpagesBlockSpec } from "./SubpagesBlock";
import { blockEmbedSpec } from "./BlockEmbed";
import { BlockPickerDialog } from "./BlockPickerDialog";
import { embedsItself } from "../lib/blockEmbed";
import { parsePageHref } from "../lib/pageHref";
import { pdfBlockSpec } from "./PdfBlock";
import { setEditorPage } from "../lib/editorPage";
import { codeBlockSpec } from "../lib/codeLanguages";
import { createNoteralHighlighter } from "../lib/codeHighlighter";
import { blockSelectionExtension, moveBlocksToPage, onMoveBlocksRequest } from "../lib/blockActions";
import { tagAt, tagHighlightExtension } from "../lib/tagDecorations";
import { textDirectionExtension } from "../lib/textDirection";
import { dividerCaretExtension } from "../lib/dividerCaret";
import { NoteralSideMenuController } from "./BlockHandleMenu";
import { PluginSuggesters } from "./PluginSuggesters";
import { MentionMenu, WikiLinkMenu } from "./MentionMenu";
import { TagMenu } from "./TagMenu";
import { BlockDropZone } from "./BlockDropZone";
import { ImageViewer, collectImages, type ViewerImage } from "./ImageViewer";
import { isPageReadOnly } from "../lib/pageProperties";
import { isSameOpenTask, nextDueMessage, recurringCopy, taskOptionsFor } from "../lib/taskRecurrence";
import { useBlockMarquee } from "./useBlockMarquee";
import { openEditorContextMenu } from "./EditorContextMenu";
import { allBlocksRange, isSelectAllKey, selectAllStep, selectBlockRange } from "../lib/blockSelection";
import { readClipboardText } from "../lib/editorMenuActions";
import { EditorFormattingToolbar, EditorLinkToolbar, formattingToolbarFloating, linkToolbarFloating } from "./EditorToolbars";
import { openPageLink } from "../browser/open";
import { pageFromState } from "../lib/pageSelectors";
import { TitleEditor, type TitleEditorHandle } from "./TitleEditor";
import { joinTitleParts, sameTitleMentions, titleMentionsOf, titleParts, withTitleMentions, type TitleMention, type TitleValue } from "../lib/titleMentions";

const IconPickerDialog = lazy(() => import("./IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));
const CoverPickerDialog = lazy(() => import("./CoverPickerDialog").then((module) => ({ default: module.CoverPickerDialog })));
const preloadIconPicker = () => { void import("./IconPickerDialog"); };
const preloadCoverPicker = () => { void import("./CoverPickerDialog"); };
/** A drag of more sidebar pages than this links only the first ones. */
const MAX_DROPPED_LINKS = 50;

const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    divider: dividerBlockSpec(),
    codeBlock: codeBlockSpec({ notify: (message, kind) => useAppStore.getState().notify(message, kind) }),
    callout: calloutBlockSpec(),
    toc: tocBlockSpec(),
    math: mathBlockSpec(),
    bookmark: bookmarkBlockSpec(),
    subpages: subpagesBlockSpec(),
    blockEmbed: blockEmbedSpec(),
    database: databaseBlockSpec(),
    custom: customBlockSpec(),
    pdf: pdfBlockSpec(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageLink: pageLinkSpec },
  styleSpecs: editorStyleSpecs,
});

type EditorView = BlockNoteEditor["prosemirrorView"];

// One highlighter for every editor; the grammars load with the first code block.
const syntaxHighlighting = SyntaxHighlightingExtension({ createHighlighter: createNoteralHighlighter });

const dictionary = {
  ...englishDictionary,
  placeholders: {
    ...englishDictionary.placeholders,
    default: "Type '/' for commands",
    emptyDocument: "Start writing, or type '/' for commands",
  },
  file_blocks: {
    ...englishDictionary.file_blocks,
    add_button_text: { ...englishDictionary.file_blocks.add_button_text, pdf: "Add PDF" },
  },
};

/** True when the caret sits on the first visual line of the document's first block. */
function caretAtDocumentTop(view: EditorView): boolean {
  const { selection } = view.state;
  if (!selection.empty) return false;
  const { $from } = selection;
  // doc > blockGroup > blockContainer > content: every ancestor must be a first child.
  for (let depth = 0; depth < $from.depth; depth += 1) {
    if ($from.index(depth) !== 0) return false;
  }
  return view.endOfTextblock("up");
}

function inlineText(content: unknown, titleFor?: (id: string) => string | undefined): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      if (record.type === "pageLink") {
        const props = record.props as { pageId?: string } | undefined;
        const id = props?.pageId ?? "";
        return titleFor?.(id) ?? "page";
      }
      if (typeof record.text === "string") return record.text;
      if (Array.isArray(record.content)) return inlineText(record.content, titleFor);
      return "";
    })
    .join("");
}

const coverImageCache = new Map<string, { width: number; height: number }>();

function parseDocument(raw: string): Block[] {
  try {
    const value = JSON.parse(raw);
    if (Array.isArray(value)) return value as Block[];
    if (value && Array.isArray(value.blocks)) return value.blocks as Block[];
  } catch {
    // Fall through to an empty paragraph.
  }
  return [{ type: "paragraph", content: "" } as unknown as Block];
}

function summarizeBlock(block: unknown, titleFor: (id: string) => string | undefined): BlockSummary {
  const record = block as unknown as { id: string; type: string; content?: unknown; props?: Record<string, unknown>; children?: Block[] };
  const out: BlockSummary = { id: record.id, type: record.type, text: inlineText(record.content, titleFor) };
  // Drop styling defaults so summaries stay short; keep meaningful props (level, checked, language, url…).
  const props = Object.fromEntries(
    Object.entries(record.props ?? {}).filter(([key, value]) => {
      if (key === "textAlignment") return value !== "left";
      return value !== "default" && value !== "" && value !== false;
    }),
  );
  if (record.type === "custom" && typeof props.data === "string" && props.data.length > 400) props.data = `${props.data.slice(0, 400)}…`;
  if (Object.keys(props).length) out.props = props;
  if (record.children?.length) out.children = record.children.map((child) => summarizeBlock(child, titleFor));
  return out;
}

function toPluginBlock(block: unknown): Record<string, unknown> {
  const input = (block ?? {}) as { type?: string; text?: string; content?: unknown; props?: Record<string, unknown>; children?: unknown[] };
  const type = typeof input.type === "string" ? input.type : "paragraph";
  if (type === "divider" || type === "pageBreak") return { type };
  const props = { ...(input.props ?? {}) };
  if (type === "heading" && props.level == null) props.level = 2;
  if (type === "codeBlock" && props.language == null) props.language = "text";
  const content = typeof input.text === "string" ? input.text : typeof input.content === "string" ? input.content : "";
  const out: Record<string, unknown> = { type, props, content };
  if (Array.isArray(input.children)) out.children = input.children.map(toPluginBlock);
  return out;
}

interface PageViewProps {
  page: LoadedDocument;
  active: boolean;
}


/** The title as it is saved: one line, trimmed, at most 300 characters. */
function cleanTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().slice(0, 300).trim() || "Untitled";
}

/** The title and its mentions as they are saved (cleanTitle, with the chips moved to match). */
function cleanTitleValue(title: string, mentions: TitleMention[]): TitleValue {
  return joinTitleParts(titleParts(title, mentions));
}

/** Title of any page, read on demand so editors do not re-render on every save. */
function titleOf(pageId: string): string | undefined {
  return pageFromState(useAppStore.getState(), pageId)?.title;
}

export const PageView = memo(function PageView({ page, active }: PageViewProps) {
  const workspace = useAppStore((state) => state.workspace);
  const theme = useAppStore((state) => state.resolvedTheme);
  const spellcheck = useAppStore((state) => state.settings.spellcheck);
  const markDirty = useAppStore((state) => state.markDirty);
  const setPageAppearance = useAppStore((state) => state.setPageAppearance);
  const setOutline = useAppStore((state) => state.setOutline);
  const setActiveHeading = useAppStore((state) => state.setActiveHeading);
  const outlineIds = useAppStore((state) => (active && state.activePageId === page.id ? state.outline.map((item) => item.id).join(" ") : ""));
  const setLiveStats = useAppStore((state) => state.setLiveStats);
  const [pickerOpen, setPickerOpen] = useState(false);
  // "Embed block": pick a page, then one of its blocks. `near` is the block the slash menu was on.
  const [embedPick, setEmbedPick] = useState<{ step: "page" | "block"; near?: string; pageId?: string } | null>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverOffset, setCoverOffset] = useState<CoverPosition>(() => coverPositionOf(page.cover));
  const [coverEditing, setCoverEditing] = useState(false);
  const [coverDragging, setCoverDragging] = useState(false);
  // Page mentions in the title: where they stand in its text (see lib/titleMentions).
  const savedData = useAppStore((state) => pageFromState(state, page.id)?.data);
  const savedMentions = useMemo(() => titleMentionsOf(page.title, savedData), [page.title, savedData]);
  // The value pushed into the title field. Typing does not set it: the field keeps
  // its own text and reports it to titleRef/titleMentionsRef, so a keystroke never
  // re-renders this whole page (and its editor). Each push is a new object, so the
  // field takes it even when it repeats an earlier push.
  const [titleValue, setTitleValue] = useState<TitleValue>(() => ({ text: page.title, mentions: savedMentions }));
  // Re-renders when typing makes the title differ from the saved one, or match it again.
  const [, rerenderDraft] = useReducer((n: number) => n + 1, 0);
  const ready = useRef(false);
  const titleInputRef = useRef<TitleEditorHandle>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageBodyRef = useRef<HTMLDivElement>(null);
  // The slash menu's block entries, read by the Blocks sidebar tab (set below, once the items exist).
  const blockMenuRef = useRef<() => (DefaultReactSuggestionItem & { key: string })[]>(() => []);
  const [find, setFind] = useState<FindRequest | null>(null);
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; index: number } | null>(null);
  const statsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coverOffsetRef = useRef(coverOffset);
  const coverDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    base: CoverPosition;
    box: { width: number; height: number };
    image?: { width: number; height: number };
    element: HTMLElement;
    frame: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  // A pane split, maximised or moved remounts its editors: start from the text
  // the page's editor shows (or showed when it went away), not the saved copy.
  const initialContent = useMemo(
    () => parseDocument(editorBridge.latestJSON(page.id, page.loadVersion) ?? page.docJson),
    [page.id, page.loadVersion],
  );
  const canRepositionCover = isPositionableCover(page.cover);
  const cover = coverStyle(withCoverPosition(page.cover, coverOffset.x, coverOffset.y));
  const icon = parsePageIcon(page.icon) ? page.icon : "";
  const pageBackground = usePageBackground(page.id);
  const kind = page.kind;
  // Locked from the page menu: the lock lives in the page's data and follows it
  // live, so every pane showing the page locks at once.
  const readOnly = useAppStore((state) => kind === "page" && isPageReadOnly(pageFromState(state, page.id)?.data));
  // Live counts exist only for the active page; another pane uses the saved ones.
  const starterBlank = useAppStore((state) =>
    kind === "page" && (state.activePageId === page.id ? state.liveWordCount === 0 && state.liveBlockCount <= 1 : page.wordCount === 0 && page.blockCount <= 1),
  );
  const nodeData = useAppStore((state) => (kind === "custom" ? pageFromState(state, page.id)?.data : undefined));
  const nodeType = useNodeType(nodeData);
  const fullCustom = kind === "custom" && (!nodeType || (nodeType.layout ?? "full") === "full");
  const parentId = useAppStore((state) => pageFromState(state, page.id)?.parentId ?? page.parentId);
  const parentIsDatabase = useAppStore((state) => kindOf(pageFromState(state, parentId)) === "database");
  const createItem = useAppStore((state) => state.createItem);
  const [databasePickerOpen, setDatabasePickerOpen] = useState(false);
  const databaseCursor = useRef<string | undefined>(undefined);
  // Blocks waiting for "Move to…" to name their page (asked for from the block handle menu).
  const [moveIds, setMoveIds] = useState<string[] | null>(null);

  useEffect(() => {
    // The pickers are split out of the initial bundle. Warm them once the page
    // is idle so the first click opens with no perceptible wait.
    const timer = setTimeout(() => {
      preloadIconPicker();
      preloadCoverPicker();
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const next = coverPositionOf(page.cover);
    coverOffsetRef.current = next;
    setCoverOffset(next);
    coverDragRef.current = null;
    setCoverDragging(false);
    if (!page.cover) setCoverEditing(false);
  }, [page.cover]);

  useEffect(() => {
    setCoverEditing(false);
    coverDragRef.current = null;
    setCoverDragging(false);
  }, [page.id]);

  const editor = useCreateBlockNote(
    {
      schema,
      initialContent: initialContent as never,
      animations: false,
      // A thin line painted by styles.css (.prosemirror-dropcursor-*), not BlockNote's pale 5px bar.
      dropCursor: { width: 2, color: false },
      dictionary,
      extensions: [blockSelectionExtension, tagHighlightExtension, textDirectionExtension, syntaxHighlighting, dividerCaretExtension],
      // Links are opened by handleEditorLinkClick (browser tab, modifiers,
      // page links); returning false only stops BlockNote's own window.open.
      links: { onClick: () => false },
      uploadFile: async (file: File) => {
        if (!workspace) throw new Error("No workspace is open");
        const data = await fileToBase64(file);
        const asset = await api.saveAsset(workspace.id, page.id, file.name, data);
        return asset.url;
      },
    },
    [page.id, page.loadVersion],
  );
  // Blocks like Sub-pages need to know which page they sit on.
  setEditorPage(editor, page.id);

  useEffect(
    () =>
      onMoveBlocksRequest((request) => {
        if (request.editor === editor && request.pageId === page.id && request.ids.length) setMoveIds(request.ids);
      }),
    [editor, page.id],
  );

  useBlockMarquee({
    scrollRef,
    getView: () => editor.prosemirrorView ?? null,
    isEditable: () => kind === "page" && editor.isEditable,
    onClickBelow: continueBelow,
  });

  // The typed title, mirrored for the save paths that run on close or quit.
  const titleRef = useRef(titleValue.text);
  const titleMentionsRef = useRef(titleValue.mentions);
  /** Puts a title into the field (and the draft refs), replacing what is typed there. */
  const pushTitle = (text: string, mentions: TitleMention[]) => {
    titleRef.current = text;
    titleMentionsRef.current = mentions;
    setTitleValue({ text, mentions });
  };
  const titleStateRef = useRef({ pageId: page.id, saved: page.title, savedMentions, readOnly });
  titleStateRef.current = { pageId: page.id, saved: page.title, savedMentions, readOnly };
  // Set when saving the typed title failed, so it is not overwritten by the old one.
  const failedTitleRef = useRef<string | null>(null);
  const shownPageRef = useRef(page.id);

  const flushTitle = useCallback(async (): Promise<boolean> => {
    const { pageId, saved, savedMentions: savedAt, readOnly: locked } = titleStateRef.current;
    const next = cleanTitleValue(titleRef.current, titleMentionsRef.current);
    const sameText = next.text === cleanTitle(saved);
    const sameMentions = sameTitleMentions(next.mentions, savedAt);
    if (locked || (sameText && sameMentions)) return true;
    const store = useAppStore.getState();
    // Both start now, so the title and its chips change together.
    const data = sameMentions ? null : store.setPageData(pageId, withTitleMentions(pageFromState(store, pageId)?.data, next.mentions));
    const ok = sameText ? true : await store.renamePage(pageId, next.text);
    await data;
    failedTitleRef.current = ok ? null : titleRef.current;
    return ok;
  }, []);

  useEffect(() => {
    const samePage = shownPageRef.current === page.id;
    shownPageRef.current = page.id;
    if (samePage) {
      const draft = cleanTitleValue(titleRef.current, titleMentionsRef.current);
      const editing = !!titleInputRef.current?.hasFocus();
      // A rename from elsewhere must not wipe a title the user is typing or
      // one that failed to save.
      if (draft.text !== cleanTitle(page.title) && (editing || failedTitleRef.current === titleRef.current)) return;
    }
    failedTitleRef.current = null;
    pushTitle(page.title, savedMentions);
    // Only a new title (or page) resets the field; the chips follow below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, page.title]);

  // Chips changed elsewhere, or our own save landed: show the saved ones,
  // unless the field is being typed in or holds a title not yet saved.
  useEffect(() => {
    if (titleInputRef.current?.hasFocus()) return;
    if (cleanTitleValue(titleRef.current, titleMentionsRef.current).text !== cleanTitle(page.title)) return;
    if (titleRef.current === page.title && sameTitleMentions(titleMentionsRef.current, savedMentions)) return;
    pushTitle(page.title, savedMentions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedMentions]);

  const isTitleDraft = (text: string, mentions: TitleMention[]) => {
    const clean = cleanTitleValue(text, mentions);
    return clean.text !== cleanTitle(page.title) || !sameTitleMentions(clean.mentions, savedMentions);
  };
  const titleIsDraft = !readOnly && isTitleDraft(titleRef.current, titleMentionsRef.current);
  const renderedDraftRef = useRef(titleIsDraft);
  renderedDraftRef.current = titleIsDraft;
  useEffect(() => {
    if (!titleIsDraft) return;
    return registerTitleDraft(page.id, flushTitle);
  }, [titleIsDraft, page.id, flushTitle]);

  // Closing the tab unmounts the field without a blur, so save it here.
  useEffect(() => () => void flushTitle(), [flushTitle]);

  useEffect(() => {
    ready.current = false;
    const timer = setTimeout(() => {
      ready.current = true;
    }, 120);
    return () => clearTimeout(timer);
    // Not on docJson: a save updates it while the person types.
  }, [page.id, page.loadVersion]);

  const publishStats = useCallback(() => {
    if (statsTimer.current) {
      clearTimeout(statsTimer.current);
      statsTimer.current = null;
    }
    const stats = statsOfDoc(editor.prosemirrorState.doc as unknown as DocNode, titleOf);
    setOutline(page.id, stats.outline);
    setLiveStats(page.id, stats.wordCount, stats.blockCount);
    liveLinks.set(page.id, pageLinksOfDoc(editor.prosemirrorState.doc as unknown as DocNode));
    return stats.outline;
  }, [editor, page.id, setOutline, setLiveStats]);

  // Whether this is the page the status bar and inspector follow. That changes without `active`
  // changing too: focusing this pane, or closing the pane that was focused, makes this page the
  // current one while it stays its own pane's tab (and stays mounted).
  const isCurrentPage = useAppStore((state) => active && state.activePageId === page.id);
  useEffect(() => {
    // The store only accepts stats for the active page (and clears them when the active page
    // changes), so switching tabs or panes must refresh the status bar/inspector immediately.
    const outline = publishStats();
    // Mark the heading being read in the same update as the outline. Left to
    // scroll-spy (an effect and a frame later), the new page's outline would
    // first show with nothing highlighted, so the highlight blinks on every
    // page open or tab switch.
    const container = scrollRef.current;
    const root = editor.domElement;
    if (!isCurrentPage || kind !== "page" || !container || !root || !outline.length) return;
    const current = useAppStore.getState().activeHeading;
    if (current?.pinned && current.pageId === page.id) return;
    const headings = headingOffsets(root, container, outline.map((item) => item.id));
    if (!headings.length) return;
    const previous = current?.pageId === page.id ? headings.findIndex((item) => item.id === current.id) : -1;
    setActiveHeading(page.id, headings[readingHeading(headings.map((item) => item.top), container.scrollTop, previous)].id);
  }, [active, isCurrentPage, publishStats, kind, editor, page.id, setActiveHeading]);

  useEffect(() => () => {
    if (statsTimer.current) clearTimeout(statsTimer.current);
  }, []);

  // The outline follows reading: the heading at the top of the view is marked
  // in the sidebar. Heading offsets are measured once per outline/layout change,
  // so a scroll costs one binary search per frame.
  useEffect(() => {
    const container = scrollRef.current;
    if (!active || kind !== "page" || !container || !outlineIds) return;
    const ids = outlineIds.split(" ");
    let headings: { id: string; top: number }[] = [];
    let frame = 0;
    const measure = () => {
      const root = editor.domElement;
      if (root) headings = headingOffsets(root, container, ids);
    };
    // An outline click pins its heading. While the page smooth-scrolls there,
    // marking every heading it passes would make the highlight run down the
    // list. And the target ends up centred, below the reading line, so
    // following the reader's first nudge would jump the highlight back to the
    // heading above and then forward again. So the pin holds until the reader
    // scrolls (`released` is that pin; each click pins anew) far enough that
    // the reading line reaches another heading than the one it rested at
    // (`resting`).
    let released: unknown = null;
    let resting: number | null = null;
    const update = () => {
      frame = 0;
      const tops = headings.map((item) => item.top);
      const stored = useAppStore.getState().activeHeading;
      const current = stored?.pageId === page.id ? stored : null;
      let index: number;
      if (current?.pinned) {
        if (released !== stored) return;
        index = currentHeading(tops, container.scrollTop);
        if (resting === null) resting = index;
        if (index === resting) return;
        released = null;
        resting = null;
      } else {
        // Hysteresis keeps a heading resting on the line from flickering.
        const previous = current ? headings.findIndex((item) => item.id === current.id) : -1;
        index = readingHeading(tops, container.scrollTop, previous);
      }
      setActiveHeading(page.id, index < 0 ? "" : headings[index].id);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const remeasure = () => {
      measure();
      schedule();
    };
    // The reader's own input (wheel, touch, keys, scrollbar) hands the
    // pinned heading back to scroll-spy.
    const release = () => {
      const current = useAppStore.getState().activeHeading;
      if (!current?.pinned || current.pageId !== page.id || released === current) return;
      released = current;
      resting = null;
      schedule();
    };
    const intents = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    remeasure();
    container.addEventListener("scroll", schedule, { passive: true });
    for (const name of intents) container.addEventListener(name, release, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remeasure);
    const body = editor.domElement;
    if (resize) {
      resize.observe(container);
      if (body) resize.observe(body);
    }
    return () => {
      container.removeEventListener("scroll", schedule);
      for (const name of intents) container.removeEventListener(name, release);
      resize?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active, kind, outlineIds, editor, page.id, setActiveHeading]);

  useEffect(() => {
    const parseMarkdown = (markdown: string) =>
      markdownToEmbedBlocks(markdown, (text) => editor.tryParseMarkdownToBlocks(text) as never, {
        lookup: (id) => (editor.getBlock(id) as never) ?? undefined,
      });
    const handle = {
      getJSON: () => JSON.stringify(editor.document),
      getStats: () => statsOfDoc(editor.prosemirrorState.doc as unknown as DocNode, titleOf, true),
      insertBlocks: async (blocks: unknown[]) => {
        const converted = blocks.map(toPluginBlock);
        if (!converted.length) return;
        const cursor = editor.getTextCursorPosition().block;
        const currentText = inlineText(cursor.content, titleOf);
        if (cursor.type === "paragraph" && !currentText.trim()) {
          editor.replaceBlocks([cursor], converted as never);
        } else {
          editor.insertBlocks(converted as never, cursor, "after");
        }
        editor.focus();
      },
      getMarkdown: (blockIds?: string[]) => {
        const all = editor.document;
        const chosen = blockIds?.length ? all.filter((block) => blockIds.includes(block.id)) : all;
        // Databases and custom blocks become `<!-- database:ID -->` / `<!-- block:ID -->` lines.
        return embedsToMarkdown(chosen as never, (run) => editor.blocksToMarkdownLossy(run as never), titleOf);
      },
      // BlockNote fills empty paragraphs with U+FFFC (for its clipboard); it prints as a box.
      ...(kind === "page" ? { getHTML: () => editor.blocksToHTMLLossy(editor.document).replace(/\uFFFC/g, "") } : {}),
      getBlocks: () => editor.document.map((block) => summarizeBlock(block, titleOf)),
      getSelection: () => {
        const selection = editor.getSelection();
        const cursor = editor.getTextCursorPosition().block;
        return {
          text: editor.getSelectedText(),
          blockIds: selection ? selection.blocks.map((block) => block.id) : [cursor.id],
          cursorBlockId: cursor.id,
        };
      },
      getBlock: (blockId: string) => {
        const block = editor.getBlock(blockId);
        if (!block) return undefined;
        return {
          ...summarizeBlock(block, titleOf),
          parentId: editor.getParentBlock(block)?.id ?? "",
          prevId: editor.getPrevBlock(block)?.id ?? "",
          nextId: editor.getNextBlock(block)?.id ?? "",
        };
      },
      moveBlocks: async (blockIds: string[], move: { direction?: "up" | "down"; targetBlockId?: string; placement?: "before" | "after" }) => {
        const blocks = blockIds.map((id) => editor.getBlock(id));
        const missing = blockIds.filter((_, index) => !blocks[index]);
        if (missing.length) throw new Error(`Unknown block ids: ${missing.join(", ")}`);
        const moving = blocks as NonNullable<(typeof blocks)[number]>[];
        if (!moving.length) return;
        let target: string | undefined;
        let placement: "before" | "after";
        if (move.targetBlockId) {
          if (blockIds.includes(move.targetBlockId)) throw new Error("A block cannot move next to itself.");
          if (!editor.getBlock(move.targetBlockId)) throw new Error(`Block ${move.targetBlockId} does not exist`);
          target = move.targetBlockId;
          placement = move.placement ?? "after";
        } else if (move.direction === "up") {
          target = editor.getPrevBlock(moving[0])?.id;
          placement = "before";
        } else {
          target = editor.getNextBlock(moving[moving.length - 1])?.id;
          placement = "after";
        }
        if (!target) return; // Already at the edge.
        const anchor = target;
        editor.transact(() => {
          editor.removeBlocks(blockIds);
          // Blocks keep their ids, so plugins can keep referring to them.
          editor.insertBlocks(moving as never, anchor, placement);
        });
      },
      insertText: async (text: string) => {
        editor.focus();
        editor.insertInlineContent(text as never, { updateSelection: true });
      },
      formatText: async (format) => {
        if (format.blockIds?.length) {
          const known = format.blockIds.filter((id) => editor.getBlock(id));
          if (!known.length) throw new Error("None of those blocks exist.");
          if (known.length === 1) {
            const block = editor.getBlock(known[0])!;
            editor.setTextCursorPosition(block, "start");
            const from = editor.prosemirrorState.selection.from;
            editor.setTextCursorPosition(block, "end");
            const to = editor.prosemirrorState.selection.to;
            editor.transact((tr) => {
              tr.setSelection(TextSelection.create(tr.doc, from, to));
            });
          } else {
            editor.setSelection(known[0], known[known.length - 1]);
          }
        }
        if (editor.prosemirrorState.selection.empty && !format.link) throw new Error("Select some text first, or pass blockIds.");
        const styles = Object.fromEntries(
          Object.entries(format.styles ?? {}).filter(([, value]) => value !== undefined && value !== false && value !== ""),
        ) as Record<string, boolean | string>;
        if (Object.keys(styles).length) {
          if (format.mode === "add") editor.addStyles(styles as never);
          else if (format.mode === "remove") editor.removeStyles(styles as never);
          else editor.toggleStyles(styles as never);
        }
        if (format.link) editor.createLink(format.link, editor.prosemirrorState.selection.empty ? format.link : undefined);
        editor.focus();
      },
      select: (blockId: string, options: { endBlockId?: string; placement?: "start" | "end" }) => {
        const block = editor.getBlock(blockId);
        if (!block) throw new Error(`Block ${blockId} does not exist`);
        if (options.endBlockId && options.endBlockId !== blockId) {
          if (!editor.getBlock(options.endBlockId)) throw new Error(`Block ${options.endBlockId} does not exist`);
          editor.setSelection(blockId, options.endBlockId);
        } else {
          editor.setTextCursorPosition(block, options.placement ?? "end");
        }
        editor.focus();
      },
      insertMarkdown: async (markdown: string, position: InsertPosition, blockId?: string) => {
        const parsed = parseMarkdown(markdown);
        if (!parsed.length) return [];
        const doc = editor.document;
        let inserted: { id: string }[];
        if (position === "start") {
          inserted = editor.insertBlocks(parsed as never, doc[0], "before");
        } else if (position === "end") {
          const last = doc[doc.length - 1];
          const lastEmpty = last.type === "paragraph" && !inlineText(last.content, titleOf).trim();
          inserted = lastEmpty ? editor.replaceBlocks([last], parsed as never).insertedBlocks : editor.insertBlocks(parsed as never, last, "after");
        } else if ((position === "before" || position === "after") && blockId) {
          if (!editor.getBlock(blockId)) throw new Error(`Block ${blockId} does not exist`);
          inserted = editor.insertBlocks(parsed as never, blockId, position);
        } else {
          const cursor = editor.getTextCursorPosition().block;
          const empty = cursor.type === "paragraph" && !inlineText(cursor.content, titleOf).trim();
          inserted = empty ? editor.replaceBlocks([cursor], parsed as never).insertedBlocks : editor.insertBlocks(parsed as never, cursor, "after");
        }
        return inserted.map((block) => block.id);
      },
      replaceBlocks: async (blockIds: string[], markdown: string) => {
        const missing = blockIds.filter((id) => !editor.getBlock(id));
        if (missing.length) throw new Error(`Unknown block ids: ${missing.join(", ")}`);
        const parsed = parseMarkdown(markdown);
        const result = editor.replaceBlocks(blockIds, (parsed.length ? parsed : [{ type: "paragraph" }]) as never);
        return result.insertedBlocks.map((block) => block.id);
      },
      updateBlock: async (blockId: string, patch: { type?: string; text?: string; props?: Record<string, unknown> }) => {
        if (!editor.getBlock(blockId)) throw new Error(`Block ${blockId} does not exist`);
        const update: Record<string, unknown> = {};
        if (patch.type) update.type = patch.type;
        if (patch.props) update.props = patch.props;
        if (typeof patch.text === "string") update.content = patch.text;
        editor.updateBlock(blockId, update as never);
      },
      removeBlocks: async (blockIds: string[]) => {
        const existing = blockIds.filter((id) => editor.getBlock(id));
        if (existing.length) editor.removeBlocks(existing);
      },
      insertCustomBlock: async (kind: string, data: unknown, afterBlockId?: string) => {
        const block = { type: "custom", props: { kind, data: serializeBlockData(data) } } as never;
        let inserted: { id: string }[];
        if (afterBlockId) {
          if (!editor.getBlock(afterBlockId)) throw new Error(`Block ${afterBlockId} does not exist`);
          inserted = editor.insertBlocks([block], afterBlockId, "after");
        } else {
          const cursor = editor.getTextCursorPosition().block;
          const empty = cursor.type === "paragraph" && !inlineText(cursor.content, titleOf).trim();
          inserted = empty ? editor.replaceBlocks([cursor], [block]).insertedBlocks : editor.insertBlocks([block], cursor, "after");
        }
        const id = inserted[0]?.id ?? "";
        const doc = editor.document;
        if (doc[doc.length - 1]?.id === id) editor.insertBlocks([{ type: "paragraph" } as never], id, "after");
        return id;
      },
      getCustomBlock: (blockId: string) => {
        const block = editor.getBlock(blockId);
        if (!block || block.type !== ("custom" as never)) return undefined;
        const props = block.props as unknown as { kind: string; data: string };
        return { kind: props.kind, data: parseBlockData(props.data) };
      },
      setCustomBlockData: async (blockId: string, data: unknown) => {
        const block = editor.getBlock(blockId);
        if (!block || block.type !== ("custom" as never)) throw new Error(`Block ${blockId} is not a custom block`);
        editor.updateBlock(blockId, { props: { data: serializeBlockData(data) } } as never);
      },
      setMarkdown: async (markdown: string) => {
        const parsed = parseMarkdown(markdown);
        editor.replaceBlocks(editor.document, (parsed.length ? parsed : [{ type: "paragraph" }]) as never);
      },
      replaceDocument: (blocksJson: string) => {
        let blocks: unknown;
        try {
          blocks = JSON.parse(blocksJson || "[]");
        } catch {
          return false;
        }
        if (!Array.isArray(blocks) || !ready.current || !editor.isEditable || editor.prosemirrorView?.isDestroyed) return false;
        editor.replaceBlocks(editor.document, (blocks.length ? blocks : [{ type: "paragraph" }]) as never);
        return true;
      },
      undo: () => editor.undo(),
      redo: () => editor.redo(),
      insertPageLink: async (pageId: string) => {
        editor.insertInlineContent([{ type: "pageLink", props: { pageId } }] as never, { updateSelection: true });
        editor.focus();
      },
      openPagePicker: () => setPickerOpen(true),
      scrollToBlock: (blockId: string) => {
        // Scope to this editor: the same page can be open in two panes, and
        // block ids are only unique within one document.
        const root = editor.domElement;
        const target = root
          ? [...root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]")].find((element) => element.dataset.id === blockId)
          : undefined;
        if (!target) {
          // Still in the document but not drawn yet: try once more shortly.
          if (!editor.getBlock(blockId)) return false;
          window.setTimeout(() => {
            const late = [...(editor.domElement?.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]") ?? [])].find((element) => element.dataset.id === blockId);
            late?.scrollIntoView({ behavior: "smooth", block: "center" });
          }, 120);
          return true;
        }
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        // A short flash shows which block a link, search hit or outline entry meant.
        target.classList.add("is-flash");
        window.setTimeout(() => target.classList.remove("is-flash"), 1200);
        const block = editor.getBlock(blockId);
        if (block && editor.isEditable) {
          try {
            editor.setTextCursorPosition(block, "end");
          } catch {
            // Blocks without inline content cannot hold a caret; scrolling is enough.
          }
        }
        return true;
      },
      openFind: kind !== "page" ? undefined : (replace = false) => {
        const selected = editor.prosemirrorState.selection;
        const text = selected.empty ? "" : editor.prosemirrorState.doc.textBetween(selected.from, selected.to, " ");
        setFind({ nonce: Date.now(), query: text.includes("\n") || text.length > 200 ? "" : text, replace });
      },
      blockMenu: kind !== "page" ? undefined : () =>
        blockMenuRef.current().map(({ key, title, subtext, group, aliases, icon }) => ({ key, title, subtext, group: group ?? "", aliases, icon })),
      insertMenuBlock: kind !== "page" ? undefined : (key, target) => {
        const item = blockMenuRef.current().find((entry) => entry.key === key);
        if (!item || !editor.isEditable) return;
        // The side menu re-reads the block under the pointer on every change;
        // a block dropped right under it has no DOM yet for a frame (React
        // renders custom blocks a tick later), so hold the menu until it does.
        const sideMenu = editor.getExtension(SideMenuExtension);
        sideMenu?.freezeMenu();
        requestAnimationFrame(() => requestAnimationFrame(() => sideMenu?.unfreezeMenu()));
        let blockId = "";
        if (target && editor.getBlock(target.blockId)) {
          blockId = editor.insertBlocks([{ type: "paragraph" } as never], target.blockId, target.placement)[0]?.id ?? "";
        } else {
          const cursor = editor.getTextCursorPosition().block;
          const empty = cursor.type === "paragraph" && !inlineText(cursor.content, titleOf).trim();
          blockId = empty ? cursor.id : editor.insertBlocks([{ type: "paragraph" } as never], cursor, "after")[0]?.id ?? "";
        }
        if (!blockId) return;
        editor.setTextCursorPosition(blockId, "start");
        editor.focus();
        item.onItemClick();
      },
      insertPageLinks: kind !== "page" ? undefined : (pageIds: string[], target?: { blockId: string; placement: "before" | "after" }) => {
        if (!editor.isEditable) return;
        const known = new Set(useAppStore.getState().pages.filter((item) => !item.deletedAt).map((item) => item.id));
        // A page dropped onto itself is skipped, as `[[` leaves the current page out.
        const wanted = [...new Set(pageIds)].filter((id) => id !== page.id && known.has(id));
        const ids = wanted.slice(0, MAX_DROPPED_LINKS);
        if (!ids.length) return;
        // One paragraph per page, so a dropped selection reads as a list of links.
        const blocks = ids.map((pageId) => ({ type: "paragraph", content: [{ type: "pageLink", props: { pageId } }] }));
        const sideMenu = editor.getExtension(SideMenuExtension);
        sideMenu?.freezeMenu();
        requestAnimationFrame(() => requestAnimationFrame(() => sideMenu?.unfreezeMenu()));
        // A single transaction, so Ctrl+Z takes the whole drop back in one step.
        let inserted: { id: string }[] = [];
        if (target && editor.getBlock(target.blockId)) {
          inserted = editor.insertBlocks(blocks as never, target.blockId, target.placement);
        } else {
          const cursor = editor.getTextCursorPosition().block;
          const empty = cursor.type === "paragraph" && Array.isArray(cursor.content) && cursor.content.length === 0;
          inserted = empty ? editor.replaceBlocks([cursor], blocks as never).insertedBlocks : editor.insertBlocks(blocks as never, cursor, "after");
        }
        const last = inserted[inserted.length - 1];
        if (last) editor.setTextCursorPosition(last.id, "end");
        editor.focus();
        if (wanted.length > MAX_DROPPED_LINKS) useAppStore.getState().notify(`Linked the first ${MAX_DROPPED_LINKS} pages.`);
      },
      focus: () => editor.focus(),
      focusTitle: () => {
        const input = titleInputRef.current;
        if (!input) return;
        input.scrollIntoView({ behavior: "smooth", block: "center" });
        input.selectAll();
      },
      openImageViewer: kind !== "page" ? undefined : (blockId?: string) => openImageViewerRef.current(blockId),
    };
    return editorBridge.register(page.id, handle, { loadVersion: page.loadVersion });
  }, [editor, page.id, page.loadVersion, kind]);

  // The page's images, full size: double-click one (a click on a locked page),
  // the toolbar's "View full size", or the "View images" command.
  const openImageViewerRef = useRef<(blockId?: string) => boolean>(() => false);
  openImageViewerRef.current = (blockId?: string) => {
    const images = collectImages(pageBodyRef.current, (id) => {
      const caption = (editor.getBlock(id)?.props as { caption?: unknown } | undefined)?.caption;
      return typeof caption === "string" ? caption.trim() : "";
    });
    if (!images.length) {
      useAppStore.getState().notify("This page has no images to view.");
      return false;
    }
    const index = blockId ? images.findIndex((image) => image.blockId === blockId) : 0;
    setViewer({ images, index: Math.max(0, index) });
    return true;
  };
  useEffect(() => {
    const body = pageBodyRef.current;
    if (!body || kind !== "page") return;
    const imageBlockOf = (target: EventTarget | null) => {
      const element = target instanceof Element ? target : null;
      if (!element || element.closest(".bn-resize-handle, .block-embed")) return null;
      const img = element.closest<HTMLImageElement>('[data-content-type="image"] img.bn-visual-media');
      return img?.closest<HTMLElement>(".bn-block-outer[data-id]")?.dataset.id ?? null;
    };
    const open = (event: Event) => {
      const blockId = imageBlockOf(event.target);
      if (!blockId) return;
      event.preventDefault();
      openImageViewerRef.current(blockId);
    };
    const onClick = (event: MouseEvent) => {
      if (readOnly && event.button === 0) open(event);
    };
    const onRequest = (event: Event) => {
      const blockId = (event as CustomEvent<{ blockId?: string }>).detail?.blockId;
      openImageViewerRef.current(blockId);
    };
    body.addEventListener("dblclick", open);
    body.addEventListener("click", onClick);
    body.addEventListener(VIEW_IMAGE_EVENT, onRequest);
    return () => {
      body.removeEventListener("dblclick", open);
      body.removeEventListener("click", onClick);
      body.removeEventListener(VIEW_IMAGE_EVENT, onRequest);
    };
  }, [kind, readOnly, page.id]);

  // Ctrl+Z / Ctrl+Shift+Z with nothing focused (after deleting a collection or
  // closing a block menu) still undoes in the page instead of doing nothing.
  useEffect(() => {
    if (!active || kind !== "page") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      if (isSelectAllKey(event)) {
        // Ctrl+A with nothing focused (after Esc cleared a selection) selects the page's blocks.
        const target = document.activeElement;
        const view = editor.prosemirrorView;
        if ((target && target !== document.body) || !view || view.isDestroyed) return;
        event.preventDefault();
        view.focus();
        selectBlockRange(view, allBlocksRange(view.state.doc));
        return;
      }
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const target = document.activeElement;
      const idle = !target || target === document.body || !!target.closest(".bn-side-menu, [role='menu']");
      if (!idle || editor.prosemirrorView?.isDestroyed || !editor.isEditable) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) editor.redo();
      else editor.undo();
      editor.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, editor, kind]);

  // Plugins can follow the cursor (`selection:changed`); only the active editor reports.
  useEffect(() => {
    if (!active) return;
    return editor.onSelectionChange(() => editorBridge.selectionChanged(page.id));
  }, [editor, page.id, active]);

  // Recurring tasks: ticking "Water plants every week Dec 1" adds an unticked
  // copy due Dec 8 right below. Only the user's own ticks count (typing,
  // clicking, the Tasks view's updateBlock), not undo/redo, paste or drop, so
  // Ctrl+Z first removes the copy, then the tick. Unticking keeps the copy.
  useEffect(() => {
    if (kind !== "page" || readOnly) return;
    return editor.onChange((_editor, { getChanges }) => {
      if (!ready.current) return;
      const ticked: string[] = [];
      for (const change of getChanges()) {
        if (change.type !== "update" || change.source.type !== "local") continue;
        const block = change.block as { id: string; type: string; props: { checked?: boolean } };
        const prev = change.prevBlock as { props?: { checked?: boolean } };
        if (block.type === "checkListItem" && block.props.checked && !prev.props?.checked) ticked.push(block.id);
      }
      if (!ticked.length) return;
      // After the tick's own transaction has settled.
      queueMicrotask(() => {
        if (editor.prosemirrorView?.isDestroyed || !editor.isEditable) return;
        const state = useAppStore.getState();
        const opts = taskOptionsFor(state.pages);
        for (const id of ticked) {
          const block = editor.getBlock(id);
          if (!block || block.type !== "checkListItem" || !(block.props as { checked?: boolean }).checked) continue;
          const copy = recurringCopy(block as never, opts);
          if (!copy) continue;
          if (isSameOpenTask(editor.getNextBlock(block), copy.block, opts)) continue;
          editor.insertBlocks([copy.block as never], block, "after");
          state.notify(nextDueMessage(copy.due), "success");
        }
      });
    });
  }, [editor, kind, readOnly]);

  useEffect(() => {
    if (active && kind === "page") {
      const timer = setTimeout(() => {
        if (!editorBridge.has(page.id)) return;
        // Do not steal focus from the title field or an open dialog.
        const current = document.activeElement;
        if (current && (current.tagName === "INPUT" || current.tagName === "TEXTAREA" || titleInputRef.current?.hasFocus())) return;
        // A fresh, blank page starts by naming it; anything else resumes writing.
        const blocks = editor.document;
        const blank = blocks.length <= 1 && (!blocks[0] || (blocks[0].type === "paragraph" && !inlineText(blocks[0].content).trim()));
        const untitled = !page.title.trim() || page.title === "Untitled";
        const field = titleInputRef.current;
        if (blank && untitled && field) {
          field.selectAll();
          return;
        }
        editor.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [active, editor, page.id, kind]);

  function commitTitle() {
    if (readOnly) {
      pushTitle(page.title, savedMentions);
      return;
    }
    const clean = cleanTitleValue(titleRef.current, titleMentionsRef.current);
    pushTitle(clean.text, clean.mentions);
    void flushTitle();
  }

  /** Moves the caret from the title into the first line of the page body. */
  function enterBody() {
    if (kind !== "page" || !editor.isEditable) return false;
    const first = editor.document[0];
    if (!first) return false;
    if (Array.isArray(first.content)) {
      editor.setTextCursorPosition(first, "start");
    } else {
      // A database or image first: give the writer a line above it.
      const [inserted] = editor.insertBlocks([{ type: "paragraph" } as never], first, "before");
      if (inserted) editor.setTextCursorPosition(inserted, "start");
    }
    editor.focus();
    return true;
  }

  // Keys in the title (TitleEditor keeps Enter, arrows and Escape for its "@" menu while it is open).
  function titleEnter() {
    commitTitle();
    if (!enterBody()) titleInputRef.current?.blur();
  }

  function titleEscape() {
    pushTitle(page.title, savedMentions);
    requestAnimationFrame(() => titleInputRef.current?.blur());
  }

  /** ArrowDown from the end of the title, or Tab: on into the page body. */
  function titleLeave() {
    if (kind !== "page" || !enterBody()) return false;
    commitTitle();
    return true;
  }

  function focusTitleEnd() {
    titleInputRef.current?.focusEnd();
  }

  /**
   * Links in the text open on click: web links in a browser tab here (Ctrl/⌘ or
   * middle click: in the background; Shift: the system browser). Alt+click, or
   * dragging across a link, places the caret / selects instead.
   */
  function editorLinkAt(event: ReactMouseEvent<HTMLDivElement>): string | null {
    if (event.altKey || (event.button !== 0 && event.button !== 1)) return null;
    const target = event.target instanceof Element ? event.target : null;
    const href = target?.closest<HTMLAnchorElement>(".bn-inline-content a[href]")?.getAttribute("href") ?? "";
    return href && !href.startsWith("#") ? href : null;
  }

  function handleEditorLinkClick(event: ReactMouseEvent<HTMLDivElement>) {
    const tag = event.button === 0 && !event.altKey && !event.shiftKey ? tagAt(event.target) : null;
    if (tag) {
      // Like a link: a click opens the tag (every page that carries it); a
      // drag across it is selecting.
      const selection = window.getSelection();
      if (!event.ctrlKey && !event.metaKey && selection && !selection.isCollapsed) return;
      event.preventDefault();
      event.stopPropagation();
      useAppStore.getState().openTags(tag);
      return;
    }
    const href = editorLinkAt(event);
    if (!href) return;
    const modified = event.ctrlKey || event.metaKey || event.shiftKey;
    // A plain click that ends a drag across the link is selecting, not opening.
    const selection = window.getSelection();
    if (event.button === 0 && !modified && selection && !selection.isCollapsed) return;
    event.preventDefault();
    event.stopPropagation();
    openPageLink(href, { background: event.button === 1 || event.ctrlKey || event.metaKey, external: event.shiftKey });
  }

  // ProseMirror treats Ctrl+mousedown as "select the block" and Shift+mousedown
  // as "extend the selection"; on a link those clicks mean open instead.
  function handleEditorLinkMouseDown(event: ReactMouseEvent<HTMLDivElement>) {
    if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1)) return;
    if (!editorLinkAt(event) && !((event.ctrlKey || event.metaKey) && tagAt(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function handleEditorKeyDownCapture(event: ReactKeyboardEvent<HTMLDivElement>) {
    // Ctrl/Cmd+A in the page: the block's text first, then every block (highlighted).
    // Only the editor itself; a field inside the page keeps its own select-all.
    const view = editor.prosemirrorView;
    if (kind === "page" && view && !view.isDestroyed && event.target === view.dom && isSelectAllKey(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      selectAllStep(view);
      return;
    }
    if (event.key !== "ArrowUp" || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
    if (!(event.target as HTMLElement).closest(".ProseMirror")) return;
    // ArrowUp on the first line climbs into the title, as in a single document.
    if (caretAtDocumentTop(editor.prosemirrorView)) {
      event.preventDefault();
      event.stopPropagation();
      focusTitleEnd();
    }
  }

  /** Right-click in the page opens the editor's own menu (Shift+right-click keeps the browser's). */
  function handleEditorContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    if (kind !== "page") return;
    if (openEditorContextMenu(event.nativeEvent, { editor, pageId: page.id, readOnly: readOnly || !editor.isEditable })) event.stopPropagation();
  }

  /** A click in the empty space under the last block continues the page there. */
  function continueBelow() {
    if (kind !== "page" || !editor.isEditable) return;
    const blocks = editor.document;
    const last = blocks[blocks.length - 1];
    if (!last) return;
    const lastIsEmptyText = last.type === "paragraph" && !inlineText(last.content, titleOf).trim();
    if (lastIsEmptyText) {
      editor.setTextCursorPosition(last, "end");
    } else {
      const [inserted] = editor.insertBlocks([{ type: "paragraph" } as never], last, "after");
      if (inserted) editor.setTextCursorPosition(inserted, "start");
    }
    editor.focus();
  }

  function persistCoverPosition() {
    const next = withCoverPosition(page.cover, coverOffsetRef.current.x, coverOffsetRef.current.y);
    if (next !== page.cover) void setPageAppearance(page.id, icon, next);
  }

  // Natural size of the cover image, so a drag can move it 1:1 with the pointer.
  function coverImageSize(element: HTMLElement): Promise<{ width: number; height: number } | undefined> {
    const match = /url\(["']?(.*?)["']?\)/.exec(element.style.backgroundImage || "");
    if (!match) return Promise.resolve(undefined);
    const src = match[1];
    const cached = coverImageCache.get(src);
    if (cached) return Promise.resolve(cached);
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        const size = { width: image.naturalWidth, height: image.naturalHeight };
        coverImageCache.set(src, size);
        resolve(size);
      };
      image.onerror = () => resolve(undefined);
      image.src = src;
    });
  }

  function handleCoverPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!coverEditing || !canRepositionCover || !event.isPrimary || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      base: { ...coverOffsetRef.current },
      box: { width: rect.width, height: rect.height },
      image: undefined as { width: number; height: number } | undefined,
      element,
      frame: 0,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    coverDragRef.current = drag;
    void coverImageSize(element).then((size) => {
      if (coverDragRef.current === drag) drag.image = size;
    });
    element.setPointerCapture(event.pointerId);
    setCoverDragging(true);
  }

  function handleCoverPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = coverDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    // Paint straight onto the element once per frame; re-rendering the page per move lags.
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0;
      const next = dragCoverPosition(drag.base, drag.lastX - drag.startX, drag.lastY - drag.startY, drag.box, drag.image);
      coverOffsetRef.current = next;
      drag.element.style.backgroundPosition = `${next.x}% ${next.y}%`;
    });
  }

  function handleCoverPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = coverDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.frame) cancelAnimationFrame(drag.frame);
    const next = dragCoverPosition(drag.base, drag.lastX - drag.startX, drag.lastY - drag.startY, drag.box, drag.image);
    coverOffsetRef.current = next;
    coverDragRef.current = null;
    setCoverDragging(false);
    setCoverOffset(next);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    persistCoverPosition();
  }

  function onChange() {
    if (!ready.current) return;
    // Keystrokes only flag the page; serialising happens once per autosave and
    // the status bar/outline catch up a moment after typing pauses.
    markDirty(page.id);
    if (statsTimer.current) clearTimeout(statsTimer.current);
    statsTimer.current = setTimeout(publishStats, active ? 250 : 1000);
  }

  const { blockTypes } = useContributions();
  const blockTypeItems = useMemo(
    () =>
      blockTypes.map((def) => ({
        key: `custom:${def.type}`,
        title: def.title,
        subtext: def.description ?? `Added by ${def.owner.name}`,
        group: "Custom blocks",
        aliases: [def.type, ...(def.keywords ?? [])],
        icon: def.icon ? <PageIcon value={def.icon} size={18} /> : <Blocks size={18} />,
        onItemClick: () => {
          const cursor = editor.getTextCursorPosition().block;
          const block = { type: "custom", props: { kind: def.type, data: def.defaultData === undefined ? "" : serializeBlockData(def.defaultData) } } as never;
          const empty = cursor.type === "paragraph" && !inlineText(cursor.content, titleOf).trim();
          const inserted = empty ? editor.replaceBlocks([cursor], [block]).insertedBlocks : editor.insertBlocks([block], cursor, "after");
          const id = inserted[0]?.id;
          const doc = editor.document;
          if (id && doc[doc.length - 1]?.id === id) editor.insertBlocks([{ type: "paragraph" } as never], id, "after");
        },
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, blockTypes],
  );

  const customItems = useMemo(
    () => [
      {
        key: "callout",
        title: "Callout",
        subtext: "Make a note stand out, with an icon",
        group: "Basic blocks",
        aliases: ["callout", "note", "tip", "info", "warning", "aside", "admonition", "box"],
        icon: <Lightbulb size={18} />,
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "callout" } as never);
        },
      },
      {
        key: "toc",
        title: "Table of contents",
        subtext: "Jump to any heading on this page",
        group: "Noteral",
        aliases: ["toc", "contents", "outline", "headings", "index", "navigation"],
        icon: <ListTree size={18} />,
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "toc" } as never);
        },
      },
      {
        key: "math",
        title: "Equation",
        subtext: "A TeX formula",
        group: "Noteral",
        aliases: ["math", "latex", "tex", "formula", "katex", "equation"],
        icon: <Sigma size={18} />,
        onItemClick: () => {
          const block = insertOrUpdateBlockForSlashMenu(editor, { type: "math" } as never);
          if (block?.id) editMathBlock(block.id);
        },
      },
      {
        key: "pdf",
        title: "PDF",
        subtext: "Upload or embed a PDF and read it in the page",
        group: "Media",
        aliases: ["pdf", "document", "doc", "paper", "file", "embed", "viewer"],
        icon: <FileText size={18} />,
        onItemClick: () => {
          const block = insertOrUpdateBlockForSlashMenu(editor, { type: "pdf" } as never);
          // Open Upload / Embed link straight away, as the image item does.
          editor.getExtension(FilePanelExtension)?.showMenu(block.id);
        },
      },
      {
        key: "bookmark",
        title: "Web bookmark",
        subtext: "A link shown as a card with its title",
        group: "Noteral",
        aliases: ["bookmark", "link", "url", "web", "embed", "preview", "card"],
        icon: <Bookmark size={18} />,
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "bookmark" } as never);
        },
      },
      {
        key: "subpages",
        title: "Sub-pages",
        subtext: "List the pages nested under this one",
        group: "Noteral",
        aliases: ["subpages", "children", "child", "pages", "nested", "directory", "index"],
        icon: <Layers size={18} />,
        onItemClick: () => {
          insertOrUpdateBlockForSlashMenu(editor, { type: "subpages" } as never);
        },
      },
      {
        key: "block_embed",
        title: "Embed block",
        subtext: "A live copy of a block from another page",
        group: "Noteral",
        aliases: ["embed", "transclude", "transclusion", "synced", "sync", "mirror", "reference", "block"],
        icon: <Copy size={18} />,
        onItemClick: () => {
          const near = editor.getTextCursorPosition().block.id;
          // A copied block link ("Copy link to block") is used straight away.
          void readClipboardText().then((text) => {
            const target = blockLinkIn(text);
            if (target) insertBlockEmbed(target.pageId, target.blockId, near);
            else setEmbedPick({ step: "page", near });
          });
        },
      },
      {
        key: "page_link",
        title: "Link to page",
        subtext: "Add a stable internal link",
        group: "Noteral",
        aliases: ["link", "page", "internal", "reference"],
        icon: <FileSymlink size={18} />,
        onItemClick: () => setPickerOpen(true),
      },
      {
        key: "database",
        title: "Collection",
        subtext: "New collection, or a view of an existing one",
        group: "Noteral",
        aliases: ["database", "table", "board", "kanban", "gallery", "calendar", "list", "db", "linked", "existing", "view", "embed"],
        icon: <Table2 size={18} />,
        onItemClick: () => {
          databaseCursor.current = editor.getTextCursorPosition().block.id;
          setDatabasePickerOpen(true);
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, page.id],
  );
  blockMenuRef.current = () =>
    arrangeSlashItems([...getDefaultReactSlashMenuItems(editor), ...customItems, ...blockTypeItems] as (DefaultReactSuggestionItem & { key?: string })[]).filter(
      (item): item is DefaultReactSuggestionItem & { key: string } => Boolean(item.key) && item.key !== "emoji",
    );

  /** A link to a block on a page that can be embedded, when that is all `text` holds. */
  function blockLinkIn(text: string): { pageId: string; blockId: string } | null {
    const trimmed = text.trim();
    if (!trimmed || /\s/.test(trimmed)) return null;
    const target = parsePageHref(trimmed);
    if (!target?.blockId) return null;
    const source = pageFromState(useAppStore.getState(), target.pageId);
    if (!source || source.deletedAt || kindOf(source) !== "page") return null;
    return { pageId: target.pageId, blockId: target.blockId };
  }

  function insertBlockEmbed(pageId: string, blockId: string, nearBlockId?: string) {
    if (editor.prosemirrorView?.isDestroyed || !editor.isEditable) return;
    const near = (nearBlockId && editor.getBlock(nearBlockId)) || editor.getTextCursorPosition().block;
    const empty = near.type === "paragraph" && !inlineText(near.content, titleOf).trim();
    if (embedsItself(page.id, empty ? near.id : undefined, pageId, blockId)) {
      useAppStore.getState().notify("A block can't embed itself.", "error");
      return;
    }
    const block = { type: "blockEmbed", props: { pageId, blockId } } as never;
    const inserted = empty ? editor.replaceBlocks([near], [block]).insertedBlocks : editor.insertBlocks([block], near, "after");
    const id = inserted[0]?.id;
    const doc = editor.document;
    if (id && doc[doc.length - 1]?.id === id) editor.insertBlocks([{ type: "paragraph" } as never], id, "after");
  }

  function createDatabaseBlock(nearBlockId?: string) {
    void createItem("database", page.id, { open: false, data: serializeSchema(defaultSchema()) }).then((meta) => {
      if (meta) insertDatabaseBlock(meta.id, nearBlockId);
    });
  }

  /** Shows an existing database through a new table view that belongs to this block. */
  function linkDatabaseBlock(databaseId: string, nearBlockId?: string) {
    const blockId = crypto.randomUUID();
    let viewId = "";
    updateSchemaOf(databaseId, (schema) => {
      const view = { ...newView("table", schema), owner: blockId };
      viewId = view.id;
      schema.views.push(view);
    });
    insertDatabaseBlock(databaseId, nearBlockId, { id: blockId, views: serializeRefs([{ db: databaseId, view: viewId }]) });
  }

  function insertDatabaseBlock(databaseId: string, nearBlockId?: string, extra?: { id: string; views: string }) {
    const block = { ...(extra ? { id: extra.id } : {}), type: "database", props: { databaseId, ...(extra ? { views: extra.views } : {}) } } as never;
    const target = (nearBlockId && editor.getBlock(nearBlockId)) || editor.getTextCursorPosition().block;
    const text = inlineText(target.content, titleOf);
    if (target.type === "paragraph" && !text.trim()) {
      editor.replaceBlocks([target], [block]);
    } else {
      editor.insertBlocks([block], target, "after");
    }
    // Keep a writable line after the database so typing can continue below it.
    const inserted = editor.document.find((item) => (extra ? item.id === extra.id : item.type === ("database" as never) && (item.props as { databaseId?: string }).databaseId === databaseId));
    if (inserted) {
      const index = editor.document.indexOf(inserted);
      const next = editor.document[index + 1];
      if (!next) editor.insertBlocks([{ type: "paragraph" } as never], inserted, "after");
    }
  }

  if (fullCustom) {
    // A full-page custom type: the view is the whole page, with its own scrolling.
    return (
      <div className={`page-pane custom-node-pane ${active ? "active" : ""}`} aria-hidden={!active}>
        <CustomNodeView pageId={page.id} />
      </div>
    );
  }

  return (
    <div className={`page-pane ${active ? "active" : ""} ${pageBackground ? "has-page-bg" : ""}`} aria-hidden={!active}>
      {pageBackground ? <PageBackdrop background={pageBackground} active={active} /> : null}
      {find && kind === "page" ? (
        <FindBar editor={editor} request={find} scrollRef={scrollRef} onClose={() => setFind(null)} readOnly={readOnly} />
      ) : null}
      {viewer && active ? (
        <ImageViewer
          images={viewer.images}
          index={viewer.index}
          onIndex={(index) => setViewer((open) => (open ? { ...open, index } : open))}
          onClose={() => setViewer(null)}
        />
      ) : null}
      <div className="page-scroll" ref={scrollRef}>
        <div className="page-document">
          {cover ? (
            <div
              className={`page-cover page-cover-band ${coverEditing ? "editing" : ""} ${coverDragging ? "dragging" : ""}`}
              style={cover}
              role="img"
              aria-label={coverEditing ? "Page cover. Drag to reposition." : "Page cover"}
              onPointerDown={handleCoverPointerDown}
              onPointerMove={handleCoverPointerMove}
              onPointerUp={handleCoverPointerUp}
              onPointerCancel={handleCoverPointerUp}
            >
              <div className="page-cover-actions">
                {canRepositionCover ? (
                  <button
                    type="button"
                    className={`page-cover-action ${coverEditing ? "active" : ""}`}
                    onClick={() => setCoverEditing((value) => !value)}
                    title={coverEditing ? "Finish repositioning" : "Reposition cover"}
                    aria-label={coverEditing ? "Finish repositioning cover" : "Reposition cover"}
                    aria-pressed={coverEditing}
                  >
                    <Move size={15} />
                  </button>
                ) : null}
                <button type="button" className="page-cover-action" onClick={() => setCoverPickerOpen(true)} onPointerEnter={preloadCoverPicker} title="Change cover" aria-label="Change cover">
                  <ImagePlus size={15} />
                </button>
                <button type="button" className="page-cover-action" onClick={() => { setCoverEditing(false); void setPageAppearance(page.id, icon, ""); }} title="Remove cover" aria-label="Remove cover">
                  <X size={15} />
                </button>
              </div>
              {coverEditing && canRepositionCover ? (
                <div className="page-cover-hint"><Move size={12} /> Drag to reposition</div>
              ) : null}
            </div>
          ) : null}
          <div className={`page-editor kind-${kind} ${cover ? "has-cover" : ""} ${icon ? "has-icon" : ""}`}>
            {parentIsDatabase && kind === "page" ? <DatabaseTemplateBanner pageId={page.id} databaseId={parentId} /> : null}
            <div className="page-head">
              {cover && icon ? (
                <button
                  type="button"
                  className="page-cover-badge"
                  onClick={() => setIconPickerOpen(true)}
                  onPointerEnter={preloadIconPicker}
                  title="Change page icon"
                  aria-label="Change page icon"
                >
                  <PageIcon value={icon} size={64} />
                </button>
              ) : null}
              {!icon || !cover ? (
                <div className={`page-appearance ${!cover && icon ? "with-icon" : ""}`}>
                  {!cover && icon ? (
                    <button type="button" className="page-appearance-icon" onClick={() => setIconPickerOpen(true)} onPointerEnter={preloadIconPicker} title="Change page icon" aria-label="Change page icon">
                      <PageIcon value={icon} size={46} />
                    </button>
                  ) : null}
                  <div className="page-appearance-bar">
                    {!icon ? (
                      <button type="button" className="page-appearance-button" onClick={() => setIconPickerOpen(true)} onPointerEnter={preloadIconPicker}>
                        <SmilePlus size={14} /> Add icon
                      </button>
                    ) : null}
                    {!cover ? (
                      <button type="button" className="page-appearance-button" onClick={() => setCoverPickerOpen(true)} onPointerEnter={preloadCoverPicker}>
                        <ImagePlus size={14} /> Add cover
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <div className="page-title-row">
                <TitleEditor
                  ref={titleInputRef}
                  pageId={page.id}
                  className="page-title-input"
                  value={titleValue}
                  onChange={(next) => {
                    titleRef.current = next.text;
                    titleMentionsRef.current = next.mentions;
                    if (!readOnly && isTitleDraft(next.text, next.mentions) !== renderedDraftRef.current) rerenderDraft();
                  }}
                  onBlur={commitTitle}
                  onEnter={titleEnter}
                  onEscape={titleEscape}
                  onArrowDownAtEnd={titleLeave}
                  onTab={titleLeave}
                  readOnly={readOnly}
                  allowMentions={kind === "page"}
                  tooltip={readOnly ? "This page is locked. Unlock it from the page menu to rename it." : undefined}
                  ariaLabel={kind === "database" ? "Collection name" : kind === "folder" ? "Folder name" : "Page title"}
                  placeholder="Untitled"
                />
              </div>
              {parentIsDatabase && kind === "page" ? <RowProperties databaseId={parentId} rowId={page.id} /> : null}
            </div>
            <SaveProblemBanner page={page} />
            {kind === "page" ? <PageStarter pageId={page.id} blank={starterBlank && isBlankDocument(editor.document)} readOnly={readOnly} /> : null}
            {kind === "database" ? <DatabaseView databaseId={page.id} /> : null}
            {kind === "folder" ? <FolderView folderId={page.id} /> : null}
            {kind === "custom" ? <CustomNodeView pageId={page.id} /> : null}
            {kind === "page" ? (
            <div className="page-body" ref={pageBodyRef} onKeyDownCapture={handleEditorKeyDownCapture} onMouseDownCapture={handleEditorLinkMouseDown} onClickCapture={handleEditorLinkClick} onAuxClick={handleEditorLinkClick} onContextMenu={handleEditorContextMenu}>
            <BlockNoteView
              editor={editor}
              theme={theme}
              slashMenu={false}
              formattingToolbar={false}
              linkToolbar={false}
              sideMenu={false}
              tableHandles={false}
              editable={!readOnly}
              spellCheck={spellcheck}
              className={`noteral-editor${readOnly ? " is-read-only" : ""}`}
              onChange={onChange}
            >
              {readOnly ? null : <NoteralSideMenuController pageId={page.id} />}
              {readOnly ? null : <FormattingToolbarController formattingToolbar={EditorFormattingToolbar} floatingUIOptions={formattingToolbarFloating} />}
              {readOnly ? null : <LinkToolbarController linkToolbar={EditorLinkToolbar} floatingUIOptions={linkToolbarFloating} />}
              <SuggestionMenuController
                triggerCharacter="/"
                getItems={async (query: string) => {
                  const defaults = getDefaultReactSlashMenuItems(editor);
                  const pluginItems = commandRegistry
                    .getSnapshot()
                    // Only commands a plugin added. App commands such as
                    // "Manage plugins" or "Configure …" are not blocks; they
                    // stay in the command palette.
                    .filter((command) => command.id.startsWith("plugin:"))
                    .map((command) => ({
                      title: command.title,
                      subtext: command.description ?? "Plugin command",
                      group: command.category || "Plugins",
                      aliases: command.keywords ? command.keywords.split(/\s+/) : [],
                      icon: <Puzzle size={18} />,
                      onItemClick: () => void command.run(),
                    }));
                  return rankSlashItems(arrangeSlashItems([...defaults, ...customItems, ...blockTypeItems, ...pluginItems]), query);
                }}
              />
              <MentionMenu editor={editor} pageId={page.id} />
              <WikiLinkMenu editor={editor} pageId={page.id} />
              <TagMenu editor={editor} pageId={page.id} />
              <PluginSuggesters editor={editor} pageId={page.id} />
            </BlockNoteView>
            <BlockDropZone containerRef={pageBodyRef} pageId={page.id} readOnly={readOnly} />
            <div className="page-below" aria-hidden="true" />
            </div>
            ) : null}
          </div>
        </div>
      </div>
      {iconPickerOpen ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspace?.id ?? ""}
            pageId={page.id}
            current={icon}
            onClose={() => setIconPickerOpen(false)}
            onPick={(value) => {
              setIconPickerOpen(false);
              void setPageAppearance(page.id, value, page.cover);
            }}
          />
        </Suspense>
      ) : null}
      {coverPickerOpen ? (
        <Suspense fallback={null}>
          <CoverPickerDialog
            open
            workspaceId={workspace?.id ?? ""}
            pageId={page.id}
            current={page.cover}
            onClose={() => setCoverPickerOpen(false)}
            onPick={(value) => {
              setCoverPickerOpen(false);
              setCoverEditing(false);
              void setPageAppearance(page.id, icon, value);
            }}
          />
        </Suspense>
      ) : null}
      {databasePickerOpen ? <PagePickerDialog
        open={databasePickerOpen}
        title="Add a collection"
        subtitle="Start a new collection, or show an existing one in this page."
        placeholder="Find a collection…"
        emptyText="No collections match."
        filter={(item) => kindOf(item) === "database" && !item.deletedAt}
        create={{ label: "New collection", hint: "An empty table, stored in this page", icon: <Table2 size={14} />, onCreate: () => createDatabaseBlock(databaseCursor.current) }}
        onClose={() => setDatabasePickerOpen(false)}
        onPick={(databaseId) => linkDatabaseBlock(databaseId, databaseCursor.current)}
      /> : null}
      {moveIds ? <PagePickerDialog
        open
        title={moveIds.length === 1 ? "Move block to page" : `Move ${moveIds.length} blocks to page`}
        subtitle={moveIds.length === 1 ? "It goes to the end of the page you pick." : "They go to the end of the page you pick."}
        placeholder="Find a page…"
        emptyText="No pages match."
        filter={(item) => kindOf(item) === "page" && item.id !== page.id && !item.deletedAt}
        onClose={() => setMoveIds(null)}
        onPick={(targetId) => {
          const state = useAppStore.getState();
          void moveBlocksToPage(editor, moveIds, targetId, { append: state.appendBlocksToPage, notify: state.notify });
        }}
      /> : null}
      {embedPick?.step === "page" ? <PagePickerDialog
        open
        title="Embed a block"
        subtitle="Pick the page the block is on. The embed stays in sync with it."
        placeholder="Find a page…"
        emptyText="No pages match."
        filter={(item) => kindOf(item) === "page" && !item.deletedAt}
        onClose={() => setEmbedPick((current) => (current?.step === "page" ? null : current))}
        onPick={(pageId) => setEmbedPick((current) => ({ step: "block", near: current?.near, pageId }))}
      /> : null}
      {embedPick?.step === "block" && embedPick.pageId ? <BlockPickerDialog
        pageId={embedPick.pageId}
        excludeBlockId={embedPick.pageId === page.id ? embedPick.near : undefined}
        onClose={() => setEmbedPick(null)}
        onPick={(blockId) => insertBlockEmbed(embedPick.pageId!, blockId, embedPick.near)}
      /> : null}
      {pickerOpen ? <PagePickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={(pageId) => {
          const handle = editorBridge.get(page.id);
          if (handle) void handle.insertPageLink(pageId);
        }}
      /> : null}
    </div>
  );
});
