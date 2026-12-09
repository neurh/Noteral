//go:build !windows

package terminal

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// output collects a session's output by attaching a test view.
type output struct {
	mu  sync.Mutex
	buf bytes.Buffer
	ctl []map[string]any
	v   *viewer
}

func watch(s *Session) *output {
	o := &output{v: newViewer(nil)}
	go func() {
		for msg := range o.v.ch {
			o.mu.Lock()
			if msg[0] == frameData {
				o.buf.Write(msg[1:])
			} else {
				var m map[string]any
				_ = json.Unmarshal(msg[1:], &m)
				o.ctl = append(o.ctl, m)
			}
			o.mu.Unlock()
		}
	}()
	s.attach(o.v, false)
	return o
}

func (o *output) waitFor(t *testing.T, want string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		o.mu.Lock()
		ok := strings.Contains(o.buf.String(), want)
		o.mu.Unlock()
		if ok {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	t.Fatalf("no %q in output:\n%s", want, o.buf.String())
}

func openSh(t *testing.T, m *Manager, id string, o OpenOptions) *Session {
	t.Helper()
	o.Shell = "/bin/sh"
	s, created, err := m.Open(id, o)
	if err != nil {
		t.Fatal(err)
	}
	if !created {
		t.Fatal("expected a new session")
	}
	t.Cleanup(func() { _ = m.Close(id) })
	return s
}

func TestSessionLifecycle(t *testing.T) {
	m := NewManager()
	s := openSh(t, m, "t1", OpenOptions{Cols: 100, Rows: 30})
	out := watch(s)

	// Starts in the home folder.
	if got := s.Info().Cwd; got != HomeDir() {
		t.Fatalf("cwd %q, want %q", got, HomeDir())
	}
	if _, err := s.Write([]byte("pwd; echo marker-$((40+2))\n")); err != nil {
		t.Fatal(err)
	}
	out.waitFor(t, "marker-42")
	out.waitFor(t, HomeDir())

	// Resize reaches the PTY.
	if err := s.Resize(91, 17); err != nil {
		t.Fatal(err)
	}
	_, _ = s.Write([]byte("stty size\n"))
	out.waitFor(t, "17 91")

	// Same id reattaches instead of starting a second shell.
	again, created, err := m.Open("t1", OpenOptions{})
	if err != nil || created || again != s {
		t.Fatalf("reopen: created=%v err=%v", created, err)
	}

	pid := s.Info().Pid
	if err := m.Close("t1"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-s.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("session did not end")
	}
	if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
		t.Fatalf("shell %d still alive: %v", pid, err)
	}
	if m.Get("t1") != nil {
		t.Fatal("closed session still listed")
	}
}

func TestSessionStartsInGivenFolder(t *testing.T) {
	m := NewManager()
	dir := t.TempDir()
	s := openSh(t, m, "t2", OpenOptions{Cwd: dir})
	out := watch(s)
	_, _ = s.Write([]byte("pwd\n"))
	out.waitFor(t, dir)
}

