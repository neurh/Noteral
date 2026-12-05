//go:build windows

package updates

import (
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

// uninstallKey is where the NSIS installer records Noteral for "Installed
// apps" (build/windows/nsis/wails_tools.nsh, user scope).
const uninstallKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\NoteralNoteral`

// SyncInstalledVersion keeps the version Windows lists under Installed apps
// (and winget reads) in step after the app updated itself. It only touches an
// entry whose icon is this executable, so a second copy elsewhere is left
// alone.
func SyncInstalledVersion(exe, version string) {
	k, err := registry.OpenKey(registry.CURRENT_USER, uninstallKey, registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		return
	}
	defer k.Close()
	icon, _, err := k.GetStringValue("DisplayIcon")
	if err != nil || !samePath(strings.Trim(icon, `"`), exe) {
		return
	}
	if current, _, err := k.GetStringValue("DisplayVersion"); err == nil && current == version {
		return
	}
	_ = k.SetStringValue("DisplayVersion", version)
}

func samePath(a, b string) bool {
	if i := strings.LastIndex(a, ","); i > 0 && !strings.Contains(a[i:], `\`) {
		a = a[:i] // "C:\...\noteral.exe,0"
	}
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}
