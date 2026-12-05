# Rehearsal: block handle, insert lines, table handles

Files: `BlockHandleMenu.tsx` (handle, `NoteralSideMenuController`, clipped layer), `BlockInsertLines.tsx` (+ test), `styles.css` (`.editor-handle-layer`, `.block-handle`, `.block-insert*`, table handle chips), `PageView.tsx` (`tableHandles={false}`; the controller renders BlockNote's table handles itself).

Gold: the app's own quiet gutter controls. Faint ink (`--text-faint`) at rest, `--bg-hover` chip on hover, `--accent` only for the one thing you are about to do (the "+" and the guide line). There is no new visual language.

Design:
- One handle in place of "+" and the old handle: a 2×3 dot grip (16px icon in a 20×24 chip, radius 6, `--text-faint` → `--text-muted` on a `--bg-hover` chip). The earlier capsule-with-grooves read as a scroll wheel and was too faint; three bars read as a stack of lines next to the insert dashes. Dots stay distinct from the dashes. It is still draggable, opens the block menu on click and on Enter, and keeps `aria-label`/`aria-haspopup`.
- Column: dash – six-dot grip – dash, one axis. Grip chip 20×20 (menu 5–25px), dashes 8×2 centred at 1px and 29px, so each sits 14px from the grip's centre (measured: 15px gap above and below the dots at 2x). The insert buttons use a fixed 8px grid track: an auto track grew to the 16px "+" and pushed the resting dash 4px off centre (the earlier "not centred" report). Placing the dashes on the block's real edges was tried and rejected: on multi-line blocks it split them from the grip. The hover guide still lands on the block's real edge.
- Insert lines: 12px × 2px dashes just above and below the handle, on the block's top and bottom edges. Hovering one turns it into an 18px accent "+" disc and draws a 2px accent guide across the block where the new block will land. Click adds an empty paragraph there (or reuses the block if it is already an empty paragraph) and opens the "/" menu. They are inside the side menu, so moving block → handle → line never switches block. They hide while the block menu is open. Touch (`hover: none`) hides them; the handle stays.
- Tall blocks (database, table) whose top is scrolled away: the handle follows the visible part (`keepInView`) and "add above" is hidden (`data-top-hidden`).
- Clipping (item B): the side menu and table handles portal into `.editor-handle-layer`, a zero-size `position: relative` div inside the page scroller. Their containing block is therefore inside `.page-scroll`, which clips them to the pane. Before, it was `.pane-body`, outside the scroller, so they painted over the tab bar and header. The block menu itself still opens in the editor portal, so it is not cut off.

Captured (1280×800 and 390×800, DPR 2, light and dark): rest, grip hover, before-line hover, after-line hover, menu open, click-insert (slash menu open on the new empty line). Toggle, heading, code, quote and callout handles. Table: hover a body row, the header row and the last column, with the table top scrolled 40px under the pane top, in a right split pane with the table scrolled horizontally, and at 390.

Measured: every visible control rect vs `.page-scroll` plus `elementFromPoint` at its centre. Anything outside the scroller is covered by the tab strip or header (clipped) and never paints on top. Before the fix, the side handle and insert lines hit `icon-button`/`tab-strip`/`page-header` with the table scrolled; after the fix, 0 controls paint outside. In the split pane the add-column bar stays inside the left pane.

Behaviour checks: drag the handle onto block 3 → block moved, Ctrl+Z restores. Focus the handle and press Enter → menu opens. Old and new builds compared on the same script.

Gate: real app screen, not a staged demo. `film.mjs --gate` needs a `.ss-stage` and reports "no visible stages" here, so it does not apply. `layout.mjs` on the app reported one unrelated fault (`button.page-cover-badge` 72px vs 78px needed) and nothing in the editor gutter.

Assumptions: an insert on an empty paragraph reuses it rather than stacking empty lines (same as the old "+"). Alt-click side flip is gone: each line names its side.
Unresolved: BlockNote's table handles keep their own icons, restyled to paper chips in the app tokens but not redrawn.
Not checked: a real touch device, Windows/macOS WebView rendering, column (multi-column) blocks (none in the seed data), drag between split panes.

## Editor polish: highlights, split-pane toolbar, drop line, divider colour

- Colours: BlockNote's highlight vars (`--bn-colors-highlights-*`) now map onto the app's option tones (`--tone-*-bg` / `--tone-*-fg`, styles/database.css), the same palette as callouts and database options. Before, dark mode used saturated fills (`#be3434`, `#b58b00`…) behind light text. The mapping drives the inline marks, block colours and every swatch (handle menu, right-click menu), in both themes. Gray text is `--text-muted`.
- Inline highlight: `padding 0.08em 0.14em`, `radius 0.24em`, `box-decoration-break: clone`, so each wrapped line gets its own rounded ends. The colour marks rank first (`lib/editorStyleSpecs.ts`), so a bold or italic word inside a highlight no longer splits it into three rounded pills.
- Formatting and link toolbars are now `position: fixed` (EditorToolbars.tsx). A narrow split pane used to clip them at its edge and shrink `max-width`, wrapping them onto two rows. Now they keep the single-pane look. They stay inside their pane while they fit, cross onto the neighbour only when the pane is narrower than the toolbar, flip below the text near the pane's top, and hide once their text scrolls out of the pane.
- Drop line: handle drags use BlockNote's drop cursor at 2px in `--accent` with rounded ends. It was a 5px pale-blue `#ddeeff` bar. Sidebar and page drops (`.block-drop-line`) use the same caret, without the halo and ring dot. A drop into a toggle gets a soft accent wash, not the blue box.
- Divider colour: dividers now have a `textColor` prop (`DividerBlock.ts`). Block menu → Color shows a "Line" section with rule swatches, and the right-click menu says "Line color". The line is drawn in `currentColor` at 78%. Markdown still exports `***`, HTML exports `<hr>`, and old dividers load as "default".
- Not filmed: the stageshow gate needs a `.ss-stage`, and the 3 GB machine was shared with five agents. Verified by unit tests (DividerBlock.test.ts) and code reading of floating-ui/BlockNote internals.
