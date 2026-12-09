package sandbox

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// Output limits for one run.
var (
	// MaxOutputBytes is how much of a run's output the caller gets back.
	MaxOutputBytes = 48 << 10
	// MaxPipeBytes caps what one command may pass to the next.
	MaxPipeBytes = 64 << 20
	// MaxCommandsPerRun caps how many commands one line may run.
	MaxCommandsPerRun = 200
)

// Result is what one run of a command line produced.
type Result struct {
	Command   string   `json:"command"`
	Output    string   `json:"output"`
	ExitCode  int      `json:"exitCode"`
	Truncated bool     `json:"truncated"`
	Changed   []string `json:"changed"`
	Cwd       string   `json:"cwd"`
	Millis    int64    `json:"millis"`
	// Shell is "builtin" (the commands in this package) or "system" (the
	// user's real shell, see ExecSystem).
	Shell string `json:"shell"`
	// Confined and Confinement say whether a system run was held to the
	// folder, and how, in a sentence.
	Confined    bool   `json:"confined"`
	Confinement string `json:"confinement,omitempty"`
}

type word struct {
	text  string
	glob  bool // unquoted and holds a glob character
	isOp  bool
	quote bool
}

// lex splits a command line into words and operators. It understands single
// and double quotes, backslash escapes, comments, and the operators
// | || && ; > >> < and newlines (as ;).
func lex(line string) ([]word, error) {
	var out []word
	var cur strings.Builder
	inWord, quoted, globby := false, false, false
	flush := func() {
		if inWord {
			out = append(out, word{text: cur.String(), glob: globby && !quoted, quote: quoted})
		}
		cur.Reset()
		inWord, quoted, globby = false, false, false
	}
	rs := []rune(line)
	for i := 0; i < len(rs); i++ {
		c := rs[i]
		switch {
		case c == '\'':
			inWord, quoted = true, true
			j := i + 1
			for j < len(rs) && rs[j] != '\'' {
				j++
			}
			if j >= len(rs) {
				return nil, errors.New("unterminated ' quote")
			}
			cur.WriteString(string(rs[i+1 : j]))
			i = j
		case c == '"':
			inWord, quoted = true, true
			j := i + 1
			for ; j < len(rs) && rs[j] != '"'; j++ {
				if rs[j] == '\\' && j+1 < len(rs) && strings.ContainsRune("\"\\$`\n", rs[j+1]) {
					j++
				}
				cur.WriteRune(rs[j])
			}
			if j >= len(rs) {
				return nil, errors.New("unterminated \" quote")
			}
			i = j
		case c == '\\':
			inWord = true
			if i+1 < len(rs) {
				i++
				if rs[i] != '\n' {
					cur.WriteRune(rs[i])
				}
			}
		case c == '#' && !inWord:
			for i < len(rs) && rs[i] != '\n' {
				i++
			}
			i--
		case c == ' ' || c == '\t' || c == '\r':
			flush()
		case c == '\n' || c == ';':
			flush()
			out = append(out, word{text: ";", isOp: true})
		case c == '|' || c == '&' || c == '>' || c == '<':
			flush()
			op := string(c)
			if i+1 < len(rs) && rs[i+1] == c && c != '<' {
				op += string(c)
				i++
			}
			if op == "&" {
				return nil, errors.New("background jobs (&) are not supported; use && to run commands in order")
			}
			out = append(out, word{text: op, isOp: true})
		default:
			if c == '*' || c == '?' || c == '[' {
				globby = true
			}
			inWord = true
			cur.WriteRune(c)
		}
	}
	flush()
	return out, nil
}

type command struct {
	args      []word
	in        string
	out       string
	appendOut bool
}

type pipeline struct {
	cmds []command
	// next is the operator after this pipeline: "", ";", "&&" or "||".
	next string
}

