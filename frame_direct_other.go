//go:build !linux || android || server

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// injectDirectFrameScript is only wired up on WebKitGTK. Elsewhere sites the
// in-app browser frames directly keep their links in the frame, as before.
func injectDirectFrameScript(*application.WebviewWindow) {}
