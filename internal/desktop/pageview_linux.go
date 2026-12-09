//go:build linux && !android && !server

package desktop

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"log"
	"math"
	"net/url"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/wailsapp/wails/v3/pkg/application"

	"noteral/internal/web"
)

// The page views are WebKitGTK 4.1 (GTK 3) widgets, the toolkit Noteral's
// Linux builds use. Calls go through purego into the libraries Wails already
// loaded, so the code works in cgo and purego builds alike. Every GTK call
// runs on the main thread.

// directSites are the sites the browser loads straight from the web; keep in
// step with DIRECT_SITES in frontend/src/browser/model.ts.
var directSites = []string{"google.com", "bing.com"}

type gtkAPI struct {
	overlayNew      func() uintptr
	overlayAdd      func(overlay, widget uintptr)
	containerAdd    func(container, widget uintptr)
	containerRemove func(container, widget uintptr)
	boxPackStart    func(box, widget uintptr, expand, fill int32, padding uint32)
	show            func(widget uintptr)
	hide            func(widget uintptr)
	destroy         func(widget uintptr)
	grabFocus       func(widget uintptr)
	isVisible       func(widget uintptr) bool
	queueResize     func(widget uintptr)
	allocatedWidth  func(widget uintptr) int32
	allocatedHeight func(widget uintptr) int32

	objectRef     func(object uintptr) uintptr
	objectUnref   func(object uintptr)
	signalConnect func(instance uintptr, signal string, handler, data, destroy uintptr, flags int32) uint64
	free          func(pointer unsafe.Pointer)

	contentManagerNew func() uintptr
	registerHandler   func(manager uintptr, name string) bool
	userScriptNew     func(source string, frames, time int32, allow, block uintptr) uintptr
	addScript         func(manager, script uintptr)
	unrefScript       func(script uintptr)
	viewNew           func(manager uintptr) uintptr
	loadURI           func(view uintptr, uri string)
	viewURI           func(view uintptr) string
	stopLoading       func(view uintptr)
	reload            func(view uintptr)
	evaluate          func(view uintptr, script string, length int64, world, source, cancellable, callback, data uintptr)
	setZoom           func(view uintptr, zoom float64)
	setBackground     func(view uintptr, rgba *[4]float64)
	viewSettings      func(view uintptr) uintptr
	userAgent         func(settings uintptr) string
	setUserAgent      func(settings uintptr, agent string)
	gpuPolicy         func(settings uintptr) int32
	setGPUPolicy      func(settings uintptr, policy int32)
	snapshot          func(view uintptr, region, options int32, cancellable, callback, data uintptr)
	snapshotFinish    func(view, result, failure uintptr) uintptr
	jsValue           func(result uintptr) uintptr
	jsString          func(value uintptr) unsafe.Pointer
	actionRequest     func(action uintptr) uintptr
	requestURI        func(request uintptr) string

	surfaceFlush   func(surface uintptr)
	surfaceDestroy func(surface uintptr)
	surfaceWidth   func(surface uintptr) int32
	surfaceHeight  func(surface uintptr) int32
	surfaceStride  func(surface uintptr) int32
	surfaceFormat  func(surface uintptr) int32
	surfaceData    func(surface uintptr) unsafe.Pointer
	surfaceScale   func(surface uintptr, x, y *float64)

	gtkSettings     func() uintptr
	valueInit       func(value *gValue, kind uintptr) *gValue
	valueUnset      func(value *gValue)
	valueSetBoolean func(value *gValue, on int32)
	valueGetBoolean func(value *gValue) int32
	valueSetString  func(value *gValue, text string)
	valueGetString  func(value *gValue) unsafe.Pointer
	setProperty     func(object uintptr, name string, value *gValue)
	getProperty     func(object uintptr, name string, value *gValue)

	// Signal handlers, made once (purego has a fixed number of callbacks).
	onPosition, onScript, onLoad, onCreate, onMenu, onFocusIn, onFocusOut, onFullscreen, onWindowed, onCrash, onSnapshot uintptr
}

