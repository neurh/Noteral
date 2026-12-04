package gstcodecs

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestInstallWritesOnceAndKeepsVersionsApart(t *testing.T) {
	root := t.TempDir()
	v1 := map[string][]byte{"libgsta.so": []byte("a v1"), "libgstb.so": []byte("b v1")}
	dir, err := install(root, v1)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range v1 {
		got, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(got) != string(want) {
			t.Fatalf("%s: read %q, %v", name, got, err)
		}
	}
	again, err := install(root, v1)
	if err != nil || again != dir {
		t.Fatalf("second install: %q, %v (want %q)", again, err, dir)
	}
	other, err := install(root, map[string][]byte{"libgsta.so": []byte("a v2")})
	if err != nil || other == dir {
		t.Fatalf("new set shares dir %q: %v", other, err)
	}
	// A damaged copy is replaced.
	if err := os.WriteFile(filepath.Join(dir, "libgsta.so"), []byte("junk"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := install(root, v1); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "libgsta.so")); string(got) != "a v1" {
		t.Fatalf("damaged copy kept: %q", got)
	}
}

func TestPrependPath(t *testing.T) {
	if got := prependPath("/a", ""); got != "/a" {
		t.Errorf("empty: %q", got)
	}
	if got := prependPath("/a", "/b:/a::/c"); got != "/a:/b:/c" {
		t.Errorf("merge: %q", got)
	}
}

func TestHasSystemPluginReadsEnvPaths(t *testing.T) {
	dir := t.TempDir()
	env := map[string]string{}
	getenv := func(k string) string { return env[k] }
	if err := os.WriteFile(filepath.Join(dir, "libgstnoteraltest.so"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if hasSystemPlugin(getenv, "libgstnoteraltest.so") {
		t.Fatal("found before its directory was on a path")
	}
	env["GST_PLUGIN_SYSTEM_PATH_1_0"] = "/nowhere:" + dir
	if !hasSystemPlugin(getenv, "libgstnoteraltest.so") {
		t.Fatal("plugin on GST_PLUGIN_SYSTEM_PATH_1_0 not found")
	}
}

func TestBundledPluginsAreELFsForThisArch(t *testing.T) {
	files, err := bundledPlugins()
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "linux" || (runtime.GOARCH != "amd64" && runtime.GOARCH != "arm64") {
		if len(files) != 0 {
			t.Fatal("plugins embedded on a platform that does not use them")
		}
		return
	}
	for _, name := range []string{"libgstopusparse.so", "libgstalsa.so"} {
		data := files[name]
		if len(data) < 1024 || string(data[:4]) != "\x7fELF" {
			t.Fatalf("%s is not an ELF file (%d bytes)", name, len(data))
		}
		machine := uint16(data[18]) | uint16(data[19])<<8
		want := map[string]uint16{"amd64": 62, "arm64": 183}[runtime.GOARCH]
		if machine != want {
			t.Fatalf("%s: ELF machine %d, want %d for %s", name, machine, want, runtime.GOARCH)
		}
	}
	if len(files) != 2 {
		t.Fatalf("bundled %d plugins, want 2", len(files))
	}
}
