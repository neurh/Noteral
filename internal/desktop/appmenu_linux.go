//go:build linux && !android && !server

package desktop

import (
	"os"
	"reflect"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// editingAction reports whether a WebKit context menu action
// (WebKitContextMenuAction) is about the text under the pointer: copy, cut,
// paste, delete, select all, input methods, Unicode, spelling and grammar,
// emoji, paste as plain text. The rest (Back, Reload, Open link, Inspect
// Element…) is the webview's, not the app's.
func editingAction(action int32) bool {
	return action >= 14 && action <= 25 || action == 44 || action == 45
}

var appMenuOnce sync.Once

// GuardAppMenu keeps WebKit's own right-click menu (Back, Reload, Inspect
// Element…) out of the app window, in every frame: the app's pages, custom
// views, plugin frames, file previews, embeds. The app draws its own menus
// (frontend/src/lib/contextMenuGuard.ts), but its script can't see a
// right-click inside a sandboxed frame, where WebKit's menu would show.
//
// What's left of WebKit's menu is the text editing: in a frame's text field
// or selection, Cut, Copy, Paste and spelling suggestions; elsewhere,
// nothing. Shift+right-click on the app's own editable text leads here too
// (the app's menu steps aside), for the spelling suggestions.
//
// NOTERAL_INSPECT=1 keeps the whole menu, for Inspect Element in
// development. Uses the WebKit Wails already loaded
// (rtldNoload); must run on the main thread.
func GuardAppMenu(window *application.WebviewWindow) {
	if os.Getenv("NOTERAL_INSPECT") == "1" {
		return
	}
	impl := windowImpl(window)
	if !impl.IsValid() {
		return
	}
	view := exposed(impl, "webview")
	var pointer uintptr
	switch {
	case !view.IsValid():
		return
	case view.Kind() == reflect.UnsafePointer:
		pointer = uintptr(view.UnsafePointer())
	case view.Kind() == reflect.Uintptr:
		pointer = uintptr(view.Uint())
	}
	if pointer == 0 {
		return
	}
	for _, name := range webkitLibraries {
		lib, err := purego.Dlopen(name, purego.RTLD_NOW|purego.RTLD_GLOBAL|rtldNoload)
		if err != nil || lib == 0 {
			continue
		}
		var (
			signalConnect func(instance uintptr, signal string, handler, data, destroy uintptr, flags int32) uint64
			items         func(menu uintptr) uintptr
			remove        func(menu, item uintptr)
			action        func(item uintptr) int32
			separator     func(item uintptr) bool
			listLength    func(list uintptr) uint32
			listNth       func(list uintptr, n uint32) uintptr
		)
		bound := true
		bind := func(target any, symbol string) {
			address, err := purego.Dlsym(lib, symbol)
			if err != nil || address == 0 {
				bound = false
				return
			}
			purego.RegisterFunc(target, address)
		}
		bind(&signalConnect, "g_signal_connect_data")
		bind(&items, "webkit_context_menu_get_items")
		bind(&remove, "webkit_context_menu_remove")
		bind(&action, "webkit_context_menu_item_get_stock_action")
		bind(&separator, "webkit_context_menu_item_is_separator")
		bind(&listLength, "g_list_length")
		bind(&listNth, "g_list_nth_data")
		if !bound {
			return
		}
		appMenuOnce.Do(func() {
			// context-menu returns TRUE to show no menu. Its arguments are
			// (view, menu, event, hit, data) on WebKitGTK 4.1 and (view, menu,
			// hit, data) on 6.0; only the menu is needed.
			handler := purego.NewCallback(func(_, menu, _, _, _ uintptr) uintptr {
				list := items(menu)
				all := make([]uintptr, listLength(list))
				for i := range all {
					all[i] = listNth(list, uint32(i))
				}
				var drop []uintptr
				kept, pending := 0, uintptr(0)
				for _, item := range all {
					switch {
					case separator(item):
						// Kept between two kept items only.
						if pending != 0 || kept == 0 {
							drop = append(drop, item)
						} else {
							pending = item
						}
					case editingAction(action(item)):
						kept++
						pending = 0
					default:
						drop = append(drop, item)
					}
				}
				if kept == 0 {
					return 1
				}
				if pending != 0 {
					drop = append(drop, pending)
				}
				for _, item := range drop {
					remove(menu, item)
				}
				return 0
			})
			signalConnect(pointer, "context-menu", handler, 0, 0, 0)
		})
		return
	}
}