func parse(line string) ([]pipeline, error) {
	words, err := lex(line)
	if err != nil {
		return nil, err
	}
	var list []pipeline
	var pl pipeline
	var cmd command
	endCmd := func() error {
		if len(cmd.args) == 0 {
			if cmd.in != "" || cmd.out != "" {
				return errors.New("redirection without a command")
			}
			return nil
		}
		pl.cmds = append(pl.cmds, cmd)
		cmd = command{}
		return nil
	}
	for i := 0; i < len(words); i++ {
		w := words[i]
		if !w.isOp {
			cmd.args = append(cmd.args, w)
			continue
		}
		switch w.text {
		case ">", ">>", "<":
			if i+1 >= len(words) || words[i+1].isOp {
				return nil, fmt.Errorf("%s needs a file name after it", w.text)
			}
			i++
			if w.text == "<" {
				cmd.in = words[i].text
			} else {
				cmd.out, cmd.appendOut = words[i].text, w.text == ">>"
			}
		case "|":
			if len(cmd.args) == 0 {
				return nil, errors.New("| needs a command on both sides")
			}
			if err := endCmd(); err != nil {
				return nil, err
			}
		case ";", "&&", "||":
			if err := endCmd(); err != nil {
				return nil, err
			}
			if len(pl.cmds) == 0 {
				if w.text == ";" {
					continue
				}
				return nil, fmt.Errorf("%s needs a command before it", w.text)
			}
			pl.next = w.text
			list = append(list, pl)
			pl = pipeline{}
		}
	}
	if err := endCmd(); err != nil {
		return nil, err
	}
	if len(pl.cmds) > 0 {
		list = append(list, pl)
	} else if len(list) > 0 && (list[len(list)-1].next == "&&" || list[len(list)-1].next == "||") {
		return nil, fmt.Errorf("%s needs a command after it", list[len(list)-1].next)
	}
	return list, nil
}

// exitError ends a command with a status; an empty msg prints nothing.
type exitError struct {
	code int
	msg  string
}

func (e *exitError) Error() string { return e.msg }

type session struct {
	ctx     context.Context
	root    *os.Root
	q       *quota
	cwd     string
	changed map[string]bool
	out     bytes.Buffer
	count   int
}

// call is one command invocation.
type call struct {
	name     string
	args     []string
	stdin    []byte
	hasStdin bool
}

// Exec runs a command line inside the box. stdin, when not empty, is the
// input of the line's first command (unless it reads from < file).
func (b *Box) Exec(ctx context.Context, line string, stdin string) Result {
	start := time.Now()
	res := Result{Command: line, Changed: []string{}, Shell: "builtin", Confined: true}
	finish := func(out string, code int) Result {
		res.Output, res.Truncated = clip(out)
		res.ExitCode = code
		res.Millis = time.Since(start).Milliseconds()
		return res
	}
	list, err := parse(line)
	if err != nil {
		return finish("noteral-sh: "+err.Error()+"\n", 2)
	}
	if len(list) == 0 {
		return finish("", 0)
	}
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	root, err := b.open()
	if err != nil {
		return finish(err.Error()+"\n", 1)
	}
	defer root.Close()
	q, err := newQuota(root)
	if err != nil {
		return finish(err.Error()+"\n", 1)
	}
	s := &session{ctx: ctx, root: root, q: q, changed: map[string]bool{}}
	status := 0
	input, hasInput := []byte(stdin), stdin != ""
	for i, pl := range list {
		if i > 0 {
			prev := list[i-1].next
			if (prev == "&&" && status != 0) || (prev == "||" && status == 0) {
				continue
			}
		}
		status = s.runPipeline(pl, input, hasInput)
		input, hasInput = nil, false
		if ctx.Err() != nil {
			s.out.WriteString("noteral-sh: stopped\n")
			status = 130
			break
		}
	}
	for p := range s.changed {
		res.Changed = append(res.Changed, p)
	}
	sort.Strings(res.Changed)
	res.Cwd = s.cwd
	return finish(s.out.String(), status)
}

