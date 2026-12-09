//go:build darwin

package sandbox

const sandboxExec = "/usr/bin/sandbox-exec"

// detectConfinement checks that sandbox-exec is there and still works.
func detectConfinement(shell string) string {
	if !isExecutable(sandboxExec) || !probe(sandboxExec, "-p", "(version 1)(allow default)", shell, "-c", "true") {
		return ""
	}
	return "sandbox-exec"
}

func confine(info SystemShell, dir string, opt SystemOptions, argv []string) ([]string, error) {
	if info.Method != "sandbox-exec" {
		return argv, nil
	}
	profile, params := seatbeltProfile(planFor(dir, opt, ""))
	args := append([]string{sandboxExec}, params...)
	args = append(args, "-p", profile)
	return append(args, argv...), nil
}
