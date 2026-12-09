package main

import (
	"embed"
	"errors"
	"log"
	"net/http"
	"os"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/updater"

	"noteral/internal/assets"
	"noteral/internal/datadir"
	"noteral/internal/desktop"
	"noteral/internal/embedhost"
	"noteral/internal/gstcodecs"
	"noteral/internal/plugins"
	"noteral/internal/service"
	"noteral/internal/store"
	"noteral/internal/web"
)

//go:embed all:frontend/dist
var embeddedFrontend embed.FS

func main() {
	// A copy started by the updater to swap in a new version does only that
	// and exits; it must not open the data or a window.
	updater.HandleHelperMode()
	// Before any web view starts: lets WebKitGTK play YouTube's Opus audio on
	// Linux systems without gstreamer1.0-plugins-bad (no-op elsewhere).
	if _, err := gstcodecs.Setup(); err != nil {
		log.Printf("Noteral media codecs: %v", err)
	}
	dataDir := parseDataDir(os.Args[1:])
	info, err := datadir.Resolve(dataDir)
	if err != nil {
		log.Fatalf("Noteral could not start: %v", err)
	}

	st, err := store.Open(info)
	if err != nil {
		log.Fatalf("Noteral could not open its data: %v", err)
	}
	defer st.Close()

	assetManager := assets.New(info)
	pluginManager := plugins.New(st, info)
	svc := service.New(st, assetManager, pluginManager, info)
	browserFrame := service.BrowserFrame(svc)
	// Players (YouTube, Vimeo, …) need an http origin to send a referrer from.
	players, err := embedhost.Start()
	if err != nil {
		log.Printf("Noteral player host is off: %v", err)
	}
	defer players.Close()
	playersJSON := []byte(`{"base":"` + players.Base() + `"}`)

	app := application.New(application.Options{
		Name:        "Noteral",
		Description: "A local-first notes workspace",
		Services: []application.Service{
			application.NewService(svc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(embeddedFrontend),
			Middleware: func(next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					// Browser pages load at the site's own path (see web.MirrorParam).
					if web.IsMirroredFrame(r) {
						browserFrame.ServeHTTP(w, r)
						return
					}
					if r.URL.Path == desktop.PageViewsPath {
						w.Header().Set("Content-Type", "application/json")
						w.Header().Set("Cache-Control", "no-store")
						if desktop.NativePageViews() {
							_, _ = w.Write([]byte(`{"native":true}`))
						} else {
							_, _ = w.Write([]byte(`{"native":false}`))
						}
						return
					}
					if r.URL.Path == "/__embed-host" {
						w.Header().Set("Content-Type", "application/json")
						w.Header().Set("Cache-Control", "no-store")
						_, _ = w.Write(playersJSON)
						return
					}
					if strings.HasPrefix(r.URL.Path, "/__assets/") {
						assetManager.ServeHTTP(w, r)
						return
					}
					if r.URL.Path == web.FramePath || strings.HasPrefix(r.URL.Path, web.ResourcePath) {
						browserFrame.ServeHTTP(w, r)
						return
					}
					next.ServeHTTP(w, r)
				})
			},
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		OnShutdown: func() {
			_ = st.Close()
		},
	})
	svc.SetApp(app)
	service.StartTerminals(app)

	geometry, hasGeometry := st.WindowGeometry()
	width, height := desktop.RestoredSize(geometry, hasGeometry)
	windowOptions := application.WebviewWindowOptions{
		Name:             "main",
		Title:            "Noteral",
		Width:            width,
		Height:           height,
		MinWidth:         desktop.MinWindowWidth,
		MinHeight:        desktop.MinWindowHeight,
		URL:              "/",
		BackgroundColour: application.NewRGB(250, 248, 244),
		Frameless:        runtime.GOOS != "darwin",
	}
	if runtime.GOOS == "darwin" {
		// Keep the native traffic lights while letting the app draw its own
		// draggable title bar underneath them.
		windowOptions.Mac = application.MacWindow{
			TitleBar:                application.MacTitleBarHiddenInset,
			InvisibleTitleBarHeight: 44,
			Backdrop:                application.MacBackdropNormal,
		}
	}
	if hasGeometry {
		// A restored window starts hidden and is placed, maximised if it was,
		// and shown once the app knows its screens. Positions passed as
		// creation options are applied relative to the current monitor on
		// Linux and unchecked elsewhere, so they are not used.
		windowOptions.Hidden = true
	}
	window := app.Window.NewWithOptions(windowOptions)

	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		application.InvokeSync(desktop.EnableFrameCORS)
		application.InvokeSync(desktop.EnableSpellChecking)
		if hasGeometry {
			// Never leave a hidden window stuck: show it after a short wait
			// even if placing it failed part way.
			time.AfterFunc(2*time.Second, func() {
				if !window.IsVisible() {
					window.Show()
				}
			})
			restoreWindow(app, window, geometry)
		}
	})

	// The webview exists once the app's page has loaded in it; the script
	// applies to the browser frames that load after that.
	var directFrameOnce sync.Once
	window.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		directFrameOnce.Do(func() {
			application.InvokeSync(func() {
				desktop.InjectDirectFrameScript(window)
				desktop.GuardAppMenu(window)
			})
		})
	})

	prepareQuit, abortQuit := setupCloseFlush(app, window, svc, st)
	setupUpdates(app, svc, st, info, prepareQuit, abortQuit)
	desktop.BindEditKeys(app, window)
	// Browser pages get web processes of their own (see internal/desktop/pageview.go).
	desktop.StartPageViews(app, window)
	app.Event.On(desktop.ZoomEvent, func(event *application.CustomEvent) {
		if zoom, ok := event.Data.(float64); ok {
			desktop.SetZoom(window, zoom)
		}
	})
	go maybeStartDevAssetServer(assetManager)

	if err := app.Run(); err != nil {
		log.Printf("Noteral stopped with an error: %v", err)
	}
}

