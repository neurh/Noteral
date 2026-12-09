//go:build !linux || android || server

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

// BindEditKeys has nothing to do here: the webview gets Ctrl/Cmd+Z itself.
func BindEditKeys(*application.App, *application.WebviewWindow) {}
