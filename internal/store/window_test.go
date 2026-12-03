package store

import "testing"

func TestWindowGeometryRoundTrip(t *testing.T) {
	st, _ := openTestStore(t)
	if _, ok := st.WindowGeometry(); ok {
		t.Fatal("a fresh store should have no saved geometry")
	}
	want := WindowGeometry{X: 40, Y: -12, Width: 1440, Height: 900, Maximised: true}
	if err := st.SetWindowGeometry(want); err != nil {
		t.Fatal(err)
	}
	got, ok := st.WindowGeometry()
	if !ok || got != want {
		t.Fatalf("got %+v (%v), want %+v", got, ok, want)
	}
	want.Maximised = false
	want.Width = 1000
	if err := st.SetWindowGeometry(want); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.WindowGeometry(); got != want {
		t.Fatalf("update: got %+v, want %+v", got, want)
	}
	if err := st.SetWindowGeometry(WindowGeometry{Width: 0, Height: 10}); err == nil {
		t.Fatal("a zero size must be rejected")
	}
}
