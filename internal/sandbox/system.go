package sandbox

// The system shell: sandbox.run can also start the user's real shell in the
// chat's folder, so the assistant can use installed programs, install packages
// into the folder and fetch files from the network. The built-in commands in
// shell.go stay the confined default; this path is opt-in per call and the
// renderer asks the user before every command.
//
// Where the operating system allows it the shell is confined: on Linux it runs
// under bubblewrap (the whole file system read-only, the user's home and the
// app's data folder hidden, only the chat folder writable), on macOS under
// sandbox-exec with a profile to the same effect. Elsewhere it runs
// unconfined, and Result.Confined says so.

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Folders inside a chat's folder that the system shell uses as its home and
// temp folder. They are left out of listings.
const (
	HomeDirName = ".home"
	TmpDirName  = ".tmp"
)

// MaxChangedPaths caps Result.Changed for a system run; past it, paths are
// reduced to their top-level folder.
var MaxChangedPaths = 100

// maxSnapshotEntries bounds the before/after walk that finds changed files.
const maxSnapshotEntries = 50000

// SystemShell describes the real shell sandbox.run can use on this computer.
type SystemShell struct {
	// Available is false when no shell was found.
	Available bool `json:"available"`
	// Shell is the program that runs command lines, e.g. /bin/bash.
	Shell string `json:"shell"`
	// Confined is true when writes are held to the chat's folder.
	Confined bool `json:"confined"`
	// Method is how: "bubblewrap", "sandbox-exec" or "" (not confined).
	Method string `json:"method"`
	// Note says the confinement state in a sentence, for the model and the UI.
	Note string `json:"note"`
	// OS is runtime.GOOS.
	OS string `json:"os"`
}

var (
	systemOnce sync.Once
	systemInfo SystemShell
)

// System detects the system shell and how it can be confined (once).
func System() SystemShell {
	systemOnce.Do(func() { systemInfo = detectSystem() })
	return systemInfo
}

func detectSystem() SystemShell {
	info := SystemShell{OS: runtime.GOOS}
	shell, _ := findShell()
	if shell == "" {
		info.Note = "no system shell was found on this computer"
		return info
	}
	info.Available = true
	info.Shell = shell
	info.Method = detectConfinement(shell)
	info.Confined = info.Method != ""
	info.Note = confinementNote(info.Method)
	return info
}

func confinementNote(method string) string {
	switch method {
	case "bubblewrap":
		return "confined (bubblewrap): writes only inside this folder; your home folder and the app's data are hidden; network on"
	case "sandbox-exec":
		return "confined (sandbox-exec): writes only inside this folder; your home folder and the app's data are hidden; network on"
	}
	return "not confined: the command runs with your user account's full access to files"
}

// SystemOptions are the extras of one system run.
type SystemOptions struct {
	// Hide lists more folders to keep out of reach (the app's data folder).
	Hide []string
	// Secrets are values (API keys) that must not reach the command's
	// environment, whatever the variable is called.
	Secrets []string
	// OnOutput receives output as it arrives (stdout and stderr together).
	OnOutput func(chunk []byte)
}