func TestSessionKillsBackgroundJobs(t *testing.T) {
	m := NewManager()
	s := openSh(t, m, "t3", OpenOptions{})
	out := watch(s)
	_, _ = s.Write([]byte("sleep 300 & echo bg=$!\n"))
	out.waitFor(t, "bg=")
	time.Sleep(50 * time.Millisecond)
	out.mu.Lock()
	text := out.buf.String()
	out.mu.Unlock()
	var bg int
	i := strings.LastIndex(text, "bg=")
	fmt.Sscanf(text[i+3:], "%d", &bg)
	if bg == 0 {
		t.Fatalf("no pid in %q", text)
	}
	_ = m.Close("t3")
	<-s.Done()
	deadline := time.Now().Add(3 * time.Second)
	for syscall.Kill(bg, 0) == nil {
		if time.Now().After(deadline) {
			_ = syscall.Kill(bg, syscall.SIGKILL)
			t.Fatalf("background job %d survived", bg)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestSessionReportsExitAndReplaysOnAttach(t *testing.T) {
	m := NewManager()
	s := openSh(t, m, "t4", OpenOptions{})
	_, _ = s.Write([]byte("echo before-exit; exit 3\n"))
	select {
	case <-s.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("shell did not exit")
	}
	if info := s.Info(); info.Running || info.ExitCode != 3 {
		t.Fatalf("info %+v", info)
	}
	// A view attaching afterwards gets the screen and the exit.
	late := watch(s)
	late.waitFor(t, "before-exit")
	deadline := time.Now().Add(time.Second)
	for {
		late.mu.Lock()
		n := len(late.ctl)
		var last map[string]any
		if n > 0 {
			last = late.ctl[n-1]
		}
		late.mu.Unlock()
		if last != nil && last["t"] == "exit" && last["code"] == float64(3) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("controls %v", late.ctl)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestCloseAllRefusesNewSessions(t *testing.T) {
	m := NewManager()
	s := openSh(t, m, "t5", OpenOptions{})
	m.CloseAll()
	<-s.Done()
	if _, _, err := m.Open("t6", OpenOptions{}); !errors.Is(err, ErrDisabled) {
		t.Fatalf("err %v", err)
	}
}

// fakeConn is an in-memory Conn.
type fakeConn struct {
	in     chan []byte
	out    chan []byte
	ctx    context.Context
	cancel context.CancelFunc
}

func newFakeConn() *fakeConn {
	ctx, cancel := context.WithCancel(context.Background())
	return &fakeConn{in: make(chan []byte, 64), out: make(chan []byte, 4096), ctx: ctx, cancel: cancel}
}

func (c *fakeConn) Send(b []byte) error {
	select {
	case c.out <- b:
		return nil
	case <-c.ctx.Done():
		return errors.New("closed")
	}
}

func (c *fakeConn) Receive() ([]byte, error) {
	select {
	case b := <-c.in:
		return b, nil
	case <-c.ctx.Done():
		return nil, errors.New("closed")
	}
}

func (c *fakeConn) Close() error             { c.cancel(); return nil }
func (c *fakeConn) Context() context.Context { return c.ctx }

func (c *fakeConn) control(v any) {
	b, _ := json.Marshal(v)
	c.in <- append([]byte{frameControl}, b...)
}

// read gathers output until want shows up, acknowledging as it goes.
func (c *fakeConn) read(t *testing.T, want string) (ctl []map[string]any, data string) {
	t.Helper()
	var buf bytes.Buffer
	timeout := time.After(5 * time.Second)
	for {
		select {
		case msg := <-c.out:
			if msg[0] == frameData {
				buf.Write(msg[1:])
				c.control(map[string]any{"t": "ack", "n": len(msg) - 1})
			} else {
				var m map[string]any
				_ = json.Unmarshal(msg[1:], &m)
				ctl = append(ctl, m)
			}
			if strings.Contains(buf.String(), want) || (want[0] == '{' && len(ctl) > 0 && ctl[len(ctl)-1]["t"] == want[1:]) {
				return ctl, buf.String()
			}
		case <-timeout:
			t.Fatalf("no %q; got %q, controls %v", want, buf.String(), ctl)
		}
	}
}

func TestServeProtocol(t *testing.T) {
	m := NewManager()
	defer m.CloseAll()
	c := newFakeConn()
	go m.Serve(c)
	c.control(map[string]any{"t": "open", "id": "srv", "shell": "/bin/sh", "cols": 120, "rows": 40})
	ctl, _ := c.read(t, "{ready")
	if ctl[0]["created"] != true || ctl[0]["cwd"] != HomeDir() {
		t.Fatalf("ready %v", ctl[0])
	}
	c.in <- append([]byte{frameData}, []byte("stty size; echo served-$((6*7))\n")...)
	_, data := c.read(t, "served-42")
	if !strings.Contains(data, "40 120") {
		t.Fatalf("size not applied: %q", data)
	}
	c.control(map[string]any{"t": "resize", "cols": 70, "rows": 20})
	c.in <- append([]byte{frameData}, []byte("stty size\n")...)
	c.read(t, "20 70")

	// A second view of the same session gets the screen replayed.
	c2 := newFakeConn()
	go m.Serve(c2)
	c2.control(map[string]any{"t": "open", "id": "srv"})
	ctl2, data2 := c2.read(t, "served-42")
	if ctl2[0]["created"] != false {
		t.Fatalf("second view started a shell: %v", ctl2[0])
	}
	_ = data2

	// Restart swaps in a fresh shell.
	c.control(map[string]any{"t": "restart"})
	ctl, _ = c.read(t, "{ready")
	if ctl[len(ctl)-1]["created"] != true {
		t.Fatalf("restart %v", ctl)
	}
	c.in <- append([]byte{frameData}, []byte("exit 0\n")...)
	c.read(t, "{exit")
	c.Close()
	c2.Close()
}

// A view that stops taking frames (its page went away without closing the
// stream) must not hold the shell or the other views of it.
func TestServeDropsAStuckView(t *testing.T) {
	old := viewerStall
	viewerStall = 300 * time.Millisecond
	defer func() { viewerStall = old }()
	m := NewManager()
	defer m.CloseAll()

	stuck := newFakeConn()
	stuck.out = make(chan []byte) // nobody reads it
	stuckDone := make(chan struct{})
	go func() { m.Serve(stuck); close(stuckDone) }()
	stuck.control(map[string]any{"t": "open", "id": "busy", "shell": "/bin/sh"})

	live := newFakeConn()
	go m.Serve(live)
	time.Sleep(100 * time.Millisecond)
	live.control(map[string]any{"t": "open", "id": "busy"})
	live.read(t, "{ready")
	live.in <- append([]byte{frameData}, []byte("seq 1 400000; echo after-$((6*7))\n")...)
	live.read(t, "after-42")
	select {
	case <-stuckDone:
	case <-time.After(5 * time.Second):
		t.Fatal("the stuck view was never dropped")
	}
	live.Close()
}

func TestServeRejectsMissingOpen(t *testing.T) {
	m := NewManager()
	c := newFakeConn()
	done := make(chan struct{})
	go func() { m.Serve(c); close(done) }()
	c.in <- []byte{frameData, 'x'}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Serve kept a bad connection")
	}
}

func TestDefaultShellExists(t *testing.T) {
	sh := ResolveShell("")
	if _, err := os.Stat(sh.Path); err != nil {
		t.Fatalf("default shell %q: %v", sh.Path, err)
	}
	if got := ResolveShell("/no/such/shell"); got.Path != sh.Path {
		t.Fatalf("bad explicit shell not ignored: %q", got.Path)
	}
}

func TestSessionEndsWhenAJobKeepsTheTerminalOpen(t *testing.T) {
	m := NewManager()
	s := openSh(t, m, "t7", OpenOptions{})
	out := watch(s)
	// A job that ignores hangups and still holds the PTY.
	_, _ = s.Write([]byte("(trap '' HUP; exec sleep 300) & echo held=$!; exit 0\n"))
	out.waitFor(t, "held=")
	select {
	case <-s.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("session hung on a job holding the terminal")
	}
	out.mu.Lock()
	text := out.buf.String()
	out.mu.Unlock()
	var pid int
	fmt.Sscanf(text[strings.LastIndex(text, "held=")+5:], "%d", &pid)
	if pid > 0 {
		_ = syscall.Kill(pid, syscall.SIGKILL)
	}
}