var (
	gtkOnce sync.Once
	gtk     *gtkAPI
)

// loadGTK binds the functions, or leaves gtk nil when this isn't WebKitGTK
// 4.1 or a function is missing.
func loadGTK() *gtkAPI {
	gtkOnce.Do(func() {
		if os.Getenv("NOTERAL_PAGE_VIEWS") == "0" {
			return
		}
		lib, err := purego.Dlopen("libwebkit2gtk-4.1.so.0", purego.RTLD_NOW|purego.RTLD_GLOBAL|rtldNoload)
		if err != nil || lib == 0 {
			return
		}
		api := &gtkAPI{}
		missing := ""
		bind := func(target any, name string) {
			symbol, err := purego.Dlsym(lib, name)
			if err != nil || symbol == 0 {
				if missing == "" {
					missing = name
				}
				return
			}
			purego.RegisterFunc(target, symbol)
		}
		bind(&api.overlayNew, "gtk_overlay_new")
		bind(&api.overlayAdd, "gtk_overlay_add_overlay")
		bind(&api.containerAdd, "gtk_container_add")
		bind(&api.containerRemove, "gtk_container_remove")
		bind(&api.boxPackStart, "gtk_box_pack_start")
		bind(&api.show, "gtk_widget_show")
		bind(&api.hide, "gtk_widget_hide")
		bind(&api.destroy, "gtk_widget_destroy")
		bind(&api.grabFocus, "gtk_widget_grab_focus")
		bind(&api.isVisible, "gtk_widget_get_visible")
		bind(&api.queueResize, "gtk_widget_queue_resize")
		bind(&api.allocatedWidth, "gtk_widget_get_allocated_width")
		bind(&api.allocatedHeight, "gtk_widget_get_allocated_height")
		bind(&api.objectRef, "g_object_ref")
		bind(&api.objectUnref, "g_object_unref")
		bind(&api.signalConnect, "g_signal_connect_data")
		bind(&api.free, "g_free")
		bind(&api.contentManagerNew, "webkit_user_content_manager_new")
		bind(&api.registerHandler, "webkit_user_content_manager_register_script_message_handler")
		bind(&api.userScriptNew, "webkit_user_script_new")
		bind(&api.addScript, "webkit_user_content_manager_add_script")
		bind(&api.unrefScript, "webkit_user_script_unref")
		bind(&api.viewNew, "webkit_web_view_new_with_user_content_manager")
		bind(&api.loadURI, "webkit_web_view_load_uri")
		bind(&api.viewURI, "webkit_web_view_get_uri")
		bind(&api.stopLoading, "webkit_web_view_stop_loading")
		bind(&api.reload, "webkit_web_view_reload")
		bind(&api.evaluate, "webkit_web_view_evaluate_javascript")
		bind(&api.setZoom, "webkit_web_view_set_zoom_level")
		bind(&api.setBackground, "webkit_web_view_set_background_color")
		bind(&api.viewSettings, "webkit_web_view_get_settings")
		bind(&api.userAgent, "webkit_settings_get_user_agent")
		bind(&api.setUserAgent, "webkit_settings_set_user_agent")
		bind(&api.gpuPolicy, "webkit_settings_get_hardware_acceleration_policy")
		bind(&api.setGPUPolicy, "webkit_settings_set_hardware_acceleration_policy")
		bind(&api.snapshot, "webkit_web_view_get_snapshot")
		bind(&api.snapshotFinish, "webkit_web_view_get_snapshot_finish")
		bind(&api.jsValue, "webkit_javascript_result_get_js_value")
		bind(&api.jsString, "jsc_value_to_string")
		bind(&api.actionRequest, "webkit_navigation_action_get_request")
		bind(&api.requestURI, "webkit_uri_request_get_uri")
		bind(&api.surfaceFlush, "cairo_surface_flush")
		bind(&api.surfaceDestroy, "cairo_surface_destroy")
		bind(&api.surfaceWidth, "cairo_image_surface_get_width")
		bind(&api.surfaceHeight, "cairo_image_surface_get_height")
		bind(&api.surfaceStride, "cairo_image_surface_get_stride")
		bind(&api.surfaceFormat, "cairo_image_surface_get_format")
		bind(&api.surfaceData, "cairo_image_surface_get_data")
		bind(&api.surfaceScale, "cairo_surface_get_device_scale")
		bind(&api.gtkSettings, "gtk_settings_get_default")
		bind(&api.valueInit, "g_value_init")
		bind(&api.valueUnset, "g_value_unset")
		bind(&api.valueSetBoolean, "g_value_set_boolean")
		bind(&api.valueGetBoolean, "g_value_get_boolean")
		bind(&api.valueSetString, "g_value_set_string")
		bind(&api.valueGetString, "g_value_get_string")
		bind(&api.setProperty, "g_object_set_property")
		bind(&api.getProperty, "g_object_get_property")
		if missing != "" {
			log.Printf("browser: native page views are off (%s is missing)", missing)
			return
		}
		api.onPosition = purego.NewCallback(func(overlay, widget uintptr, rect *[4]int32, _ uintptr) uintptr {
			return pages.position(overlay, widget, rect)
		})
		api.onScript = purego.NewCallback(func(_, result, token uintptr) uintptr {
			pages.scriptMessage(token, result)
			return 0
		})
		api.onLoad = purego.NewCallback(func(view, event, token uintptr) uintptr {
			pages.loadChanged(token, int(event))
			return 0
		})
		api.onCreate = purego.NewCallback(func(view, action, token uintptr) uintptr {
			pages.newWindow(token, action)
			return 0
		})
		api.onMenu = purego.NewCallback(func(_, _, _, _, _ uintptr) uintptr {
			// The page's script (internal/web/frame_menu.js) shows the app's
			// own menu; WebKit's never shows.
			return 1
		})
		api.onFocusIn = purego.NewCallback(func(_, _, token uintptr) uintptr {
			pages.notify(token, `{"type":"focus"}`)
			return 0
		})
		api.onFocusOut = purego.NewCallback(func(_, _, token uintptr) uintptr {
			pages.notify(token, `{"type":"blur"}`)
			return 0
		})
		api.onFullscreen = purego.NewCallback(func(_, token uintptr) uintptr {
			pages.fullscreen(token, true)
			return 0
		})
		api.onWindowed = purego.NewCallback(func(_, token uintptr) uintptr {
			pages.fullscreen(token, false)
			return 0
		})
		api.onCrash = purego.NewCallback(func(view, _, token uintptr) uintptr {
			pages.crashed(token)
			return 0
		})
		api.onSnapshot = purego.NewCallback(func(_, result, token uintptr) uintptr {
			pages.snapshotDone(token, result)
			return 0
		})
		gtk = api
	})
	return gtk
}

