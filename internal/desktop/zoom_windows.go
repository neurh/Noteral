//go:build windows && !server

package desktop

import "reflect"

// setNativeZoom sets the WebView2 controller's zoom factor.
func setNativeZoom(impl reflect.Value, zoom float64) {
	chromium := exposed(impl, "chromium")
	if !chromium.IsValid() || chromium.IsNil() {
		return
	}
	if put := chromium.MethodByName("PutZoomFactor"); put.IsValid() {
		put.Call([]reflect.Value{reflect.ValueOf(zoom)})
	}
}
