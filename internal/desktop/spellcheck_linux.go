//go:build linux && !android && !server

package desktop

import (
	"log"
	"os"
	"runtime"

	"github.com/ebitengine/purego"
)

// EnableSpellChecking turns on WebKitGTK's spell checker, which ships
// switched off, with dictionaries for the user's locale (see
// spellLanguages). The editor's spellcheck attribute, which follows the
// Spellcheck setting, still decides whether words are underlined. Uses the
// WebKit Wails already loaded (rtldNoload); must run on the main thread.
func EnableSpellChecking() {
	for _, name := range webkitLibraries {
		lib, err := purego.Dlopen(name, purego.RTLD_NOW|purego.RTLD_GLOBAL|rtldNoload)
		if err != nil || lib == 0 {
			continue
		}
		getDefault, err1 := purego.Dlsym(lib, "webkit_web_context_get_default")
		setLanguages, err2 := purego.Dlsym(lib, "webkit_web_context_set_spell_checking_languages")
		setEnabled, err3 := purego.Dlsym(lib, "webkit_web_context_set_spell_checking_enabled")
		if err1 != nil || err2 != nil || err3 != nil {
			log.Printf("spellcheck: %s has no spell checking API", name)
			return
		}
		var contextDefault func() uintptr
		var spellLanguagesSet func(uintptr, **byte)
		var spellCheckingSet func(uintptr, bool)
		purego.RegisterFunc(&contextDefault, getDefault)
		purego.RegisterFunc(&spellLanguagesSet, setLanguages)
		purego.RegisterFunc(&spellCheckingSet, setEnabled)
		ctx := contextDefault()
		if ctx == 0 {
			return
		}
		// A NULL-terminated array of NUL-terminated strings (const gchar* const*).
		langs := spellLanguages(os.Getenv)
		buffers := make([][]byte, len(langs))
		array := make([]*byte, len(langs)+1)
		for i, lang := range langs {
			buffers[i] = append([]byte(lang), 0)
			array[i] = &buffers[i][0]
		}
		spellLanguagesSet(ctx, &array[0])
		spellCheckingSet(ctx, true)
		runtime.KeepAlive(buffers)
		runtime.KeepAlive(array)
		return
	}
}
