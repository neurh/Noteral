//go:build windows

package terminal

import (
	"errors"
	"os"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// winProc runs the shell on a ConPTY pseudo console (Windows 10 1809+).
type winProc struct {
	hpc      windows.Handle
	process  windows.Handle
	pid      int
	in       *os.File // our write end of the console's input
	out      *os.File // our read end of the console's output
	killOnce sync.Once
}

func startProc(o procOptions) (proc, error) {
	var inR, inW, outR, outW windows.Handle
	if err := windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, err
	}
	if err := windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		windows.CloseHandle(inR)
		windows.CloseHandle(inW)
		return nil, err
	}
	var hpc windows.Handle
	size := windows.Coord{X: int16(o.Cols), Y: int16(o.Rows)}
	if err := windows.CreatePseudoConsole(size, inR, outW, 0, &hpc); err != nil {
		for _, h := range []windows.Handle{inR, inW, outR, outW} {
			windows.CloseHandle(h)
		}
		return nil, err
	}
	// The console holds its own references to these ends.
	windows.CloseHandle(inR)
	windows.CloseHandle(outW)

	fail := func(err error) (proc, error) {
		windows.ClosePseudoConsole(hpc)
		windows.CloseHandle(inW)
		windows.CloseHandle(outR)
		return nil, err
	}

	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return fail(err)
	}
	defer attrs.Delete()
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&hpc)), unsafe.Sizeof(hpc)); err != nil {
		return fail(err)
	}
	si := &windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(*si))
	si.Flags = windows.STARTF_USESTDHANDLES

	args := append([]string{o.Path}, o.Args...)
	cmdline, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(args))
	if err != nil {
		return fail(err)
	}
	var dir *uint16
	if o.Dir != "" {
		if dir, err = windows.UTF16PtrFromString(o.Dir); err != nil {
			return fail(err)
		}
	}
	env, err := envBlock(o.Env)
	if err != nil {
		return fail(err)
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT)
	if err := windows.CreateProcess(nil, cmdline, nil, nil, false, flags, env, dir, &si.StartupInfo, &pi); err != nil {
		return fail(err)
	}
	windows.CloseHandle(pi.Thread)
	return &winProc{
		hpc:     hpc,
		process: pi.Process,
		pid:     int(pi.ProcessId),
		in:      os.NewFile(uintptr(inW), "conpty-in"),
		out:     os.NewFile(uintptr(outR), "conpty-out"),
	}, nil
}

// envBlock builds a CREATE_UNICODE_ENVIRONMENT block: NUL-separated
// KEY=VALUE pairs ending in an extra NUL.
func envBlock(env []string) (*uint16, error) {
	if len(env) == 0 {
		return nil, nil
	}
	var b strings.Builder
	for _, kv := range env {
		if strings.IndexByte(kv, 0) >= 0 {
			return nil, errors.New("terminal: NUL in environment")
		}
		b.WriteString(kv)
		b.WriteByte(0)
	}
	b.WriteByte(0)
	u := windows.StringToUTF16(b.String())
	return &u[0], nil
}

func (p *winProc) Read(b []byte) (int, error) {
	n, err := p.out.Read(b)
	if err != nil && (errors.Is(err, windows.ERROR_BROKEN_PIPE) || errors.Is(err, os.ErrClosed)) {
		err = errEOF
	}
	if err != nil {
		_ = p.out.Close()
	}
	return n, err
}

func (p *winProc) Write(b []byte) (int, error) { return p.in.Write(b) }

func (p *winProc) Resize(cols, rows int) error {
	return windows.ResizePseudoConsole(p.hpc, windows.Coord{X: int16(cols), Y: int16(rows)})
}

func (p *winProc) Pid() int { return p.pid }

func (p *winProc) Wait() int {
	_, _ = windows.WaitForSingleObject(p.process, windows.INFINITE)
	code := -1
	var c uint32
	if windows.GetExitCodeProcess(p.process, &c) == nil {
		code = int(c)
	}
	// Closing the console after the shell exits lets the output pipe drain
	// and reach end of file.
	p.Kill()
	windows.CloseHandle(p.process)
	return code
}

func (p *winProc) Kill() {
	p.killOnce.Do(func() {
		_ = windows.TerminateProcess(p.process, 1) // a no-op once it has exited
		// Closing the pseudo console ends every client attached to it.
		windows.ClosePseudoConsole(p.hpc)
		_ = p.in.Close()
	})
}
