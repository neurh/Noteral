//go:build linux && !android && !server

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// bindEditKeys hands Ctrl+Z and Ctrl+Shift+Z back to the page. The Wails GTK
// window keeps these two keys from WebKit and, with no binding, runs
// document.execCommand('undo'), which never reaches the editor's own history:
// undo did nothing in pages. With a binding, the frontend replays the key
// where the focus is (lib/nativeEditKeys.ts).
func bindEditKeys(app *application.App, window *application.WebviewWindow) {
	for accelerator, action := range map[string]string{"Ctrl+Z": "undo", "Ctrl+Shift+Z": "redo"} {
		action := action
		window.RegisterKeyBinding(accelerator, func(application.Window) {
			app.Event.Emit(editKeyEvent, action)
		})
	}
}
