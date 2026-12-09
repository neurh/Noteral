//go:build !windows

package terminal

import (
	"errors"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

type unixProc struct {
	cmd      *exec.Cmd
	f        *os.File
	killOnce sync.Once
	done     chan struct{}
}

func startProc(o procOptions) (proc, error) {
	cmd := exec.Command(o.Path, o.Args...)
	if o.Argv0 != "" {
		cmd.Args[0] = o.Argv0
	}
	cmd.Dir = o.Dir
	cmd.Env = o.Env
	// The shell leads a new session with the PTY as its controlling terminal,
	// so job control works and the whole session can be signalled at once.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	f, err := pty.StartWithAttrs(cmd, &pty.Winsize{Cols: uint16(o.Cols), Rows: uint16(o.Rows)}, cmd.SysProcAttr)
	if err != nil {
		return nil, err
	}
	master, err := pollable(f)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = f.Close()
		return nil, err
	}
	return &unixProc{cmd: cmd, f: master, done: make(chan struct{})}, nil
}

// pollable re-opens the PTY master in non-blocking mode so reads go through
// Go's poller: no thread is parked per session, and Close interrupts a read
// even when a stray background job still holds the terminal open. The
// original *os.File put the fd in blocking mode (Fd does), so it is swapped
// for a non-blocking duplicate that is never asked for its Fd.
func pollable(f *os.File) (*os.File, error) {
	defer f.Close()
	fd, err := unix.Dup(int(f.Fd()))
	if err != nil {
		return nil, err
	}
	unix.CloseOnExec(fd)
	if err := unix.SetNonblock(fd, true); err != nil {
		_ = unix.Close(fd)
		return nil, err
	}
	return os.NewFile(uintptr(fd), "/dev/ptmx"), nil
}

func (p *unixProc) Read(b []byte) (int, error) {
	n, err := p.f.Read(b)
	// Linux reports EIO on the master once the last slave fd closes; that is
	// the terminal's end of file.
	if err != nil && (errors.Is(err, syscall.EIO) || errors.Is(err, os.ErrClosed)) {
		err = errEOF
	}
	return n, err
}

func (p *unixProc) Write(b []byte) (int, error) { return p.f.Write(b) }

func (p *unixProc) Resize(cols, rows int) error {
	rc, err := p.f.SyscallConn()
	if err != nil {
		return err
	}
	var ioErr error
	err = rc.Control(func(fd uintptr) {
		ioErr = unix.IoctlSetWinsize(int(fd), unix.TIOCSWINSZ, &unix.Winsize{Col: uint16(cols), Row: uint16(rows)})
	})
	if err != nil {
		return err
	}
	return ioErr
}

func (p *unixProc) Pid() int { return p.cmd.Process.Pid }

func (p *unixProc) Wait() int {
	err := p.cmd.Wait()
	close(p.done)
	if err == nil {
		return 0
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if ws, ok := exit.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			return 128 + int(ws.Signal())
		}
		return exit.ExitCode()
	}
	return -1
}

func (p *unixProc) Kill() {
	p.killOnce.Do(func() {
		pid := p.cmd.Process.Pid
		// Hang up the session the way closing a terminal window does: the
		// shell's group, plus any job it moved into a group of its own.
		signalSession(pid, syscall.SIGHUP)
		signalSession(pid, syscall.SIGCONT)
		go func() {
			select {
			case <-p.done:
			case <-time.After(time.Second):
			}
			// The shell's own group does not outlive the terminal even if it
			// ignored the hangup. Jobs that ignore SIGHUP on purpose (nohup)
			// are left running, as a terminal window would.
			_ = syscall.Kill(-pid, syscall.SIGKILL)
			_ = p.f.Close()
		}()
	})
}

func signalSession(sid int, sig syscall.Signal) {
	_ = syscall.Kill(-sid, sig)
	for _, pid := range sessionPids(sid) {
		_ = syscall.Kill(pid, sig)
	}
}