// NativePageViews reports whether the in-app browser shows pages in native
// views here.
func NativePageViews() bool { return loadGTK() != nil }

type pageView struct {
	id         string
	token      uintptr
	widget     uintptr
	direct     bool
	visible    bool
	fullscreen bool
	x, y, w, h int32
	zoom       float64
	background string
}

type pageViews struct {
	mu      sync.Mutex // guards the maps (callbacks and ops both run on the main thread; emit doesn't)
	app     *application.App
	window  *application.WebviewWindow
	overlay uintptr
	main    uintptr
	origin  string
	byID    map[string]*pageView
	byToken map[uintptr]*pageView
	// byWidget finds a view by its widget, for the overlay's placement.
	byWidget map[uintptr]*pageView
	next     uintptr
	outbox   chan PageMessage
}

var pages = &pageViews{byID: map[string]*pageView{}, byToken: map[uintptr]*pageView{}, byWidget: map[uintptr]*pageView{}}

// StartPageViews lets the frontend open native page views over window.
func StartPageViews(app *application.App, window *application.WebviewWindow) {
	if loadGTK() == nil {
		return
	}
	pages.app = app
	pages.window = window
	pages.outbox = make(chan PageMessage, 512)
	go func() {
		// One sender keeps the page's messages in order.
		for message := range pages.outbox {
			app.Event.Emit(PageEvent, message)
		}
	}()
	app.Event.On(PageOpEvent, func(event *application.CustomEvent) {
		var op PageOp
		switch data := event.Data.(type) {
		case PageOp:
			op = data
		case *PageOp:
			op = *data
		default:
			raw, err := json.Marshal(event.Data)
			if err != nil || json.Unmarshal(raw, &op) != nil {
				return
			}
		}
		application.InvokeAsync(func() { pages.handle(op) })
	})
}

