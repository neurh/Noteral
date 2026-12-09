import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CaseSensitive, Ellipsis, Plus, RotateCw, Search, SquareTerminal, X } from "lucide-react";
import { Terminal, type IDisposable } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import "../styles/terminal.css";
import { popups, type PopupMenuItem } from "../lib/popups";
import { readClipboardText, writeClipboardText } from "../lib/editorMenuActions";
import { openExternal } from "../components/home/widgets";
import { newBrowserTab, shouldOpenInApp } from "../browser/open";
import { useAppStore } from "../store";
import { TerminalConnection } from "./connection";
import { detectPlatform, terminalKeyAction, type TerminalKeyAction } from "./keys";
import { FOCUS_TERMINAL_EVENT, newTerminal } from "./open";
import { DEFAULT_PREFS, MAX_FONT_SIZE, MIN_FONT_SIZE, folderLabel, parseOsc7, terminalTabTitle, useTerminalStore, type CursorStyle } from "./state";
import { mixColors, terminalFont, terminalTheme, watchTheme } from "./theme";

interface TerminalViewProps {
  tabId: string;
  active: boolean;
}

type Phase = "connecting" | "running" | "exited" | "reconnecting" | "failed";

const platform = detectPlatform();
const SHIFT_MOD = platform === "mac" ? "⌘" : "Ctrl+Shift+";

/**
 * A terminal tab: the person's own shell on a real pseudo-terminal, started
 * in their home folder. Stays mounted while hidden (like browser tabs), so
 * switching tabs never redraws or reconnects.
 */
export function TerminalView({ tabId, active }: TerminalViewProps) {
  const status = useTerminalStore((state) => state.status);
  const load = useTerminalStore((state) => state.load);
  // "Try again" after a refused session starts over with a fresh view.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={`page-pane terminal-pane${active ? " active" : ""}`} aria-hidden={!active}>
      {!status ? null : status.enabled ? (
        <TerminalSurface key={attempt} tabId={tabId} active={active} home={status.home} windows={status.os === "windows"} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <div className="terminal-off" role="status">
          <span className="terminal-off-icon" aria-hidden="true">
            <SquareTerminal size={20} />
          </span>
          <h2>The terminal is off here</h2>
          <p>{status.reason || "This build of Noteral has no terminal."}</p>
        </div>
      )}
    </div>
  );
}

interface SurfaceProps {
  tabId: string;
  active: boolean;
  home: string;
  windows: boolean;
  onRetry: () => void;
}

interface Live {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  connection: TerminalConnection | null;
}

