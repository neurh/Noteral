# Canvas — rehearsal notes

## Round 1 — canvas editor (2026-12-04)

Real app screen, so `film --gate` does not apply. Rehearsed with scripted
Playwright runs against the server build (`bin/noteral-server`, scratch data
dir) at 1440×900 and 390×844, light and dark. Seeded with two real pages and a
canvas "Spring launch plan" (two groups, text cards with headings and a
checklist, a sticky note, two page cards, a diamond shape, a link card, five
links with labels and a dashed style).

Script steps: open the canvas → Card tool, click to place, type Markdown,
Escape → drag the card → drag from its top connector onto "Goal" (new link) →
Ctrl+Z / Ctrl+Shift+Z → select "Goal" → Color menu → Purple → right-click the
empty board (menu) → Ctrl+F "launch" → double-click the board and leave the new
card empty → Ctrl+Z.

Checks: header count goes 10 → 11 cards, 5 → 6 links, back to 5 on undo and 6
on redo; the typed card renders "Hello canvas" with bold; the drag snaps to the
grid; find reports 1 of 1 and rings the "Launch week" group; the empty card
disappears on Escape and leaves no undo step; the status bar matches the header
and shows "Saved". The only console error is `/wails/custom.js` 404, which the
server build always returns.

Fixed after the first stills:
- The page tree and Subpages block showed a plain page icon for a canvas; they
  now use the canvas icon.
- At the app's pane width the zoom bar collided with the tool bar along the
  bottom edge. A container query on the pane moves the zoom bar (and minimap and
  find bar) to the top right when the pane is under 1060px.
- At 390 the tool bar ran off the pane. It scrolls sideways now, with Undo and
  Redo hidden (Ctrl+Z still works), and the zoom bar stacks vertically.
- Zoom to fit kept a fixed 96px margin, so small panes fitted to 10%. The
  margin now scales with the pane.
- The status bar said "18 cards" after a save: the server counted the blocks a
  canvas is read as. `blocknote.Analyze` now counts cards for a canvas body.
- The color, shape, text and align menus dropped down over the selected card,
  hiding the change. They open above the selection bar (new `top-start`
  Popover placement), below it when there is no room.
- A double-click on the board left an "Empty card" behind when nothing was
  typed. A card made for typing that ends empty is removed, with its undo step.

Not checked:
- Pen and eraser strokes, image upload and paste, `.canvas` import/export dialog
  and copy as Markdown were exercised in unit tests only, not in the browser.
- Touch and trackpad pinch on real hardware; the desktop (Wails) shell.
- Very large boards (hundreds of cards) for frame rate.

## Round 2 — 2026-12-04

Board used: "Launch board" (seeded): Plan/Show groups, a rich page card, the
"Launch tasks" collection card, a YouTube embed, hex-colored cards, a diamond.
Filmed at 1440×900 (light and dark) and 390×844.

- Colored cards: the 4px top bar is gone; color is fill + border only.
- Page cards render real blocks (headings, marks, bullets, checklists,
  callouts, code) in the reading font; at 180% they read like the editor.
- Collection cards: view tabs, entry count, table/board/list/gallery switcher
  (saved on the card), status/select chips, "+" new entry, open row.
- Custom colors: hex field + native picker + recent colors; stored as `#rrggbb`
  and exported to JSON Canvas unchanged.
- YouTube/Vimeo/Loom/Spotify/Figma links become player cards: poster + play,
  iframe only after play (youtube-nocookie), shield over a playing video while
  the card is not selected so drags still work.
- Board style panel: 6 looks, background (tones + hex), pattern, card style,
  corners, font, link path/line/weight. Per-card font/fill/border popover.
- Canvas icon: header icon opens the icon picker (same as pages).
- Templates: kanban, mind map, flowchart, SWOT, retro, timeline.
- Presentation: top-level groups become slides (row, then column); refits on
  full-screen resize (fault found in the first take: slide 1 kept the 55% view).
  Present bar made opaque after it was unreadable over a card.
