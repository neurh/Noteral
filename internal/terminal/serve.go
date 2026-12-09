package terminal

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"time"
)

// Frame kinds. Every frame in either direction starts with one kind byte.
//
//	view → shell: 0x00 input bytes | 0x01 JSON control
//	shell → view: 0x00 output bytes | 0x01 JSON control
//
// Controls from the view: {"t":"open","id","cwd","shell","cols","rows"} (must
// be first), {"t":"resize","cols","rows"}, {"t":"ack","n"} (output bytes the
// view has rendered), {"t":"restart"}. Controls to the view:
// {"t":"ready",…}, {"t":"exit","code"}, {"t":"error","message"}.
const (
	frameData    byte = 0
	frameControl byte = 1
)

const (
	// AckWindow is how much rendered-but-unacknowledged output a view may
	// have in flight before the session stops reading the PTY. At xterm's
	// parse rate this is a few tens of milliseconds of work, so an interrupt
	// shows up almost at once even mid-flood.
	AckWindow = 512 << 10
	// ackStall is how long a view that stopped acknowledging may hold the
	// shell up before flow control is dropped for it until its next ack.
	ackStall = 2 * time.Second
	// viewerStall is how long one view may keep the session from handing it
	// output before it is dropped. A page that went away without closing its
	// stream (a crash, a closed browser tab in server mode) stops taking
	// frames; without this it would hold the shell, and every other view of
	// it, still for good. A live view that was dropped reconnects and redraws
	// from the kept output.
)

var viewerStall = 5 * time.Second

// viewerQueue is how many frames (up to FlushBytes each) wait for a view
// beyond its window. Kept short: everything queued here still has to be drawn
// after Ctrl+C.
const viewerQueue = 8

// Conn is one binary, message-framed connection to a terminal view. Wails's
// *application.StreamConn satisfies it.
type Conn interface {
	Send([]byte) error
	Receive() ([]byte, error)
	Close() error
	Context() context.Context
}

type control struct {
	T     string `json:"t"`
	ID    string `json:"id,omitempty"`
	Cwd   string `json:"cwd,omitempty"`
	Shell string `json:"shell,omitempty"`
	Cols  int    `json:"cols,omitempty"`
	Rows  int    `json:"rows,omitempty"`
	N     int64  `json:"n,omitempty"`
}

func controlFrame(v any) []byte {
	b, _ := json.Marshal(v)
	return append([]byte{frameControl}, b...)
}

// viewer is one attached view: an ordered outbound queue and its
// flow-control account.
type viewer struct {
	ch       chan []byte
	ack      chan struct{}
	done     chan struct{}
	inflight atomic.Int64
	free     atomic.Bool // stopped acknowledging; not throttled until it does
	dead     atomic.Bool // dropped for not taking output
	dropOnce sync.Once
	conn     Conn
}

func newViewer(conn Conn) *viewer {
	return &viewer{ch: make(chan []byte, viewerQueue), ack: make(chan struct{}, 1), done: make(chan struct{}), conn: conn}
}

// push queues msg in order. It waits while the view is behind (that wait is
// what pauses the shell under a flood) but drops a view that takes nothing
// for viewerStall.
func (v *viewer) push(msg []byte) {
	if v.dead.Load() {
		return
	}
	select {
	case v.ch <- msg:
		return
	default:
	}
	stall := time.NewTimer(viewerStall)
	defer stall.Stop()
	select {
	case v.ch <- msg:
	case <-v.done:
	case <-stall.C:
		v.drop()
	}
}

// drop disconnects a view that stopped taking output. Closing the connection
// unblocks its pending Send and Receive, so Serve detaches it.
func (v *viewer) drop() {
	v.dropOnce.Do(func() {
		v.dead.Store(true)
		if v.conn != nil {
			_ = v.conn.Close()
		}
	})
}

func (v *viewer) acked(n int64) {
	if n <= 0 {
		return
	}
	if v.inflight.Add(-n) < 0 {
		v.inflight.Store(0)
	}
	v.free.Store(false)
	select {
	case v.ack <- struct{}{}:
	default:
	}
}

// writeLoop delivers queued frames in order, holding output while the view is
// over its window.
func (v *viewer) writeLoop(conn Conn) {
	ctx := conn.Context()
	for {
		var msg []byte
		select {
		case msg = <-v.ch:
		case <-v.done:
			return
		case <-ctx.Done():
			return
		}
		if msg[0] == frameData {
			if !v.waitWindow(ctx) {
				return
			}
			v.inflight.Add(int64(len(msg) - 1))
		}
		if err := conn.Send(msg); err != nil {
			return
		}
	}
}

func (v *viewer) waitWindow(ctx context.Context) bool {
	if v.free.Load() || v.inflight.Load() < AckWindow {
		return true
	}
	stall := time.NewTimer(ackStall)
	defer stall.Stop()
	for v.inflight.Load() >= AckWindow {
		select {
		case <-v.ack:
		case <-stall.C:
			v.free.Store(true)
			return true
		case <-v.done:
			return false
		case <-ctx.Done():
			return false
		}
	}
	return true
}

// Serve runs one view connection until it closes. The first frame must be an
// open control; the session it names is started if it is not running.
func (m *Manager) Serve(conn Conn) {
	defer conn.Close()
	first, err := conn.Receive()
	if err != nil {
		return
	}
	var open control
	if len(first) < 2 || first[0] != frameControl || json.Unmarshal(first[1:], &open) != nil || open.T != "open" {
		_ = conn.Send(controlFrame(map[string]any{"t": "error", "message": "expected open"}))
		return
	}
	opts := OpenOptions{Cwd: open.Cwd, Shell: open.Shell, Cols: open.Cols, Rows: open.Rows}
	s, created, err := m.Open(open.ID, opts)
	if err != nil {
		_ = conn.Send(controlFrame(map[string]any{"t": "error", "message": errorText(err)}))
		return
	}
	if !created && open.Cols > 0 {
		_ = s.Resize(open.Cols, open.Rows)
	}

	v := newViewer(conn)
	defer close(v.done)
	var cur atomic.Pointer[Session]
	cur.Store(s)
	s.attach(v, created)
	defer func() { cur.Load().detach(v) }()
	go v.writeLoop(conn)

	// Input is written from its own goroutine so a shell that is slow to read
	// (a huge paste) never stops this loop from taking acks and resizes.
	input := make(chan []byte, 256)
	defer close(input)
	go func() {
		for b := range input {
			_, _ = cur.Load().Write(b)
		}
	}()

	for {
		frame, err := conn.Receive()
		if err != nil || len(frame) == 0 {
			return
		}
		switch frame[0] {
		case frameData:
			if len(frame) > 1 {
				input <- frame[1:]
			}
		case frameControl:
			var c control
			if json.Unmarshal(frame[1:], &c) != nil {
				continue
			}
			switch c.T {
			case "ack":
				v.acked(c.N)
			case "resize":
				_ = cur.Load().Resize(c.Cols, c.Rows)
			case "restart":
				old := cur.Load()
				old.detach(v)
				ns, err := m.Restart(old.id, OpenOptions{Cols: c.Cols, Rows: c.Rows})
				if err != nil {
					old.rejoin(v)
					v.push(controlFrame(map[string]any{"t": "error", "message": errorText(err)}))
					continue
				}
				v.inflight.Store(0)
				cur.Store(ns)
				ns.attach(v, true)
			}
		}
	}
}

func errorText(err error) string {
	if errors.Is(err, ErrDisabled) {
		return "The terminal is turned off here."
	}
	return err.Error()
}
