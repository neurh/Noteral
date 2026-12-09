//go:build linux && !android && !server

package desktop

import (
	"log"
	"reflect"

	"github.com/ebitengine/purego"
	"github.com/wailsapp/wails/v3/pkg/application"

	"noteral/internal/web"
)

// InjectDirectFrameScript adds web.DirectFrameScript to the window's
// webview, for every frame at document start, so the in-app browser can
// follow sites it frames directly. Uses the WebKit Wails already loaded
// (rtldNoload); must run on the main thread.
func InjectDirectFrameScript(window *application.WebviewWindow) {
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
		getManager, err1 := purego.Dlsym(lib, "webkit_web_view_get_user_content_manager")
		newScript, err2 := purego.Dlsym(lib, "webkit_user_script_new")
		addScript, err3 := purego.Dlsym(lib, "webkit_user_content_manager_add_script")
		unref, err4 := purego.Dlsym(lib, "webkit_user_script_unref")
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil {
			log.Printf("browser: %s has no user scripts", name)
			return
		}
		var contentManager func(uintptr) uintptr
		// injected frames: WEBKIT_USER_CONTENT_INJECT_ALL_FRAMES (0);
		// injection time: WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START (0).
		var userScript func(string, int32, int32, uintptr, uintptr) uintptr
		var add func(uintptr, uintptr)
		var release func(uintptr)
		purego.RegisterFunc(&contentManager, getManager)
		purego.RegisterFunc(&userScript, newScript)
		purego.RegisterFunc(&add, addScript)
		purego.RegisterFunc(&release, unref)
		manager := contentManager(pointer)
		if manager == 0 {
			return
		}
		script := userScript(web.DirectFrameScript, 0, 0, 0, 0)
		if script == 0 {
			return
		}
		add(manager, script)
		release(script)
		return
	}
}
