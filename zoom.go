package main

import (
	"math"
	"reflect"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// zoomEvent carries the interface zoom the frontend asks for (Ctrl/⌘ plus,
// minus and 0, or the control in Settings).
const zoomEvent = "noteral:zoom"

func init() {
	application.RegisterEvent[float64](zoomEvent)
}

// setWindowZoom zooms the window's webview. Wails keeps frameless windows at
// 100% or more (their drag and resize regions were once not adjusted for
// zoom). Noteral's title bar and resize edges are handled by the page, in CSS
// pixels, so they scale with the zoom and zooming out is safe: below 100% the
// zoom is applied on the webview directly.
func setWindowZoom(window *application.WebviewWindow, zoom float64) {
	if math.IsNaN(zoom) || math.IsInf(zoom, 0) {
		return
	}
	zoom = math.Min(3, math.Max(0.25, zoom))
	window.SetZoom(zoom)
	if zoom >= 1 {
		return
	}
	application.InvokeSync(func() {
		if impl := windowImpl(window); impl.IsValid() {
			setNativeZoom(impl, zoom)
		}
	})
}

// windowImpl returns the platform window behind a Wails window, readable
// even though its fields are unexported.
func windowImpl(window *application.WebviewWindow) reflect.Value {
	field := reflect.ValueOf(window).Elem().FieldByName("impl")
	if !field.IsValid() || field.IsNil() {
		return reflect.Value{}
	}
	impl := field.Elem()
	if impl.Kind() != reflect.Pointer || impl.IsNil() {
		return reflect.Value{}
	}
	return impl.Elem()
}

// exposed returns a struct field of a platform window, usable even though
// the field is unexported (reflect would otherwise refuse calls on it).
func exposed(impl reflect.Value, name string) reflect.Value {
	field := impl.FieldByName(name)
	if !field.IsValid() || !field.CanAddr() {
		return reflect.Value{}
	}
	return reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem()
}