func (s *session) runPipeline(pl pipeline, input []byte, hasInput bool) int {
	data, has := input, hasInput
	for i, c := range pl.cmds {
		if s.count++; s.count > MaxCommandsPerRun {
			s.fail("noteral-sh", fmt.Errorf("more than %d commands in one run", MaxCommandsPerRun))
			return 2
		}
		if err := s.ctx.Err(); err != nil {
			return 130
		}
		args := s.expand(c.args)
		name := args[0]
		if c.in != "" {
			rel, err := Clean(s.cwd, c.in)
			if err == nil {
				data, err = s.root.ReadFile(osName(rel))
				err = friendlyIf(c.in, err)
			}
			if err != nil {
				s.fail(name, err)
				return 1
			}
			has = true
		}
		if i > 0 {
			has = true
		}
		out, err := s.run(&call{name: name, args: args[1:], stdin: data, hasStdin: has})
		if len(out) > MaxPipeBytes {
			s.fail(name, fmt.Errorf("output is over %s; write less at once", human(int64(MaxPipeBytes))))
			return 1
		}
		code := 0
		if err != nil {
			code = 1
			var ee *exitError
			if errors.As(err, &ee) {
				code = ee.code
				if ee.msg != "" {
					s.fail(name, errors.New(ee.msg))
				}
			} else {
				s.fail(name, err)
			}
		}
		if c.out != "" {
			if werr := s.redirect(c.out, out, c.appendOut); werr != nil {
				s.fail(name, werr)
				return 1
			}
			out = nil
		}
		if i == len(pl.cmds)-1 {
			s.out.Write(out)
			return code
		}
		if code != 0 && err != nil {
			var ee *exitError
			if !errors.As(err, &ee) {
				return code
			}
		}
		data = out
	}
	return 0
}

func friendlyIf(p string, err error) error {
	if err == nil {
		return nil
	}
	return friendly(p, err)
}

func (s *session) fail(name string, err error) {
	if s.out.Len() > 0 && !bytes.HasSuffix(s.out.Bytes(), []byte("\n")) {
		s.out.WriteByte('\n')
	}
	fmt.Fprintf(&s.out, "%s: %s\n", name, err.Error())
}

func (s *session) redirect(target string, data []byte, appendTo bool) error {
	rel, err := Clean(s.cwd, target)
	if err != nil {
		return err
	}
	if rel == "" {
		return errors.New("can't write to the sandbox folder itself")
	}
	if appendTo {
		if old, err := s.root.ReadFile(osName(rel)); err == nil {
			data = append(old, data...)
		}
	}
	if err := s.q.write(s.root, rel, data); err != nil {
		return err
	}
	s.changed[rel] = true
	return nil
}

// expand applies glob patterns in unquoted words, relative to cwd. Patterns
// that match nothing stay as written.
func (s *session) expand(words []word) []string {
	out := make([]string, 0, len(words))
	for _, w := range words {
		if !w.glob {
			out = append(out, w.text)
			continue
		}
		pattern := w.text
		if strings.HasPrefix(pattern, "/") {
			out = append(out, w.text)
			continue
		}
		full := path.Join(s.cwd, pattern)
		matches, err := fs.Glob(s.root.FS(), full)
		if err != nil || len(matches) == 0 {
			out = append(out, w.text)
			continue
		}
		for _, m := range matches {
			if !strings.HasPrefix(path.Base(pattern), ".") && strings.HasPrefix(path.Base(m), ".") {
				continue
			}
			out = append(out, s.display(m))
		}
	}
	return out
}

// display shows a box path relative to the current folder.
func (s *session) display(rel string) string {
	if s.cwd == "" {
		return rel
	}
	if rel == s.cwd {
		return "."
	}
	if strings.HasPrefix(rel, s.cwd+"/") {
		return strings.TrimPrefix(rel, s.cwd+"/")
	}
	return "~/" + rel
}

func (s *session) path(p string) (string, error) { return Clean(s.cwd, p) }