function TerminalSurface({ tabId, active, home, windows, onRetry }: SurfaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const activeRef = useRef(active);
  const phaseRef = useRef<Phase>("connecting");
  const [phase, setPhaseState] = useState<Phase>("connecting");
  const [failure, setFailure] = useState("");
  const [finding, setFinding] = useState(false);
  const prefs = useTerminalStore((state) => state.prefs);
  const tab = useTerminalStore((state) => state.tabs[tabId]);
  const title = terminalTabTitle(tab, home);
  const folder = folderLabel(tab?.cwd, home);

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  /** Size the grid to the pane. Skipped while hidden: a hidden pane has no size. */
  const fit = useCallback(() => {
    const current = live.current;
    const host = hostRef.current;
    if (!current || !host || !host.clientWidth || !host.clientHeight) return;
    const size = current.fit.proposeDimensions();
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
    if (size.cols !== current.term.cols || size.rows !== current.term.rows) current.fit.fit();
  }, []);

  const runAction = useCallback((action: TerminalKeyAction) => {
    const current = live.current;
    if (!current) return;
    const { term } = current;
    if (action === "copy") {
      const text = term.getSelection();
      if (text) void writeClipboardText(text);
      term.clearSelection();
    } else if (action === "paste") {
      void readClipboardText().then((text) => {
        if (text) term.paste(text);
        term.focus();
      });
    } else if (action === "find") {
      setFinding(true);
    } else if (action === "select-all") {
      term.selectAll();
    } else if (action === "clear") {
      term.clear();
    }
  }, []);

  const restart = useCallback(() => {
    const current = live.current;
    if (!current?.connection) return;
    current.term.write("\r\n");
    current.connection.restart();
    current.term.focus();
  }, []);

  // The terminal and its connection live as long as the tab's view.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const store = useTerminalStore.getState();
    const prefsNow = store.prefs;
    const term = new Terminal({
      allowProposedApi: true,
      fontFamily: terminalFont(),
      fontSize: prefsNow.fontSize,
      lineHeight: 1.15,
      cursorStyle: prefsNow.cursorStyle,
      cursorInactiveStyle: "outline",
      cursorBlink: prefsNow.cursorBlink,
      scrollback: prefsNow.scrollback,
      theme: terminalTheme(),
      drawBoldTextInBrightColors: true,
      rightClickSelectsWord: platform === "mac",
      macOptionClickForcesSelection: true,
      smoothScrollDuration: 0,
      windowsPty: windows ? { backend: "conpty" } : undefined,
    });
    const fitAddon = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(search);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.loadAddon(
      new WebLinksAddon(
        (event, uri) => {
          // Ctrl/⌘+click, as in other terminals: a plain click selects text.
          if (!(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          if (shouldOpenInApp(uri)) void newBrowserTab(uri);
          else openExternal(uri);
        },
        {
          hover: () => {
            host.title = `${platform === "mac" ? "⌘" : "Ctrl"}+click to open the link`;
          },
          leave: () => {
            host.title = "";
          },
        },
      ),
    );
    term.open(host);
    // The GPU renderer draws a full screen of text in well under a frame;
    // the DOM renderer takes over if WebGL is missing or its context is lost.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // DOM renderer.
    }
    live.current = { term, fit: fitAddon, search, connection: null };
    fit();

    const disposables: IDisposable[] = [];
    term.attachCustomKeyEventHandler((event) => {
      const action = terminalKeyAction(event, platform, term.hasSelection());
      if (action === "shell") return true;
      if (action === "app") return false;
      if (event.type === "keydown") {
        event.preventDefault();
        event.stopPropagation();
        runAction(action);
      }
      return false;
    });

    let first = true;
    const connection = new TerminalConnection(
      { id: tabId, cols: term.cols, rows: term.rows },
      {
        onData: (bytes, rendered) => term.write(bytes, rendered),
        onReady: (info) => {
          // Rejoining a running shell (a reload, a reconnect): redraw from
          // its kept output. The reset goes through the write queue, so it
          // lands after anything still being drawn.
          if (info.replay > 0) term.write("\x1bc");
          else if (!first && info.created) term.write("\r\n");
          first = false;
          setFailure("");
          setPhase("running");
          useTerminalStore.getState().patchTab(tabId, { shell: info.shell, cwd: info.cwd, exited: false, ...(info.created ? { title: undefined } : {}) });
        },
        onExit: (code) => {
          setPhase("exited");
          useTerminalStore.getState().patchTab(tabId, { exited: true });
          term.write(`\r\n\x1b[2m[Process exited${code ? ` with code ${code}` : ""}. Press Enter to start a new shell.]\x1b[0m\r\n`);
        },
        onError: (message) => {
          setFailure(message);
          setPhase("failed");
        },
        onDisconnect: () => {
          if (phaseRef.current !== "exited") setPhase("reconnecting");
        },
      },
    );
    live.current.connection = connection;

    disposables.push(
      term.onData((data) => {
        if (phaseRef.current === "exited") {
          if (data === "\r") restart();
          return;
        }
        connection.write(data);
      }),
      term.onBinary((data) => {
        const bytes = new Uint8Array(data.length);
        for (let i = 0; i < data.length; i += 1) bytes[i] = data.charCodeAt(i) & 0xff;
        connection.write(bytes);
      }),
      term.onResize(({ cols, rows }) => connection.resize(cols, rows)),
      term.onTitleChange((value) => useTerminalStore.getState().patchTab(tabId, { title: value })),
      term.parser.registerOscHandler(7, (data) => {
        const cwd = parseOsc7(data);
        if (cwd) useTerminalStore.getState().patchTab(tabId, { cwd });
        return true;
      }),
      term.onSelectionChange(() => {
        if (!useTerminalStore.getState().prefs.copyOnSelect) return;
        const text = term.getSelection();
        if (text) void writeClipboardText(text);
      }),
    );

    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(host);
    const stopTheme = watchTheme(() => {
      term.options.theme = terminalTheme();
      const font = terminalFont();
      if (term.options.fontFamily !== font) {
        term.options.fontFamily = font;
        fit();
      }
    });
    const stopPrefs = useTerminalStore.subscribe((state, previous) => {
      if (state.prefs === previous.prefs) return;
      const next = state.prefs;
      term.options.cursorStyle = next.cursorStyle;
      term.options.cursorBlink = next.cursorBlink;
      term.options.scrollback = next.scrollback;
      if (term.options.fontSize !== next.fontSize) {
        term.options.fontSize = next.fontSize;
        fit();
      }
    });
    const onFocusRequest = (event: Event) => {
      if ((event as CustomEvent<{ tabId?: string }>).detail?.tabId === tabId) term.focus();
    };
    window.addEventListener(FOCUS_TERMINAL_EVENT, onFocusRequest);
    if (activeRef.current) requestAnimationFrame(() => term.focus());

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      stopTheme();
      stopPrefs();
      window.removeEventListener(FOCUS_TERMINAL_EVENT, onFocusRequest);
      for (const item of disposables) item.dispose();
      connection.dispose();
      live.current = null;
      term.dispose();
    };
  }, [tabId, windows, fit, runAction, restart, setPhase]);

  // Coming to the front: size to the pane (it may have changed while hidden) and take the keys.
  useEffect(() => {
    activeRef.current = active;
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      fit();
      if (!finding) live.current?.term.focus();
    });
    return () => cancelAnimationFrame(frame);
    // Focus only on activation, not on every find toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, fit]);

  const fontStep = (delta: number) => {
    const size = useTerminalStore.getState().prefs.fontSize;
    useTerminalStore.getState().setPrefs({ fontSize: delta ? size + delta : DEFAULT_PREFS.fontSize });
  };

  const menuItems = (forContext: boolean): PopupMenuItem[] => {
    const term = live.current?.term;
    const hasSelection = Boolean(term?.hasSelection());
    const setPrefs = useTerminalStore.getState().setPrefs;
    const cursor = (style: CursorStyle, label: string): PopupMenuItem => ({
      label,
      checked: prefs.cursorStyle === style,
      keepOpen: true,
      run: () => setPrefs({ cursorStyle: style }),
    });
    const editing: PopupMenuItem[] = [
      { label: "Copy", icon: "copy", hint: `${SHIFT_MOD}C`, disabled: !hasSelection, run: () => runAction("copy") },
      { label: "Paste", icon: "clipboard-paste", hint: `${SHIFT_MOD}V`, run: () => runAction("paste") },
      { label: "Select all", icon: "text-select", run: () => runAction("select-all") },
      { type: "separator" },
      { label: "Find…", icon: "search", hint: `${SHIFT_MOD}F`, run: () => runAction("find") },
      { label: "Clear", icon: "eraser", hint: platform === "mac" ? "⌘K" : undefined, run: () => runAction("clear") },
    ];
    if (forContext) {
      return [...editing, { type: "separator" }, { label: "New terminal", icon: "plus", hint: `${SHIFT_MOD}\``, run: () => newTerminal() }];
    }
    return [
      { label: "Restart shell", icon: "rotate-cw", description: "End this shell and start a new one here", run: restart },
      ...editing,
      { type: "separator" },
      {
        label: "Text size",
        icon: "a-large-small",
        hint: `${prefs.fontSize}px`,
        children: [
          { label: "Larger", icon: "plus", disabled: prefs.fontSize >= MAX_FONT_SIZE, keepOpen: true, run: () => fontStep(1) },
          { label: "Smaller", icon: "minus", disabled: prefs.fontSize <= MIN_FONT_SIZE, keepOpen: true, run: () => fontStep(-1) },
          { label: "Default size", icon: "rotate-ccw", disabled: prefs.fontSize === DEFAULT_PREFS.fontSize, run: () => fontStep(0) },
        ],
      },
      {
        label: "Cursor",
        icon: "text-cursor",
        children: [
          cursor("bar", "Bar"),
          cursor("block", "Block"),
          cursor("underline", "Underline"),
          { type: "separator" },
          { label: "Blinking", checked: prefs.cursorBlink, keepOpen: true, run: () => setPrefs({ cursorBlink: !useTerminalStore.getState().prefs.cursorBlink }) },
        ],
      },
      {
        label: "Copy on select",
        icon: "clipboard-copy",
        checked: prefs.copyOnSelect,
        description: "Selected text goes straight to the clipboard",
        keepOpen: true,
        run: () => setPrefs({ copyOnSelect: !useTerminalStore.getState().prefs.copyOnSelect }),
      },
      { type: "separator" },
      { label: "Close terminal", icon: "x", danger: true, run: () => void useAppStore.getState().closeTab(tabId) },
    ];
  };

  const statusChip =
    phase === "exited" ? (
      <span className="terminal-chip">Exited</span>
    ) : phase === "reconnecting" ? (
      <span className="terminal-chip">Reconnecting…</span>
    ) : phase === "failed" ? (
      <span className="terminal-chip danger" title={failure}>
        Stopped
      </span>
    ) : null;

  return (
    <>
      <div className="terminal-toolbar">
        <span className="terminal-heading" title={tab?.cwd || home}>
          <SquareTerminal size={15} className="terminal-heading-icon" aria-hidden="true" />
          <span className="terminal-title">{title}</span>
          {folder && !title.includes(folder) ? <span className="terminal-folder">{folder}</span> : null}
          {statusChip}
        </span>
        <span className="terminal-actions">
          {phase === "exited" || phase === "failed" ? (
            <button type="button" className="text-button terminal-restart" onClick={phase === "failed" ? onRetry : restart}>
              <RotateCw size={13} /> {phase === "failed" ? "Try again" : "New shell"}
            </button>
          ) : null}
          <button type="button" className={`icon-button${finding ? " is-on" : ""}`} aria-label="Find" title={`Find (${SHIFT_MOD}F)`} onClick={() => setFinding((open) => !open)}>
            <Search size={15} />
          </button>
          <button type="button" className="icon-button" aria-label="New terminal" title={`New terminal (${SHIFT_MOD}\`)`} onClick={() => newTerminal()}>
            <Plus size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Terminal options"
            title="Terminal options"
            onClick={(event) => void popups.menuAt(event.currentTarget, menuItems(false), { placement: "bottom-end", width: 248 })}
          >
            <Ellipsis size={16} />
          </button>
        </span>
      </div>
      <div className="terminal-body">
        <div
          ref={hostRef}
          className="terminal-host"
          data-terminal=""
          onContextMenu={(event) => {
            event.preventDefault();
            popups.contextMenu(event, menuItems(true), { width: 220 });
          }}
        />
        {finding && live.current ? (
          <TerminalFind
            search={live.current.search}
            onClose={() => {
              setFinding(false);
              live.current?.term.focus();
            }}
          />
        ) : null}
        {phase === "failed" ? (
          <div className="terminal-failure" role="alert">
            {failure || "The terminal stopped."}
          </div>
        ) : null}
      </div>
    </>
  );
}