// ExecSystem runs a command line in the user's shell with the box's folder as
// its working directory. HOME, TMPDIR and the package-manager caches point
// inside the folder. Every process the command started is killed when it
// ends, when ctx is cancelled or when it times out.
func (b *Box) ExecSystem(ctx context.Context, line, stdin string, opt SystemOptions) Result {
	start := time.Now()
	info := System()
	res := Result{Command: line, Changed: []string{}, Shell: "system", Confined: info.Confined, Confinement: info.Note}
	finish := func(out string, truncated bool, code int) Result {
		res.Output, res.Truncated = out, truncated
		res.ExitCode = code
		res.Millis = time.Since(start).Milliseconds()
		return res
	}
	if !info.Available {
		return finish("noteral: "+info.Note+"; use the built-in commands (shell \"builtin\")\n", false, 127)
	}
	if strings.TrimSpace(line) == "" {
		return finish("", false, 0)
	}
	dir, err := b.prepareSystem()
	if err != nil {
		return finish(err.Error()+"\n", false, 1)
	}
	before := snapshot(dir)
	cmd, err := systemCommand(ctx, info, dir, line, opt)
	if err != nil {
		return finish("noteral: "+err.Error()+"\n", false, 126)
	}
	out := newCapture(opt.OnOutput)
	cmd.Stdout, cmd.Stderr = out, out
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	err = runGroup(cmd)
	code := 0
	if err != nil {
		var ee *exec.ExitError
		switch {
		case errors.As(err, &ee):
			code = ee.ExitCode()
			if code < 0 {
				code = 137
			}
		case errors.Is(err, exec.ErrWaitDelay):
		default:
			out.Write([]byte("noteral: " + err.Error() + "\n"))
			code = 126
		}
	}
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		out.Write([]byte("noteral: timed out; the command and everything it started were stopped\n"))
		code = 124
	case ctx.Err() != nil:
		out.Write([]byte("noteral: stopped\n"))
		code = 130
	}
	res.Changed = changedPaths(before, snapshot(dir))
	text, truncated := out.text()
	return finish(text, truncated, code)
}

// prepareSystem makes the folder and its home and temp folders and returns
// the folder's absolute path with symlinks resolved.
func (b *Box) prepareSystem() (string, error) {
	dir, err := filepath.Abs(b.dir)
	if err != nil {
		return "", err
	}
	for _, d := range []string{dir, filepath.Join(dir, HomeDirName), filepath.Join(dir, TmpDirName)} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return "", err
		}
	}
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	return dir, nil
}

// ── environment ─────────────────────────────────────────────────────────────

// droppedVars never reach a system command: agent sockets, session buses,
// displays and anything else that leads out of the folder.
var droppedVars = map[string]bool{
	"SSH_AUTH_SOCK": true, "SSH_AGENT_PID": true, "SSH_ASKPASS": true, "SUDO_ASKPASS": true, "GIT_ASKPASS": true,
	"GPG_AGENT_INFO": true, "GNUPGHOME": true, "DBUS_SESSION_BUS_ADDRESS": true, "DBUS_SYSTEM_BUS_ADDRESS": true,
	"DISPLAY": true, "WAYLAND_DISPLAY": true, "XAUTHORITY": true, "XDG_RUNTIME_DIR": true, "XDG_SESSION_COOKIE": true,
	"KRB5CCNAME": true, "KUBECONFIG": true, "DOCKER_HOST": true, "DOCKER_CONFIG": true, "HISTFILE": true,
	"OLDPWD": true, "PWD": true, "CDPATH": true, "ENV": true, "BASH_ENV": true, "PROMPT_COMMAND": true, "ZDOTDIR": true,
	"PYTHONSTARTUP": true, "PYTHONPATH": true, "NODE_OPTIONS": true, "LD_PRELOAD": true, "LD_LIBRARY_PATH": true,
	"DYLD_INSERT_LIBRARIES": true, "DYLD_LIBRARY_PATH": true, "GIT_DIR": true, "GIT_WORK_TREE": true,
}

// secretWords mark a variable name as a secret wherever they appear in it.
var secretWords = []string{"TOKEN", "SECRET", "PASSWORD", "PASSWD", "PASSPHRASE", "APIKEY", "API_KEY", "ACCESS_KEY", "PRIVATE", "CREDENTIAL", "COOKIE", "SESSION", "WEBHOOK", "SIGNING"}

// secretParts mark a name as a secret when they are one of its _-separated parts.
var secretParts = map[string]bool{"KEY": true, "KEYS": true, "PASS": true, "PW": true, "PWD": true, "AUTH": true, "OAUTH": true, "DSN": true, "CERT": true, "PAT": true, "SALT": true}