func (p *pageViews) handle(op PageOp) {
	api := loadGTK()
	if op.Op == "reset" {
		for _, view := range p.views() {
			p.close(view)
		}
		return
	}
	if op.Op == "theme" {
		p.setTheme(op.Theme)
		return
	}
	if op.Op == "app-focus" {
		if p.main != 0 {
			api.grabFocus(p.main)
		}
		return
	}
	view := p.lookup(op.ID)
	switch op.Op {
	case "open":
		if view == nil && p.install() {
			p.open(op.ID)
		}
	case "load":
		if view == nil {
			return
		}
		if allowed, _ := p.loadable(op.URL, op.Direct); !allowed {
			return
		}
		view.direct = op.Direct
		api.loadURI(view.widget, op.URL)
	case "place":
		if view != nil {
			p.place(view, op)
		}
	case "post":
		if view != nil && json.Valid(op.Message) {
			script := "window.__noteralHost&&window.__noteralHost(" + string(op.Message) + ");"
			api.evaluate(view.widget, script, -1, 0, 0, 0, 0, 0)
		}
	case "focus":
		if view != nil && view.visible {
			api.grabFocus(view.widget)
		}
	case "snapshot":
		if view == nil {
			return
		}
		if !view.visible {
			p.notify(view.token, `{"type":"snapshot","url":""}`)
			return
		}
		api.snapshot(view.widget, 0 /* visible region */, 0, 0, api.onSnapshot, view.token)
	case "close":
		if view != nil {
			p.close(view)
		}
	}
}

func (p *pageViews) lookup(id string) *pageView {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.byID[id]
}

func (p *pageViews) byTok(token uintptr) *pageView {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.byToken[token]
}

func (p *pageViews) views() []*pageView {
	p.mu.Lock()
	defer p.mu.Unlock()
	list := make([]*pageView, 0, len(p.byID))
	for _, view := range p.byID {
		list = append(list, view)
	}
	return list
}

// install puts the app's webview in a GtkOverlay, once, so page views can lie
// over it. Wails packs the webview in a vertical box; the overlay takes its
// place there. The webview keeps its page and state through the move.
func (p *pageViews) install() bool {
	if p.overlay != 0 {
		return true
	}
	api := loadGTK()
	impl := windowImpl(p.window)
	if !impl.IsValid() {
		return false
	}
	box, view := widgetPointer(exposed(impl, "vbox")), widgetPointer(exposed(impl, "webview"))
	if box == 0 || view == 0 {
		return false
	}
	overlay := api.overlayNew()
	api.objectRef(view)
	api.containerRemove(box, view)
	api.containerAdd(overlay, view)
	api.objectUnref(view)
	// The webview is the box's last child (after a menu bar, if any).
	api.boxPackStart(box, overlay, 1, 1, 0)
	// The overlay asks where each page view goes (GdkRectangle: x, y, w, h).
	api.signalConnect(overlay, "get-child-position", api.onPosition, 0, 0, 0)
	api.show(overlay)
	api.grabFocus(view)
	p.overlay, p.main = overlay, view
	if u, err := url.Parse(api.viewURI(view)); err == nil {
		p.origin = u.Scheme + "://" + u.Host
	}
	return true
}

