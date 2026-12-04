# Editor context menu and Ctrl+A: rehearsal notes

Files: `EditorContextMenu.ts` (menu), `PageView.tsx` (wiring), `../lib/blockSelection.ts` (Ctrl+A steps), `../lib/editorMenuActions.ts` (links, tables, clipboard), `../lib/blockMenu.ts` (shared with `BlockHandleMenu.tsx`).

## Gold

The app's own menus: the host popup menu (`.popup-menu`, `popups.contextMenu`) used by the tab strip, tree and status bar, and the block handle menu's wording, icons and hints. No new visual language. Colour swatches are read from the editor's live `--bn-colors-highlights-*` values, so they match the theme.

## Design

- Order follows what was clicked: link / page chip / tag items, then clipboard (Cut, Copy, Paste, Paste as plain text, Select all), then selected text (Format, Add link, Ask AI), then the block under a type header ("Paragraph", "Table", "13 blocks").
- Long lists live in submenus, so the main menu stays at 10 to 15 rows: Turn into, Text color, Background, Move (up, down, Turn into page, Move to...), Rows and columns.
- Right-click inside a selection keeps it. Anywhere else it moves the caret there, or selects the block when it has no text (image, divider). The menu always acts on something visible.
- Read-only pages keep only reading actions (Copy, links, Copy link to block, Select all).
- Shift+right-click skips the menu and shows the browser's (spelling, Inspect). Fields inside the page (captions, database cells) keep their own menus.

## Captured (real app, server build, seeded Welcome pages)

1440x900 and 390x844, light and dark: caret, selected text with Format open, page chip, 13/18/24-block selection with Background open, heading with Turn into open, table cell with Rows and columns open, link (Open / background tab / system browser / Copy / Edit / Remove), menu at the viewport edge (flips inside), split panes.

## Measured

stageshow `layout-core.mjs` `auditLayout` on the open menu and submenu at all four sizes and themes: `no-issues-detected` (15 + 5 controls). Menus stay inside the viewport (at 390 the main menu was 133-381 px wide, submenu 147-382).

## Behaviour checks

- Ctrl+A in a paragraph selects its text, then all blocks highlighted; in a table cell: cell text, then all blocks; in a code block: all code, then all blocks. Backspace then deletes them all and Ctrl+Z restores them. Esc clears; Ctrl+A with nothing focused after that selects all blocks.
- Split panes: Ctrl+A twice in either pane highlights only that pane's blocks (18 / 0, then 0 / 24); its menu header shows that pane's count.
- Actions: Insert row below (4 to 5 rows, undo back to 4), Copy code (clipboard holds the code), Duplicate (25 to 26 blocks), Copy, Paste as plain text, Add link, Edit link, Remove link.
- Keyboard: the first item is focused when the menu opens, arrows move, Esc closes and gives focus back to the editor with the selection intact.

## Gate note

This is a real app screen, not a staged demo. `film.mjs --gate` needs a `.ss-stage` and reports "no visible stages", so the layout core was run against the live menus instead.

## Assumptions

- Paste runs a synthetic paste event built from `navigator.clipboard.read()`, so BlockNote's own paste handling (HTML, Markdown, images) applies. Where the clipboard can't be read, the menu says so and the keyboard shortcut still works.
- Copy and Cut use `document.execCommand`, falling back to writing text.

## Not checked

- macOS (Cmd+A, the ⌘ hints) and the Wails desktop webview: checked in Chromium on the server build only.
- Right-clicking an image block: the seeded pages have no image block (it is covered by a unit test).
- When a link is right-clicked inside selected text, the menu is about 25 rows and scrolls at 900 px high.
