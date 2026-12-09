package web

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"html/template"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// FramePath is where the app serves web pages for the in-app browser:
// GET /__browse?url=<address>.
//
// Most sites refuse to be framed by another origin (X-Frame-Options, CSP
// frame-ancestors), and a cross-origin frame never tells the app where it
// navigated. So the browser loads pages through this handler instead: the
// page is fetched by the same guarded client the web tools use (no private or
// local addresses, no cookies), its frame-blocking headers are dropped, and a
// small bridge script is put in front of the page's own markup. The bridge
// reports the address and title to the app and hands link clicks and GET
// forms back to it, so the address bar, history and tabs follow along.
//
// Every response carries a CSP sandbox without allow-same-origin, so the page
// runs in an opaque origin even though it is served from the app's own: it
// cannot reach the app, its storage or its bindings.
const FramePath = "/__browse"

const (
	frameTimeout = 25 * time.Second
	maxFrameBody = 8 << 20
	frameSandbox = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
)

//go:embed frame_bridge.js
var frameBridge string

// frameMenu is the right-click handling the bridge and the direct-site
// helper share; each has a /* @page-menu */ mark where it goes.
//
//go:embed frame_menu.js
var frameMenu string

func init() {
	frameBridge = withPageMenu(frameBridge)
	DirectFrameScript = withPageMenu(DirectFrameScript)
}

func withPageMenu(script string) string {
	const mark = "  /* @page-menu */\n"
	if !strings.Contains(script, mark) {
		panic("web: script has no page menu mark")
	}
	return strings.Replace(script, mark, frameMenu, 1)
}

// DirectFrameScript is run by the webview, where it can be, in every frame.
// It only acts in the in-app browser's frame when that holds a site loaded
// straight from the web (Google, Bing; see DIRECT_SITES in
// frontend/src/browser/model.ts), which the bridge above never reaches: it
// reports where the frame goes, so the address bar and clips follow, and
// hands links that leave the site back to the app.
//
//go:embed frame_direct.js
var DirectFrameScript string

// frameJar keeps the cookies browser pages set, in memory only, for as long
// as the app runs. Sites need them for consent screens and redirects; they
// are never shared with the assistant or plugin requests.
var (
	frameJarOnce sync.Once
	frameJar     *pageCookieJar
)

func framePageJar() *pageCookieJar {
	frameJarOnce.Do(func() { frameJar = newPageCookieJar() })
	return frameJar
}

func (c *Client) frameClient() *http.Client {
	framePageJar()
	client := *c.http
	client.Jar = frameJar
	return &client
}

var headOpen = regexp.MustCompile(`(?i)<head(\s[^>]*)?>`)
var htmlOpen = regexp.MustCompile(`(?i)<html(\s[^>]*)?>`)

// ServeFrame implements FramePath.
func (c *Client) ServeFrame(w http.ResponseWriter, r *http.Request) {
	raw, opts, mirrored := frameTarget(r)
	if !mirrored && strings.HasPrefix(r.URL.Path, ResourcePath) {
		c.serveResource(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// Only the app itself may load pages through here.
	// A page reloading itself or a script moving it comes from the page's
	// opaque origin, which counts as cross-site; navigating a frame never
	// hands the response to the navigator, so those are fine too.
	dest := r.Header.Get("Sec-Fetch-Dest")
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" && dest != "iframe" && dest != "frame" && dest != "document" {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	u, err := parseHTTPURL(raw)
	if err != nil {
		writeFrameError(w, r, raw, "This address can't be opened", err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), frameTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		writeFrameError(w, r, raw, "This address can't be opened", "invalid URL", http.StatusBadRequest)
		return
	}
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	if lang := r.Header.Get("Accept-Language"); lang != "" {
		req.Header.Set("Accept-Language", lang)
	} else {
		req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	}
	res, err := c.frameClient().Do(req)
	if err != nil {
		writeFrameError(w, r, u.String(), "This site can't be reached", humanize(ctx, err).Error(), http.StatusBadGateway)
		return
	}
	defer res.Body.Close()
	final := res.Request.URL.String()

	ctHeader := res.Header.Get("Content-Type")
	mediaType, _, _ := mime.ParseMediaType(ctHeader)
	mediaType = strings.ToLower(mediaType)
	if mediaType != "" && mediaType != "text/html" && mediaType != "application/xhtml+xml" {
		// Images, PDFs, downloads: let the frame load them straight from the
		// site, which never blocks a direct load of a file.
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, final, http.StatusFound)
		return
	}

	body, _, err := readLimited(res.Body, maxFrameBody)
	if err != nil {
		writeFrameError(w, r, final, "This page didn't finish loading", humanize(ctx, err).Error(), http.StatusBadGateway)
		return
	}
	if mediaType == "" && !strings.HasPrefix(http.DetectContentType(body), "text/html") {
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, final, http.StatusFound)
		return
	}
	scheme := validScheme(opts.Get("scheme"))
	app := appOriginFrom(r, opts.Get("app"))
	if mirrored && final != u.String() {
		// The site redirected: move the frame too, so the page's own
		// location (which its scripts route on) is the final address.
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, MirrorAddress(res.Request.URL, opts.Get("app"), scheme), http.StatusFound)
		return
	}
	body = toUTF8(body, ctHeader, true)
	body = rewriteMarkup(body, res.Request.URL, app, scheme)

	setFrameHeaders(w, final)
	w.WriteHeader(res.StatusCode)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(injectBridge(body, frameConfig{
		URL:     final,
		Status:  res.StatusCode,
		Scheme:  scheme,
		Cookies: framePageJar().ScriptCookies(res.Request.URL),
	}))
}

