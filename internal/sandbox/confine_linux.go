//go:build linux

package sandbox

import (
	"fmt"
	"os"
	"os/exec"
)

var bwrapPath string

// detectConfinement checks that bubblewrap is installed and can start a
// sandbox here (unprivileged user namespaces may be turned off).
func detectConfinement(shell string) string {
	p, err := exec.LookPath("bwrap")
	if err != nil {
		return ""
	}
	if !probe(p, "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--die-with-parent", "--new-session", "--", shell, "-c", "true") {
		return ""
	}
	bwrapPath = p
	return "bubblewrap"
}

func confine(info SystemShell, dir string, opt SystemOptions, argv []string) ([]string, error) {
	if info.Method != "bubblewrap" {
		return argv, nil
	}
	plan := planFor(dir, opt, fmt.Sprintf("/run/user/%d", os.Getuid()))
	return append(append([]string{bwrapPath}, bwrapArgs(plan)...), argv...), nil
}