- Plugin cards (`canvas.registerCardType`): rendered via ViewFrame surface
  "card"; real clicks inside save via `setData`, one undo step each.
  Missing type → placeholder that keeps the card's data.

Known: headless Chromium shows a black player (no codecs); not a fault in-app.

## Round 3 — YouTube "Video player configuration error" (153)

Cause: the desktop app's pages load from `wails://localhost`, which sends no
Referer, and YouTube refuses embeds without one. Reproduced headless: a
no-referrer parent shows "Error 153"; the same player from an http loopback
page plays. Fix: `internal/embedhost` serves `/embed?src=…` on
`http://127.0.0.1:<random port>` (allowlisted player hosts only, Host checked),
the app reports it at `/__embed-host`, and `lib/playerHost.ts` frames players
through it when the page's own origin can't send a referrer. Verified: player
renders and plays via the host from a no-referrer parent.
Not checked: inside the real desktop shell (no GTK 4 here).

## Round 4 — black player in the desktop app

Reproduced with WebKitGTK 2.54 (the desktop engine) under Xvfb: with the
player host, YouTube no longer errors, but the player stays black. The frame
loads (one `<video>`), and `MediaSource.isTypeSupported` reports VP9 only, with
no Opus, AAC or H.264. Installed GStreamer here: plugins-base and -good only,
no `gstreamer1.0-libav` or `-plugins-bad`. This is a system codec gap, not a
frame problem; Chromium plays the same page.
Fix: the app bundles GStreamer's Opus parser (`internal/gstcodecs`, LGPL,
from Ubuntu 22.04 so it loads on GStreamer 1.20+, amd64 and arm64). At start,
if the system has no `libgstopusparse.so`, it is written to the user cache and
added to `GST_PLUGIN_PATH`. No message, no manual install. The .deb/.rpm also
recommend libav and plugins-bad for H.264/AAC players (Vimeo, Loom).
Filmed in the real desktop build (gtk3, WebKitGTK 2.54) under Xvfb with real
clicks: card play → YouTube player loads → its play button → video plays
(frames change between captures). WebKit blocks autoplay with sound in
frames, so YouTube asks for its own play click once.

## Round 5 — no sound; YouTube menu scroll moved the canvas

