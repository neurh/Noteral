# Database graph view — rehearsal notes

`DbGraphView.tsx` (+ `GraphSettings.tsx`, `graphViewData.ts`, `styles/database-graph.css`).
It is a real app screen, not a staged demo: real rows, real states, real controls.

## Look and hierarchy

- Reuses the workspace page graph (`components/graph/`): same force simulation, canvas
  renderer, label halo, hover dimming, zoom group (`.graph-zoom`), focus bar
  (`.graph-focusbar` + `.graph-depth`) and legend (`GraphLegend`). Nothing is a new
  visual language.
- Order of attention: the graph (stage) > the slim head (counts, find, settings) >
  focus bar (only in a local graph) > legend and zoom controls in the corners.
- No floating property card and no "nothing joins these rows" note: a click on a row
  opens it the view's way (`view.openIn`), and rows without edges are just nodes.
- Colours come only from tokens: option colours map to `--tone-*-fg` (default
  options stay neutral `--text-muted`), chrome uses `--bg`, `--bg-raised`,
  `--border`, `--text*`, `--accent`, `--focus`, `--shadow-*`.
- Group-by hubs render as the page graph's "folder" nodes in the option's tone, with
  faint "contains" lines, so clusters read without hulls.

## Interaction

- Click a row (or related page): open it. Click a group hub: light up its rows (again
  to let go). Click empty canvas: clear. Drag: move a node; Space freezes the layout.
- Right click (or the ContextMenu key / Shift+F10): Open, Open in new tab, Open in side
  peek, Focus on this row/group, Centre, Hide from graph.
- Focus = local graph: the row and its neighbours 1–3 hops out (keys 1–3 or the
  segmented control). Hubs are reached but not walked through, so a tag does not drag
  its whole group in. Esc or × returns to the whole graph, framed again.
- Hide: removes a node for this session; "Show N hidden" in the counts brings all back.
- Keyboard on the stage: arrows walk to the nearest node that way (neighbours
  preferred), Enter opens, Shift+Enter focuses, H hides, + − zoom, F/0 fit, R re-layout,
  / find, Esc steps back (find, colour call-out, selection, focus).
- Find: Enter / ↓ next match, ↑ previous, Shift+Enter focus on the match.

## States covered (unit/render tests)

- Rows with relation edges (mutual merged), page links, outside related pages.
- No rows (with a "New row" button), filtered to nothing (no button, filter text).
- Rows but no edges: drawn quietly, no note, counts say "0 connections".
- Everything hidden because unconnected rows are off.
- Keyboard: arrow selects, Enter opens through `db.openRow`, no card is rendered.
- Focus with depth switch and Esc back; hide and "Show 1 hidden".
- Find: match count, "None"; legend click highlights a colour group.
- Settings: only non-default values are stored on `view.graph`.
- Pure helpers: `localHops`, `narrowModel` (sizes keep whole-graph values),
  `nodeInDirection`.

## Layout checks

- Inline: fixed height from settings (default 420px, 240–900), ctrl/cmd+scroll to
  zoom with a hint, so page scrolling is not hijacked.
- Full page: fills the pane (`usePaneHeight`, min 320px).
- Container query at 520px (390px phones): find takes the whole head row, the legend
  narrows and drops its hint so it clears the zoom group, the focus bar spans the top.
- Canvas pauses when off-screen (IntersectionObserver) or the window is hidden, and
  the simulation stops once settled. Focus and hide narrow the model the canvas gets,
  so a big database's local graph is cheap.

# Card property editing — rehearsal notes

`CardProperty.tsx` (+ `rowHold.ts`, the `.db-card-prop` / `.db-prop-slots` block in
`styles/database.css`). Used by `Cards.tsx` (board and gallery cards, list rows) and
`CalendarView.tsx` (calendar entries). Real app screen: real rows, real editors.

## Look and hierarchy

- No new editors: every value opens the table's `CellEditor` (option picker, date
  picker, relation picker, text/number/url/email/phone input, custom types) anchored to
  the value; checkboxes reuse `CheckboxToggle`.
- At rest a card looks exactly as before. Hover gives an editable value the same faint
  wash as a table cell (`color-mix(--text 7%)`); keyboard focus shows `--focus`.
- Empty editable properties don't take a line: they sit as a row of 22px property icons
  (`PropertyIcon`) at the bottom of a card / before the values on a list row, invisible
  until the card is hovered or focused (always faintly visible on touch screens). Each
  has a tooltip and the label "Add <name>". Calendar entries are too small for them.
- Read-only kinds (formula, rollup, created/edited time, button, title) look and act as
  before: a click opens the page.

## Interaction

- Click/tap a value: edit it; the card doesn't open. Click title or card padding: opens.
- Links, e-mails, phones and relation chips on a card edit too; Ctrl/Cmd/Shift-click
  or middle-click still follows them.
- Enter/Space on a focused value opens the editor; Esc closes it and focus returns to
  the value. A press outside closes the editor without also opening the card under it.
- While an editor is open the view holds its order, grouping and filtering (`rowHold`),
  so a card whose value changes stays where it is (and a newly filled property keeps
  its slot) until the editor closes; then it moves.
- Drag still starts from anywhere on a card, values included (native DnD; a click is
  never a drag).
- Locked databases: values stay editable, as in the table (lock covers structure only).

## Layout checks

Filmed in the real server build at 1440x900 and 390x844, light and dark: board
(priority picker, number input in a sorted board, slot fill, link edit, date picker,
keyboard open/close, formula, checkbox, outside press), gallery grouped by status
(status pick moves the card only after closing, multi-select stays open), calendar
(priority picker, title opens), list (slot fill, title opens).
