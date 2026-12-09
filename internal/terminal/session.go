// Package terminal runs interactive shells on pseudo-terminals and streams
// them to the app's terminal views.
//
// A Manager owns the sessions. Each session reads its PTY in large chunks,
// merges bursts into frames (see Coalesce), keeps the recent output in a Ring
// and fans frames out to the views attached to it. Views talk to a session
// over one binary connection each (see Serve), so a keystroke is one small
// frame in and its echo one small frame out, with no JSON or base64 on the
// data path.
package terminal

import (
	"errors"
	"os"
	"sort"
	"sync"
	"time"
)

const (
	// DefaultRingBytes is how much output a session keeps for redraws.
	DefaultRingBytes = 2 << 20
	readChunk        = 64 << 10
	minCols, minRows = 2, 1
	maxCols, maxRows = 1000, 500
)

// OpenOptions are the inputs to starting a session.
type OpenOptions struct {
	Cwd   string `json:"cwd,omitempty"`
	Shell string `json:"shell,omitempty"` // explicit shell; "" uses the login shell
	Cols  int    `json:"cols,omitempty"`
	Rows  int    `json:"rows,omitempty"`
}

// Info describes a session.
type Info struct {
	ID       string `json:"id"`
	Shell    string `json:"shell"`
	Path     string `json:"path"`
	Cwd      string `json:"cwd"`
	Pid      int    `json:"pid"`
	Cols     int    `json:"cols"`
	Rows     int    `json:"rows"`
	Running  bool   `json:"running"`
	ExitCode int    `json:"exitCode"`
	Started  int64  `json:"started"` // Unix milliseconds
	Views    int    `json:"views"`
}

// Manager owns every running session.
type Manager struct {
	// RingBytes is the scrollback kept per session for redraws.
	RingBytes int

	mu       sync.Mutex
	sessions map[string]*Session
	closed   bool
}

// NewManager returns an empty manager.
func NewManager() *Manager {
	return &Manager{RingBytes: DefaultRingBytes, sessions: map[string]*Session{}}
}

// Open returns the session for id, starting it when there is none. created
// reports whether a new shell was started.
func (m *Manager) Open(id string, o OpenOptions) (s *Session, created bool, err error) {
	if id == "" || len(id) > 200 {
		return nil, false, errors.New("terminal: bad session id")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return nil, false, ErrDisabled
	}
	if s := m.sessions[id]; s != nil {
		return s, false, nil
	}
	s, err = m.start(id, o)
	if err != nil {
		return nil, false, err
	}
	m.sessions[id] = s
	return s, true, nil
}

// Restart replaces the session for id with a fresh shell, keeping its folder
// and size, and moves its views to the new one.
func (m *Manager) Restart(id string, o OpenOptions) (*Session, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, ErrDisabled
	}
	old := m.sessions[id]
	if old != nil {
		if o.Cwd == "" {
			o.Cwd = old.cwd
		}
		if o.Shell == "" {
			o.Shell = old.opts.Shell
		}
		if o.Cols == 0 {
			o.Cols, o.Rows = old.size()
		}
	}
	s, err := m.start(id, o)
	if err != nil {
		m.mu.Unlock()
		return nil, err
	}
	m.sessions[id] = s
	m.mu.Unlock()
	if old != nil {
		old.kill()
	}
	return s, nil
}

func (m *Manager) start(id string, o OpenOptions) (*Session, error) {
	sh := ResolveShell(o.Shell)
	dir := StartDir(o.Cwd)
	cols, rows := clampSize(o.Cols, o.Rows)
	p, err := startProc(procOptions{
		Path: sh.Path, Args: sh.Args, Argv0: sh.Argv0,
		Dir: dir, Env: Environ(os.Environ()), Cols: cols, Rows: rows,
	})
	if err != nil {
		return nil, err
	}
	ring := m.RingBytes
	if ring <= 0 {
		ring = DefaultRingBytes
	}
	s := &Session{
		id: id, opts: o, shell: sh, cwd: dir, p: p,
		cols: cols, rows: rows, started: time.Now(),
		ring: NewRing(ring), subs: map[*viewer]struct{}{},
		done: make(chan struct{}),
	}
	s.run()
	return s, nil
}

// Get returns the session for id, or nil.
func (m *Manager) Get(id string) *Session {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sessions[id]
}

// Close ends the session for id and forgets it.
func (m *Manager) Close(id string) error {
	m.mu.Lock()
	s := m.sessions[id]
	delete(m.sessions, id)
	m.mu.Unlock()
	if s == nil {
		return ErrNotFound
	}
	s.kill()
	return nil
}

// CloseAll ends every session and refuses new ones. It is called on quit.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	m.closed = true
	all := make([]*Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.sessions = map[string]*Session{}
	m.mu.Unlock()
	for _, s := range all {
		s.kill()
	}
}

// List describes every session, oldest first.
func (m *Manager) List() []Info {
	m.mu.Lock()
	all := make([]*Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.mu.Unlock()
	out := make([]Info, 0, len(all))
	for _, s := range all {
		out = append(out, s.Info())
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Started < out[j].Started })
	return out
}

