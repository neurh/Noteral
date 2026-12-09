//go:build !linux || android || server

package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

// InjectDirectFrameScript is only wired up on WebKitGTK. Elsewhere sites the
// in-app browser frames directly keep their links in the frame, as before.
func InjectDirectFrameScript(*application.WebviewWindow) {}
