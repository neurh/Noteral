//go:build !linux && !windows

package terminal

// sessionPids is not available here; the process group signal covers the
// shell's foreground job.
func sessionPids(int) []int { return nil }
