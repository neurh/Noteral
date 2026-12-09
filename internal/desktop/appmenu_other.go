//go:build !linux || android || server

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

// GuardAppMenu is Linux-only: there WebKit's own menu shows in frames the
// app's script can't reach (see appmenu_linux.go).
func GuardAppMenu(*application.WebviewWindow) {}
