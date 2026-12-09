//go:build !linux && !darwin && !windows

package sandbox

// No confinement on this platform: system commands run unconfined.
func detectConfinement(string) string { return "" }

func confine(_ SystemShell, _ string, _ SystemOptions, argv []string) ([]string, error) {
	return argv, nil
}
