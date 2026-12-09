//go:build linux && !android && !server

package desktop

import (
	"reflect"
	"sync"

	"github.com/ebitengine/purego"
)

var (
	webkitZoomOnce sync.Once
	webkitSetZoom  func(view uintptr, zoom float64)
)

// setNativeZoom sets the WebKitWebView's zoom level, from whichever WebKitGTK
// Wails already loaded (never a second copy).
func setNativeZoom(impl reflect.Value, zoom float64) {
	webkitZoomOnce.Do(func() {
		for _, name := range webkitLibraries {
			lib, err := purego.Dlopen(name, purego.RTLD_NOW|purego.RTLD_GLOBAL|rtldNoload)
			if err != nil || lib == 0 {
				continue
			}
			if symbol, err := purego.Dlsym(lib, "webkit_web_view_set_zoom_level"); err == nil {
				purego.RegisterFunc(&webkitSetZoom, symbol)
			}
			return
		}
	})
	view := exposed(impl, "webview")
	if webkitSetZoom == nil || !view.IsValid() {
		return
	}
	var pointer uintptr
	switch view.Kind() {
	case reflect.UnsafePointer:
		pointer = uintptr(view.UnsafePointer())
	case reflect.Uintptr:
		pointer = uintptr(view.Uint())
	default:
		return
	}
	if pointer != 0 {
		webkitSetZoom(pointer, zoom)
	}
}