// Session is one shell on one pseudo-terminal.
type Session struct {
	id      string
	opts    OpenOptions
	shell   Shell
	cwd     string
	p       proc
	started time.Time

	mu       sync.Mutex
	ring     *Ring
	subs     map[*viewer]struct{}
	cols     int
	rows     int
	exited   bool
	exitCode int

	writeMu sync.Mutex
	done    chan struct{} // closed once the shell exited and its output drained
}

// ID is the session's id.
func (s *Session) ID() string { return s.id }

// Done is closed once the shell has exited and all its output was published.
func (s *Session) Done() <-chan struct{} { return s.done }

// Info describes the session.
func (s *Session) Info() Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	return Info{
		ID: s.id, Shell: s.shell.Name, Path: s.shell.Path, Cwd: s.cwd, Pid: s.p.Pid(),
		Cols: s.cols, Rows: s.rows, Running: !s.exited, ExitCode: s.exitCode,
		Started: s.started.UnixMilli(), Views: len(s.subs),
	}
}

// Write sends input to the shell.
func (s *Session) Write(b []byte) (int, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.p.Write(b)
}

// Resize changes the terminal size; repeated sizes are ignored.
func (s *Session) Resize(cols, rows int) error {
	cols, rows = clampSize(cols, rows)
	s.mu.Lock()
	if s.cols == cols && s.rows == rows {
		s.mu.Unlock()
		return nil
	}
	s.cols, s.rows = cols, rows
	exited := s.exited
	s.mu.Unlock()
	if exited {
		return nil
	}
	return s.p.Resize(cols, rows)
}

func (s *Session) size() (int, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cols, s.rows
}

// Snapshot returns the kept output.
func (s *Session) Snapshot() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ring.Bytes()
}

func (s *Session) kill() { s.p.Kill() }

// run starts the read → coalesce → publish pipeline and the exit watcher.
func (s *Session) run() {
	chunks := make(chan []byte, 64)
	readDone := make(chan struct{})
	go func() {
		defer close(chunks)
		defer close(readDone)
		buf := make([]byte, readChunk)
		for {
			n, err := s.p.Read(buf)
			if n > 0 {
				c := make([]byte, n)
				copy(c, buf[:n])
				chunks <- c
			}
			if err != nil {
				return
			}
		}
	}()
	published := make(chan struct{})
	go func() {
		defer close(published)
		Coalesce(chunks, FlushWindow, FlushBytes, s.publish)
	}()
	go func() {
		code := s.p.Wait()
		// A background job can keep the PTY open after the shell is gone;
		// the session ends with its shell, as in any terminal window.
		select {
		case <-readDone:
		case <-time.After(300 * time.Millisecond):
			s.p.Kill()
		}
		s.p.Kill() // releases the PTY, which ends the read
		select {
		case <-published:
		case <-time.After(3 * time.Second):
		}
		s.mu.Lock()
		s.exited = true
		s.exitCode = code
		subs := s.viewers()
		s.mu.Unlock()
		msg := controlFrame(map[string]any{"t": "exit", "code": code})
		for _, v := range subs {
			v.push(msg)
		}
		close(s.done)
	}()
}

// publish records a frame and hands it to every attached view. It blocks
// while a view is over its flow-control window, which in turn stops reading
// the PTY and pauses the program — the same back-pressure a real terminal
// applies, and what keeps Ctrl+C instant during a flood.
func (s *Session) publish(frame []byte) {
	s.mu.Lock()
	s.ring.Write(frame)
	subs := s.viewers()
	s.mu.Unlock()
	if len(subs) == 0 {
		return
	}
	msg := make([]byte, 1+len(frame))
	msg[0] = frameData
	copy(msg[1:], frame)
	for _, v := range subs {
		v.push(msg)
	}
}

func (s *Session) viewers() []*viewer {
	out := make([]*viewer, 0, len(s.subs))
	for v := range s.subs {
		out = append(out, v)
	}
	return out
}

// attach registers v and queues, in order, a ready message, the kept output
// and (for an exited shell) the exit message.
func (s *Session) attach(v *viewer, created bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	replay := s.ring.Bytes()
	v.push(controlFrame(map[string]any{
		"t": "ready", "id": s.id, "shell": s.shell.Name, "path": s.shell.Path,
		"cwd": s.cwd, "pid": s.p.Pid(), "created": created, "replay": len(replay),
	}))
	if len(replay) > 0 {
		msg := make([]byte, 1+len(replay))
		msg[0] = frameData
		copy(msg[1:], replay)
		v.push(msg)
	}
	if s.exited {
		v.push(controlFrame(map[string]any{"t": "exit", "code": s.exitCode}))
	}
	s.subs[v] = struct{}{}
}

// rejoin re-registers a view that was detached, without a replay.
func (s *Session) rejoin(v *viewer) {
	s.mu.Lock()
	s.subs[v] = struct{}{}
	s.mu.Unlock()
}

func (s *Session) detach(v *viewer) {
	s.mu.Lock()
	delete(s.subs, v)
	s.mu.Unlock()
}

func clampSize(cols, rows int) (int, int) {
	if cols <= 0 {
		cols = 80
	}
	if rows <= 0 {
		rows = 24
	}
	cols = min(max(cols, minCols), maxCols)
	rows = min(max(rows, minRows), maxRows)
	return cols, rows
}