func widgetPointer(field reflect.Value) uintptr {
	switch {
	case !field.IsValid():
		return 0
	case field.Kind() == reflect.UnsafePointer:
		return uintptr(field.UnsafePointer())
	case field.Kind() == reflect.Uintptr:
		return uintptr(field.Uint())
	}
	return 0
}

// directHelper marks the top frame of a page view for the direct-site helper,
// which otherwise only acts in frames inside the app.
const directHelper = "window.__noteralPageView = true;\n"

func (p *pageViews) open(id string) {
	api := loadGTK()
	manager := api.contentManagerNew()
	if manager == 0 {
		return
	}
	p.mu.Lock()
	p.next++
	token := p.next
	p.mu.Unlock()
	api.registerHandler(manager, "noteral")
	api.signalConnect(manager, "script-message-received::noteral", api.onScript, token, 0, 0)
	// WEBKIT_USER_CONTENT_INJECT_TOP_FRAME (1), at document start (0).
	if script := api.userScriptNew(directHelper+web.DirectFrameScript, 1, 0, 0, 0); script != 0 {
		api.addScript(manager, script)
		api.unrefScript(script)
	}
	widget := api.viewNew(manager)
	api.objectUnref(manager)
	if widget == 0 {
		return
	}
	// The same browser as the app's own view, so sites see the same agent.
	if settings, main := api.viewSettings(widget), api.viewSettings(p.main); settings != 0 && main != 0 {
		api.setUserAgent(settings, api.userAgent(main))
		api.setGPUPolicy(settings, api.gpuPolicy(main))
	}
	api.signalConnect(widget, "load-changed", api.onLoad, token, 0, 0)
	api.signalConnect(widget, "create", api.onCreate, token, 0, 0)
	api.signalConnect(widget, "context-menu", api.onMenu, token, 0, 0)
	api.signalConnect(widget, "focus-in-event", api.onFocusIn, token, 0, 0)
	api.signalConnect(widget, "focus-out-event", api.onFocusOut, token, 0, 0)
	api.signalConnect(widget, "enter-fullscreen", api.onFullscreen, token, 0, 0)
	api.signalConnect(widget, "leave-fullscreen", api.onWindowed, token, 0, 0)
	api.signalConnect(widget, "web-process-terminated", api.onCrash, token, 0, 0)
	api.overlayAdd(p.overlay, widget)
	view := &pageView{id: id, token: token, widget: widget, zoom: 1}
	p.mu.Lock()
	p.byID[id] = view
	p.byToken[token] = view
	p.byWidget[widget] = view
	p.mu.Unlock()
}

func (p *pageViews) close(view *pageView) {
	p.mu.Lock()
	delete(p.byID, view.id)
	delete(p.byToken, view.token)
	delete(p.byWidget, view.widget)
	p.mu.Unlock()
	loadGTK().destroy(view.widget)
}

func (p *pageViews) place(view *pageView, op PageOp) {
	api := loadGTK()
	zoom := op.Zoom
	if zoom <= 0 || math.IsNaN(zoom) || math.IsInf(zoom, 0) {
		zoom = 1
	}
	if zoom != view.zoom {
		view.zoom = zoom
		api.setZoom(view.widget, zoom)
	}
	if op.Background != "" && op.Background != view.background {
		view.background = op.Background
		if rgba, ok := parseColor(op.Background); ok {
			api.setBackground(view.widget, &rgba)
		}
	}
	x, y := int32(math.Round(op.X*zoom)), int32(math.Round(op.Y*zoom))
	w, h := int32(math.Round(op.Width*zoom)), int32(math.Round(op.Height*zoom))
	visible := op.Visible && w > 0 && h > 0
	view.x, view.y, view.w, view.h = x, y, w, h
	if !view.fullscreen {
		p.applyBounds(view)
	}
	if visible != view.visible {
		view.visible = visible
		if visible {
			api.show(view.widget)
		} else {
			if api.isVisible(view.widget) {
				api.hide(view.widget)
			}
		}
	}
}

