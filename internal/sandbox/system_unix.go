//go:build !windows

package sandbox

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
)

// posixShells are the $SHELL values used as they are; anything else (fish,
// nushell…) falls back to /bin/sh so command lines stay POSIX.
var posixShells = map[string]bool{"sh": true, "bash": true, "zsh": true, "dash": true, "ksh": true, "mksh": true, "ash": true, "yash": true}

func findShell() (string, error) {
	if sh := os.Getenv("SHELL"); filepath.IsAbs(sh) && posixShells[filepath.Base(sh)] && isExecutable(sh) {
		return sh, nil
	}
	for _, sh := range []string{"/bin/sh", "/usr/bin/sh"} {
		if isExecutable(sh) {
			return sh, nil
		}
	}
	if p, err := exec.LookPath("sh"); err == nil {
		return p, nil
	}
	return "", errors.New("no shell found")
}

func isExecutable(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir() && st.Mode()&0o111 != 0
}

// runGroup runs cmd in its own process group and kills the whole group when
// the context ends and once the command is done, so nothing it started in
// the background lives on.
func runGroup(cmd *exec.Cmd) error {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return killGroup(cmd) }
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		return err
	}
	err := cmd.Wait()
	_ = killGroup(cmd)
	return err
}

func killGroup(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
}
