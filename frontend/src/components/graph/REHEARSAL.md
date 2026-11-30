# Graph view: rehearsal notes

What was checked before handing over the graph tab (`GraphView`), the
canvas (`GraphCanvas`) and the right sidebar's local graph (`LocalGraph`), and
what was not.

## Gold

A calm map of how pages link, as a workspace tab like Home, not a modal. Quiet
warm-grey dots on the app's paper background, hairline links, labels in the UI
font with a halo in `--bg`. Colour is spent on two things only: the top-level
folder a page lives in (the `--tone-*-fg` tokens from database.css, the same
tones the database chips use) and the accent for the current page, the
selection and search matches. The chrome is the app's own: reading font for
the "Graph" title, `.icon-button`, `.segmented`, pill chips, the editor's
`--bg-raised` inspector column.

## Surfaces

- **Graph tab** (`graph:main`, one per workspace): opened by the rail button,
  the palette ("Open graph view", "Show current page in graph") and "Open full
  graph" in the sidebar. Persisted with the other tabs (the Go store now treats
  `graph:` ids as virtual tabs, like `home:` and `web:`).
- **Header**: title, counts (pages · links · orphans · workspace), search with a
  `/` key hint and "n of m", filter chips (Orphans, Folders, Collections), the
  filter menu (same toggles plus folder scope), the display menu (colour by
  folder / kind / none, labels auto / all / none, arrows, inspector), refresh,
  inspector toggle, shortcut sheet.
- **Canvas**: focus bar (Around X with depth 1–4, or "Focus on <current page>"),
  zoom + / − / fit, re-run layout, freeze, legend whose colour groups call a
  folder out on click.
- **Inspector**: overview (Pages / Links / Orphans, most-linked pages, layout
  spacing) or, for a selected page, icon, title, kind and folder trail, Open /
  To the side / Focus, links out / in, and "Links to" / "Linked from" lists.
- **Local graph** in the right sidebar's Graph tab (`fill`): depth 1 / 2 / 3,
  incoming / outgoing toggles, fit, "N pages within D hops", "Open full graph".

## States filmed / shot

Real app, server mode: `go build -tags server` binary on 127.0.0.1:8127
(`WAILS_SERVER_PORT`, isolated HOME/XDG, `--data-dir /tmp/gtest/data/noteral`),
workspace seeded through the real bindings (`CreateItem`, `SavePage` with
`pageLink` inline content): 69 items, 89 links. Playwright served the fresh
`frontend/dist` over the server's own assets so CSS changes did not need a Go
rebuild.

Screens (in `/tmp/gtest/shots`, not committed):
- `tab-1366-light/dark`: the tab opened from the rail, overview inspector.
- `select-1366-light`: "Second brain" selected (neighbourhood in accent,
  everything else faded), inspector with its 13 out / 2 in links.
- `focus-1366-dark`: Shift+Enter focus, depth 2, "Focused" state on the action.
- `help-1366-light`: the shortcut sheet.
- `tab-390-light/dark`, `select-390-dark`: phone width; the inspector becomes a
  bottom section only when a page is selected.
- `local-1366-light/dark(-panel)`: the local graph filling the 294 px sidebar.
- After a reload the graph tab comes back active (persistence).

No horizontal overflow at either width.

## Gate

`film.mjs --gate --still` with `.graph-view.active` as the stage (a scratch
copy of the script tagged it `.ss-stage` and pointed `playwright-core` at the
npx cache): **passed** at 1366 light, 1366 dark, 390 light, 390 dark.

Faults found and fixed on the way:
- "89 links" clipped by the header; the counts now drop to pages only below a
  900 px pane, and the heading never shrinks.
- Overview "Overview" kicker and the stats card started 11 px apart; the stats
  are now an unboxed row on the same left edge.
- Legend gutters uneven (12 px left / bottom, free on the right); it now sits
  flush in the stage's corner with its own rounded backing.
- Legend groups spilled their wrapping row; they are a two-column grid.
- 390: the wrapped toolbar reordered with `order` read as spilled slots; it is
  now a two-row grid (title + actions, search).
- Seen by eye but not by the gate: at 390 the "67 pages" count sat under the
  Filters button, and then "Graph" was clipped. The count is hidden under a
  440 px pane (the inspector carries it) and the menu carets go, so the title
  has room.

## Film / motion

- Loop not filmed for the tab. Judged from sequential shots: the layout settles
  in about 2 s with the camera auto-fitting, selection emphasis fades in over
  ~180 ms, the rAF loop stops when idle. Reduced motion pre-settles the layout
  and skips the fades (in code).

## Review (fresh eye, at 1:1)

- The fit ignored label width, so side labels were cut by the stage edge
  (worst in the 294 px sidebar: "Progressive summariza…"). The fit now pads
  nodes horizontally for their labels.
- Search field showed the global focus outline inside its own ring; removed.
- The inspector's "Shown" stat counted folders; it is "Pages" and counts what
  the header counts.
- Action buttons wrapped to two rows in the inspector; they share one row.
- The local graph had both a maximise icon and "Open full graph"; the icon
  went.

## Assumptions

- Colour by top-level folder by default; folders with fewer than 2 pages fall
  into "Other" (neutral), at most 8 tones.
- Folders off by default, collections on (unchanged).
- Click selects, double-click opens (the overlay opened on click; a tab has
  room for the inspector, so selection comes first). Enter opens the selection.
- "To the side" reuses another pane if one exists, else splits right.
- Plain wheel zooms in the tab; in the sidebar only Ctrl/⌘+wheel zooms.

## Unresolved

- SDK: `tabs.list` reports the graph tab as kind `"home"` (title "Graph"),
  because `TabInfo.kind` has no `"graph"`; `app.state` reports `"custom"`.
  Adding `"graph"` to `TabInfo.kind` needs an SDK + hub update.
- With ~70 pages at the 390 fit zoom only a few labels show; tap or zoom to read.

## Not checked

- Touch pinch on a real device (pinch code exists; only mouse was driven).
- Very large workspaces (> 700 pages switch to Barnes–Hut; unit-tested for
  speed, not filmed at 1000 nodes in the app).
- The desktop (WebKitGTK/WebView2) builds; only Chromium was used.
