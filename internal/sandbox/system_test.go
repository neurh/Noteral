//go:build !windows

package sandbox

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func needSystem(t *testing.T) SystemShell {
	t.Helper()
	info := System()
	if !info.Available {
		t.Skip("no system shell: " + info.Note)
	}
	return info
}

func needConfined(t *testing.T) SystemShell {
	t.Helper()
	info := needSystem(t)
	if !info.Confined {
		t.Skip("system shell can't be confined here: " + info.Note)
	}
	return info
}

func sys(t *testing.T, b *Box, line string, opt SystemOptions) Result {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	return b.ExecSystem(ctx, line, "", opt)
}

func TestSystemRunsInFolder(t *testing.T) {
	needSystem(t)
	_, b := newBox(t)
	r := sys(t, b, `pwd; echo hi > made.txt; mkdir -p sub && printf 'x' > sub/y; echo "$HOME"; echo err >&2; exit 3`, SystemOptions{})
	if r.ExitCode != 3 || r.Shell != "system" {
		t.Fatalf("exit %d shell %q:\n%s", r.ExitCode, r.Shell, r.Output)
	}
	dir, _ := filepath.EvalSymlinks(b.Dir())
	lines := strings.Split(strings.TrimSpace(r.Output), "\n")
	if lines[0] != dir || lines[1] != filepath.Join(dir, HomeDirName) || lines[2] != "err" {
		t.Fatalf("output:\n%s", r.Output)
	}
	if !slices.Equal(r.Changed, []string{"made.txt", "sub", "sub/y"}) {
		t.Fatalf("changed %v", r.Changed)
	}
	// The shell's home and temp folders stay out of the listing.
	entries, _, _ := b.List()
	for _, e := range entries {
		if strings.HasPrefix(e.Path, HomeDirName) || strings.HasPrefix(e.Path, TmpDirName) {
			t.Fatalf("listing shows %s", e.Path)
		}
	}
	if r := sys(t, b, "cat", SystemOptions{}); r.ExitCode != 0 {
		t.Fatalf("cat without stdin: %+v", r)
	}
	ctx := context.Background()
	if r := b.ExecSystem(ctx, "tr a-z A-Z", "shout", SystemOptions{}); r.Output != "SHOUT" {
		t.Fatalf("stdin: %q", r.Output)
	}
}

func TestSystemEnvDropsSecrets(t *testing.T) {
	base := []string{
		"PATH=/usr/bin", "LANG=en_US.UTF-8", "HOME=/home/u", "OPENAI_API_KEY=sk-abcdefghijklmnop", "GITHUB_TOKEN=x",
		"AWS_SECRET_ACCESS_KEY=y", "MY_PASS=z", "DATABASE_URL=postgres://u:pw@host/db", "SSH_AUTH_SOCK=/run/agent",
		"PLAIN=ghp_abcdefghijklmnopqrstuvwxyz", "EDITOR=vim", "CUSTOM=has-the-provider-key-inside", "KEYBOARD=us",
	}
	env := SystemEnv(base, "/box", "linux", []string{"provider-key"})
	get := func(name string) (string, bool) {
		for _, kv := range env {
			if k, v, _ := strings.Cut(kv, "="); k == name {
				return v, true
			}
		}
		return "", false
	}
	for _, gone := range []string{"OPENAI_API_KEY", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "MY_PASS", "DATABASE_URL", "SSH_AUTH_SOCK", "PLAIN", "CUSTOM"} {
		if _, ok := get(gone); ok {
			t.Errorf("%s reached the command", gone)
		}
	}
	for name, want := range map[string]string{"LANG": "en_US.UTF-8", "EDITOR": "vim", "KEYBOARD": "us", "HOME": "/box/.home", "TMPDIR": "/box/.tmp", "PIP_CACHE_DIR": "/box/.home/.cache/pip"} {
		if v, _ := get(name); v != want {
			t.Errorf("%s = %q, want %q", name, v, want)
		}
	}
	if v, _ := get("PATH"); !strings.HasPrefix(v, "/box/.home/.local/bin:") || !strings.HasSuffix(v, ":/usr/bin") {
		t.Errorf("PATH = %q", v)
	}
	if !IsSecretVar("ANTHROPIC_API_KEY", "") || IsSecretVar("TERM", "xterm") || IsSecretVar("MONKEY", "1") {
		t.Error("IsSecretVar")
	}
}

