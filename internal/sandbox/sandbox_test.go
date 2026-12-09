package sandbox

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func newBox(t *testing.T) (*Manager, *Box) {
	t.Helper()
	m := New(filepath.Join(t.TempDir(), "sandboxes"))
	b, err := m.Box("chat-test-1", true)
	if err != nil {
		t.Fatal(err)
	}
	return m, b
}

func run(t *testing.T, b *Box, line string) Result {
	t.Helper()
	return b.Exec(context.Background(), line, "")
}

func mustRun(t *testing.T, b *Box, line string) string {
	t.Helper()
	r := run(t, b, line)
	if r.ExitCode != 0 {
		t.Fatalf("%q exited %d:\n%s", line, r.ExitCode, r.Output)
	}
	return r.Output
}

func TestCleanRejectsEscapes(t *testing.T) {
	for _, p := range []string{"/etc/passwd", "../x", "a/../../x", "..", `C:\Windows`, `..\..\x`, "a\x00b"} {
		if _, err := Clean("", p); err == nil {
			t.Errorf("Clean(%q) allowed an escape", p)
		}
	}
	if _, err := Clean("sub", "../../x"); err == nil {
		t.Error("Clean from a sub-folder allowed an escape")
	}
	for in, want := range map[string]string{"a/b": "a/b", "./a": "a", "a/../b": "b", ".": "", "~/x": "x"} {
		got, err := Clean("", in)
		if err != nil || got != want {
			t.Errorf("Clean(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if got, _ := Clean("sub", "~/top"); got != "top" {
		t.Errorf("~/ should be the sandbox root, got %q", got)
	}
}

func TestInvalidChatID(t *testing.T) {
	m := New(t.TempDir())
	for _, id := range []string{"../x", "a", "abc/def", "......"} {
		if _, err := m.Box(id, true); err == nil {
			t.Errorf("Box(%q) accepted a bad id", id)
		}
	}
}

func TestCommandsCantLeaveTheBox(t *testing.T) {
	_, b := newBox(t)
	outside := filepath.Join(filepath.Dir(filepath.Dir(b.Dir())), "secret.txt")
	if err := os.WriteFile(outside, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		"cat ../../secret.txt",
		"cat /etc/passwd",
		"cp ../../secret.txt here.txt",
		"echo hi > ../../evil.txt",
		"cd .. && ls",
		"rm -rf ..",
		"mv ../../secret.txt x",
		"ls /",
	} {
		r := run(t, b, line)
		if r.ExitCode == 0 {
			t.Errorf("%q succeeded:\n%s", line, r.Output)
		}
		if strings.Contains(r.Output, "secret") && !strings.Contains(r.Output, "secret.txt") {
			t.Errorf("%q leaked the outside file:\n%s", line, r.Output)
		}
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(filepath.Dir(b.Dir())), "evil.txt")); err == nil {
		t.Error("a redirect wrote outside the sandbox")
	}
	if data, _ := os.ReadFile(outside); string(data) != "secret" {
		t.Error("outside file was changed")
	}
}

func TestSymlinkOutIsNotFollowed(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need privileges on Windows")
	}
	_, b := newBox(t)
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("top secret"), 0o600)
	if err := os.Symlink(outside, filepath.Join(b.Dir(), "link")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(b.Dir(), "file-link")); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{"cat link/secret.txt", "cat file-link", "echo x > link/new.txt", "cp file-link copy.txt", "grep -r secret ."} {
		r := run(t, b, line)
		if strings.Contains(r.Output, "top secret") {
			t.Errorf("%q followed a symlink out:\n%s", line, r.Output)
		}
	}
	if _, err := os.Stat(filepath.Join(outside, "new.txt")); err == nil {
		t.Error("wrote through a symlink to outside")
	}
	if _, _, err := b.ReadFile("file-link", 0); err == nil {
		t.Error("ReadFile followed a symlink out")
	}
	if _, err := b.WriteFile("link/x.txt", []byte("x")); err == nil {
		t.Error("WriteFile wrote through a symlink out")
	}
}

func zipOf(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	zw.Close()
	return buf.Bytes()
}

func TestZipSlipIsRefused(t *testing.T) {
	_, b := newBox(t)
	data := zipOf(t, map[string]string{"../../evil.txt": "x", "/abs.txt": "y", "ok/fine.txt": "fine", `..\win.txt`: "z"})
	if _, err := b.WriteFile("bad.zip", data); err != nil {
		t.Fatal(err)
	}
	out := mustRun(t, b, "unzip bad.zip -d out")
	if !strings.Contains(out, "unsafe path") {
		t.Errorf("expected unsafe entries to be reported:\n%s", out)
	}
	if got := mustRun(t, b, "cat out/ok/fine.txt"); got != "fine" {
		t.Errorf("safe entry = %q", got)
	}
	root := filepath.Dir(filepath.Dir(b.Dir()))
	for _, p := range []string{"evil.txt", "abs.txt", "win.txt"} {
		if _, err := os.Stat(filepath.Join(root, p)); err == nil {
			t.Errorf("%s escaped", p)
		}
	}
	entries, _, _ := b.List()
	for _, e := range entries {
		if strings.Contains(e.Path, "..") {
			t.Errorf("entry %s escaped", e.Path)
		}
	}
}