// secretPrefixes are the starts of well-known token formats.
var secretPrefixes = []string{"sk-", "sk_live_", "sk_test_", "rk_live_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "xoxa-", "xoxb-", "xoxp-", "xoxs-", "AKIA", "ASIA", "AIza", "ya29.", "hf_", "npm_", "pypi-", "-----BEGIN", "eyJ"}

// IsSecretVar reports whether an environment variable looks like it holds a
// token, key, password or other secret, by its name or its value.
func IsSecretVar(name, value string) bool {
	upper := strings.ToUpper(name)
	if droppedVars[upper] || strings.HasPrefix(upper, "NOTERAL_") || strings.HasPrefix(upper, "WAILS_") {
		return true
	}
	for _, w := range secretWords {
		if strings.Contains(upper, w) {
			return true
		}
	}
	for _, part := range strings.FieldsFunc(upper, func(r rune) bool { return !(r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') }) {
		if secretParts[part] {
			return true
		}
	}
	v := strings.TrimSpace(value)
	for _, p := range secretPrefixes {
		if len(v) > len(p)+8 && strings.HasPrefix(v, p) {
			return true
		}
	}
	// user:password@host in a URL.
	if i := strings.Index(v, "://"); i >= 0 {
		rest := v[i+3:]
		if at := strings.IndexByte(rest, '@'); at > 0 && strings.Contains(rest[:at], ":") && !strings.ContainsAny(rest[:at], "/") {
			return true
		}
	}
	return false
}

// SystemEnv builds a system command's environment from base (os.Environ()):
// secrets and session plumbing dropped, and the home, temp, config and
// package-manager folders pointed inside dir. goos picks the platform's names.
func SystemEnv(base []string, dir, goos string, secrets []string) []string {
	home := filepath.Join(dir, HomeDirName)
	tmp := filepath.Join(dir, TmpDirName)
	join := func(parts ...string) string { return filepath.Join(append([]string{home}, parts...)...) }
	if goos == "windows" {
		// filepath.Join uses the host's separator; on Windows that is "\".
		join = func(parts ...string) string { return strings.Join(append([]string{home}, parts...), `\`) }
	}
	set := map[string]string{
		"HOME":            home,
		"TMPDIR":          tmp,
		"TMP":             tmp,
		"TEMP":            tmp,
		"XDG_CONFIG_HOME": join(".config"),
		"XDG_CACHE_HOME":  join(".cache"),
		"XDG_DATA_HOME":   join(".local", "share"),
		"XDG_STATE_HOME":  join(".local", "state"),
		"PYTHONUSERBASE":  join(".local"),
		"PIP_CACHE_DIR":   join(".cache", "pip"),
		// pip falls back to a user install (into PYTHONUSERBASE) when the
		// system's site-packages can't be written.
		"PIP_BREAK_SYSTEM_PACKAGES":     "1",
		"PIP_DISABLE_PIP_VERSION_CHECK": "1",
		"npm_config_cache":              join(".npm"),
		"npm_config_prefix":             join(".local"),
		"npm_config_userconfig":         join(".npmrc"),
		"npm_config_update_notifier":    "false",
		"YARN_CACHE_FOLDER":             join(".cache", "yarn"),
		"PNPM_HOME":                     join(".local", "share", "pnpm"),
		"GOPATH":                        join("go"),
		"GOCACHE":                       join(".cache", "go-build"),
		"CARGO_HOME":                    join(".cargo"),
		"RUSTUP_HOME":                   join(".rustup"),
		"GEM_HOME":                      join(".gem"),
		"DENO_DIR":                      join(".cache", "deno"),
		"HISTFILE":                      join(".history"),
		"PWD":                           dir,
		"TERM":                          "dumb",
		"NO_COLOR":                      "1",
		"PAGER":                         "cat",
		"GIT_PAGER":                     "cat",
		"GIT_TERMINAL_PROMPT":           "0",
		"DEBIAN_FRONTEND":               "noninteractive",
		"PYTHONUNBUFFERED":              "1",
		"NOTERAL_SANDBOX":               dir,
	}
	if goos == "windows" {
		set["USERPROFILE"] = home
		set["APPDATA"] = join("AppData", "Roaming")
		set["LOCALAPPDATA"] = join("AppData", "Local")
		delete(set, "TERM")
	}
	sep, pathKey := ":", "PATH"
	if goos == "windows" {
		sep = ";"
	}
	bins := []string{join(".local", "bin"), join("bin"), join("go", "bin"), join(".cargo", "bin")}
	var out []string
	pathValue := ""
	for _, kv := range base {
		name, value, ok := strings.Cut(kv, "=")
		if !ok || name == "" {
			continue
		}
		if strings.EqualFold(name, "PATH") {
			pathKey, pathValue = name, value
			continue
		}
		if _, overridden := lookupFold(set, name); overridden {
			continue
		}
		if IsSecretVar(name, value) || holdsSecret(value, secrets) {
			continue
		}
		if goos == "windows" && (strings.EqualFold(name, "HOMEDRIVE") || strings.EqualFold(name, "HOMEPATH")) {
			continue
		}
		out = append(out, kv)
	}
	if pathValue == "" && goos != "windows" {
		pathValue = "/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin"
	}
	out = append(out, pathKey+"="+strings.Join(append(bins, pathValue), sep))
	keys := make([]string, 0, len(set))
	for k := range set {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		out = append(out, k+"="+set[k])
	}
	return out
}

func lookupFold(m map[string]string, name string) (string, bool) {
	if v, ok := m[name]; ok {
		return v, true
	}
	for k, v := range m {
		if strings.EqualFold(k, name) {
			return v, true
		}
	}
	return "", false
}

func holdsSecret(value string, secrets []string) bool {
	for _, s := range secrets {
		if len(s) >= 8 && strings.Contains(value, s) {
			return true
		}
	}
	return false
}

// homeBinDirs are PATH entries inside home that stay reachable (read-only)
// when home is hidden, so programs installed there (~/.local/bin,
// ~/.cargo/bin, ~/go/bin…) still run. Folders that hold keys are never shown.
func homeBinDirs(pathValue, home string, hidden []string) []string {
	if home == "" || home == "/" {
		return nil
	}
	sensitive := map[string]bool{".ssh": true, ".gnupg": true, ".aws": true, ".kube": true, ".docker": true, ".password-store": true, ".config": true, ".mozilla": true, ".pki": true, "Library": true}
	seen := map[string]bool{}
	var out []string
	for _, p := range filepath.SplitList(pathValue) {
		p = filepath.Clean(p)
		if !filepath.IsAbs(p) || seen[p] || !within(p, home) || p == home || filepath.Base(p) != "bin" {
			continue
		}
		skip := false
		for _, h := range hidden {
			if h != home && within(p, h) {
				skip = true
			}
		}
		rel, _ := filepath.Rel(home, p)
		for _, part := range strings.Split(filepath.ToSlash(rel), "/") {
			if sensitive[part] {
				skip = true
			}
		}
		if skip {
			continue
		}
		if st, err := os.Stat(p); err != nil || !st.IsDir() {
			continue
		}
		seen[p] = true
		out = append(out, p)
	}
	return out
}

// within reports whether p is dir or inside it (both clean and absolute).
func within(p, dir string) bool {
	if dir == "" {
		return false
	}
	if p == dir {
		return true
	}
	rel, err := filepath.Rel(dir, p)
	return err == nil && rel != "." && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel)
}

// userHome is the user's real home folder, symlinks resolved.
func userHome() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ""
	}
	if real, err := filepath.EvalSymlinks(home); err == nil {
		home = real
	}
	return filepath.Clean(home)
}

func realPaths(paths []string) []string {
	var out []string
	for _, p := range paths {
		if p == "" {
			continue
		}
		if abs, err := filepath.Abs(p); err == nil {
			p = abs
		}
		if real, err := filepath.EvalSymlinks(p); err == nil {
			p = real
		}
		out = append(out, filepath.Clean(p))
	}
	return out
}

// ── output ──────────────────────────────────────────────────────────────────

// capture keeps the head and the tail of a run's output and passes every
// chunk on as it arrives.
type capture struct {
	mu     sync.Mutex
	head   []byte
	tail   []byte // ring buffer once full
	pos    int
	full   bool
	total  int64
	onData func([]byte)
}

func newCapture(onData func([]byte)) *capture {
	return &capture{onData: onData}
}

func (c *capture) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.total += int64(len(p))
	if c.onData != nil && len(p) > 0 {
		c.onData(append([]byte(nil), p...))
	}
	headCap := MaxOutputBytes * 3 / 4
	tailCap := MaxOutputBytes - headCap
	rest := p
	if n := headCap - len(c.head); n > 0 {
		if n > len(rest) {
			n = len(rest)
		}
		c.head = append(c.head, rest[:n]...)
		rest = rest[n:]
	}
	if len(rest) >= tailCap {
		c.tail = append(c.tail[:0], rest[len(rest)-tailCap:]...)
		c.pos, c.full = 0, true
		return len(p), nil
	}
	for len(rest) > 0 {
		if !c.full {
			n := tailCap - len(c.tail)
			if n > len(rest) {
				n = len(rest)
			}
			c.tail = append(c.tail, rest[:n]...)
			rest = rest[n:]
			if len(c.tail) == tailCap {
				c.full, c.pos = true, 0
			}
			continue
		}
		n := copy(c.tail[c.pos:], rest)
		rest = rest[n:]
		c.pos = (c.pos + n) % tailCap
	}
	return len(p), nil
}

func (c *capture) tailBytes() []byte {
	if !c.full {
		return c.tail
	}
	return append(append([]byte(nil), c.tail[c.pos:]...), c.tail[:c.pos]...)
}

// text is the output for the caller: all of it when it fits, else the head
// and the tail around a note.
func (c *capture) text() (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	head, tail := c.head, c.tailBytes()
	if c.total <= int64(len(head)+len(tail)) {
		return clip(string(head) + string(tail))
	}
	if isBinary(string(head)) {
		return fmt.Sprintf("[binary output, %s — redirect it into a file with > name]\n", human(c.total)), false
	}
	h := strings.ToValidUTF8(trimEndRune(head), "�")
	t := strings.ToValidUTF8(trimStartRune(tail), "�")
	omitted := c.total - int64(len(h)) - int64(len(t))
	return fmt.Sprintf("%s\n… %s of output omitted (pipe through head, tail or grep, or write it to a file) …\n%s", h, human(omitted), t), true
}

func trimEndRune(b []byte) string {
	for len(b) > 0 && !utf8.Valid(b[max(0, len(b)-4):]) {
		b = b[:len(b)-1]
	}
	return string(b)
}

func trimStartRune(b []byte) string {
	for len(b) > 0 && !utf8.RuneStart(b[0]) {
		b = b[1:]
	}
	return string(b)
}

// ── changed files ───────────────────────────────────────────────────────────

type fileStamp struct {
	size int64
	mod  int64
	dir  bool
}

// snapshot records every path in dir except the shell's home and temp folders.
func snapshot(dir string) map[string]fileStamp {
	out := map[string]fileStamp{}
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == dir {
			return nil
		}
		rel, rerr := filepath.Rel(dir, p)
		if rerr != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() && (rel == HomeDirName || rel == TmpDirName) {
			return filepath.SkipDir
		}
		if len(out) >= maxSnapshotEntries {
			return filepath.SkipAll
		}
		info, ierr := d.Info()
		if ierr != nil {
			return nil
		}
		st := fileStamp{dir: d.IsDir()}
		if !st.dir {
			st.size, st.mod = info.Size(), info.ModTime().UnixNano()
		}
		out[rel] = st
		return nil
	})
	return out
}

// changedPaths lists files added, changed or removed between two snapshots;
// past MaxChangedPaths it lists their top-level entries instead.
func changedPaths(before, after map[string]fileStamp) []string {
	var changed []string
	for p, st := range after {
		if old, ok := before[p]; !ok || (!st.dir && old != st) {
			if st.dir && ok {
				continue
			}
			changed = append(changed, p)
		}
	}
	for p := range before {
		if _, ok := after[p]; !ok {
			changed = append(changed, p)
		}
	}
	if len(changed) > MaxChangedPaths {
		top := map[string]bool{}
		for _, p := range changed {
			first, _, nested := strings.Cut(p, "/")
			if nested {
				first += "/"
			}
			top[first] = true
		}
		changed = changed[:0]
		for p := range top {
			changed = append(changed, p)
		}
	}
	sort.Strings(changed)
	if changed == nil {
		changed = []string{}
	}
	return changed
}

// ── shared helpers for the platform files ───────────────────────────────────

// shellArgs is how the shell runs one command line.
func shellArgs(shell, line string) []string {
	switch strings.ToLower(strings.TrimSuffix(path.Base(filepath.ToSlash(shell)), ".exe")) {
	case "pwsh", "powershell":
		return []string{shell, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", line}
	case "cmd":
		return []string{shell, "/D", "/S", "/C", line}
	}
	return []string{shell, "-c", line}
}

// probe runs a program briefly and reports whether it succeeded.
func probe(name string, args ...string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	return cmd.Run() == nil
}

// systemCommand builds the process for one system run: the shell, wrapped in
// the platform's confinement when there is one.
func systemCommand(ctx context.Context, info SystemShell, dir, line string, opt SystemOptions) (*exec.Cmd, error) {
	argv, err := confine(info, dir, opt, shellArgs(info.Shell, line))
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, argv[0], argv[1:]...)
	cmd.Dir = dir
	cmd.Env = SystemEnv(os.Environ(), dir, runtime.GOOS, opt.Secrets)
	return cmd, nil
}

// confinePlan is what a confined run may see and write.
type confinePlan struct {
	// Dir is the chat's folder: the only place writes land.
	Dir string
	// Home is the user's real home folder, hidden.
	Home string
	// Hide are more folders hidden (the app's data folder, the user's
	// runtime folder with its agent sockets).
	Hide []string
	// Keep are read-only folders shown again inside hidden ones.
	Keep []string
	// Sockets are daemon sockets covered with /dev/null, because a read-only
	// mount does not stop connecting to a socket (the Docker socket alone is
	// root on the machine for anyone in the docker group).
	Sockets []string
	// TmpMounts (/tmp, /var/tmp) get an empty private folder for the run.
	TmpMounts []string
}

// hidden is Home and Hide, parents before children, without duplicates,
// nested entries, the root, or folders inside Dir.
func (p confinePlan) hidden() []string {
	var list []string
	for _, h := range append([]string{p.Home}, p.Hide...) {
		h = filepath.Clean(h)
		if h == "" || h == "." || h == "/" || filepath.Dir(h) == h || within(h, p.Dir) && h != p.Dir {
			continue
		}
		if h == p.Dir {
			continue
		}
		list = append(list, h)
	}
	sort.Slice(list, func(i, j int) bool { return len(list[i]) < len(list[j]) })
	var out []string
	for _, h := range list {
		nested := false
		for _, o := range out {
			if within(h, o) {
				nested = true
			}
		}
		if !nested {
			out = append(out, h)
		}
	}
	return out
}

// bwrapArgs are bubblewrap's options for a plan, ending in "--" (the shell
// and its arguments follow).
func bwrapArgs(p confinePlan) []string {
	a := []string{"--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"}
	for _, t := range p.TmpMounts {
		a = append(a, "--tmpfs", t)
	}
	for _, h := range p.hidden() {
		a = append(a, "--tmpfs", h)
	}
	for _, k := range p.Keep {
		a = append(a, "--ro-bind-try", k, k)
	}
	for _, s := range p.Sockets {
		a = append(a, "--ro-bind-try", "/dev/null", s)
	}
	a = append(a,
		"--bind", p.Dir, p.Dir,
		"--chdir", p.Dir,
		"--unshare-pid", "--unshare-ipc", "--unshare-cgroup-try",
		"--die-with-parent", "--new-session",
		"--",
	)
	return a
}

// seatbeltProfile is a sandbox-exec profile for a plan and its -D parameters:
// everything allowed but writes outside Dir, /dev and the temp folders, and
// reads of the hidden folders (Dir and Keep excepted).
func seatbeltProfile(p confinePlan) (string, []string) {
	var params []string
	param := func(name, value string) string {
		params = append(params, "-D", name+"="+value)
		return fmt.Sprintf("(param %q)", name)
	}
	var b strings.Builder
	b.WriteString("(version 1)\n(allow default)\n(deny file-write*)\n")
	b.WriteString("(allow file-write* (subpath " + param("DIR", p.Dir) + ") (subpath \"/dev\") (subpath \"/private/var/folders\"))\n")
	if hidden := p.hidden(); len(hidden) > 0 {
		b.WriteString("(deny file-read*")
		for i, h := range hidden {
			b.WriteString(" (subpath " + param(fmt.Sprintf("HIDE%d", i), h) + ")")
		}
		b.WriteString(")\n")
		b.WriteString("(allow file-read* (subpath " + fmt.Sprintf("(param %q)", "DIR") + ")")
		for i, k := range p.Keep {
			b.WriteString(" (subpath " + param(fmt.Sprintf("KEEP%d", i), k) + ")")
		}
		b.WriteString(")\n")
		// The folders above Dir: their names only, so the shell can find its
		// working directory.
		var parents []string
		for d := filepath.Dir(p.Dir); d != filepath.Dir(d); d = filepath.Dir(d) {
			parents = append(parents, d)
		}
		if len(parents) > 0 {
			b.WriteString("(allow file-read-metadata")
			for i, d := range parents {
				b.WriteString(" (literal " + param(fmt.Sprintf("UP%d", i), d) + ")")
			}
			b.WriteString(")\n")
		}
	}
	return b.String(), params
}

// planFor is the plan for a run in dir: the real home and the given folders
// hidden, PATH folders inside home kept.
func planFor(dir string, opt SystemOptions, runtimeDir string) confinePlan {
	home := userHome()
	hide := realPaths(opt.Hide)
	if runtimeDir != "" {
		if st, err := os.Stat(runtimeDir); err == nil && st.IsDir() {
			hide = append(hide, runtimeDir)
		}
	}
	// Mounted drives hold the user's files too.
	for _, m := range []string{"/media", "/mnt", "/run/media", "/Volumes"} {
		if st, err := os.Stat(m); err == nil && st.IsDir() && runtime.GOOS == "linux" {
			hide = append(hide, m)
		}
	}
	p := confinePlan{Dir: dir, Home: home, Hide: hide}
	p.Keep = homeBinDirs(os.Getenv("PATH"), home, p.hidden())
	for _, t := range []string{"/tmp", "/var/tmp"} {
		if st, err := os.Stat(t); err == nil && st.IsDir() {
			p.TmpMounts = append(p.TmpMounts, t)
		}
	}
	for _, s := range daemonSockets {
		if st, err := os.Stat(s); err == nil && st.Mode()&os.ModeSocket != 0 {
			p.Sockets = append(p.Sockets, s)
		}
	}
	return p
}

// daemonSockets are system services that act for whoever connects: container
// engines, the snap and package daemons, the system message bus.
var daemonSockets = []string{
	"/run/docker.sock", "/var/run/docker.sock",
	"/run/containerd/containerd.sock",
	"/run/podman/podman.sock",
	"/run/snapd.socket", "/run/snapd-snap.socket",
	"/run/dbus/system_bus_socket", "/var/run/dbus/system_bus_socket",
	"/run/libvirt/libvirt-sock",
	"/run/lxd.socket", "/var/snap/lxd/common/lxd/unix.socket",
}