func TestSystemConfinement(t *testing.T) {
	needConfined(t)
	home := userHome()
	if home == "" {
		t.Skip("no home folder")
	}
	// A file in the real home, and a data folder that holds the sandboxes.
	secret, err := os.CreateTemp(home, ".noteral-sandbox-test-*")
	if err != nil {
		t.Skip("can't write to the home folder: " + err.Error())
	}
	secret.WriteString("top secret")
	secret.Close()
	defer os.Remove(secret.Name())
	data := t.TempDir()
	if err := os.WriteFile(filepath.Join(data, "app.db"), []byte("private"), 0o600); err != nil {
		t.Fatal(err)
	}
	b, err := New(filepath.Join(data, "ai", "sandboxes")).Box("chat-confined", true)
	if err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(os.TempDir(), "noteral-sandbox-escape-"+filepath.Base(data))
	defer os.Remove(outside)
	inHome := filepath.Join(home, ".noteral-sandbox-escape")
	defer os.Remove(inHome)
	opt := SystemOptions{Hide: []string{data}}

	if r := sys(t, b, "echo inside > in.txt && cat in.txt", opt); r.ExitCode != 0 || r.Output != "inside\n" {
		t.Fatalf("write in the folder: %+v", r)
	}
	sys(t, b, "echo x > "+outside, opt)
	if _, err := os.Stat(outside); err == nil {
		t.Fatalf("wrote %s outside the folder", outside)
	}
	sys(t, b, "echo x > /tmp/noteral-escape-tmp; echo x > /var/tmp/noteral-escape-vartmp", opt)
	for _, p := range []string{"/tmp/noteral-escape-tmp", "/var/tmp/noteral-escape-vartmp"} {
		if _, err := os.Stat(p); err == nil {
			os.Remove(p)
			t.Fatalf("wrote %s", p)
		}
	}
	sys(t, b, "echo x > "+inHome, opt)
	if _, err := os.Stat(inHome); err == nil {
		t.Fatalf("wrote %s in the home folder", inHome)
	}
	if r := sys(t, b, "cat "+secret.Name(), opt); strings.Contains(r.Output, "top secret") || r.ExitCode == 0 {
		t.Fatalf("read a file in the home folder: %+v", r)
	}
	if r := sys(t, b, "cat "+filepath.Join(data, "app.db"), opt); strings.Contains(r.Output, "private") {
		t.Fatalf("read the app's data: %+v", r)
	}
	// The folder itself is still there, by its real path.
	if r := sys(t, b, "cat "+filepath.Join(b.Dir(), "in.txt"), opt); r.Output != "inside\n" {
		t.Fatalf("read the folder by its full path: %+v", r)
	}
}

func TestSystemCancelKillsChildren(t *testing.T) {
	needSystem(t)
	if _, err := exec.LookPath("sleep"); err != nil {
		t.Skip("no sleep")
	}
	_, b := newBox(t)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan Result, 1)
	start := time.Now()
	// A background child that would write a file after 3 seconds, and a
	// foreground sleep that holds the run.
	go func() {
		done <- b.ExecSystem(ctx, "(sleep 3; echo late > late.txt) & echo $! > child.pid; sleep 30", "", SystemOptions{})
	}()
	pidFile := filepath.Join(b.Dir(), "child.pid")
	for i := 0; i < 100; i++ {
		if st, err := os.Stat(pidFile); err == nil && st.Size() > 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	var r Result
	select {
	case r = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("cancel didn't stop the run")
	}
	if r.ExitCode != 130 || time.Since(start) > 8*time.Second {
		t.Fatalf("exit %d after %s:\n%s", r.ExitCode, time.Since(start), r.Output)
	}
	time.Sleep(3500 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(b.Dir(), "late.txt")); err == nil {
		t.Fatal("a background child outlived the cancelled run")
	}
}

