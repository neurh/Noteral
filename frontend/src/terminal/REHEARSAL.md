# Terminal: rehearsal notes

A real app screen, so the stageshow "faux UI" savings don't apply here: it runs
a real shell with real output, states and controls.

## Placement

The terminal is a **workspace tab** (`term:<id>`), opened from the rail
(`square-terminal`, under Today), with Ctrl/⌘+`, or with "Open terminal" in the
palette. Ctrl/⌘+Shift+` opens another one. It behaves like the browser and
graph tabs: you can split it, drag it, and keep it beside a page. It stays
mounted while hidden, so switching tabs never redraws it or reconnects it. A
bottom dock would have been a second layout system next to panes, and the pane
system already does splits.

## Mapping to the app's tokens

| Terminal | Token |
| --- | --- |
| background, cursor accent | `--bg` |
| foreground | `--text` |
| cursor, active find match | `--accent` |
| red / green / yellow | `--danger` / `--success` / `--warning` |
| selection | `--selection` (inactive: `--bg-hover`) |
| font | `--font-mono`, 13px, line height 1.15 |
| toolbar | `--panel-head-h`, `--border`, `.icon-button`, `.text-button` |
| find | the editor's `.find-bar` |
| menus | `popups.menuAt` / `popups.contextMenu` |

The other ANSI colours come from warm palettes tuned for each base (light: dark
inks on `#f7f3ec`; dark: soft pastels on `#1d1b18`). The palette switches when
`--bg` is dark, so a custom appearance theme also works. Theme changes
(`data-theme`, appearance CSS, OS scheme) apply live through a MutationObserver.

## Checked (server build, headless Chromium, throwaway `--data-dir`)

- 1280 light: prompt colours, `ls --color`, 16-colour/truecolor/bold/underline,
  wide CJK and accented text, and the tab title from the shell
  ("bash: ~/Projects/noteral-notes"), which follows `cd` through OSC 7.
- 1280 dark: the palette swaps with no reload. The options menu is in the app's
  menu style. The inactive cursor draws as an outline while the menu has focus.
- Find (Ctrl+Shift+F): counts matches ("1 of 1") and uses the accent for the
  active match.
- 390 (light and dark): the folder label drops, the toolbar keeps title, find,
  new and menu, and the grid refits to about 40 columns.
- Reload: the tab comes back and the running shell is rejoined, with its screen
  redrawn from the kept output.
- `exit`: an "Exited" chip and a "New shell" button appear, and Enter in the
  terminal starts a new shell.
- Server build without `NOTERAL_SERVER_TERMINAL=1`: an "off" card that explains
  how to turn it on.

## Speed (this machine)

- Go side (`go test -run TestMeasure`, env `NOTERAL_TERM_BENCH=1`): echo
  round-trip p50 0.43 ms, p95 0.55 ms, p99 1.8 ms. `cat` of 40 MB runs at about
  10 MB/s in about 31 KB frames.
- In the page (headless, software GL): from key to echoed frame, p50 12 ms and
  p95 43 ms over Wails's stream transport. End to end with the DOM renderer, it
  draws about 1.5 MB/s. Ctrl+C in the middle of `yes` brings the prompt back in
  about 0.8 s. Rendering is the limit here, because headless Chromium draws
  without a GPU. With a GPU, xterm's WebGL renderer is much faster.

## Faults found and fixed while rehearsing

- Terminal tabs were dropped on reload, because the Go store did not know the
  `term:` prefix (fixed in `internal/store/pages.go`, with a test).
- A page that went away without closing its stream could block the session for
  good. Its queue filled, the shell blocked on output, and then input echo
  blocked too. Now a view that takes nothing for 5 s is dropped and reconnects
  (`TestServeDropsAStuckView`).
- Ctrl+C under a flood took 2.5 to 4 s, because too much output was queued.
  The ack window is now 512 KB (acks every 64 KB) and the per-view queue is
  8 frames.
