//go:build !windows

package terminal

import (
	"bytes"
	"os"
	"sort"
	"testing"
	"time"
)

// TestMeasure reports echo latency and throughput through the whole Go path
// (PTY → coalescer → viewer → connection). Run with NOTERAL_TERM_BENCH=1.
// For scale, `time script -qc "seq 1 3000000" /dev/null >/dev/null` gives
// the kernel PTY's own ceiling on the same machine.
func TestMeasure(t *testing.T) {
	if os.Getenv("NOTERAL_TERM_BENCH") == "" {
		t.Skip("set NOTERAL_TERM_BENCH=1")
	}
	m := NewManager()
	defer m.CloseAll()
	c := newFakeConn()
	go m.Serve(c)
	c.control(map[string]any{"t": "open", "id": "bench", "shell": "/bin/sh", "cols": 200, "rows": 50})
	c.read(t, "{ready")
	c.in <- append([]byte{frameData}, []byte("stty raw -echo; dd bs=1 count=200 2>/dev/null; stty sane; echo cat-ended\n")...)
	time.Sleep(200 * time.Millisecond)
	drain(c)

	// Echo: one keystroke in, its echo (from head, in raw mode) out, paced
	// at 100 keys a second — faster than key repeat.
	var lat []time.Duration
	for i := 0; i < 200; i++ {
		time.Sleep(10 * time.Millisecond)
		start := time.Now()
		c.in <- []byte{frameData, 'k'}
		for {
			msg := <-c.out
			if msg[0] == frameData && bytes.IndexByte(msg[1:], 'k') >= 0 {
				c.control(map[string]any{"t": "ack", "n": len(msg) - 1})
				break
			}
		}
		lat = append(lat, time.Since(start))
	}
	sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
	t.Logf("echo latency: p50 %v  p95 %v  p99 %v  max %v", lat[len(lat)/2], lat[len(lat)*95/100], lat[len(lat)*99/100], lat[len(lat)-1])
	c.read(t, "cat-ended")
	drain(c)

	run := func(name, cmd string) {
		c.in <- append([]byte{frameData}, []byte(cmd+"; echo DONE-$((1+1))\n")...)
		start := time.Now()
		var n, frames int
		var tail []byte
		for {
			msg := <-c.out
			if msg[0] != frameData {
				continue
			}
			n += len(msg) - 1
			frames++
			c.control(map[string]any{"t": "ack", "n": len(msg) - 1})
			tail = append(tail, msg[1:]...)
			if len(tail) > 64 {
				tail = tail[len(tail)-64:]
			}
			if bytes.Contains(tail, []byte("DONE-2")) {
				break
			}
		}
		d := time.Since(start)
		t.Logf("%s: %.1f MB in %v = %.0f MB/s, %d frames (avg %d KB)", name, float64(n)/1e6, d.Round(time.Millisecond), float64(n)/1e6/d.Seconds(), frames, n/frames/1024)
	}
	run("yes | head -n 200000", "yes | head -n 200000")
	run("seq 1 3000000", "seq 1 3000000")
	run("cat 40MB file", "head -c 30000000 /dev/urandom | base64")
}

func drain(c *fakeConn) {
	for {
		select {
		case msg := <-c.out:
			if msg[0] == frameData {
				c.control(map[string]any{"t": "ack", "n": len(msg) - 1})
			}
		case <-time.After(50 * time.Millisecond):
			return
		}
	}
}