// applyBounds has the overlay place the view again (see position).
func (p *pageViews) applyBounds(view *pageView) {
	loadGTK().queueResize(p.overlay)
}

// position answers the overlay's get-child-position for a page view: its
// place over the app, or the whole window while the page is full screen.
// GTK would otherwise size the view to the page's preferred size.
func (p *pageViews) position(overlay, widget uintptr, rect *[4]int32) uintptr {
	p.mu.Lock()
	view := p.byWidget[widget]
	p.mu.Unlock()
	if view == nil || rect == nil {
		return 0
	}
	api := loadGTK()
	width, height := api.allocatedWidth(overlay), api.allocatedHeight(overlay)
	if view.fullscreen {
		*rect = [4]int32{0, 0, max(1, width), max(1, height)}
		return 1
	}
	x, y := min(max(0, view.x), max(0, width-1)), min(max(0, view.y), max(0, height-1))
	*rect = [4]int32{x, y, max(1, min(view.w, width-x)), max(1, min(view.h, height-y))}
	return 1
}

// loadable reports whether a page view may show address: the app's browser
// pages, or a direct site when direct.
func (p *pageViews) loadable(address string, direct bool) (bool, *url.URL) {
	u, err := url.Parse(address)
	if err != nil {
		return false, nil
	}
	if address == "about:blank" {
		return true, u
	}
	if p.origin != "" && u.Scheme+"://"+u.Host == p.origin {
		return web.IsFrameURL(u), u
	}
	if direct && (u.Scheme == "https" || u.Scheme == "http") {
		host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
		for _, site := range directSites {
			if host == site || strings.HasSuffix(host, "."+site) {
				return true, u
			}
		}
	}
	return false, u
}

// loadChanged keeps the view on the browser's own pages. A page that moves
// itself elsewhere (a script setting location, a redirect) is stopped, and
// the app opens the address through the browser like any link.
func (p *pageViews) loadChanged(token uintptr, event int) {
	view := p.byTok(token)
	if view == nil {
		return
	}
	api := loadGTK()
	switch event {
	case 0, 1: // WEBKIT_LOAD_STARTED, WEBKIT_LOAD_REDIRECTED
		address := api.viewURI(view.widget)
		if ok, u := p.loadable(address, view.direct); !ok {
			api.stopLoading(view.widget)
			// Somewhere else on the web: the app opens it through the browser.
			if u != nil && (u.Scheme == "https" || u.Scheme == "http") && u.Scheme+"://"+u.Host != p.origin {
				p.notifyJSON(token, map[string]any{"source": "noteral-browse", "type": "navigate", "url": address})
			}
		}
	case 3: // WEBKIT_LOAD_FINISHED
		p.notify(token, `{"type":"loaded"}`)
	}
}

// newWindow hands a page's new window (one its bridge didn't catch) to the
// app as a new tab.
func (p *pageViews) newWindow(token, action uintptr) {
	if action == 0 || p.byTok(token) == nil {
		return
	}
	api := loadGTK()
	request := api.actionRequest(action)
	if request == 0 {
		return
	}
	address := api.requestURI(request)
	if strings.HasPrefix(address, "http://") || strings.HasPrefix(address, "https://") {
		p.notifyJSON(token, map[string]any{"source": "noteral-browse", "type": "navigate", "url": address, "newTab": true})
	}
}

func (p *pageViews) fullscreen(token uintptr, on bool) {
	view := p.byTok(token)
	if view == nil {
		return
	}
	view.fullscreen = on
	p.applyBounds(view)
}