function findDecorations() {
  const theme = terminalTheme();
  const background = theme.background ?? "#f7f3ec";
  const accent = theme.cursor ?? "#b1533d";
  const warning = theme.yellow ?? "#9a6a28";
  return {
    matchBackground: mixColors(warning, background, 0.28),
    matchOverviewRuler: warning,
    activeMatchBackground: mixColors(accent, background, 0.45),
    activeMatchColorOverviewRuler: accent,
  };
}

function TerminalFind({ search, onClose }: { search: SearchAddon; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<{ index: number; count: number }>({ index: -1, count: 0 });

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const sub = search.onDidChangeResults(({ resultIndex, resultCount }) => setResults({ index: resultIndex, count: resultCount }));
    return () => {
      sub.dispose();
      search.clearDecorations();
    };
  }, [search]);

  const step = useCallback(
    (direction: 1 | -1, incremental = false) => {
      if (!query) {
        search.clearDecorations();
        setResults({ index: -1, count: 0 });
        return;
      }
      const options = { caseSensitive, incremental, decorations: findDecorations() };
      if (direction === 1) search.findNext(query, options);
      else search.findPrevious(query, options);
    },
    [caseSensitive, query, search],
  );

  useEffect(() => {
    step(1, true);
  }, [step]);

  const count = !query ? "" : results.count ? `${results.index + 1} of ${results.count}` : "No results";

  return (
    <div className="find-bar terminal-find" role="search" aria-label="Find in terminal">
      <div className="find-row">
        <div className="find-field">
          <input
            ref={inputRef}
            className="find-input"
            value={query}
            placeholder="Find in terminal"
            aria-label="Find in terminal"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
          />
          <span className={`find-count ${query && !results.count ? "empty" : ""}`} aria-live="polite">
            {count}
          </span>
        </div>
        <button
          type="button"
          className={`icon-button tiny ${caseSensitive ? "is-on" : ""}`}
          onClick={() => setCaseSensitive((value) => !value)}
          aria-label="Match case"
          aria-pressed={caseSensitive}
          title="Match case"
        >
          <CaseSensitive size={15} />
        </button>
        <button type="button" className="icon-button tiny" onClick={() => step(-1)} disabled={!results.count} aria-label="Previous match" title="Previous (Shift+Enter)">
          <ArrowUp size={14} />
        </button>
        <button type="button" className="icon-button tiny" onClick={() => step(1)} disabled={!results.count} aria-label="Next match" title="Next (Enter)">
          <ArrowDown size={14} />
        </button>
        <button type="button" className="icon-button tiny" onClick={onClose} aria-label="Close find" title="Close (Esc)">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export default TerminalView;