func (s *session) read(p string) ([]byte, error) {
	rel, err := s.path(p)
	if err != nil {
		return nil, err
	}
	info, err := s.root.Stat(osName(rel))
	if err != nil {
		return nil, friendly(p, err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("%s is a folder", p)
	}
	b, err := s.root.ReadFile(osName(rel))
	return b, friendlyIf(p, err)
}

func (s *session) write(p string, data []byte) error {
	rel, err := s.path(p)
	if err != nil {
		return err
	}
	if rel == "" {
		return errors.New("a file name is required")
	}
	if err := s.q.write(s.root, rel, data); err != nil {
		return err
	}
	s.changed[rel] = true
	return nil
}

// inputs returns the contents of each named file, or stdin when none is named
// ("-" also means stdin).
func (s *session) inputs(c *call, files []string) ([][]byte, []string, error) {
	if len(files) == 0 {
		if !c.hasStdin {
			return nil, nil, fmt.Errorf("no file given (usage: %s FILE, or pipe text into it)", c.name)
		}
		return [][]byte{c.stdin}, []string{"-"}, nil
	}
	var out [][]byte
	for _, f := range files {
		if f == "-" {
			out = append(out, c.stdin)
			continue
		}
		b, err := s.read(f)
		if err != nil {
			return nil, nil, err
		}
		out = append(out, b)
	}
	return out, files, nil
}

// isBinary reports whether out is mostly bytes that aren't text.
func isBinary(out string) bool {
	if !strings.ContainsRune(out, 0) && utf8.ValidString(out) {
		return false
	}
	bad := 0
	for _, r := range out {
		if r == utf8.RuneError || (r < 32 && r != '\n' && r != '\t' && r != '\r') {
			bad++
		}
	}
	return bad*20 > len(out)
}

// clip keeps the start and end of long output and marks binary output.
func clip(out string) (string, bool) {
	if strings.ContainsRune(out, 0) || !utf8.ValidString(out) {
		if isBinary(out) {
			return fmt.Sprintf("[binary output, %s — redirect it into a file with > name, or view it with xxd]\n", human(int64(len(out)))), false
		}
		out = strings.ToValidUTF8(out, "\uFFFD")
	}
	if len(out) <= MaxOutputBytes {
		return out, false
	}
	head := MaxOutputBytes * 3 / 4
	tail := MaxOutputBytes - head
	headPart := out[:head]
	for !utf8.ValidString(headPart) && len(headPart) > 0 {
		headPart = headPart[:len(headPart)-1]
	}
	tailPart := out[len(out)-tail:]
	for !utf8.ValidString(tailPart) && len(tailPart) > 0 {
		tailPart = tailPart[1:]
	}
	omitted := len(out) - len(headPart) - len(tailPart)
	return fmt.Sprintf("%s\n… %s of output omitted (pipe through head, tail or grep, or write it to a file) …\n%s", headPart, human(int64(omitted)), tailPart), true
}

// flagSet is a parsed command line: one-letter switches, valued options and
// the remaining operands.
type flagSet struct {
	on   map[string]bool
	vals map[string]string
	args []string
}

func (f flagSet) has(k string) bool { return f.on[k] }

func (f flagSet) val(k, def string) string {
	if v, ok := f.vals[k]; ok {
		return v
	}
	return def
}

// parseFlags reads POSIX-style options: bools are single-letter switches,
// valued are single letters that take a value; long names map onto either via
// long (e.g. "recursive":"r"). "--" ends options.
func parseFlags(name string, args []string, bools, valued string, long map[string]string) (flagSet, error) {
	f := flagSet{on: map[string]bool{}, vals: map[string]string{}}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			f.args = append(f.args, args[i+1:]...)
			break
		}
		if strings.HasPrefix(a, "--") && len(a) > 2 {
			key, val, hasVal := strings.Cut(a[2:], "=")
			short, ok := long[key]
			if !ok {
				return f, fmt.Errorf("unknown option --%s (try: help %s)", key, name)
			}
			if strings.Contains(valued, short) {
				if !hasVal {
					if i+1 >= len(args) {
						return f, fmt.Errorf("--%s needs a value", key)
					}
					i++
					val = args[i]
				}
				f.vals[short] = val
			} else {
				f.on[short] = true
			}
			continue
		}
		if !strings.HasPrefix(a, "-") || a == "-" {
			f.args = append(f.args, a)
			continue
		}
		letters := a[1:]
		for j := 0; j < len(letters); j++ {
			k := string(letters[j])
			switch {
			case strings.Contains(valued, k):
				v := letters[j+1:]
				if v == "" {
					if i+1 >= len(args) {
						return f, fmt.Errorf("-%s needs a value", k)
					}
					i++
					v = args[i]
				}
				f.vals[k] = v
				j = len(letters)
			case strings.Contains(bools, k):
				f.on[k] = true
			default:
				return f, fmt.Errorf("unknown option -%s (try: help %s)", k, name)
			}
		}
	}
	return f, nil
}
