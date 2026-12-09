# Browser and web clips — rehearsal notes

## Round 1 — in-app browser, Reader, clip (2026-11-27)

Real app screens, so `film --gate` does not apply; rehearsed with scripted
Playwright runs against the server build (`bin/noteral-server`, fresh copy of
the README data dir each run) at 1366 and 390, light and dark.

Script steps: open Browser from the rail (Ctrl+Shift+O at 390) → start page →
web search → type an address (suggestions) → Wikipedia loads → bookmark →
Reader → Clip menu → Clip article → More menu → new browser tab (filled start
page) → open the clip.

Checks (all four runs): 10–12 results from DuckDuckGo, page shown in the frame,
tab titled "Note-taking", notice "Saved to Web clips", clip page starts with
"Clipped from en.wikipedia.org on …". Only console error is Wikipedia's
Report-Only `frame-ancestors` warning, which does not block the frame.

Fixed after the first stills:
- Start-page search showed a second focus ring on the inner input (global
  `input:focus-visible` shadow) — cleared for the start search and address bar.
- Rail showed two active bars (page tree + browser). Browser now uses a quieter
  `current` tint; the bar stays with the sidebar panel.
- Titles kept the site suffix ("Note-taking - Wikipedia"). `tidyTitle` drops a
  trailing site name only when it names the host.
- Wiki "[edit]" section links cluttered Reader and clips. `tidyArticle` removes them.

Notes (superseded by round 2):
- Round 1 sent sites that refuse framing to Reader and drew its own search
  results list. Both are gone.

## Round 2 — real pages, search engines

Feedback: searching showed a custom results layout; the browser should behave
like a normal one (home, real pages, working links, Reader as an option) with a
default search engine that can be changed in Settings.

What changed:
- Pages load through `/__browse?url=…` (internal/web/frame.go): fetched by the
  guarded web client, frame-blocking headers dropped, a bridge script
  (frame_bridge.js) reports address/title and hands link clicks, GET forms and
  script navigations back to the app. Served with a CSP sandbox without
  `allow-same-origin`, so pages never reach the app. Google and Bing allow
  framing and load directly.
- Searches open the engine's own results page. Engines: DuckDuckGo (default,
  HTML results), Google, Bing, Brave, Startpage, Wikipedia, or a custom `%s`
  address — Settings > Browser, also reachable from "Change" on the home page.
- Home button and a configurable home page (Noteral home or any address).
- Result redirect links (DuckDuckGo `/l/?uddg=`, Google `/url?q=`) go straight
  to the result (`unwrapRedirect`); they rendered blank otherwise.
