package service

import (
	"testing"
	"time"
)

func newCloseTestService() *AppService {
	return &AppService{flush: make(chan bool, 1)}
}

func TestWaitForFlushReturnsTheRendererAnswer(t *testing.T) {
	for _, saved := range []bool{true, false} {
		s := newCloseTestService()
		got := WaitForFlush(s, time.Second, func() { go s.FlushDone(saved) })
		if got != saved {
			t.Fatalf("FlushDone(%v): WaitForFlush = %v", saved, got)
		}
	}
}

func TestWaitForFlushTimeoutClosesAnyway(t *testing.T) {
	s := newCloseTestService()
	start := time.Now()
	if !WaitForFlush(s, 30*time.Millisecond, nil) {
		t.Fatal("a renderer that never answers must not keep the window open")
	}
	if time.Since(start) < 30*time.Millisecond {
		t.Fatal("returned before the timeout")
	}
}

func TestWaitForFlushIgnoresStaleAnswers(t *testing.T) {
	s := newCloseTestService()
	// A late answer to an earlier close that already timed out.
	s.FlushDone(true)
	got := WaitForFlush(s, time.Second, func() { go s.FlushDone(false) })
	if got {
		t.Fatal("the stale answer was used instead of the new one")
	}
}

func TestFlushDoneNeverBlocks(t *testing.T) {
	s := newCloseTestService()
	done := make(chan struct{})
	go func() {
		s.FlushDone(true)
		s.FlushDone(false)
		s.FlushDone(true)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("FlushDone blocked with nobody waiting")
	}
}

func TestCloseAnywayRunsTheCloseFunc(t *testing.T) {
	s := newCloseTestService()
	s.CloseAnyway() // nothing registered yet: no panic
	closed := make(chan struct{})
	SetCloseFunc(s, func() { close(closed) })
	s.CloseAnyway()
	select {
	case <-closed:
	case <-time.After(time.Second):
		t.Fatal("CloseAnyway did not close the window")
	}
}