// parseDataDir accepts both --data-dir <path> and --data-dir=<path> without
// consuming arbitrary flags a desktop launcher may append.
func parseDataDir(args []string) string {
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--data-dir" && i+1 < len(args) {
			return args[i+1]
		}
		if strings.HasPrefix(a, "--data-dir=") {
			return strings.TrimPrefix(a, "--data-dir=")
		}
	}
	return ""
}

// restoreWindow puts a hidden, restored window back where it was saved, or
// centres it when that spot is no longer on any screen (a monitor was
// unplugged or the resolution dropped), maximises it if it was, then shows it.
// Wayland ignores client positioning, so there the compositor decides.
func restoreWindow(app *application.App, window *application.WebviewWindow, g store.WindowGeometry) {
	screens := app.Screen.GetAll()
	areas := make([]desktop.ScreenRect, 0, len(screens))
	for _, screen := range screens {
		areas = append(areas, desktop.ScreenRect{X: screen.WorkArea.X, Y: screen.WorkArea.Y, Width: screen.WorkArea.Width, Height: screen.WorkArea.Height})
	}
	x, y, center, maximise := desktop.RestorePlan(g, areas)
	if center {
		window.Center()
	} else {
		window.SetPosition(x, y)
	}
	if maximise {
		window.Maximise()
	}
	window.Show()
}

// saveWindowGeometry records the window's size, position and maximised state
// for the next launch.
func saveWindowGeometry(window *application.WebviewWindow, st *store.Store) {
	if window.IsMinimised() {
		return
	}
	previous, hadPrevious := st.WindowGeometry()
	x, y := window.Position()
	width, height := window.Size()
	g := desktop.ClosingGeometry(previous, hadPrevious, window.IsMaximised(), x, y, width, height)
	if err := st.SetWindowGeometry(g); err != nil {
		log.Printf("Noteral could not save the window size: %v", err)
	}
}

// setupCloseFlush coordinates the asynchronous renderer flush with the native
// close event. The first close is cancelled and the frontend flushes dirty
// editors, then calls FlushDone. If everything saved (or the renderer does not
// answer within a short hard limit) the close is reissued. If something could
// not be saved the window stays open and the renderer asks the user, who can
// close anyway through CloseAnyway.
//
// It returns prepareQuit, used before quitting to install an update: it saves
// the window size, asks the renderer to save every page, and lets the window
// close without another flush. It fails when some page could not be saved.
// abortQuit puts the close flush back when the update could not restart.
func setupCloseFlush(app *application.App, window *application.WebviewWindow, svc *service.AppService, st *store.Store) (prepareQuit func() error, abortQuit func()) {
	var closing atomic.Bool
	var force atomic.Bool
	closeNow := func() {
		force.Store(true)
		window.Close()
	}
	service.SetCloseFunc(svc, closeNow)
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if force.Load() {
			return
		}
		saveWindowGeometry(window, st)
		e.Cancel()
		if closing.CompareAndSwap(false, true) {
			go func() {
				saved := service.WaitForFlush(svc, 3500*time.Millisecond, func() {
					app.Event.Emit("noteral:before-close")
				})
				if !saved {
					closing.Store(false)
					return
				}
				closeNow()
			}()
		}
	})
	prepareQuit = func() error {
		if !closing.CompareAndSwap(false, true) {
			return errors.New("Noteral is already closing.")
		}
		saveWindowGeometry(window, st)
		saved := service.WaitForFlush(svc, 3500*time.Millisecond, func() {
			app.Event.Emit(beforeRestartEvent)
		})
		if !saved {
			closing.Store(false)
			return errUnsaved
		}
		force.Store(true)
		return nil
	}
	abortQuit = func() {
		force.Store(false)
		closing.Store(false)
	}
	return prepareQuit, abortQuit
}

// In Wails development mode the renderer is served by Vite, so the Go asset
// middleware is not on the request path. Vite proxies /__assets to this tiny
// local server (see frontend/vite.config.ts). Production uses the middleware.
func maybeStartDevAssetServer(am *assets.Manager) {
	if os.Getenv("FRONTEND_DEVSERVER_URL") == "" {
		return
	}
	mux := http.NewServeMux()
	mux.Handle("/__assets/", am)
	addr := "127.0.0.1:9246"
	log.Printf("Noteral dev asset server listening on http://%s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Printf("Noteral dev asset server stopped: %v", err)
	}
}
