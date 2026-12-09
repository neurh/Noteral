package desktop

import "noteral/internal/store"

const (
	defaultWindowWidth  = 1280
	defaultWindowHeight = 820
	MinWindowWidth      = 860
	MinWindowHeight     = 560
	// A restored window must show at least this much of its title bar inside
	// one work area, or it could not be grabbed and moved back.
	minVisibleTitleWidth  = 120
	minVisibleTitleHeight = 40
)

// ScreenRect is a window or work-area rectangle in screen coordinates.
type ScreenRect struct {
	X, Y, Width, Height int
}

// onScreen reports whether enough of saved's title bar (its top strip) lies
// inside one of the work areas for the user to grab it.
func onScreen(saved ScreenRect, workAreas []ScreenRect) bool {
	titleBar := ScreenRect{X: saved.X, Y: saved.Y, Width: saved.Width, Height: minVisibleTitleHeight}
	for _, area := range workAreas {
		w := overlap(titleBar.X, titleBar.X+titleBar.Width, area.X, area.X+area.Width)
		h := overlap(titleBar.Y, titleBar.Y+titleBar.Height, area.Y, area.Y+area.Height)
		if w >= minVisibleTitleWidth && h >= minVisibleTitleHeight {
			return true
		}
	}
	return false
}

func overlap(a0, a1, b0, b1 int) int {
	lo, hi := max(a0, b0), min(a1, b1)
	if hi < lo {
		return 0
	}
	return hi - lo
}

// RestoredSize is the saved window size, never below the window's minimum.
func RestoredSize(g store.WindowGeometry, ok bool) (int, int) {
	if !ok {
		return defaultWindowWidth, defaultWindowHeight
	}
	return max(g.Width, MinWindowWidth), max(g.Height, MinWindowHeight)
}

// ClosingGeometry is what to save when the window closes. A maximised window
// keeps the size and position it had before it was maximised, so
// un-maximising after the next launch goes back there.
func ClosingGeometry(previous store.WindowGeometry, hadPrevious, maximised bool, x, y, width, height int) store.WindowGeometry {
	if maximised {
		g := previous
		if !hadPrevious {
			g = store.WindowGeometry{X: x, Y: y, Width: defaultWindowWidth, Height: defaultWindowHeight}
		}
		g.Maximised = true
		return g
	}
	return store.WindowGeometry{X: x, Y: y, Width: width, Height: height}
}

// RestorePlan decides where a restored window goes before it is first shown.
// It returns the saved normal-state position when enough of it lies on one of
// the current work areas, and asks for centring otherwise (a monitor was
// removed, the layout changed, or no screens are known). A maximised window is
// placed the same way first, so it maximises on the monitor it was saved on
// when that monitor still exists, and on the centred one when it does not.
func RestorePlan(g store.WindowGeometry, workAreas []ScreenRect) (x, y int, center, maximise bool) {
	width, height := RestoredSize(g, true)
	maximise = g.Maximised
	if len(workAreas) == 0 || !onScreen(ScreenRect{X: g.X, Y: g.Y, Width: width, Height: height}, workAreas) {
		return 0, 0, true, maximise
	}
	return g.X, g.Y, false, maximise
}
