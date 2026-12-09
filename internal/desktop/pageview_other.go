//go:build !linux || android || server

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

// Native page views are only needed on WebKitGTK, where a framed page shares
// the app's web process. Elsewhere the browser frames pages as before.
func NativePageViews() bool { return false }

// StartPageViews does nothing where native page views aren't used.
func StartPageViews(*application.App, *application.WebviewWindow) {}
