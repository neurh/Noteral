//go:build (!linux && !windows) || android || server

package desktop

import "reflect"

// setNativeZoom has nothing to do here: macOS windows keep their frame, so
// Wails zooms them below 100% itself, and the server build has no window.
func setNativeZoom(reflect.Value, float64) {}