func TestSystemTimeout(t *testing.T) {
	needSystem(t)
	_, b := newBox(t)
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	r := b.ExecSystem(ctx, "sleep 20", "", SystemOptions{})
	if r.ExitCode != 124 || !strings.Contains(r.Output, "timed out") {
		t.Fatalf("%+v", r)
	}
}

func TestSystemOutputStreamsAndClips(t *testing.T) {
	needSystem(t)
	_, b := newBox(t)
	var chunks int
	var streamed int
	r := sys(t, b, `i=0; while [ $i -lt 20000 ]; do echo "line $i of the output"; i=$((i+1)); done`, SystemOptions{OnOutput: func(p []byte) { chunks++; streamed += len(p) }})
	if r.ExitCode != 0 || !r.Truncated || !strings.Contains(r.Output, "line 0 of") || !strings.Contains(r.Output, "line 19999 of") || !strings.Contains(r.Output, "omitted") {
		t.Fatalf("exit %d truncated %v len %d", r.ExitCode, r.Truncated, len(r.Output))
	}
	if len(r.Output) > MaxOutputBytes+200 || chunks == 0 || streamed < 400000 {
		t.Fatalf("output %d bytes, %d chunks, %d streamed", len(r.Output), chunks, streamed)
	}
}

func TestConfinePlan(t *testing.T) {
	p := confinePlan{Dir: "/home/u/.local/share/noteral/ai/sandboxes/c1", Home: "/home/u", Hide: []string{"/home/u/.local/share/noteral", "/srv/vault", "/", "/home/u/.local/share/noteral/ai/sandboxes/c1/x"}, Keep: []string{"/home/u/.local/bin"}, TmpMounts: []string{"/tmp"}}
	if got := p.hidden(); !slices.Equal(got, []string{"/home/u", "/srv/vault"}) {
		t.Fatalf("hidden %v", got)
	}
	args := strings.Join(bwrapArgs(p), " ")
	for _, want := range []string{"--ro-bind / /", "--tmpfs /tmp", "--tmpfs /home/u", "--tmpfs /srv/vault", "--ro-bind-try /home/u/.local/bin /home/u/.local/bin", "--bind " + p.Dir + " " + p.Dir, "--die-with-parent"} {
		if !strings.Contains(args, want) {
			t.Errorf("bwrap args lack %q: %s", want, args)
		}
	}
	if strings.Index(args, "--tmpfs /home/u") > strings.Index(args, "--bind "+p.Dir) {
		t.Error("the folder must be bound after home is hidden")
	}
	profile, params := seatbeltProfile(p)
	if !strings.Contains(profile, "(deny file-write*)") || !strings.Contains(profile, `(allow file-write* (subpath (param "DIR"))`) || !slices.Contains(params, "DIR="+p.Dir) || !slices.Contains(params, "HIDE0=/home/u") {
		t.Fatalf("profile:\n%s\n%v", profile, params)
	}
	if runtime.GOOS == "darwin" && System().Confined {
		t.Log("sandbox-exec is in use")
	}
}

func TestHomeBinDirs(t *testing.T) {
	home := t.TempDir()
	for _, d := range []string{".local/bin", ".ssh/bin", "go/bin", "notbin"} {
		os.MkdirAll(filepath.Join(home, d), 0o700)
	}
	path := strings.Join([]string{filepath.Join(home, ".local/bin"), filepath.Join(home, ".ssh/bin"), filepath.Join(home, "go/bin"), filepath.Join(home, "notbin"), "/usr/bin", filepath.Join(home, "missing/bin")}, string(os.PathListSeparator))
	got := homeBinDirs(path, home, nil)
	if !slices.Equal(got, []string{filepath.Join(home, ".local/bin"), filepath.Join(home, "go/bin")}) {
		t.Fatalf("%v", got)
	}
}

func TestBwrapArgsMaskDaemonSockets(t *testing.T) {
	p := confinePlan{Dir: "/data/ai/sandboxes/chat-1", Home: "/home/u", Sockets: []string{"/run/docker.sock"}}
	args := strings.Join(bwrapArgs(p), " ")
	if !strings.Contains(args, "--ro-bind-try /dev/null /run/docker.sock") {
		t.Fatalf("docker socket not masked: %s", args)
	}
}