func (p *pageViews) crashed(token uintptr) {
	if view := p.byTok(token); view != nil {
		loadGTK().reload(view.widget)
	}
}

// scriptMessage passes on a message the page posted to the "noteral" handler.
func (p *pageViews) scriptMessage(token, result uintptr) {
	if result == 0 || p.byTok(token) == nil {
		return
	}
	api := loadGTK()
	value := api.jsValue(result)
	if value == 0 {
		return
	}
	text := api.jsString(value)
	if text == nil {
		return
	}
	message := []byte(cString(text))
	api.free(text)
	if len(message) == 0 || message[0] != '{' || len(message) > 16<<20 || !json.Valid(message) {
		return
	}
	p.notify(token, string(message))
}

func (p *pageViews) snapshotDone(token, result uintptr) {
	view := p.byTok(token)
	if view == nil {
		return
	}
	api := loadGTK()
	surface := api.snapshotFinish(view.widget, result, 0)
	if surface == 0 {
		p.notify(token, `{"type":"snapshot","url":""}`)
		return
	}
	defer api.surfaceDestroy(surface)
	api.surfaceFlush(surface)
	width, height, stride := int(api.surfaceWidth(surface)), int(api.surfaceHeight(surface)), int(api.surfaceStride(surface))
	data := api.surfaceData(surface)
	// CAIRO_FORMAT_ARGB32 (0) or RGB24 (1): 32-bit pixels, B G R A in memory.
	if format := api.surfaceFormat(surface); data == nil || width <= 0 || height <= 0 || stride < width*4 || (format != 0 && format != 1) {
		p.notify(token, `{"type":"snapshot","url":""}`)
		return
	}
	// The picture's size on screen, in the window's (unscaled) pixels.
	scaleX, scaleY := 1.0, 1.0
	api.surfaceScale(surface, &scaleX, &scaleY)
	if scaleX <= 0 || scaleY <= 0 {
		scaleX, scaleY = 1, 1
	}
	shownWidth, shownHeight := float64(width)/scaleX, float64(height)/scaleY
	pixels := make([]byte, stride*height)
	copy(pixels, unsafe.Slice((*byte)(data), stride*height))
	go func() {
		picture := image.NewRGBA(image.Rect(0, 0, width, height))
		for row := 0; row < height; row++ {
			in := pixels[row*stride : row*stride+width*4]
			out := picture.Pix[row*picture.Stride : row*picture.Stride+width*4]
			for i := 0; i < len(in); i += 4 {
				out[i], out[i+1], out[i+2], out[i+3] = in[i+2], in[i+1], in[i], 255
			}
		}
		var encoded bytes.Buffer
		address := ""
		if jpeg.Encode(&encoded, picture, &jpeg.Options{Quality: 85}) == nil {
			address = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes())
		}
		p.notifyJSON(token, map[string]any{"type": "snapshot", "url": address, "width": shownWidth, "height": shownHeight})
	}()
}

func (p *pageViews) notifyJSON(token uintptr, message map[string]any) {
	raw, err := json.Marshal(message)
	if err == nil {
		p.notify(token, string(raw))
	}
}

// notify sends a message from view token to the frontend.
func (p *pageViews) notify(token uintptr, message string) {
	view := p.byTok(token)
	if view == nil || p.outbox == nil {
		return
	}
	select {
	case p.outbox <- PageMessage{ID: view.id, Message: json.RawMessage(message)}:
	default:
		log.Printf("browser: dropped a message from page view %s", view.id)
	}
}

func cString(pointer unsafe.Pointer) string {
	n := 0
	for *(*byte)(unsafe.Add(pointer, n)) != 0 {
		n++
	}
	return string(unsafe.Slice((*byte)(pointer), n))
}

