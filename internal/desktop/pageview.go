package desktop

import (
	"encoding/json"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Native page views: on WebKitGTK a page in an <iframe> runs on the app's
// own web process, so a heavy site (its scripts, layout, decoding) freezes
// the whole interface while it loads. There, the in-app browser shows each
// page in a WebKitWebView of its own, laid over the app's view where the
// browser's page frame would be. Every WebKitWebView gets its own web
// process, so the app stays responsive whatever the page does.
//
// The frontend drives the views with PageOpEvent and hears from them on
// PageEvent (frontend/src/browser/pageView.ts). The page's bridge
// (internal/web/frame_bridge.js) and the direct-site helper
// (internal/web/frame_direct.js) talk to the app through a script message
// handler named "noteral" instead of window.parent.

// PageOpEvent carries an operation on a native page view, from the frontend.
const PageOpEvent = "noteral:page-op"

// PageEvent carries a message from a native page view to the frontend.
const PageEvent = "noteral:page"

// PageViewsPath answers whether native page views are available here.
const PageViewsPath = "/__page-views"

// PageOp is one operation on a page view, named by the frontend's id.
//
//	reset     close every view (the frontend has just started)
//	open      create the view
//	load      show URL; Direct marks a site loaded straight from the web
//	place     put the view at X, Y, Width × Height (CSS pixels at Zoom), or hide it
//	post      hand Message to the page's bridge
//	focus     give the view the keyboard focus
//	app-focus give the keyboard back to the app's own view
//	snapshot  reply with a picture of the view ({type: "snapshot", url})
//	close     destroy the view
//	theme     tell sites the app's Theme ("light" or "dark"; "" follows the system)
type PageOp struct {
	Op         string          `json:"op"`
	ID         string          `json:"id"`
	URL        string          `json:"url,omitempty"`
	Direct     bool            `json:"direct,omitempty"`
	X          float64         `json:"x,omitempty"`
	Y          float64         `json:"y,omitempty"`
	Width      float64         `json:"width,omitempty"`
	Height     float64         `json:"height,omitempty"`
	Zoom       float64         `json:"zoom,omitempty"`
	Visible    bool            `json:"visible,omitempty"`
	Background string          `json:"background,omitempty"`
	Theme      string          `json:"theme,omitempty"`
	Message    json.RawMessage `json:"message,omitempty"`
}

// PageMessage is a message from the page in view ID: one the page's bridge
// sent, or one about the view itself (loaded, focus, blur, snapshot, navigate).
type PageMessage struct {
	ID      string          `json:"id"`
	Message json.RawMessage `json:"message"`
}

func init() {
	application.RegisterEvent[PageOp](PageOpEvent)
	application.RegisterEvent[PageMessage](PageEvent)
}