No sound: this machine has no PulseAudio or PipeWire server and no
`gstreamer1.0-alsa`, so GStreamer had no audio output (pulsesink "Failed to
connect", nothing else to fall back to). The app now also bundles `alsasink`
(`libgstalsa.so`, gst-plugins-base 1.20.1, Ubuntu 22.04, amd64 + arm64) and
adds whichever bundled plugins the system lacks. Checked with GST_DEBUG: the
autoaudiosink picks `alsa` and opens the card.
Menu scroll: WebKitGTK hands a wheel the player frame used to the parent page
too (target = the iframe), so the canvas panned under YouTube's settings menu.
The canvas wheel handler now ignores wheels whose target is an iframe.
Filmed in the desktop build with real input: the menu scrolls and the canvas
stays put; with the card unselected (shield), wheel over the video still pans.

## Round 6 — first click plays, wheel over players

- WebKitGTK refuses to start a YouTube player from script (autoplay, playVideo,
  IFrame API): only a real click inside its frame plays. So the card arms the
  player (loads it under the poster) on hover or selection and reveals it once
  loaded + 500 ms; the first click lands on YouTube's own play button.
- WebKitGTK hands the page every wheel over a frame (target = IFRAME), whether
  the frame scrolled or not, and the page can't tell which. A click into the
  player (window blur with the frame focused) marks it `data-engaged`; while
  engaged the canvas ignores wheels over it, and moving the pointer off the
  frame clears it. Otherwise the canvas pans over the card as before.
- Verified in the desktop build under Xvfb with real clicks: one click played
  the video (frames differ 4 s apart); wheel over the engaged player left the
  canvas still; after moving away and back, the same wheel panned the canvas.

## Round 8 — style menu, background image, AI, to-dos, icons, hide UI

- Style menu: one scrollbar (popover max-height, inner panel unclipped).
- Canvas background image: upload or link, fit (cover/contain/tile) and dim;
  stored under `url` so asset URLs hydrate like other images.
- Card editors: no focus outline while writing.
- Page actions menu on a canvas: no Full width/Background/New child/page
  exports; instead Canvas style…, Insert template…, Present, Hide toolbars
  (Ctrl+.), Copy as Markdown, Export/Import JSON Canvas.
- AI: no separate panel. The toolbar ✦ button, selection bar, card menu and
  `I` open a short menu (Ask…, Create: brainstorm, mind map, flowchart, board,
  timeline, SWOT; This canvas: summarize, organize, connections, next steps).
  Each sends to the sidebar assistant, which now has `canvas.read`
  (with `selected`) and `canvas.build` (structure in, tidy layout out, one
  undo step) loaded on canvas pages.
- To-dos: clicking a checkbox ticks it (one undo step); cards with 2+ tasks
  show a progress bar (3/5). Toolbar "Add a to-do list".
- Icon stickers: emoji or Lucide icon with an optional caption; double-click
  or "Change icon…" opens the icon picker.
- Hide toolbars: Ctrl+. or menus; a faint "Show toolbars" pill bottom-right.
- Embed head: the open-in-provider icon is now a ⋯ menu button that opens the
  card menu ("Open in YouTube", "Copy link", …).
- Checked at 1440×900 and 390×844 (server build, Playwright): no page errors;
  tick → 3/5; Ctrl+. hides header/toolbar/zoom; menus fit at 390.

## Round 9 — sharp zoom, shape editor, templates, more shapes

- Deep zoom: the world layer had `will-change: transform` all the time, so the
  browser rasterized cards once and scaled the bitmap (blurry past ~200%). It
  now gets `is-moving` (and the hint) only while the view moves, cleared 160 ms
  after it rests, so text and outlines re-raster sharp; the offset is rounded
  to whole pixels. Max zoom is 800%. Checked at 800% on the Database cylinder:
  crisp glyphs and stroke, `will-change: auto` at rest.
- Shape editor: the field fills the shape's whole text area (the shape less a
  small inset, or the box inscribed in an ellipse, diamond, triangle, hexagon,
  parallelogram or cylinder top), in the shape's own font, size and alignment,
  centered top to bottom while typing; the shape grows taller when the text
  outgrows it. Reading and writing use the same box, so nothing jumps.
- Shapes: triangle, hexagon, parallelogram and cylinder join rectangle,
  rounded, ellipse and diamond (toolbar picker, selection bar, Blocks panel,
  template previews). Icons are drawn from each shape's own outline.
- Templates: one menu (empty-canvas "Template", Canvas options, Blocks panel)
  with search, previews, "Your templates" and "Built in". Save the selection
  as a template (name, description); rename or delete your own; hide built-ins
  and bring them back. Stored in `canvas-templates.json` in the data folder.
  New built-ins: System map, Priority matrix, Weekly plan, User journey.
- AI: "Make a template with AI…" (menu and the canvas ✦ menu) and "Save as a
  template" (selection). The assistant has canvas.listTemplates,
  insertTemplate, saveTemplate (from the selection, given cards, or a
  layout/cards/links plan) and removeTemplate; its templates carry a ✦ mark.
  canvas.build/addCards/updateCard take `shape`, so flowcharts get ellipse
  start/end, diamond decisions, parallelogram I/O and cylinder data stores.
- Fixed while filming: the template list (420 px) pushed the footer past the
  popover's 520 px cap, hiding "Make a template with AI…"; the list is now
  capped at min(340 px, 100vh − 240 px). The search field drew a second focus
  ring inside its frame; removed.
- Checked at 1440×900 (light and dark) and 390×844 (server build, Playwright):
  no page errors, menus inside the viewport, no horizontal scroll at 390.
- Selection bar ⋯ (More actions) now has "Save as template…", which opens the
  save form under the bar. At 390 the form first opened half off-screen: the
  popover measured its unstyled box before its fixed width applied, so the
  edge clamp used the wrong width. Popover now clamps with the fixed width.
