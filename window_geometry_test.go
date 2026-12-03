package main

import (
	"testing"

	"noteral/internal/store"
)

func TestOnScreen(t *testing.T) {
	primary := screenRect{X: 0, Y: 0, Width: 1920, Height: 1040}
	right := screenRect{X: 1920, Y: 0, Width: 1280, Height: 1024}
	cases := []struct {
		name  string
		saved screenRect
		areas []screenRect
		want  bool
	}{
		{"inside", screenRect{100, 80, 1280, 820}, []screenRect{primary}, true},
		{"on the second screen", screenRect{2100, 50, 1000, 700}, []screenRect{primary, right}, true},
		{"second screen unplugged", screenRect{2100, 50, 1000, 700}, []screenRect{primary}, false},
		{"mostly off the left edge", screenRect{-1200, 100, 1280, 820}, []screenRect{primary}, false},
		{"just enough on the left edge", screenRect{-1160, 100, 1280, 820}, []screenRect{primary}, true},
		{"title bar above the top", screenRect{100, -30, 1280, 820}, []screenRect{primary}, false},
		{"title bar below the bottom", screenRect{100, 1010, 1280, 820}, []screenRect{primary}, false},
		{"no screens", screenRect{100, 80, 1280, 820}, nil, false},
	}
	for _, c := range cases {
		if got := onScreen(c.saved, c.areas); got != c.want {
			t.Errorf("%s: onScreen = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestRestoredSize(t *testing.T) {
	if w, h := restoredSize(store.WindowGeometry{}, false); w != defaultWindowWidth || h != defaultWindowHeight {
		t.Fatalf("default = %dx%d", w, h)
	}
	if w, h := restoredSize(store.WindowGeometry{Width: 400, Height: 300}, true); w != minWindowWidth || h != minWindowHeight {
		t.Fatalf("too small = %dx%d", w, h)
	}
	if w, h := restoredSize(store.WindowGeometry{Width: 1500, Height: 950}, true); w != 1500 || h != 950 {
		t.Fatalf("saved = %dx%d", w, h)
	}
}

func TestClosingGeometry(t *testing.T) {
	previous := store.WindowGeometry{X: 10, Y: 20, Width: 1100, Height: 700}
	if got := closingGeometry(previous, true, false, 30, 40, 1200, 800); got != (store.WindowGeometry{X: 30, Y: 40, Width: 1200, Height: 800}) {
		t.Fatalf("normal close = %+v", got)
	}
	if got := closingGeometry(previous, true, true, 0, 0, 1920, 1040); got != (store.WindowGeometry{X: 10, Y: 20, Width: 1100, Height: 700, Maximised: true}) {
		t.Fatalf("maximised keeps the restore size: %+v", got)
	}
	if got := closingGeometry(store.WindowGeometry{}, false, true, 0, 0, 1920, 1040); got.Width != defaultWindowWidth || !got.Maximised {
		t.Fatalf("first maximised close = %+v", got)
	}
}

func TestRestorePlan(t *testing.T) {
	primary := screenRect{X: 0, Y: 0, Width: 1920, Height: 1040}
	second := screenRect{X: 1920, Y: 0, Width: 1920, Height: 1040}
	left := screenRect{X: -1680, Y: 0, Width: 1680, Height: 1010}
	cases := []struct {
		name         string
		g            store.WindowGeometry
		areas        []screenRect
		x, y         int
		center, maxi bool
	}{
		{"second monitor at x=1920", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800}, []screenRect{primary, second}, 2200, 120, false, false},
		{"saved monitor removed", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800}, []screenRect{primary}, 0, 0, true, false},
		{"maximised on a removed monitor", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800, Maximised: true}, []screenRect{primary}, 0, 0, true, true},
		{"maximised on a monitor that is still there", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800, Maximised: true}, []screenRect{primary, second}, 2200, 120, false, true},
		{"negative-origin monitor on the left", store.WindowGeometry{X: -1500, Y: 60, Width: 1100, Height: 700}, []screenRect{left, primary}, -1500, 60, false, false},
		{"no screens known", store.WindowGeometry{X: 100, Y: 100, Width: 1200, Height: 800}, nil, 0, 0, true, false},
	}
	for _, c := range cases {
		x, y, center, maxi := restorePlan(c.g, c.areas)
		if x != c.x || y != c.y || center != c.center || maxi != c.maxi {
			t.Errorf("%s: restorePlan = (%d, %d, center %v, maximise %v), want (%d, %d, center %v, maximise %v)", c.name, x, y, center, maxi, c.x, c.y, c.center, c.maxi)
		}
	}
}
