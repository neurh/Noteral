package desktop

import (
	"reflect"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The native zoom reaches into Wails' window; fail loudly when an update
// renames the field it reads.
func TestWindowImplField(t *testing.T) {
	if _, ok := reflect.TypeOf(application.WebviewWindow{}).FieldByName("impl"); !ok {
		t.Fatal("application.WebviewWindow has no impl field; update zoom.go")
	}
	if impl := windowImpl(&application.WebviewWindow{}); impl.IsValid() {
		t.Fatal("a window without a platform window should have no impl")
	}
}