// frameConfig is what the bridge learns about its page (window.__noteralFrame).
type frameConfig struct {
	URL    string `json:"url"`
	Status int    `json:"status"`
	Error  string `json:"error,omitempty"`
	// Scheme is the app's theme, "dark" or "light", when the page should follow it.
	Scheme string `json:"scheme,omitempty"`
	// Cookies are the ones the site set that its scripts may read
	// (document.cookie), so pages that send a CSRF token from a cookie work.
	Cookies string `json:"cookies,omitempty"`
}

func setFrameHeaders(w http.ResponseWriter, final string) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", frameSandbox+"; frame-ancestors 'self'")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	if final != "" {
		h.Set("X-Noteral-Url", final)
	}
}

// frameScrollbars gives pages the app's slim, rounded scrollbars in place of
// the engine's default ones. A mid gray reads on light and dark pages alike.
// The page's own scrollbar sits outside its canvas, so its track takes the
// page's background (the bridge sets --noteral-page-bg), not the frame's.
// It comes first in the page's head, so a site that styles its own
// scrollbars (or hides them with scrollbar-width) keeps its design.
const frameScrollbars = `::-webkit-scrollbar{width:10px;height:10px}` +
	`::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}` +
	`html::-webkit-scrollbar-track,html::-webkit-scrollbar-corner,body::-webkit-scrollbar-track,body::-webkit-scrollbar-corner{background:var(--noteral-page-bg,Canvas)}` +
	`::-webkit-scrollbar-thumb{background:rgba(128,128,128,.4);border:3px solid transparent;background-clip:padding-box;border-radius:8px;min-height:32px}` +
	`::-webkit-scrollbar-thumb:hover{background:rgba(128,128,128,.6);border-width:2px;background-clip:padding-box}` +
	`::-webkit-scrollbar-thumb:active{background:rgba(128,128,128,.75);border-width:2px;background-clip:padding-box}`

// injectBridge puts the base URL and the bridge script in front of the page's
// own markup, so relative links and assets resolve against the site and the
// bridge runs before any of the page's scripts.
func injectBridge(body []byte, cfg frameConfig) []byte {
	config, _ := json.Marshal(cfg)
	prelude := `<meta charset="utf-8"><base data-noteral href="` + template.HTMLEscapeString(cfg.URL) + `">` +
		`<style data-noteral>` + frameScrollbars + `</style>` +
		`<script>window.__noteralFrame=` + string(config) + `;` + frameBridge + `</script>`
	if loc := headOpen.FindIndex(body); loc != nil {
		return splice(body, loc[1], prelude)
	}
	if loc := htmlOpen.FindIndex(body); loc != nil {
		return splice(body, loc[1], "<head>"+prelude+"</head>")
	}
	return append([]byte("<!doctype html><head>"+prelude+"</head>"), body...)
}

func splice(body []byte, at int, insert string) []byte {
	var out bytes.Buffer
	out.Grow(len(body) + len(insert))
	out.Write(body[:at])
	out.WriteString(insert)
	out.Write(body[at:])
	return out.Bytes()
}

var frameErrorPage = template.Must(template.New("err").Parse(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{{.Title}}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:Canvas;color:CanvasText}
main{max-width:440px;padding:32px 20px;text-align:center}
h1{font-size:18px;margin:0 0 6px}
p{margin:0;opacity:.7;word-break:break-word}
code{font-size:12.5px;opacity:.75}
</style></head><body><main><h1>{{.Title}}</h1><p>{{.Detail}}</p>{{if .URL}}<p><code>{{.URL}}</code></p>{{end}}</main>
<script>window.__noteralFrame={{.Config}};{{.Bridge}}</script></body></html>`))

func writeFrameError(w http.ResponseWriter, r *http.Request, rawURL, title, detail string, status int) {
	setFrameHeaders(w, "")
	w.WriteHeader(status)
	_, opts, _ := frameTarget(r)
	scheme := validScheme(opts.Get("scheme"))
	config := frameConfig{URL: rawURL, Status: status, Error: detail, Scheme: scheme}
	var page bytes.Buffer
	defer func() { _, _ = w.Write(forceMarkupColorScheme(page.Bytes(), scheme)) }()
	_ = frameErrorPage.Execute(&page, map[string]any{
		"Title":  title,
		"Detail": detail,
		"URL":    rawURL,
		"Config": config,
		"Bridge": template.JS(frameBridge),
	})
}