// parseColor reads a CSS color as computed styles give it: rgb(r, g, b),
// rgba(r, g, b, a) or #rrggbb.
func parseColor(value string) ([4]float64, bool) {
	value = strings.TrimSpace(value)
	if strings.HasPrefix(value, "#") && len(value) == 7 {
		n, err := strconv.ParseUint(value[1:], 16, 32)
		if err != nil {
			return [4]float64{}, false
		}
		return [4]float64{float64(n>>16&255) / 255, float64(n>>8&255) / 255, float64(n&255) / 255, 1}, true
	}
	open, end := strings.IndexByte(value, '('), strings.LastIndexByte(value, ')')
	if open < 0 || end <= open || !strings.HasPrefix(value, "rgb") {
		return [4]float64{}, false
	}
	parts := strings.FieldsFunc(value[open+1:end], func(r rune) bool { return r == ',' || r == ' ' || r == '/' })
	if len(parts) < 3 {
		return [4]float64{}, false
	}
	var rgba [4]float64
	rgba[3] = 1
	for i := 0; i < len(parts) && i < 4; i++ {
		n, err := strconv.ParseFloat(strings.TrimSuffix(parts[i], "%"), 64)
		if err != nil {
			return [4]float64{}, false
		}
		if i < 3 {
			rgba[i] = n / 255
		} else {
			rgba[i] = n
		}
	}
	if rgba[3] < 1 {
		// A page view can't be see-through over the app; use the color opaque.
		rgba[3] = 1
	}
	return rgba, true
}

// gValue is a GValue: its type and two words of data.
type gValue struct {
	kind uintptr
	data [2]uint64
}

const (
	gTypeBoolean = 5 << 2
	gTypeString  = 16 << 2
)

// systemTheme is the GTK settings as the system set them, kept while the
// app's own theme replaces them.
var systemTheme *struct {
	dark bool
	name string
}

// setTheme tells sites the app's theme. WebKitGTK answers a page's
// prefers-color-scheme from the GTK settings (a dark variant asked for, or a
// theme named "-dark"), so they are set to the app's theme, and given back to
// the system's when the app follows the system again ("").
func (p *pageViews) setTheme(theme string) {
	api := loadGTK()
	settings := api.gtkSettings()
	if settings == 0 {
		return
	}
	getBool := func(name string) bool {
		var value gValue
		api.valueInit(&value, gTypeBoolean)
		api.getProperty(settings, name, &value)
		on := api.valueGetBoolean(&value) != 0
		api.valueUnset(&value)
		return on
	}
	getString := func(name string) string {
		var value gValue
		api.valueInit(&value, gTypeString)
		api.getProperty(settings, name, &value)
		text := cString(api.valueGetString(&value))
		api.valueUnset(&value)
		return text
	}
	setBool := func(name string, on bool) {
		if getBool(name) == on {
			return
		}
		var value gValue
		api.valueInit(&value, gTypeBoolean)
		flag := int32(0)
		if on {
			flag = 1
		}
		api.valueSetBoolean(&value, flag)
		api.setProperty(settings, name, &value)
		api.valueUnset(&value)
	}
	setString := func(name, text string) {
		if text == "" || getString(name) == text {
			return
		}
		var value gValue
		api.valueInit(&value, gTypeString)
		api.valueSetString(&value, text)
		api.setProperty(settings, name, &value)
		api.valueUnset(&value)
	}
	if theme != "dark" && theme != "light" {
		if systemTheme != nil {
			setString("gtk-theme-name", systemTheme.name)
			setBool("gtk-application-prefer-dark-theme", systemTheme.dark)
			systemTheme = nil
		}
		return
	}
	if systemTheme == nil {
		systemTheme = &struct {
			dark bool
			name string
		}{getBool("gtk-application-prefer-dark-theme"), getString("gtk-theme-name")}
	}
	name := systemTheme.name
	if theme == "light" {
		// A theme named dark makes every page dark whatever else is set.
		name = strings.TrimSuffix(strings.TrimSuffix(name, "-dark"), "-Dark")
	}
	setString("gtk-theme-name", name)
	setBool("gtk-application-prefer-dark-theme", theme == "dark")
}
