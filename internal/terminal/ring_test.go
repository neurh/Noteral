package terminal

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestRingKeepsEverythingBeforeWrap(t *testing.T) {
	r := NewRing(16)
	r.Write([]byte("abc"))
	r.Write([]byte("def"))
	if got := string(r.Bytes()); got != "abcdef" {
		t.Fatalf("got %q", got)
	}
	if r.Len() != 6 {
		t.Fatalf("len %d", r.Len())
	}
}

func TestRingWrapsAndStartsOnALine(t *testing.T) {
	r := NewRing(16)
	r.Write([]byte("line1\nline2\n"))
	r.Write([]byte("line3\nline4\n")) // 24 bytes into 16
	got := string(r.Bytes())
	if got != "line3\nline4\n" {
		t.Fatalf("got %q", got)
	}
}

func TestRingExactFillAndOversizedWrite(t *testing.T) {
	r := NewRing(8)
	r.Write([]byte("12345678"))
	if r.Len() != 8 {
		t.Fatalf("len %d", r.Len())
	}
	r.Write([]byte(strings.Repeat("x", 20) + "\nabcdefg"))
	if got := string(r.Bytes()); got != "abcdefg" {
		t.Fatalf("got %q", got)
	}
}

func TestRingNeverStartsInsideACharacter(t *testing.T) {
	r := NewRing(7)
	r.Write([]byte("ab€€€")) // 2 + 9 bytes, no newline
	got := r.Bytes()
	if len(got) == 0 || !bytes.HasPrefix(got, []byte("€")) {
		t.Fatalf("got %q", got)
	}
}

func TestSplitUTF8Tail(t *testing.T) {
	euro := []byte("€") // e2 82 ac
	cases := []struct {
		in       []byte
		complete int
	}{
		{[]byte("abc"), 3},
		{append([]byte("a"), euro...), 4},
		{append([]byte("a"), euro[:1]...), 1},
		{append([]byte("a"), euro[:2]...), 1},
		{[]byte{'a', 0x80}, 2}, // stray continuation is not held
		{[]byte("a\xf0\x9f\x98"), 1},
		{[]byte("a\xf0\x9f\x98\x80"), 5},
	}
	for _, c := range cases {
		got, tail := splitUTF8Tail(c.in)
		if len(got) != c.complete || len(got)+len(tail) != len(c.in) {
			t.Errorf("%q: complete %d tail %d", c.in, len(got), len(tail))
		}
	}
}

func collect(in chan []byte, window time.Duration, max int) <-chan [][]byte {
	out := make(chan [][]byte, 1)
	go func() {
		var frames [][]byte
		Coalesce(in, window, max, func(b []byte) { frames = append(frames, b) })
		out <- frames
	}()
	return out
}

func TestCoalesceFlushesFirstChunkAtOnce(t *testing.T) {
	in := make(chan []byte)
	got := make(chan time.Duration, 1)
	start := time.Now()
	go Coalesce(in, 50*time.Millisecond, 1<<20, func(b []byte) {
		select {
		case got <- time.Since(start):
		default:
		}
	})
	in <- []byte("x")
	select {
	case d := <-got:
		if d > 20*time.Millisecond {
			t.Fatalf("echo waited %v", d)
		}
	case <-time.After(time.Second):
		t.Fatal("no flush")
	}
	close(in)
}

func TestCoalesceMergesABurst(t *testing.T) {
	in := make(chan []byte, 1000)
	res := collect(in, 20*time.Millisecond, 1<<20)
	var want bytes.Buffer
	for i := 0; i < 1000; i++ {
		b := []byte("0123456789\n")
		want.Write(b)
		in <- b
	}
	close(in)
	frames := <-res
	if joined := bytes.Join(frames, nil); !bytes.Equal(joined, want.Bytes()) {
		t.Fatalf("data changed: %d vs %d bytes", len(joined), want.Len())
	}
	if len(frames) > 5 {
		t.Fatalf("burst of 1000 chunks became %d frames", len(frames))
	}
}

func TestCoalesceCapsFrameSize(t *testing.T) {
	in := make(chan []byte, 100)
	res := collect(in, time.Hour, 1000)
	for i := 0; i < 50; i++ {
		in <- bytes.Repeat([]byte("a"), 100)
	}
	close(in)
	frames := <-res
	total := 0
	for _, f := range frames {
		total += len(f)
		if len(f) > 1000+100 {
			t.Fatalf("frame of %d bytes", len(f))
		}
	}
	if total != 5000 || len(frames) < 5 {
		t.Fatalf("%d frames, %d bytes", len(frames), total)
	}
}

func TestCoalesceKeepsCharactersWhole(t *testing.T) {
	in := make(chan []byte)
	var frames [][]byte
	done := make(chan struct{})
	go func() {
		Coalesce(in, 20*time.Millisecond, 4, func(b []byte) { frames = append(frames, b) })
		close(done)
	}()
	s := []byte("é€😀é€😀")
	for i := range s { // one byte at a time; the 4-byte cap forces many flushes
		in <- s[i : i+1]
		time.Sleep(time.Millisecond)
	}
	close(in)
	<-done
	for _, f := range frames {
		if c, tail := splitUTF8Tail(f); len(tail) != 0 || len(c) != len(f) {
			t.Fatalf("frame ends inside a character: %q", f)
		}
	}
	if got := bytes.Join(frames, nil); !bytes.Equal(got, s) {
		t.Fatalf("got %q", got)
	}
}

func TestCoalesceFlushesAStrayTailEventually(t *testing.T) {
	in := make(chan []byte)
	got := make(chan []byte, 4)
	go Coalesce(in, 2*time.Millisecond, 1<<20, func(b []byte) { got <- b })
	in <- []byte{0xe2}
	select {
	case b := <-got:
		if !bytes.Equal(b, []byte{0xe2}) {
			t.Fatalf("got %q", b)
		}
	case <-time.After(time.Second):
		t.Fatal("tail held forever")
	}
	close(in)
}

func TestEnvironSetsTerminalIdentity(t *testing.T) {
	env := Environ([]string{"TERM=dumb", "PATH=/bin", "LANG="})
	joined := strings.Join(env, "\n")
	for _, want := range []string{"TERM=xterm-256color", "COLORTERM=truecolor", "PATH=/bin"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %s in %v", want, env)
		}
	}
	if strings.Contains(joined, "TERM=dumb") {
		t.Fatal("old TERM kept")
	}
}

func TestStartDirFallsBackToHome(t *testing.T) {
	if got := StartDir(""); got != HomeDir() {
		t.Fatalf("got %q", got)
	}
	if got := StartDir("/definitely/not/here"); got != HomeDir() {
		t.Fatalf("got %q", got)
	}
	dir := t.TempDir()
	if got := StartDir(dir); got != dir {
		t.Fatalf("got %q", got)
	}
}
