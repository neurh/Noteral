package terminal

import "io"

// proc is a shell running on a pseudo-terminal. The Unix version wraps a real
// PTY; the Windows version wraps a ConPTY pseudo console.
type proc interface {
	io.Reader
	io.Writer
	Resize(cols, rows int) error
	Pid() int
	// Wait blocks until the shell exits and returns its exit code. It is
	// called once.
	Wait() int
	// Kill ends the shell and everything it started, and releases the
	// terminal. It is safe to call more than once.
	Kill()
}

type procOptions struct {
	Path  string   // executable
	Args  []string // arguments, not including argv[0]
	Argv0 string   // argv[0] override ("-zsh" for a login shell); "" keeps Path
	Dir   string
	Env   []string
	Cols  int
	Rows  int
}