func TestTarLinksAreSkipped(t *testing.T) {
	_, b := newBox(t)
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	tw.WriteHeader(&tar.Header{Name: "link", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"})
	tw.WriteHeader(&tar.Header{Name: "hard", Typeflag: tar.TypeLink, Linkname: "/etc/passwd"})
	tw.WriteHeader(&tar.Header{Name: "../up.txt", Typeflag: tar.TypeReg, Size: 2, Mode: 0o644})
	tw.Write([]byte("up"))
	tw.WriteHeader(&tar.Header{Name: "real.txt", Typeflag: tar.TypeReg, Size: 4, Mode: 0o644})
	tw.Write([]byte("real"))
	tw.Close()
	b.WriteFile("a.tar", buf.Bytes())
	out := mustRun(t, b, "tar -xf a.tar -C x")
	if !strings.Contains(out, "link or special file") || !strings.Contains(out, "unsafe path") {
		t.Errorf("links and escapes should be skipped:\n%s", out)
	}
	if _, err := os.Lstat(filepath.Join(b.Dir(), "x", "link")); err == nil {
		t.Error("a symlink was extracted")
	}
	if got := mustRun(t, b, "cat x/real.txt"); got != "real" {
		t.Errorf("real.txt = %q", got)
	}
	if !strings.Contains(mustRun(t, b, "tar -tf a.tar"), "link -> /etc/passwd") {
		t.Error("listing should show the link target")
	}
}

func TestQuotas(t *testing.T) {
	oldFile, oldTotal, oldEntries := MaxFileBytes, MaxTotalBytes, MaxEntries
	t.Cleanup(func() { MaxFileBytes, MaxTotalBytes, MaxEntries = oldFile, oldTotal, oldEntries })
	MaxFileBytes, MaxTotalBytes, MaxEntries = 100, 250, 6
	_, b := newBox(t)
	if _, err := b.WriteFile("big.bin", make([]byte, 101)); err == nil || !strings.Contains(err.Error(), "limit for one sandbox file") {
		t.Errorf("per-file limit: %v", err)
	}
	b.WriteFile("a.bin", make([]byte, 100))
	b.WriteFile("b.bin", make([]byte, 100))
	if _, err := b.WriteFile("c.bin", make([]byte, 60)); err == nil || !strings.Contains(err.Error(), "sandbox is full") {
		t.Errorf("total limit: %v", err)
	}
	// Overwriting a file only counts the difference.
	if _, err := b.WriteFile("a.bin", make([]byte, 90)); err != nil {
		t.Errorf("overwrite counted twice: %v", err)
	}
	r := run(t, b, "cp a.bin c.bin")
	if r.ExitCode == 0 || !strings.Contains(r.Output, "sandbox is full") {
		t.Errorf("cp past the quota: %s", r.Output)
	}
	mustRun(t, b, "rm a.bin b.bin")
	r = run(t, b, "mkdir -p a/b/c/d/e/f/g")
	if r.ExitCode == 0 || !strings.Contains(r.Output, "limit is 6") {
		t.Errorf("entry limit: %s", r.Output)
	}
	// A zip bomb whose header lies is cut off at the per-file limit.
	MaxTotalBytes, MaxEntries = 1<<20, 100
	bomb := zipOf(t, map[string]string{"bomb.txt": strings.Repeat("A", 5000)})
	os.WriteFile(filepath.Join(b.Dir(), "bomb.zip"), bomb, 0o600)
	r = run(t, b, "unzip bomb.zip")
	if r.ExitCode == 0 || !strings.Contains(r.Output, "limit for one sandbox file") {
		t.Errorf("bomb: %s", r.Output)
	}
}

func TestPipesChainsAndRedirects(t *testing.T) {
	_, b := newBox(t)
	mustRun(t, b, `echo "b a" > x.txt && echo 'c "q"' >> x.txt && echo a >> x.txt`)
	if got := mustRun(t, b, "cat x.txt"); got != "b a\nc \"q\"\na\n" {
		t.Errorf("redirects: %q", got)
	}
	if got := mustRun(t, b, "cat x.txt | sort | head -n 2"); got != "a\nb a\n" {
		t.Errorf("pipe: %q", got)
	}
	if got := mustRun(t, b, "cat x.txt | wc -l"); strings.TrimSpace(got) != "3" {
		t.Errorf("wc: %q", got)
	}
	r := run(t, b, "false && echo no")
	if r.ExitCode != 1 || strings.Contains(r.Output, "no") {
		t.Errorf("&& should stop: %d %q", r.ExitCode, r.Output)
	}
	if got := mustRun(t, b, "false || echo yes"); got != "yes\n" {
		t.Errorf("||: %q", got)
	}
	if got := mustRun(t, b, "mkdir -p d/e && cd d && echo in > f.txt && pwd"); got != "~/d\n" {
		t.Errorf("cd: %q", got)
	}
	if got := mustRun(t, b, "cat d/f.txt"); got != "in\n" {
		t.Errorf("cd write: %q", got)
	}
	if got := mustRun(t, b, `echo one\ two "three  four"`); got != "one two three  four\n" {
		t.Errorf("quoting: %q", got)
	}
	r = run(t, b, "nosuch arg")
	if r.ExitCode != 127 || !strings.Contains(r.Output, "no OS shell") {
		t.Errorf("unknown: %d %q", r.ExitCode, r.Output)
	}
	if r := run(t, b, `echo "open`); r.ExitCode != 2 {
		t.Errorf("unterminated quote should be a syntax error: %+v", r)
	}
	if r := run(t, b, "sleep 1 &"); r.ExitCode != 2 {
		t.Errorf("& should be refused: %+v", r)
	}
	r = b.Exec(context.Background(), "write notes/a.md", "# Title\nbody\n")
	if r.ExitCode != 0 || len(r.Changed) != 1 || r.Changed[0] != "notes/a.md" {
		t.Errorf("stdin write: %+v", r)
	}
	if got := mustRun(t, b, "grep -n body notes/a.md"); got != "2:body\n" {
		t.Errorf("grep: %q", got)
	}
	if got := mustRun(t, b, "ls *.txt"); got != "x.txt\n" {
		t.Errorf("glob: %q", got)
	}
	if got := mustRun(t, b, "echo '*.txt'"); got != "*.txt\n" {
		t.Errorf("quoted glob: %q", got)
	}
}

func TestTextCommands(t *testing.T) {
	_, b := newBox(t)
	b.WriteFile("n.txt", []byte("3 c\n1 a\n2 b\n1 a\n10 j\n"))
	if got := mustRun(t, b, "sort -n n.txt | uniq -c"); got != "      2 1 a\n      1 2 b\n      1 3 c\n      1 10 j\n" {
		t.Errorf("sort|uniq: %q", got)
	}
	if got := mustRun(t, b, "cut -d ' ' -f 2 n.txt | tr a-z A-Z | sort -u"); got != "A\nB\nC\nJ\n" {
		t.Errorf("cut|tr: %q", got)
	}
	if got := mustRun(t, b, "tail -2 n.txt"); got != "1 a\n10 j\n" {
		t.Errorf("tail: %q", got)
	}
	if got := mustRun(t, b, "grep -c a n.txt"); got != "2\n" {
		t.Errorf("grep -c: %q", got)
	}
	if r := run(t, b, "grep zzz n.txt"); r.ExitCode != 1 || r.Output != "" {
		t.Errorf("grep miss: %+v", r)
	}
	mustRun(t, b, "replace a A n.txt")
	if got := mustRun(t, b, "head -n 2 n.txt"); got != "3 c\n1 A\n" {
		t.Errorf("replace: %q", got)
	}
	if got := mustRun(t, b, "read n.txt 2 3"); got != "     2\t1 A\n     3\t2 b\n… 2 more lines (read n.txt 4 5)\n" {
		t.Errorf("read: %q", got)
	}
	b.WriteFile("a.txt", []byte("one\ntwo\nthree\n"))
	b.WriteFile("b.txt", []byte("one\n2\nthree\n"))
	r := run(t, b, "diff a.txt b.txt")
	if r.ExitCode != 1 || !strings.Contains(r.Output, "-two\n+2\n") {
		t.Errorf("diff: %+v", r)
	}
	if got := mustRun(t, b, "echo hello | base64 | base64 -d"); got != "hello\n" {
		t.Errorf("base64: %q", got)
	}
	if got := mustRun(t, b, "echo -n abc | sha256sum"); !strings.HasPrefix(got, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
		t.Errorf("sha256: %q", got)
	}
	if got := mustRun(t, b, "echo hi | xxd"); !strings.HasPrefix(got, "00000000: 6869 0a") {
		t.Errorf("xxd: %q", got)
	}
	if got := mustRun(t, b, "find . -name '*.txt' -type f | sort"); got != "a.txt\nb.txt\nn.txt\n" {
		t.Errorf("find: %q", got)
	}
}

func TestDataConversions(t *testing.T) {
	_, b := newBox(t)
	b.WriteFile("p.csv", []byte("name,age\nAda,36\n\"Lovelace, A\",37\n"))
	got := mustRun(t, b, "csv2json p.csv")
	want := "[\n  {\"name\": \"Ada\", \"age\": \"36\"},\n  {\"name\": \"Lovelace, A\", \"age\": \"37\"}\n]\n"
	if got != want {
		t.Errorf("csv2json:\n%s", got)
	}
	if got := mustRun(t, b, "csv2json p.csv | json2csv"); got != "name,age\nAda,36\n\"Lovelace, A\",37\n" {
		t.Errorf("round trip: %q", got)
	}
	if got := mustRun(t, b, "csv2json p.csv | json -r .[1].name"); got != "Lovelace, A\n" {
		t.Errorf("json path: %q", got)
	}
	b.WriteFile("bad.json", []byte("{\n  \"a\": 1,\n}"))
	if r := run(t, b, "json bad.json"); r.ExitCode == 0 || !strings.Contains(r.Output, "line 3") {
		t.Errorf("bad json: %+v", r)
	}
}

func TestArchivesRoundTrip(t *testing.T) {
	_, b := newBox(t)
	mustRun(t, b, "mkdir -p site/css && echo '<h1>hi</h1>' > site/index.html && echo 'body{}' > site/css/a.css")
	out := mustRun(t, b, "zip site.zip site")
	if !strings.Contains(out, "2 files") {
		t.Errorf("zip: %s", out)
	}
	if got := mustRun(t, b, "unzip -l site.zip"); !strings.Contains(got, "site/css/a.css") {
		t.Errorf("unzip -l: %s", got)
	}
	mustRun(t, b, "unzip site.zip -d copy")
	if got := mustRun(t, b, "cat copy/site/css/a.css"); got != "body{}\n" {
		t.Errorf("unzipped: %q", got)
	}
	mustRun(t, b, "tar -czf site.tgz site && tar xzf site.tgz -C t")
	if got := mustRun(t, b, "cat t/site/index.html"); got != "<h1>hi</h1>\n" {
		t.Errorf("untar: %q", got)
	}
	mustRun(t, b, "gzip -k site/index.html && gunzip -c site/index.html.gz > again.html")
	if got := mustRun(t, b, "cat again.html"); got != "<h1>hi</h1>\n" {
		t.Errorf("gunzip: %q", got)
	}
	data, _, _ := b.ReadFile("site.zip", 0)
	entries, err := ListArchive("site.zip", data)
	if err != nil || len(entries) < 3 {
		t.Fatalf("ListArchive: %v %v", entries, err)
	}
	body, size, err := ReadArchiveEntry("site.zip", data, "site/index.html", 0)
	if err != nil || string(body) != "<h1>hi</h1>\n" || size != int64(len(body)) {
		t.Errorf("ReadArchiveEntry: %q %d %v", body, size, err)
	}
	tgz, _, _ := b.ReadFile("site.tgz", 0)
	if body, _, err := ReadArchiveEntry("site.tgz", tgz, "site/css/a.css", 0); err != nil || string(body) != "body{}\n" {
		t.Errorf("tgz entry: %q %v", body, err)
	}
}

func TestOutputIsClipped(t *testing.T) {
	_, b := newBox(t)
	r := run(t, b, "seq 1 100000")
	if !r.Truncated || len(r.Output) > MaxOutputBytes+200 || !strings.HasPrefix(r.Output, "1\n2\n") || !strings.HasSuffix(r.Output, "100000\n") {
		t.Errorf("clip: truncated=%v len=%d", r.Truncated, len(r.Output))
	}
	b.WriteFile("bin", []byte{0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0})
	if r := run(t, b, "cat bin"); !strings.Contains(r.Output, "binary output") {
		t.Errorf("binary: %q", r.Output)
	}
}

func TestDeleteAndList(t *testing.T) {
	m, b := newBox(t)
	b.WriteFile("a/b.txt", []byte("hello"))
	entries, u, err := b.List()
	if err != nil || len(entries) != 2 || u.Bytes != 5 || u.Files != 2 {
		t.Fatalf("List: %+v %+v %v", entries, u, err)
	}
	if err := b.Remove(""); err == nil {
		t.Error("Remove(\"\") should refuse")
	}
	if err := m.Delete("chat-test-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(b.Dir()); !os.IsNotExist(err) {
		t.Error("Delete left the folder")
	}
	if entries, _, err := b.List(); err != nil || len(entries) != 0 {
		t.Errorf("List after delete: %v %v", entries, err)
	}
	if r := run(t, b, "rm -rf ."); r.ExitCode == 0 {
		t.Error("rm -rf . should refuse")
	}
}

func TestCancel(t *testing.T) {
	_, b := newBox(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := b.Exec(ctx, "echo a; echo b", "")
	if r.ExitCode != 130 {
		t.Errorf("cancelled run: %+v", r)
	}
}
