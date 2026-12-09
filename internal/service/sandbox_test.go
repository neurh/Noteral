package service

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"noteral/internal/ai"
	"noteral/internal/datadir"
	"noteral/internal/sandbox"
)

func sandboxService(t *testing.T) *AppService {
	t.Helper()
	root := t.TempDir()
	return &AppService{info: datadir.Info{Root: root}, ai: ai.New(root)}
}

func TestSandboxServiceRoundTrip(t *testing.T) {
	s := sandboxService(t)
	const chat = "chat_abc123"
	e, err := s.SandboxWrite(chat, "in/data.csv", base64.StdEncoding.EncodeToString([]byte("a,b\n1,2\n")), false)
	if err != nil || e.Path != "in/data.csv" || e.Size != 8 {
		t.Fatalf("write: %+v %v", e, err)
	}
	e2, err := s.SandboxWrite(chat, "in/data.csv", base64.StdEncoding.EncodeToString([]byte("x")), true)
	if err != nil || e2.Path != "in/data (2).csv" {
		t.Fatalf("unique write: %+v %v", e2, err)
	}
	res, err := s.SandboxRun(chat, "run1", "csv2json in/data.csv > out.json && cat out.json", "")
	if err != nil || res.ExitCode != 0 || !strings.Contains(res.Output, `"a": "1"`) || len(res.Changed) != 1 {
		t.Fatalf("run: %+v %v", res, err)
	}
	f, err := s.SandboxRead(chat, "out.json", 0)
	if err != nil || f.Mime != "text/plain" || f.Truncated {
		t.Fatalf("read: %+v %v", f, err)
	}
	part, _ := s.SandboxRead(chat, "out.json", 4)
	if !part.Truncated || part.Size != f.Size {
		t.Errorf("partial read: %+v", part)
	}
	if _, err := s.SandboxRead(chat, "../../settings.json", 0); err == nil {
		t.Error("read escaped the sandbox")
	}
	if _, err := s.SandboxWrite(chat, "/tmp/x", "", false); err == nil {
		t.Error("write took an absolute path")
	}
	s.SandboxRun(chat, "", "zip pack.zip in", "")
	list, err := s.SandboxArchive(chat, "pack.zip")
	if err != nil || len(list) != 3 {
		t.Fatalf("archive: %+v %v", list, err)
	}
	member, err := s.SandboxArchiveRead(chat, "pack.zip", "data.csv", 0)
	if err != nil {
		member, err = s.SandboxArchiveRead(chat, "pack.zip", "in/data.csv", 0)
	}
	if body, _ := base64.StdEncoding.DecodeString(member.Data); err != nil || string(body) != "a,b\n1,2\n" {
		t.Errorf("archive member: %q %v", body, err)
	}
	listing, err := s.SandboxList(chat)
	if err != nil || listing.Usage.Files != 5 || len(listing.Commands) < 30 {
		t.Errorf("list: %+v %v", listing.Usage, err)
	}
	if err := s.RevealSavedFile("/etc/passwd"); err == nil {
		t.Error("revealed a file the app didn't save")
	}
	dir := filepath.Join(s.info.Root, "ai", "sandboxes", chat)
	if _, err := os.Stat(dir); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteAIChat(chat); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Error("deleting the chat left its sandbox")
	}
	if _, err := s.SandboxList("../evil"); err == nil {
		t.Error("bad chat id accepted")
	}
}

func TestSafeBase(t *testing.T) {
	for in, want := range map[string]string{"../../etc/passwd": "passwd", `a\b\c.txt`: "c.txt", "": "file", "re:port?.csv": "re_port_.csv", "..": "file"} {
		if got := safeBase(in); got != want {
			t.Errorf("safeBase(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSandboxRunSystem(t *testing.T) {
	if !sandbox.System().Available || runtime.GOOS == "windows" {
		t.Skip("no POSIX system shell")
	}
	s := sandboxService(t)
	const chat = "chat_sys123"
	res, err := s.SandboxRunSystem(chat, "", "printf 'a,b\\n' > made.csv && echo ok", "", 0)
	if err != nil || res.ExitCode != 0 || res.Output != "ok\n" || res.Shell != "system" || len(res.Changed) != 1 {
		t.Fatalf("run: %+v %v", res, err)
	}
	list, _ := s.SandboxList(chat)
	if len(list.Entries) != 1 || list.Entries[0].Path != "made.csv" {
		t.Fatalf("listing: %+v", list.Entries)
	}
	if res.Confined {
		// The app's data folder (here the test root) is hidden; the chat folder isn't.
		os.WriteFile(filepath.Join(s.info.Root, "secret.txt"), []byte("hidden"), 0o600)
		res, _ = s.SandboxRunSystem(chat, "", "cat "+filepath.Join(s.info.Root, "secret.txt")+"; cat made.csv", "", 0)
		if strings.Contains(res.Output, "hidden") || !strings.Contains(res.Output, "a,b") {
			t.Fatalf("confined run saw the data folder: %+v", res)
		}
	}
	done := make(chan sandbox.Result, 1)
	go func() {
		r, _ := s.SandboxRunSystem(chat, "run-sys", "sleep 30", "", 0)
		done <- r
	}()
	for i := 0; i < 100; i++ {
		runsMu.Lock()
		_, ok := runs["run-sys"]
		runsMu.Unlock()
		if ok {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	s.SandboxCancel("run-sys")
	select {
	case r := <-done:
		if r.ExitCode != 130 {
			t.Fatalf("cancelled run: %+v", r)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("cancel didn't stop the run")
	}
}

func TestLiveOutputBatchesAndClips(t *testing.T) {
	var mu sync.Mutex
	var events []SandboxOutput
	l := newLiveOutput("r1", func(name string, data any) {
		mu.Lock()
		defer mu.Unlock()
		if name == "sandbox:output" {
			events = append(events, data.(SandboxOutput))
		}
	})
	l.write([]byte("héllo "))
	l.write([]byte("wor\xe2"))
	l.flush()
	l.write([]byte("\x82\xacld"))
	l.write(make([]byte, sandboxLiveLimit))
	l.close()
	l.close()
	mu.Lock()
	defer mu.Unlock()
	var all strings.Builder
	for _, e := range events {
		all.WriteString(e.Data)
	}
	if !strings.HasPrefix(all.String(), "héllo wor€ld") || !events[len(events)-1].Clipped || all.Len() > sandboxLiveLimit+8 {
		t.Fatalf("%d events, %d bytes, last %+v", len(events), all.Len(), events[len(events)-1].Clipped)
	}
}