- Narrow panes (< 520px) put the address bar on its own row.
- Settings: the custom address field shows only after picking Custom (it was
  always there and took the modal's first focus).

Scripted run (`/tmp/nrh/br2.mjs`, server build, light/dark × 1366/390), each:
home → search "note taking" (10 DuckDuckGo results in the page) → click the
Wikipedia result (address follows, Back enabled) → type an address → click a
link inside the article (address follows) → Back → Reader → Clip Article
("Saved to Web clips") → Home → Change engine to Wikipedia → search again
(lands on the article). No console errors in any run.

Known limits:
- Sites behind bot checks (Startpage's "Verifying", Brave rate limits) may
  not load through the app; Open in system browser is in the More menu.
- Inside directly framed sites (Google, Bing) the address bar can't follow
  clicks; results still open. (Fixed on Linux in round 4, below; Windows and
  macOS still have this limit.)
- Sign-in and upload forms (POST with password/file) open in the system
  browser — the proxy is GET-only and keeps no logins.

## Round 3 — right-click menu, live pages, app theme (2026-12-03)

Asked for: a proper right-click menu; sites that load data without a reload
(fetch/XHR, single-page routing) working; pages following the app's light or
dark theme; no "Open original" button at the end of Reader (it is in More).

What changed:
- Right-click menu (contextMenu.ts, built from what the bridge reports, also on
  Reader articles): text field → Undo/Redo/Cut/Copy/Paste/Select all; link →
  open in new / background tab / system browser, copy address / text, clip;
  image or video → open, copy address; selection → Copy, Search <engine>,
  Clip selection; empty space → Back/Forward/Reload, bookmark, clip, Reader,
  copy address, system browser, Select all. Targets are found through shadow
  roots (composedPath). Pages that draw their own menu keep it.
- Pages now load at the site's own path on the app's origin with a
  `__noteral=` marker (internal/web/frame_mirror.go), so routers read the right
  location; history.pushState moves the frame's real address. Back across
  in-page moves reloads the right entry (store.ts show()).
- fetch/XHR go through the resource proxy with credentials and cookies:
  document.cookie is seeded from the jar (HttpOnly hidden) and writes go back
  to it; Response.url / responseURL report the site address; Sec-* headers
  are not forwarded; exposed headers are listed by name.
- Theme: the frame address carries `scheme=dark|light`; the proxy rewrites
  `prefers-color-scheme` media and `color-scheme: light dark` in markup and
  stylesheets, the bridge does the same for matchMedia, inserted styles and
  constructed sheets. Sites without a dark theme are untouched. Changing the
  app theme reloads open pages. url()s in inline and script-built styles are
  proxied (masks and fonts need CORS).

Checked (server build, Chromium via Playwright, 1366 and 390, light and dark):
- MDN in dark app on light system → dark page; light app on dark system →
  light page. Icons in MDN's web components load (52 CORS failures → 0).
- react.dev/learn renders "Quick Start" (was "Not Found"); clicking a sidebar
  link changes the page without reloading; Back returns to Quick Start.
- fetch POST JSON, XHR, document.cookie and pushState verified inside a frame.
- Menus: page, link, selection and text-field (inside a shadow root) menus
  show the right items; Reader has no footer button.

Scrollbars: pages get the app's slim rounded scrollbar (frame.go,
frameScrollbars; 10px, mid-gray thumb that widens on hover, no arrows). The
page scrollbar's track takes the page's own background (bridge sets
--noteral-page-bg in its own <style>), which removed a white strip beside dark
pages. Sites that style or hide their own scrollbars keep theirs. Check
scrollbars with `ignoreDefaultArgs: ["--hide-scrollbars"]`: headless Chromium
hides them otherwise. Google and Bing load directly, so they keep their own.

Known: MDN's live-example iframes (mdnplay.dev) answer 403 to framed loads;
that is the site's own check, not the proxy.

## Round 4 — the tab follows Google and Bing (2026-12-06)

Asked for: after opening a Google result, the address bar and Clip stayed on
Google while the frame showed the result.

Why: Google and Bing load straight into the page frame (`DIRECT_SITES`,
model.ts), so the proxy's bridge isn't in them and the app never heard where
the frame went. Result links (Google's `/goto?url=…` tokens) navigated inside
the frame.

Fix: on WebKitGTK the webview runs `internal/web/frame_direct.js` in every
frame (`internal/desktop/frame_direct_linux.go`, added once the window's runtime is ready). It
only acts in a browser page frame on google.com / bing.com (www. or not):
- reports each page and title (`type: "direct"`); the store
  (`directMessage`) moves the address bar, history and tab title with it, the
  first report after a load replacing the entry and later ones pushing;
- hands links that leave the site, and the sites' result redirects, to the
  app (`navigate`), which opens them through the proxy like any page; a page
  outside the site that still lands in the frame is reloaded through the app;
- forwards the browser shortcuts, as the bridge does.
Only the search hosts load directly now: play.google.com, maps.google.com and
other services refuse framing and go through the proxy. Google `/goto` and
`/url?url=<token>` links load through the proxy, which follows the redirect.

Rehearsed: script against live Google in WebKitGTK 2.54 (python harness:
page and title reports, click on a `/goto` result → `navigate`); the app
(server build + Chromium, script added to every frame) searching Google →
address bar on google.com/search → click the first result → address bar
`https://zapier.com/blog/best-note-taking-apps/`, page through the proxy →
Clip → Link only saved the zapier address → Back → Google again → page 2 of
results → address bar on `start=10`. Desktop gtk3 build starts and adds the
script.
