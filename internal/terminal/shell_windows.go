//go:build windows

package terminal

import (
	"os"
	"os/exec"
	"path/filepath"
)

func lookShell(p string) (string, bool) {
	if full, err := exec.LookPath(p); err == nil {
		return full, true
	}
	return "", false
}

// defaultShell is PowerShell 7 (pwsh), then Windows PowerShell, then
// %ComSpec% (cmd.exe).
func defaultShell() string {
	for _, name := range []string{"pwsh.exe", "powershell.exe"} {
		if full, ok := lookShell(name); ok {
			return full
		}
	}
	if spec := os.Getenv("ComSpec"); spec != "" {
		return spec
	}
	return filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe")
}
