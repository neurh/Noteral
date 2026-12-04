//go:build !linux || android || server

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// bindEditKeys has nothing to do here: the webview gets Ctrl/Cmd+Z itself.
func bindEditKeys(*application.App, *application.WebviewWindow) {}
