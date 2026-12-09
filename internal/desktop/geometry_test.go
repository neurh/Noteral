package desktop

import (
	"testing"

	"noteral/internal/store"
)

func TestOnScreen(t *testing.T) {
	primary := ScreenRect{X: 0, Y: 0, Width: 1920, Height: 1040}
	right := ScreenRect{X: 1920, Y: 0, Width: 1280, Height: 1024}
	cases := []struct {
		name  string
		saved ScreenRect
		areas []ScreenRect
		want  bool
	}{
		{"inside", ScreenRect{100, 80, 1280, 820}, []ScreenRect{primary}, true},
		{"on the second screen", ScreenRect{2100, 50, 1000, 700}, []ScreenRect{primary, right}, true},
		{"second screen unplugged", ScreenRect{2100, 50, 1000, 700}, []ScreenRect{primary}, false},
		{"mostly off the left edge", ScreenRect{-1200, 100, 1280, 820}, []ScreenRect{primary}, false},
		{"just enough on the left edge", ScreenRect{-1160, 100, 1280, 820}, []ScreenRect{primary}, true},
		{"title bar above the top", ScreenRect{100, -30, 1280, 820}, []ScreenRect{primary}, false},
		{"title bar below the bottom", ScreenRect{100, 1010, 1280, 820}, []ScreenRect{primary}, false},
		{"no screens", ScreenRect{100, 80, 1280, 820}, nil, false},
	}
	for _, c := range cases {
		if got := onScreen(c.saved, c.areas); got != c.want {
			t.Errorf("%s: onScreen = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestRestoredSize(t *testing.T) {
	if w, h := RestoredSize(store.WindowGeometry{}, false); w != defaultWindowWidth || h != defaultWindowHeight {
		t.Fatalf("default = %dx%d", w, h)
	}
	if w, h := RestoredSize(store.WindowGeometry{Width: 400, Height: 300}, true); w != MinWindowWidth || h != MinWindowHeight {
		t.Fatalf("too small = %dx%d", w, h)
	}
	if w, h := RestoredSize(store.WindowGeometry{Width: 1500, Height: 950}, true); w != 1500 || h != 950 {
		t.Fatalf("saved = %dx%d", w, h)
	}
}

func TestClosingGeometry(t *testing.T) {
	previous := store.WindowGeometry{X: 10, Y: 20, Width: 1100, Height: 700}
	if got := ClosingGeometry(previous, true, false, 30, 40, 1200, 800); got != (store.WindowGeometry{X: 30, Y: 40, Width: 1200, Height: 800}) {
		t.Fatalf("normal close = %+v", got)
	}
	if got := ClosingGeometry(previous, true, true, 0, 0, 1920, 1040); got != (store.WindowGeometry{X: 10, Y: 20, Width: 1100, Height: 700, Maximised: true}) {
		t.Fatalf("maximised keeps the restore size: %+v", got)
	}
	if got := ClosingGeometry(store.WindowGeometry{}, false, true, 0, 0, 1920, 1040); got.Width != defaultWindowWidth || !got.Maximised {
		t.Fatalf("first maximised close = %+v", got)
	}
}

func TestRestorePlan(t *testing.T) {
	primary := ScreenRect{X: 0, Y: 0, Width: 1920, Height: 1040}
	second := ScreenRect{X: 1920, Y: 0, Width: 1920, Height: 1040}
	left := ScreenRect{X: -1680, Y: 0, Width: 1680, Height: 1010}
	cases := []struct {
		name         string
		g            store.WindowGeometry
		areas        []ScreenRect
		x, y         int
		center, maxi bool
	}{
		{"second monitor at x=1920", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800}, []ScreenRect{primary, second}, 2200, 120, false, false},
		{"saved monitor removed", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800}, []ScreenRect{primary}, 0, 0, true, false},
		{"maximised on a removed monitor", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800, Maximised: true}, []ScreenRect{primary}, 0, 0, true, true},
		{"maximised on a monitor that is still there", store.WindowGeometry{X: 2200, Y: 120, Width: 1200, Height: 800, Maximised: true}, []ScreenRect{primary, second}, 2200, 120, false, true},
		{"negative-origin monitor on the left", store.WindowGeometry{X: -1500, Y: 60, Width: 1100, Height: 700}, []ScreenRect{left, primary}, -1500, 60, false, false},
		{"no screens known", store.WindowGeometry{X: 100, Y: 100, Width: 1200, Height: 800}, nil, 0, 0, true, false},
	}
	for _, c := range cases {
		x, y, center, maxi := RestorePlan(c.g, c.areas)
		if x != c.x || y != c.y || center != c.center || maxi != c.maxi {
			t.Errorf("%s: RestorePlan = (%d, %d, center %v, maximise %v), want (%d, %d, center %v, maximise %v)", c.name, x, y, center, maxi, c.x, c.y, c.center, c.maxi)
		}
	}
}
