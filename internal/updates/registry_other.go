//go:build !windows

package updates

// SyncInstalledVersion keeps the Windows Installed apps entry in step; there
// is nothing to do elsewhere.
func SyncInstalledVersion(exe, version string) {}
