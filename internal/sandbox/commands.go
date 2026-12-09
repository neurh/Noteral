package sandbox

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type cmdFunc func(s *session, c *call) ([]byte, error)

type cmdInfo struct {
	run   cmdFunc
	usage string
	about string
}

var commands map[string]cmdInfo

func init() {
	commands = map[string]cmdInfo{
		"help":      {cmdHelp, "help [COMMAND]", "list the commands, or show one command's usage"},
		"pwd":       {cmdPwd, "pwd", "print the current folder"},
		"cd":        {cmdCd, "cd [DIR]", "change folder for the rest of this run"},
		"ls":        {cmdLs, "ls [-l] [-a] [-R] [PATH...]", "list a folder (-l sizes and dates, -R recursive)"},
		"tree":      {cmdTree, "tree [-L DEPTH] [-a] [PATH]", "draw a folder as a tree"},
		"cat":       {cmdCat, "cat [-n] [FILE...]", "print files (-n numbers lines)"},
		"read":      {cmdRead, "read FILE [START [END]]", "print lines START..END with line numbers (default the first 400)"},
		"echo":      {cmdEcho, "echo [-n] [TEXT...]", "print text"},
		"write":     {cmdWrite, "write FILE [TEXT...]", "replace FILE with TEXT, or with the input (stdin) when no TEXT is given"},
		"append":    {cmdAppend, "append FILE [TEXT...]", "add TEXT (or the input) to the end of FILE"},
		"tee":       {cmdTee, "tee [-a] FILE", "write the input to FILE and pass it on"},
		"touch":     {cmdTouch, "touch FILE...", "create empty files"},
		"mkdir":     {cmdMkdir, "mkdir [-p] DIR...", "create folders"},
		"mv":        {cmdMv, "mv SRC... DEST", "move or rename"},
		"cp":        {cmdCp, "cp [-r] SRC... DEST", "copy files (-r for folders)"},
		"rm":        {cmdRm, "rm [-r] [-f] PATH...", "delete files (-r for folders)"},
		"rmdir":     {cmdRmdir, "rmdir DIR...", "delete empty folders"},
		"find":      {cmdFind, "find [PATH...] [-name GLOB] [-iname GLOB] [-type f|d] [-maxdepth N]", "search for files by name"},
		"grep":      {cmdGrep, "grep [-i] [-n] [-v] [-c] [-l] [-r] [-F] [-w] [-o] [-h] [-e PATTERN] PATTERN [PATH...]", "search text (Go regular expressions; -F for plain text)"},
		"wc":        {cmdWc, "wc [-l] [-w] [-c] [FILE...]", "count lines, words and bytes"},
		"head":      {cmdHead, "head [-n N] [-c N] [FILE...]", "print the first lines (default 10)"},
		"tail":      {cmdTail, "tail [-n N] [-c N] [FILE...]", "print the last lines (default 10)"},
		"sort":      {cmdSort, "sort [-r] [-n] [-u] [-f] [-t SEP] [-k FIELD] [FILE...]", "sort lines"},
		"uniq":      {cmdUniq, "uniq [-c] [-d] [-u] [FILE]", "collapse repeated adjacent lines (-c counts)"},
		"cut":       {cmdCut, "cut (-f LIST [-d DELIM] | -c LIST) [FILE...]", "pick fields or characters, e.g. -d , -f 1,3-4"},
		"tr":        {cmdTr, "tr [-d] SET1 [SET2]", "translate or delete characters (ranges like a-z)"},
		"replace":   {cmdReplace, "replace [-r] [-i] FROM TO FILE...", "replace every FROM with TO inside files (-r regular expression, $1 in TO)"},
		"diff":      {cmdDiff, "diff FILE1 FILE2", "show line differences (unified format)"},
		"stat":      {cmdStat, "stat PATH...", "show size, type and dates"},
		"du":        {cmdDu, "du [-s] [PATH...]", "show disk use"},
		"file":      {cmdFile, "file PATH...", "guess file types"},
		"sha256sum": {cmdHash(sha256.New), "sha256sum FILE...", "SHA-256 checksums"},
		"sha1sum":   {cmdHash(sha1.New), "sha1sum FILE...", "SHA-1 checksums"},
		"md5sum":    {cmdHash(md5.New), "md5sum FILE...", "MD5 checksums"},
		"base64":    {cmdBase64, "base64 [-d] [FILE]", "encode to (or -d decode from) base64"},
		"xxd":       {cmdXxd, "xxd [-s OFFSET] [-n LENGTH] [FILE]", "hex dump (default the first 512 bytes)"},
		"zip":       {cmdZip, "zip [-r] ARCHIVE.zip PATH...", "pack files and folders into a zip"},
		"unzip":     {cmdUnzip, "unzip [-l] [-o] ARCHIVE [-d DIR]", "unpack a zip (-l lists, -o overwrites)"},
		"tar":       {cmdTar, "tar -c|-x|-t [-z] -f ARCHIVE [-C DIR] [PATH...]", "pack, unpack or list a tar (-z gzip)"},
		"gzip":      {cmdGzip, "gzip [-d] [-k] FILE...", "compress (-d decompress, -k keep the original)"},
		"gunzip":    {cmdGunzip, "gunzip [-k] FILE...", "decompress .gz files"},
		"csv2json":  {cmdCSV2JSON, "csv2json [-d DELIM] [--tsv] [FILE]", "turn a CSV (first row = headers) into a JSON array"},
		"json2csv":  {cmdJSON2CSV, "json2csv [-d DELIM] [FILE]", "turn a JSON array of objects into CSV"},
		"json":      {cmdJSON, "json [-c] [FILE] [.path.to[0]]", "pretty-print or validate JSON, optionally pick a value"},
		"seq":       {cmdSeq, "seq [FIRST] LAST", "print a sequence of numbers"},
		"true":      {func(*session, *call) ([]byte, error) { return nil, nil }, "true", "succeed"},
		"false":     {func(*session, *call) ([]byte, error) { return nil, &exitError{code: 1} }, "false", "fail"},
	}
	commands["hexdump"] = commands["xxd"]
	commands["jq"] = cmdInfo{cmdJSON, "jq [-c] [.path] [FILE]", "same as json: pretty-print JSON, optionally pick a value"}
}

// CommandNames lists the supported commands.
func CommandNames() []string {
	names := make([]string, 0, len(commands))
	for n := range commands {
		names = append(names, n)
	}
	sort.Strings(names)
	return names
}

func (s *session) run(c *call) ([]byte, error) {
	info, ok := commands[c.name]
	if !ok {
		return nil, &exitError{code: 127, msg: fmt.Sprintf("command not found. This sandbox has no OS shell, only built-in commands: %s", strings.Join(CommandNames(), ", "))}
	}
	return info.run(s, c)
}

func cmdHelp(s *session, c *call) ([]byte, error) {
	var b strings.Builder
	if len(c.args) > 0 {
		info, ok := commands[c.args[0]]
		if !ok {
			return nil, fmt.Errorf("no command %q", c.args[0])
		}
		fmt.Fprintf(&b, "%s\n  %s\n", info.usage, info.about)
		return []byte(b.String()), nil
	}
	b.WriteString("Built-in commands (paths are relative to the chat's sandbox folder; | pipes, && and ; chain, > >> < redirect, * ? [] glob):\n")
	for _, n := range CommandNames() {
		fmt.Fprintf(&b, "  %-50s %s\n", commands[n].usage, commands[n].about)
	}
	return []byte(b.String()), nil
}

func cmdPwd(s *session, c *call) ([]byte, error) { return []byte("~/" + s.cwd + "\n"), nil }

func cmdCd(s *session, c *call) ([]byte, error) {
	if len(c.args) == 0 {
		s.cwd = ""
		return nil, nil
	}
	rel, err := s.path(c.args[0])
	if err != nil {
		return nil, err
	}
	info, err := s.root.Stat(osName(rel))
	if err != nil {
		return nil, friendly(c.args[0], err)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("%s is not a folder", c.args[0])
	}
	s.cwd = rel
	return nil, nil
}

func lsLine(info fs.FileInfo, name string) string {
	kind, size := "-", human(info.Size())
	if info.IsDir() {
		kind, size, name = "d", "-", name+"/"
	}
	return fmt.Sprintf("%s %9s  %s  %s\n", kind, size, modTime(info), name)
}

func cmdLs(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("ls", c.args, "laR1hA", "", map[string]string{"all": "a", "recursive": "R"})
	if err != nil {
		return nil, err
	}
	targets := f.args
	if len(targets) == 0 {
		targets = []string{"."}
	}
	var b strings.Builder
	var list func(rel, label string, header bool) error
	list = func(rel, label string, header bool) error {
		entries, err := fs.ReadDir(s.root.FS(), osSlash(rel))
		if err != nil {
			return friendly(label, err)
		}
		if header {
			fmt.Fprintf(&b, "%s:\n", label)
		}
		var subdirs []string
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".") && !f.has("a") && !f.has("A") {
				continue
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			if f.has("l") {
				b.WriteString(lsLine(info, name))
			} else if e.IsDir() {
				b.WriteString(name + "/\n")
			} else {
				b.WriteString(name + "\n")
			}
			if e.IsDir() && f.has("R") {
				subdirs = append(subdirs, path.Join(rel, name))
			}
		}
		for _, d := range subdirs {
			b.WriteString("\n")
			if err := list(d, s.display(d), true); err != nil {
				return err
			}
		}
		return nil
	}
	for i, t := range targets {
		rel, err := s.path(t)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(rel))
		if err != nil {
			return nil, friendly(t, err)
		}
		if !info.IsDir() {
			if f.has("l") {
				b.WriteString(lsLine(info, t))
			} else {
				b.WriteString(t + "\n")
			}
			continue
		}
		if i > 0 {
			b.WriteString("\n")
		}
		if err := list(rel, t, len(targets) > 1 || f.has("R")); err != nil {
			return nil, err
		}
	}
	if b.Len() == 0 && len(f.args) == 0 && s.cwd == "" {
		return []byte("(the sandbox is empty)\n"), nil
	}
	return []byte(b.String()), nil
}

func cmdTree(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("tree", c.args, "a", "L", nil)
	if err != nil {
		return nil, err
	}
	depth := 64
	if v := f.val("L", ""); v != "" {
		if depth, err = strconv.Atoi(v); err != nil || depth < 1 {
			return nil, fmt.Errorf("-L needs a positive number")
		}
	}
	start := "."
	if len(f.args) > 0 {
		start = f.args[0]
	}
	rel, err := s.path(start)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	b.WriteString(start + "\n")
	files, dirs := 0, 0
	var draw func(rel, prefix string, level int) error
	draw = func(rel, prefix string, level int) error {
		entries, err := fs.ReadDir(s.root.FS(), osSlash(rel))
		if err != nil {
			return friendly(start, err)
		}
		var shown []fs.DirEntry
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), ".") && !f.has("a") {
				continue
			}
			shown = append(shown, e)
		}
		for i, e := range shown {
			last := i == len(shown)-1
			branch, next := "├── ", "│   "
			if last {
				branch, next = "└── ", "    "
			}
			name := e.Name()
			if e.IsDir() {
				dirs++
				b.WriteString(prefix + branch + name + "/\n")
				if level < depth {
					if err := draw(path.Join(rel, name), prefix+next, level+1); err != nil {
						return err
					}
				}
				continue
			}
			files++
			size := ""
			if info, err := e.Info(); err == nil {
				size = "  (" + human(info.Size()) + ")"
			}
			b.WriteString(prefix + branch + name + size + "\n")
			if b.Len() > MaxOutputBytes*2 {
				return errors.New("tree is too large; use -L or a sub-folder")
			}
		}
		return nil
	}
	if err := draw(rel, "", 1); err != nil {
		return []byte(b.String()), err
	}
	fmt.Fprintf(&b, "\n%d folders, %d files\n", dirs, files)
	return []byte(b.String()), nil
}

func numbered(data []byte, from int) []byte {
	var b bytes.Buffer
	lines := splitLines(data)
	for i, l := range lines {
		fmt.Fprintf(&b, "%6d\t%s\n", from+i, l)
	}
	return b.Bytes()
}

// splitLines splits text into lines without their endings.
func splitLines(data []byte) []string {
	if len(data) == 0 {
		return nil
	}
	text := strings.TrimSuffix(string(data), "\n")
	lines := strings.Split(text, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSuffix(l, "\r")
	}
	return lines
}

func joinLines(lines []string) []byte {
	if len(lines) == 0 {
		return nil
	}
	return []byte(strings.Join(lines, "\n") + "\n")
}

func cmdCat(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("cat", c.args, "n", "", map[string]string{"number": "n"})
	if err != nil {
		return nil, err
	}
	datas, _, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	var b bytes.Buffer
	for _, d := range datas {
		b.Write(d)
	}
	if f.has("n") {
		return numbered(b.Bytes(), 1), nil
	}
	return b.Bytes(), nil
}

func cmdRead(s *session, c *call) ([]byte, error) {
	if len(c.args) == 0 {
		return nil, errors.New("usage: read FILE [START [END]]")
	}
	data, err := s.read(c.args[0])
	if err != nil {
		return nil, err
	}
	if !utf8.Valid(data[:min(len(data), 4096)]) || bytes.IndexByte(data[:min(len(data), 4096)], 0) >= 0 {
		return nil, fmt.Errorf("%s looks binary (%s); use xxd, file or unzip -l instead", c.args[0], human(int64(len(data))))
	}
	lines := splitLines(data)
	start, end := 1, 400
	if len(c.args) > 1 {
		if start, err = strconv.Atoi(c.args[1]); err != nil || start < 1 {
			return nil, errors.New("START must be a line number from 1")
		}
		end = start + 399
	}
	if len(c.args) > 2 {
		if end, err = strconv.Atoi(c.args[2]); err != nil || end < start {
			return nil, errors.New("END must be a line number not before START")
		}
	}
	if start > len(lines) {
		return []byte(fmt.Sprintf("(%s has %d lines)\n", c.args[0], len(lines))), nil
	}
	end = min(end, len(lines))
	out := numbered(joinLines(lines[start-1:end]), start)
	if end < len(lines) {
		out = append(out, fmt.Sprintf("… %d more lines (read %s %d %d)\n", len(lines)-end, c.args[0], end+1, min(end+400, len(lines)))...)
	}
	return out, nil
}

func cmdEcho(s *session, c *call) ([]byte, error) {
	args, newline := c.args, true
	if len(args) > 0 && args[0] == "-n" {
		args, newline = args[1:], false
	}
	out := strings.Join(args, " ")
	if newline {
		out += "\n"
	}
	return []byte(out), nil
}

func textOrStdin(c *call, args []string) ([]byte, error) {
	if len(args) > 0 {
		return []byte(strings.Join(args, " ") + "\n"), nil
	}
	if !c.hasStdin {
		return nil, fmt.Errorf("nothing to write: give TEXT or pass content as input (stdin)")
	}
	return c.stdin, nil
}

func cmdWrite(s *session, c *call) ([]byte, error) {
	if len(c.args) == 0 {
		return nil, errors.New("usage: write FILE [TEXT...]")
	}
	data, err := textOrStdin(c, c.args[1:])
	if err != nil {
		return nil, err
	}
	if err := s.write(c.args[0], data); err != nil {
		return nil, err
	}
	return []byte(fmt.Sprintf("wrote %s (%s)\n", c.args[0], human(int64(len(data))))), nil
}

func cmdAppend(s *session, c *call) ([]byte, error) {
	if len(c.args) == 0 {
		return nil, errors.New("usage: append FILE [TEXT...]")
	}
	data, err := textOrStdin(c, c.args[1:])
	if err != nil {
		return nil, err
	}
	old, _ := s.read(c.args[0])
	if err := s.write(c.args[0], append(old, data...)); err != nil {
		return nil, err
	}
	return []byte(fmt.Sprintf("appended %s to %s\n", human(int64(len(data))), c.args[0])), nil
}

func cmdTee(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("tee", c.args, "a", "", map[string]string{"append": "a"})
	if err != nil {
		return nil, err
	}
	for _, p := range f.args {
		data := c.stdin
		if f.has("a") {
			old, _ := s.read(p)
			data = append(old, c.stdin...)
		}
		if err := s.write(p, data); err != nil {
			return nil, err
		}
	}
	return c.stdin, nil
}

func cmdTouch(s *session, c *call) ([]byte, error) {
	for _, p := range c.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		if _, err := s.root.Stat(osName(rel)); err == nil {
			continue
		}
		if err := s.write(p, nil); err != nil {
			return nil, err
		}
	}
	return nil, nil
}

func cmdMkdir(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("mkdir", c.args, "pv", "", map[string]string{"parents": "p"})
	if err != nil {
		return nil, err
	}
	if len(f.args) == 0 {
		return nil, errors.New("usage: mkdir [-p] DIR...")
	}
	for _, p := range f.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		if rel == "" {
			continue
		}
		if _, err := s.root.Lstat(osName(rel)); err == nil {
			if f.has("p") {
				continue
			}
			return nil, fmt.Errorf("%s already exists", p)
		}
		if !f.has("p") {
			if parent := path.Dir(rel); parent != "." {
				if _, err := s.root.Stat(osName(parent)); err != nil {
					return nil, fmt.Errorf("%s: parent folder doesn't exist (use -p)", p)
				}
			}
		}
		if err := s.q.mkdirAll(s.root, rel); err != nil {
			return nil, err
		}
		s.changed[rel] = true
	}
	return nil, nil
}

// destFor resolves DEST for mv/cp: into DEST when it is a folder or several
// sources are given, else DEST itself.
func (s *session) destFor(src, dest string, many bool) (string, error) {
	rel, err := s.path(dest)
	if err != nil {
		return "", err
	}
	info, err := s.root.Stat(osName(rel))
	if err == nil && info.IsDir() {
		return path.Join(rel, path.Base(src)), nil
	}
	if many {
		return "", fmt.Errorf("%s is not a folder", dest)
	}
	return rel, nil
}

func cmdMv(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("mv", c.args, "fnv", "", nil)
	if err != nil {
		return nil, err
	}
	if len(f.args) < 2 {
		return nil, errors.New("usage: mv SRC... DEST")
	}
	srcs, dest := f.args[:len(f.args)-1], f.args[len(f.args)-1]
	for _, src := range srcs {
		from, err := s.path(src)
		if err != nil {
			return nil, err
		}
		if from == "" {
			return nil, errors.New("can't move the sandbox folder itself")
		}
		to, err := s.destFor(from, dest, len(srcs) > 1)
		if err != nil {
			return nil, err
		}
		if to == from {
			continue
		}
		if to == "" || strings.HasPrefix(to+"/", from+"/") {
			return nil, fmt.Errorf("can't move %s into itself", src)
		}
		if f.has("n") {
			if _, err := s.root.Lstat(osName(to)); err == nil {
				continue
			}
		}
		if err := s.q.mkdirAll(s.root, path.Dir(to)); err != nil {
			return nil, err
		}
		if err := s.root.Rename(osName(from), osName(to)); err != nil {
			return nil, friendly(src, err)
		}
		s.changed[from], s.changed[to] = true, true
	}
	return nil, nil
}

func cmdCp(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("cp", c.args, "rRanfv", "", map[string]string{"recursive": "r"})
	if err != nil {
		return nil, err
	}
	if len(f.args) < 2 {
		return nil, errors.New("usage: cp [-r] SRC... DEST")
	}
	recursive := f.has("r") || f.has("R") || f.has("a")
	srcs, dest := f.args[:len(f.args)-1], f.args[len(f.args)-1]
	for _, src := range srcs {
		from, err := s.path(src)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(from))
		if err != nil {
			return nil, friendly(src, err)
		}
		to, err := s.destFor(from, dest, len(srcs) > 1)
		if err != nil {
			return nil, err
		}
		if !info.IsDir() {
			data, err := s.root.ReadFile(osName(from))
			if err != nil {
				return nil, friendly(src, err)
			}
			if err := s.q.write(s.root, to, data); err != nil {
				return nil, err
			}
			s.changed[to] = true
			continue
		}
		if !recursive {
			return nil, fmt.Errorf("%s is a folder (use -r)", src)
		}
		if to == from || strings.HasPrefix(to+"/", from+"/") {
			return nil, fmt.Errorf("can't copy %s into itself", src)
		}
		entries, err := walk(s.root, from, 0)
		if err != nil {
			return nil, friendly(src, err)
		}
		if err := s.q.mkdirAll(s.root, to); err != nil {
			return nil, err
		}
		for _, e := range entries {
			target := path.Join(to, strings.TrimPrefix(e.Path, from+"/"))
			if e.Dir {
				if err := s.q.mkdirAll(s.root, target); err != nil {
					return nil, err
				}
				continue
			}
			data, err := s.root.ReadFile(osName(e.Path))
			if err != nil {
				return nil, friendly(e.Path, err)
			}
			if err := s.q.write(s.root, target, data); err != nil {
				return nil, err
			}
		}
		s.changed[to] = true
	}
	return nil, nil
}

func cmdRm(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("rm", c.args, "rRfdv", "", map[string]string{"recursive": "r", "force": "f"})
	if err != nil {
		return nil, err
	}
	if len(f.args) == 0 {
		return nil, errors.New("usage: rm [-r] [-f] PATH...")
	}
	for _, p := range f.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		if rel == "" {
			return nil, errors.New("refusing to remove the whole sandbox; name the files, or ask the user to use Clear files")
		}
		info, err := s.root.Lstat(osName(rel))
		if err != nil {
			if f.has("f") {
				continue
			}
			return nil, friendly(p, err)
		}
		if info.IsDir() && !(f.has("r") || f.has("R")) {
			return nil, fmt.Errorf("%s is a folder (use -r)", p)
		}
		var size int64
		var count int
		if info.IsDir() {
			entries, _ := walk(s.root, rel, 0)
			for _, e := range entries {
				size += e.Size
			}
			count = len(entries) + 1
		} else {
			size, count = info.Size(), 1
		}
		if err := s.root.RemoveAll(osName(rel)); err != nil {
			return nil, friendly(p, err)
		}
		s.q.bytes -= size
		s.q.files -= count
		s.changed[rel] = true
	}
	return nil, nil
}

func cmdRmdir(s *session, c *call) ([]byte, error) {
	for _, p := range c.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		if rel == "" {
			return nil, errors.New("refusing to remove the sandbox folder itself")
		}
		if err := s.root.Remove(osName(rel)); err != nil {
			return nil, friendly(p, err)
		}
		s.q.files--
		s.changed[rel] = true
	}
	return nil, nil
}

func cmdFind(s *session, c *call) ([]byte, error) {
	var starts []string
	var name, iname, kind string
	maxDepth := -1
	args := c.args
	for i := 0; i < len(args); i++ {
		a := args[i]
		next := func() (string, error) {
			if i+1 >= len(args) {
				return "", fmt.Errorf("%s needs a value", a)
			}
			i++
			return args[i], nil
		}
		var err error
		switch a {
		case "-name":
			name, err = next()
		case "-iname":
			iname, err = next()
			iname = strings.ToLower(iname)
		case "-type":
			kind, err = next()
			if err == nil && kind != "f" && kind != "d" {
				err = errors.New("-type takes f or d")
			}
		case "-maxdepth":
			var v string
			if v, err = next(); err == nil {
				maxDepth, err = strconv.Atoi(v)
			}
		default:
			if strings.HasPrefix(a, "-") {
				return nil, fmt.Errorf("unsupported option %s (supported: -name, -iname, -type, -maxdepth)", a)
			}
			starts = append(starts, a)
		}
		if err != nil {
			return nil, err
		}
	}
	if len(starts) == 0 {
		starts = []string{"."}
	}
	var b strings.Builder
	for _, start := range starts {
		rel, err := s.path(start)
		if err != nil {
			return nil, err
		}
		base := strings.Count(rel, "/")
		if rel != "" {
			base++
		}
		err = fs.WalkDir(s.root.FS(), osSlash(rel), func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			depth := 0
			if p != "." {
				depth = strings.Count(p, "/") + 1 - base
			}
			if maxDepth >= 0 && depth > maxDepth {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			if kind == "f" && d.IsDir() || kind == "d" && !d.IsDir() {
				return nil
			}
			if name != "" {
				if ok, _ := path.Match(name, d.Name()); !ok {
					return nil
				}
			}
			if iname != "" {
				if ok, _ := path.Match(iname, strings.ToLower(d.Name())); !ok {
					return nil
				}
			}
			shown := start
			if p != osSlash(rel) {
				shown = path.Join(start, strings.TrimPrefix(p, rel+"/"))
				if rel == "" {
					shown = path.Join(start, p)
				}
			}
			if d.IsDir() && p != osSlash(rel) {
				shown += "/"
			}
			b.WriteString(shown + "\n")
			return nil
		})
		if err != nil {
			return nil, friendly(start, err)
		}
	}
	return []byte(b.String()), nil
}

func cmdGrep(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("grep", c.args, "invclrRFwohHEsq", "eABCm", map[string]string{"ignore-case": "i", "line-number": "n", "invert-match": "v", "count": "c", "files-with-matches": "l", "recursive": "r", "fixed-strings": "F"})
	if err != nil {
		return nil, err
	}
	pattern, ok := f.vals["e"]
	operands := f.args
	if !ok {
		if len(operands) == 0 {
			return nil, errors.New("usage: grep [OPTIONS] PATTERN [PATH...]")
		}
		pattern, operands = operands[0], operands[1:]
	}
	expr := pattern
	if f.has("F") {
		expr = regexp.QuoteMeta(pattern)
	}
	if f.has("w") {
		expr = `\b(?:` + expr + `)\b`
	}
	if f.has("i") {
		expr = "(?i)" + expr
	}
	re, err := regexp.Compile(expr)
	if err != nil {
		return nil, fmt.Errorf("bad pattern: %v (use -F to search for plain text)", err)
	}
	maxCount := -1
	if v := f.val("m", ""); v != "" {
		maxCount, _ = strconv.Atoi(v)
	}
	type source struct {
		name string
		data []byte
	}
	var sources []source
	recursive := f.has("r") || f.has("R")
	if len(operands) == 0 {
		if !c.hasStdin {
			if !recursive {
				return nil, errors.New("no input: give files, -r for the current folder, or pipe text in")
			}
			operands = []string{"."}
		} else {
			sources = append(sources, source{"-", c.stdin})
		}
	}
	for _, op := range operands {
		rel, err := s.path(op)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(rel))
		if err != nil {
			if f.has("s") {
				continue
			}
			return nil, friendly(op, err)
		}
		if !info.IsDir() {
			data, err := s.root.ReadFile(osName(rel))
			if err != nil {
				return nil, friendly(op, err)
			}
			sources = append(sources, source{op, data})
			continue
		}
		if !recursive {
			return nil, fmt.Errorf("%s is a folder (use -r)", op)
		}
		entries, err := walk(s.root, rel, 0)
		if err != nil {
			return nil, friendly(op, err)
		}
		for _, e := range entries {
			if e.Dir || e.Size > 16<<20 {
				continue
			}
			data, err := s.root.ReadFile(osName(e.Path))
			if err != nil {
				continue
			}
			sources = append(sources, source{s.display(e.Path), data})
		}
	}
	withName := (len(sources) > 1 || recursive) && !f.has("h") || f.has("H")
	var b bytes.Buffer
	found := false
	for _, src := range sources {
		if bytes.IndexByte(src.data[:min(len(src.data), 8000)], 0) >= 0 {
			if re.Match(src.data) != f.has("v") {
				found = true
				if !f.has("q") && !f.has("c") {
					fmt.Fprintf(&b, "binary file %s matches\n", src.name)
				}
			}
			continue
		}
		count := 0
		for i, line := range splitLines(src.data) {
			if maxCount >= 0 && count >= maxCount {
				break
			}
			if re.MatchString(line) == f.has("v") {
				continue
			}
			count++
			found = true
			if f.has("l") || f.has("c") || f.has("q") {
				continue
			}
			prefix := ""
			if withName {
				prefix = src.name + ":"
			}
			if f.has("n") {
				prefix += strconv.Itoa(i+1) + ":"
			}
			if f.has("o") && !f.has("v") {
				for _, m := range re.FindAllString(line, -1) {
					b.WriteString(prefix + m + "\n")
				}
				continue
			}
			b.WriteString(prefix + line + "\n")
		}
		if f.has("l") && count > 0 {
			b.WriteString(src.name + "\n")
		}
		if f.has("c") {
			if withName {
				fmt.Fprintf(&b, "%s:%d\n", src.name, count)
			} else {
				fmt.Fprintf(&b, "%d\n", count)
			}
		}
	}
	if !found {
		return b.Bytes(), &exitError{code: 1}
	}
	if f.has("q") {
		return nil, nil
	}
	return b.Bytes(), nil
}

func cmdWc(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("wc", c.args, "lwcm", "", map[string]string{"lines": "l", "words": "w", "bytes": "c", "chars": "m"})
	if err != nil {
		return nil, err
	}
	datas, names, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	all := !f.has("l") && !f.has("w") && !f.has("c") && !f.has("m")
	var b strings.Builder
	var tl, tw, tc, tm int
	row := func(l, w, ch, m int, name string) {
		var cols []string
		if all || f.has("l") {
			cols = append(cols, fmt.Sprintf("%7d", l))
		}
		if all || f.has("w") {
			cols = append(cols, fmt.Sprintf("%7d", w))
		}
		if f.has("m") {
			cols = append(cols, fmt.Sprintf("%7d", m))
		}
		if all || f.has("c") {
			cols = append(cols, fmt.Sprintf("%7d", ch))
		}
		if name != "-" {
			cols = append(cols, name)
		}
		b.WriteString(strings.Join(cols, " ") + "\n")
	}
	for i, d := range datas {
		l, w, ch, m := bytes.Count(d, []byte("\n")), len(bytes.Fields(d)), len(d), utf8.RuneCount(d)
		tl, tw, tc, tm = tl+l, tw+w, tc+ch, tm+m
		row(l, w, ch, m, names[i])
	}
	if len(datas) > 1 {
		row(tl, tw, tc, tm, "total")
	}
	return []byte(b.String()), nil
}

// countArg turns "-20" into "-n 20" for head and tail.
func countArg(args []string) []string {
	out := make([]string, 0, len(args)+1)
	for _, a := range args {
		if len(a) > 1 && a[0] == '-' && a[1] >= '0' && a[1] <= '9' {
			out = append(out, "-n", a[1:])
			continue
		}
		out = append(out, a)
	}
	return out
}

func headTail(s *session, c *call, tail bool) ([]byte, error) {
	f, err := parseFlags(c.name, countArg(c.args), "qv", "nc", map[string]string{"lines": "n", "bytes": "c"})
	if err != nil {
		return nil, err
	}
	n, err := strconv.Atoi(f.val("n", "10"))
	if err != nil || n < 0 {
		return nil, errors.New("-n needs a number")
	}
	datas, names, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	var b bytes.Buffer
	for i, d := range datas {
		if len(datas) > 1 {
			if i > 0 {
				b.WriteString("\n")
			}
			fmt.Fprintf(&b, "==> %s <==\n", names[i])
		}
		if cv := f.val("c", ""); cv != "" {
			k, err := strconv.Atoi(cv)
			if err != nil || k < 0 {
				return nil, errors.New("-c needs a number")
			}
			k = min(k, len(d))
			if tail {
				b.Write(d[len(d)-k:])
			} else {
				b.Write(d[:k])
			}
			continue
		}
		lines := splitLines(d)
		if tail {
			b.Write(joinLines(lines[max(0, len(lines)-n):]))
		} else {
			b.Write(joinLines(lines[:min(n, len(lines))]))
		}
	}
	return b.Bytes(), nil
}

func cmdHead(s *session, c *call) ([]byte, error) { return headTail(s, c, false) }
func cmdTail(s *session, c *call) ([]byte, error) { return headTail(s, c, true) }

func allLines(s *session, c *call, files []string) ([]string, error) {
	datas, _, err := s.inputs(c, files)
	if err != nil {
		return nil, err
	}
	var lines []string
	for _, d := range datas {
		lines = append(lines, splitLines(d)...)
	}
	return lines, nil
}

func leadingNumber(s string) float64 {
	s = strings.TrimSpace(s)
	end := 0
	for end < len(s) && (s[end] >= '0' && s[end] <= '9' || s[end] == '.' || (end == 0 && (s[end] == '-' || s[end] == '+'))) {
		end++
	}
	v, err := strconv.ParseFloat(s[:end], 64)
	if err != nil {
		return 0
	}
	return v
}

func cmdSort(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("sort", c.args, "rnuf", "tk", map[string]string{"reverse": "r", "numeric-sort": "n", "unique": "u", "ignore-case": "f"})
	if err != nil {
		return nil, err
	}
	lines, err := allLines(s, c, f.args)
	if err != nil {
		return nil, err
	}
	field := 0
	if k := f.val("k", ""); k != "" {
		k, _, _ = strings.Cut(k, ",")
		if field, err = strconv.Atoi(k); err != nil || field < 1 {
			return nil, errors.New("-k needs a field number from 1")
		}
	}
	sep := f.val("t", "")
	key := func(l string) string {
		if field == 0 {
			return l
		}
		var parts []string
		if sep == "" {
			parts = strings.Fields(l)
		} else {
			parts = strings.Split(l, sep)
		}
		if field > len(parts) {
			return ""
		}
		return parts[field-1]
	}
	less := func(a, b string) bool {
		ka, kb := key(a), key(b)
		if f.has("n") {
			na, nb := leadingNumber(ka), leadingNumber(kb)
			if na != nb {
				return na < nb
			}
		}
		if f.has("f") {
			ka, kb = strings.ToLower(ka), strings.ToLower(kb)
		}
		return ka < kb
	}
	sort.SliceStable(lines, func(i, j int) bool {
		if f.has("r") {
			return less(lines[j], lines[i])
		}
		return less(lines[i], lines[j])
	})
	if f.has("u") {
		out := lines[:0]
		for i, l := range lines {
			if i == 0 || key(l) != key(lines[i-1]) {
				out = append(out, l)
			}
		}
		lines = out
	}
	return joinLines(lines), nil
}

func cmdUniq(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("uniq", c.args, "cdui", "", map[string]string{"count": "c"})
	if err != nil {
		return nil, err
	}
	lines, err := allLines(s, c, f.args)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	for i := 0; i < len(lines); {
		j := i + 1
		for j < len(lines) && (lines[j] == lines[i] || f.has("i") && strings.EqualFold(lines[j], lines[i])) {
			j++
		}
		n := j - i
		if (!f.has("d") || n > 1) && (!f.has("u") || n == 1) {
			if f.has("c") {
				fmt.Fprintf(&b, "%7d %s\n", n, lines[i])
			} else {
				b.WriteString(lines[i] + "\n")
			}
		}
		i = j
	}
	return []byte(b.String()), nil
}

// ranges parses a cut list such as "1,3-5,7-".
func ranges(list string) (func(int) bool, error) {
	type span struct{ lo, hi int }
	var spans []span
	for _, part := range strings.Split(list, ",") {
		lo, hi, isRange := strings.Cut(part, "-")
		var a, b int
		var err error
		if lo == "" {
			a = 1
		} else if a, err = strconv.Atoi(lo); err != nil || a < 1 {
			return nil, fmt.Errorf("bad list %q", list)
		}
		if !isRange {
			b = a
		} else if hi == "" {
			b = 1 << 30
		} else if b, err = strconv.Atoi(hi); err != nil || b < a {
			return nil, fmt.Errorf("bad list %q", list)
		}
		spans = append(spans, span{a, b})
	}
	return func(i int) bool {
		for _, sp := range spans {
			if i >= sp.lo && i <= sp.hi {
				return true
			}
		}
		return false
	}, nil
}

func cmdCut(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("cut", c.args, "s", "dfc", map[string]string{"delimiter": "d", "fields": "f", "characters": "c"})
	if err != nil {
		return nil, err
	}
	lines, err := allLines(s, c, f.args)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	if list := f.val("c", ""); list != "" {
		in, err := ranges(list)
		if err != nil {
			return nil, err
		}
		for _, l := range lines {
			for i, r := range []rune(l) {
				if in(i + 1) {
					b.WriteRune(r)
				}
			}
			b.WriteString("\n")
		}
		return []byte(b.String()), nil
	}
	list := f.val("f", "")
	if list == "" {
		return nil, errors.New("give -f FIELDS or -c CHARACTERS")
	}
	in, err := ranges(list)
	if err != nil {
		return nil, err
	}
	delim := f.val("d", "\t")
	for _, l := range lines {
		parts := strings.Split(l, delim)
		if len(parts) == 1 {
			if !f.has("s") {
				b.WriteString(l + "\n")
			}
			continue
		}
		var kept []string
		for i, p := range parts {
			if in(i + 1) {
				kept = append(kept, p)
			}
		}
		b.WriteString(strings.Join(kept, delim) + "\n")
	}
	return []byte(b.String()), nil
}

func expandSet(set string) []rune {
	set = strings.NewReplacer(`\n`, "\n", `\t`, "\t", `\\`, `\`).Replace(set)
	switch set {
	case "[:upper:]":
		set = "A-Z"
	case "[:lower:]":
		set = "a-z"
	case "[:digit:]":
		set = "0-9"
	case "[:space:]":
		set = " \t\n\r\v\f"
	}
	rs := []rune(set)
	var out []rune
	for i := 0; i < len(rs); i++ {
		if i+2 < len(rs) && rs[i+1] == '-' && rs[i] <= rs[i+2] {
			for r := rs[i]; r <= rs[i+2]; r++ {
				out = append(out, r)
			}
			i += 2
			continue
		}
		out = append(out, rs[i])
	}
	return out
}

func cmdTr(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("tr", c.args, "ds", "", nil)
	if err != nil {
		return nil, err
	}
	if !c.hasStdin {
		return nil, errors.New("tr reads its input from a pipe, e.g. cat a.txt | tr a-z A-Z")
	}
	if len(f.args) == 0 || (!f.has("d") && len(f.args) < 2) {
		return nil, errors.New("usage: tr [-d] SET1 [SET2]")
	}
	from := expandSet(f.args[0])
	var to []rune
	if len(f.args) > 1 {
		to = expandSet(f.args[1])
	}
	m := map[rune]rune{}
	del := map[rune]bool{}
	for i, r := range from {
		if f.has("d") {
			del[r] = true
		} else if len(to) > 0 {
			m[r] = to[min(i, len(to)-1)]
		}
	}
	var b strings.Builder
	var last rune = -1
	for _, r := range string(c.stdin) {
		if del[r] {
			continue
		}
		if t, ok := m[r]; ok {
			r = t
		}
		if f.has("s") && r == last && (m[r] != 0 || containsRune(to, r)) {
			continue
		}
		b.WriteRune(r)
		last = r
	}
	return []byte(b.String()), nil
}

func containsRune(rs []rune, r rune) bool {
	for _, x := range rs {
		if x == r {
			return true
		}
	}
	return false
}

func cmdReplace(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("replace", c.args, "ri", "", map[string]string{"regex": "r", "ignore-case": "i"})
	if err != nil {
		return nil, err
	}
	if len(f.args) < 2 || (len(f.args) < 3 && !c.hasStdin) {
		return nil, errors.New("usage: replace [-r] [-i] FROM TO FILE... (or pipe text in)")
	}
	from, to, files := f.args[0], f.args[1], f.args[2:]
	expr := regexp.QuoteMeta(from)
	if f.has("r") {
		expr = from
	}
	if f.has("i") {
		expr = "(?i)" + expr
	}
	re, err := regexp.Compile(expr)
	if err != nil {
		return nil, fmt.Errorf("bad pattern: %v", err)
	}
	repl := func(data []byte) ([]byte, int) {
		n := len(re.FindAllIndex(data, -1))
		if f.has("r") {
			return re.ReplaceAll(data, []byte(to)), n
		}
		return re.ReplaceAllLiteral(data, []byte(to)), n
	}
	if len(files) == 0 {
		out, _ := repl(c.stdin)
		return out, nil
	}
	var b strings.Builder
	for _, p := range files {
		data, err := s.read(p)
		if err != nil {
			return nil, err
		}
		out, n := repl(data)
		if n > 0 {
			if err := s.write(p, out); err != nil {
				return nil, err
			}
		}
		fmt.Fprintf(&b, "%s: %d replaced\n", p, n)
	}
	return []byte(b.String()), nil
}

func cmdDiff(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("diff", c.args, "uq", "", nil)
	if err != nil {
		return nil, err
	}
	if len(f.args) != 2 {
		return nil, errors.New("usage: diff FILE1 FILE2")
	}
	a, err := s.read(f.args[0])
	if err != nil {
		return nil, err
	}
	b, err := s.read(f.args[1])
	if err != nil {
		return nil, err
	}
	if bytes.Equal(a, b) {
		return nil, nil
	}
	if f.has("q") {
		return []byte(fmt.Sprintf("files %s and %s differ\n", f.args[0], f.args[1])), &exitError{code: 1}
	}
	out, err := unifiedDiff(f.args[0], f.args[1], splitLines(a), splitLines(b))
	if err != nil {
		return nil, err
	}
	return []byte(out), &exitError{code: 1}
}

// unifiedDiff renders an LCS line diff with three lines of context.
func unifiedDiff(nameA, nameB string, a, b []string) (string, error) {
	if len(a)*len(b) > 25_000_000 {
		return "", errors.New("files are too large to compare here")
	}
	n, m := len(a), len(b)
	lcs := make([][]int32, n+1)
	for i := range lcs {
		lcs[i] = make([]int32, m+1)
	}
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if a[i] == b[j] {
				lcs[i][j] = lcs[i+1][j+1] + 1
			} else {
				lcs[i][j] = max(lcs[i+1][j], lcs[i][j+1])
			}
		}
	}
	type op struct {
		kind byte
		text string
		ai   int
		bi   int
	}
	var ops []op
	i, j := 0, 0
	for i < n || j < m {
		switch {
		case i < n && j < m && a[i] == b[j]:
			ops = append(ops, op{' ', a[i], i, j})
			i++
			j++
		case i < n && (j >= m || lcs[i+1][j] >= lcs[i][j+1]):
			ops = append(ops, op{'-', a[i], i, j})
			i++
		default:
			ops = append(ops, op{'+', b[j], i, j})
			j++
		}
	}
	var out strings.Builder
	fmt.Fprintf(&out, "--- %s\n+++ %s\n", nameA, nameB)
	const ctx = 3
	for k := 0; k < len(ops); {
		if ops[k].kind == ' ' {
			k++
			continue
		}
		start := max(0, k-ctx)
		end := k
		for end < len(ops) {
			if ops[end].kind != ' ' {
				end++
				continue
			}
			run := end
			for run < len(ops) && ops[run].kind == ' ' {
				run++
			}
			if run-end > 2*ctx || run == len(ops) {
				end = min(end+ctx, len(ops))
				break
			}
			end = run
		}
		la, lb := 0, 0
		for _, o := range ops[start:end] {
			if o.kind != '+' {
				la++
			}
			if o.kind != '-' {
				lb++
			}
		}
		fmt.Fprintf(&out, "@@ -%d,%d +%d,%d @@\n", ops[start].ai+1, la, ops[start].bi+1, lb)
		for _, o := range ops[start:end] {
			out.WriteString(string(o.kind) + o.text + "\n")
		}
		k = end
	}
	return out.String(), nil
}

func detectType(name string, data []byte) string {
	if kind := ArchiveKind(name, data); kind != "" {
		return map[string]string{"zip": "Zip archive", "tar": "tar archive", "tgz": "gzip-compressed tar archive", "gz": "gzip-compressed data"}[kind]
	}
	mime := http.DetectContentType(data)
	if strings.HasPrefix(mime, "text/plain") {
		if json.Valid(bytes.TrimSpace(data)) && len(bytes.TrimSpace(data)) > 0 {
			return "JSON text"
		}
		lines := bytes.Count(data, []byte("\n"))
		return fmt.Sprintf("UTF-8 text, %d lines", lines)
	}
	return mime
}

func cmdStat(s *session, c *call) ([]byte, error) {
	if len(c.args) == 0 {
		return nil, errors.New("usage: stat PATH...")
	}
	var b strings.Builder
	for _, p := range c.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(rel))
		if err != nil {
			return nil, friendly(p, err)
		}
		kind := "file"
		if info.IsDir() {
			kind = "folder"
		}
		fmt.Fprintf(&b, "  path: %s\n  type: %s\n  size: %d bytes (%s)\nmodified: %s\n", p, kind, info.Size(), human(info.Size()), info.ModTime().Format("2006-01-02 15:04:05"))
	}
	return []byte(b.String()), nil
}

func cmdDu(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("du", c.args, "shac", "", nil)
	if err != nil {
		return nil, err
	}
	targets := f.args
	if len(targets) == 0 {
		targets = []string{"."}
	}
	var b strings.Builder
	for _, t := range targets {
		rel, err := s.path(t)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(rel))
		if err != nil {
			return nil, friendly(t, err)
		}
		if !info.IsDir() {
			fmt.Fprintf(&b, "%9s  %s\n", human(info.Size()), t)
			continue
		}
		entries, err := walk(s.root, rel, 0)
		if err != nil {
			return nil, err
		}
		sizes := map[string]int64{}
		var total int64
		for _, e := range entries {
			total += e.Size
			if f.has("s") {
				continue
			}
			for d := path.Dir(e.Path); d != "." && d != rel && strings.HasPrefix(d, strings.TrimSuffix(rel+"/", "/")); d = path.Dir(d) {
				sizes[d] += e.Size
			}
		}
		if !f.has("s") {
			var dirs []string
			for d := range sizes {
				dirs = append(dirs, d)
			}
			sort.Strings(dirs)
			for _, d := range dirs {
				fmt.Fprintf(&b, "%9s  %s\n", human(sizes[d]), s.display(d))
			}
		}
		fmt.Fprintf(&b, "%9s  %s\n", human(total), t)
	}
	if len(targets) == 1 && len(f.args) == 0 {
		u, _ := usageOf(s.root)
		fmt.Fprintf(&b, "sandbox: %s used, %d files and folders\n", human(u.Bytes), u.Files)
	}
	return []byte(b.String()), nil
}

func cmdFile(s *session, c *call) ([]byte, error) {
	var b strings.Builder
	for _, p := range c.args {
		rel, err := s.path(p)
		if err != nil {
			return nil, err
		}
		info, err := s.root.Stat(osName(rel))
		if err != nil {
			return nil, friendly(p, err)
		}
		if info.IsDir() {
			fmt.Fprintf(&b, "%s: folder\n", p)
			continue
		}
		f, err := s.root.Open(osName(rel))
		if err != nil {
			return nil, friendly(p, err)
		}
		head := make([]byte, 4096)
		n, _ := io.ReadFull(f, head)
		f.Close()
		if n == 0 {
			fmt.Fprintf(&b, "%s: empty\n", p)
			continue
		}
		kind := detectType(p, head[:n])
		if strings.HasPrefix(kind, "UTF-8 text") {
			data, _ := s.root.ReadFile(osName(rel))
			kind = detectType(p, data)
		}
		fmt.Fprintf(&b, "%s: %s\n", p, kind)
	}
	return []byte(b.String()), nil
}

func cmdHash(newHash func() hash.Hash) cmdFunc {
	return func(s *session, c *call) ([]byte, error) {
		datas, names, err := s.inputs(c, c.args)
		if err != nil {
			return nil, err
		}
		var b strings.Builder
		for i, d := range datas {
			h := newHash()
			h.Write(d)
			fmt.Fprintf(&b, "%x  %s\n", h.Sum(nil), names[i])
		}
		return []byte(b.String()), nil
	}
}

func cmdBase64(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("base64", c.args, "dw", "", map[string]string{"decode": "d"})
	if err != nil {
		return nil, err
	}
	datas, _, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	data := datas[0]
	if f.has("d") {
		clean := strings.Map(func(r rune) rune {
			if unicode.IsSpace(r) {
				return -1
			}
			return r
		}, string(data))
		out, err := base64.StdEncoding.DecodeString(clean)
		if err != nil {
			if out, err = base64.RawStdEncoding.DecodeString(strings.TrimRight(clean, "=")); err != nil {
				return nil, fmt.Errorf("invalid base64: %v", err)
			}
		}
		return out, nil
	}
	enc := base64.StdEncoding.EncodeToString(data)
	var b strings.Builder
	for len(enc) > 76 {
		b.WriteString(enc[:76] + "\n")
		enc = enc[76:]
	}
	b.WriteString(enc + "\n")
	return []byte(b.String()), nil
}

func cmdXxd(s *session, c *call) ([]byte, error) {
	f, err := parseFlags(c.name, c.args, "C", "sn", nil)
	if err != nil {
		return nil, err
	}
	datas, _, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	data := datas[0]
	off, _ := strconv.Atoi(f.val("s", "0"))
	n, _ := strconv.Atoi(f.val("n", "512"))
	off = min(max(off, 0), len(data))
	end := min(off+max(n, 0), len(data))
	var b strings.Builder
	for i := off; i < end; i += 16 {
		row := data[i:min(i+16, end)]
		fmt.Fprintf(&b, "%08x: ", i)
		for j := 0; j < 16; j++ {
			if j < len(row) {
				b.WriteString(hex.EncodeToString(row[j : j+1]))
			} else {
				b.WriteString("  ")
			}
			if j%2 == 1 {
				b.WriteString(" ")
			}
		}
		b.WriteString(" ")
		for _, ch := range row {
			if ch >= 32 && ch < 127 {
				b.WriteByte(ch)
			} else {
				b.WriteByte('.')
			}
		}
		b.WriteString("\n")
	}
	if end < len(data) {
		fmt.Fprintf(&b, "… %d more bytes (use -s %d to continue)\n", len(data)-end, end)
	}
	return []byte(b.String()), nil
}

func (s *session) rels(args []string) ([]string, error) {
	out := make([]string, 0, len(args))
	for _, a := range args {
		rel, err := s.path(a)
		if err != nil {
			return nil, err
		}
		if rel == "" {
			entries, err := fs.ReadDir(s.root.FS(), ".")
			if err != nil {
				return nil, err
			}
			for _, e := range entries {
				out = append(out, e.Name())
			}
			continue
		}
		out = append(out, rel)
	}
	return out, nil
}

func cmdZip(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("zip", c.args, "rqj9", "", nil)
	if err != nil {
		return nil, err
	}
	if len(f.args) < 2 {
		return nil, errors.New("usage: zip ARCHIVE.zip PATH...")
	}
	target := f.args[0]
	if path.Ext(target) == "" {
		target += ".zip"
	}
	targetRel, err := s.path(target)
	if err != nil {
		return nil, err
	}
	rels, err := s.rels(f.args[1:])
	if err != nil {
		return nil, err
	}
	var keep []string
	for _, r := range rels {
		if r != targetRel {
			keep = append(keep, r)
		}
	}
	entries, err := collect(s.root, keep, s.cwd)
	if err != nil {
		return nil, err
	}
	data, err := packZip(entries)
	if err != nil {
		return nil, err
	}
	if err := s.write(target, data); err != nil {
		return nil, err
	}
	files := 0
	for _, e := range entries {
		if !e.dir {
			files++
		}
	}
	return []byte(fmt.Sprintf("created %s: %d files, %s\n", target, files, human(int64(len(data))))), nil
}

func listing(entries []ArchiveEntry) []byte {
	var b strings.Builder
	var total int64
	files := 0
	for _, e := range entries {
		name := e.Name
		size := human(e.Size)
		if e.Dir {
			size = "-"
		} else {
			files++
			total += e.Size
		}
		if e.Link != "" {
			name += " -> " + e.Link
		}
		fmt.Fprintf(&b, "%9s  %s\n", size, name)
	}
	fmt.Fprintf(&b, "%d files, %s unpacked\n", files, human(total))
	return []byte(b.String())
}

func (s *session) extractReport(name string, res *extracted, dest string) []byte {
	var b strings.Builder
	where := "~/" + dest
	if dest == "" {
		where = "the sandbox root"
	}
	fmt.Fprintf(&b, "unpacked %s into %s: %d files, %d folders, %s\n", name, where, res.files, res.dirs, human(res.bytes))
	for i, w := range res.written {
		if i >= 30 {
			fmt.Fprintf(&b, "  … and %d more\n", len(res.written)-30)
			break
		}
		b.WriteString("  " + s.display(w) + "\n")
	}
	for _, sk := range res.skipped {
		b.WriteString("  skipped " + sk + "\n")
	}
	return []byte(b.String())
}

func cmdUnzip(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("unzip", c.args, "loqn", "d", nil)
	if err != nil {
		return nil, err
	}
	if len(f.args) == 0 {
		return nil, errors.New("usage: unzip [-l] [-o] ARCHIVE [-d DIR]")
	}
	data, err := s.read(f.args[0])
	if err != nil {
		return nil, err
	}
	if f.has("l") {
		entries, err := ListArchive(f.args[0], data)
		if err != nil {
			return nil, err
		}
		return listing(entries), nil
	}
	dest, err := s.path(f.val("d", "."))
	if err != nil {
		return nil, err
	}
	res, err := extract(s.root, s.q, f.args[0], data, dest, f.has("o"))
	for _, w := range res.written {
		s.changed[w] = true
	}
	if err != nil {
		return s.extractReport(f.args[0], res, dest), err
	}
	return s.extractReport(f.args[0], res, dest), nil
}

func cmdTar(s *session, c *call) ([]byte, error) {
	args := c.args
	// Accept the old style "tar czf out.tgz dir".
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		args = append([]string{"-" + args[0]}, args[1:]...)
	}
	f, err := parseFlags("tar", args, "cxtzvo", "fC", map[string]string{"create": "c", "extract": "x", "list": "t", "gzip": "z", "file": "f", "directory": "C"})
	if err != nil {
		return nil, err
	}
	archive := f.val("f", "")
	if archive == "" {
		return nil, errors.New("give the archive with -f NAME")
	}
	modes := 0
	for _, m := range []string{"c", "x", "t"} {
		if f.has(m) {
			modes++
		}
	}
	if modes != 1 {
		return nil, errors.New("choose one of -c (create), -x (extract) or -t (list)")
	}
	switch {
	case f.has("c"):
		if len(f.args) == 0 {
			return nil, errors.New("name what to pack: tar -czf out.tar.gz FOLDER")
		}
		base := s.cwd
		if dir := f.val("C", ""); dir != "" {
			if base, err = s.path(dir); err != nil {
				return nil, err
			}
		}
		var rels []string
		for _, a := range f.args {
			rel, err := Clean(base, a)
			if err != nil {
				return nil, err
			}
			rels = append(rels, rel)
		}
		if len(rels) == 1 && rels[0] == "" {
			rels, err = s.rels([]string{"."})
			if err != nil {
				return nil, err
			}
		}
		entries, err := collect(s.root, rels, base)
		if err != nil {
			return nil, err
		}
		gz := f.has("z") || strings.HasSuffix(archive, ".gz") || strings.HasSuffix(archive, ".tgz")
		data, err := packTar(entries, gz)
		if err != nil {
			return nil, err
		}
		if err := s.write(archive, data); err != nil {
			return nil, err
		}
		return []byte(fmt.Sprintf("created %s (%s)\n", archive, human(int64(len(data))))), nil
	case f.has("t"):
		data, err := s.read(archive)
		if err != nil {
			return nil, err
		}
		entries, err := ListArchive(archive, data)
		if err != nil {
			return nil, err
		}
		return listing(entries), nil
	default:
		data, err := s.read(archive)
		if err != nil {
			return nil, err
		}
		dest, err := s.path(f.val("C", "."))
		if err != nil {
			return nil, err
		}
		kindName := archive
		if bytes.HasPrefix(data, []byte{0x1f, 0x8b}) && ArchiveKind(archive, data) == "gz" {
			kindName = archive + ".tgz"
		}
		res, err := extract(s.root, s.q, kindName, data, dest, true)
		for _, w := range res.written {
			s.changed[w] = true
		}
		return s.extractReport(archive, res, dest), err
	}
}

func cmdGzip(s *session, c *call) ([]byte, error) {
	f, err := parseFlags(c.name, c.args, "dkcf", "", map[string]string{"decompress": "d", "keep": "k", "stdout": "c"})
	if err != nil {
		return nil, err
	}
	if c.name == "gunzip" {
		f.on["d"] = true
	}
	if len(f.args) == 0 {
		if !c.hasStdin {
			return nil, fmt.Errorf("usage: %s FILE...", c.name)
		}
		return gzipData(c.stdin, f.has("d"))
	}
	var b strings.Builder
	for _, p := range f.args {
		data, err := s.read(p)
		if err != nil {
			return nil, err
		}
		out, err := gzipData(data, f.has("d"))
		if err != nil {
			return nil, fmt.Errorf("%s: %v", p, err)
		}
		if f.has("c") {
			return out, nil
		}
		target := p + ".gz"
		if f.has("d") {
			if !strings.HasSuffix(p, ".gz") {
				return nil, fmt.Errorf("%s doesn't end in .gz", p)
			}
			target = strings.TrimSuffix(p, ".gz")
		}
		if err := s.write(target, out); err != nil {
			return nil, err
		}
		if !f.has("k") {
			rel, _ := s.path(p)
			if err := s.root.Remove(osName(rel)); err == nil {
				s.q.bytes -= int64(len(data))
				s.q.files--
				s.changed[rel] = true
			}
		}
		fmt.Fprintf(&b, "%s -> %s (%s)\n", p, target, human(int64(len(out))))
	}
	return []byte(b.String()), nil
}

func cmdGunzip(s *session, c *call) ([]byte, error) { return cmdGzip(s, c) }

func gzipData(data []byte, decompress bool) ([]byte, error) {
	if decompress {
		gr, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		out, err := io.ReadAll(io.LimitReader(gr, MaxFileBytes+1))
		if err != nil {
			return nil, err
		}
		if int64(len(out)) > MaxFileBytes {
			return nil, fmt.Errorf("decompresses to more than %s", human(MaxFileBytes))
		}
		return out, nil
	}
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	gw.Write(data)
	if err := gw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func cmdCSV2JSON(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("csv2json", c.args, "c", "d", map[string]string{"tsv": "T", "compact": "c"})
	if err != nil {
		return nil, err
	}
	datas, names, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(datas[0], []byte("\uFEFF"))))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	delim := f.val("d", "")
	if f.has("T") || strings.HasSuffix(strings.ToLower(names[0]), ".tsv") {
		delim = "\t"
	}
	if delim != "" {
		r.Comma, _ = utf8.DecodeRuneInString(strings.ReplaceAll(delim, `\t`, "\t"))
	}
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("can't read CSV: %v", err)
	}
	if len(rows) == 0 {
		return []byte("[]\n"), nil
	}
	head := rows[0]
	out := make([]map[string]any, 0, len(rows)-1)
	for _, row := range rows[1:] {
		obj := map[string]any{}
		for i, h := range head {
			if i < len(row) {
				obj[h] = row[i]
			} else {
				obj[h] = ""
			}
		}
		out = append(out, obj)
	}
	// Keep the header order rather than the alphabetical order of a map.
	var b bytes.Buffer
	b.WriteString("[")
	for i, obj := range out {
		if i > 0 {
			b.WriteString(",")
		}
		b.WriteString("\n  {")
		for j, h := range head {
			if j > 0 {
				b.WriteString(", ")
			}
			k, _ := json.Marshal(h)
			v, _ := json.Marshal(obj[h])
			b.Write(k)
			b.WriteString(": ")
			b.Write(v)
		}
		b.WriteString("}")
	}
	b.WriteString("\n]\n")
	if f.has("c") {
		var compact bytes.Buffer
		json.Compact(&compact, b.Bytes())
		compact.WriteString("\n")
		return compact.Bytes(), nil
	}
	return b.Bytes(), nil
}

func cmdJSON2CSV(s *session, c *call) ([]byte, error) {
	f, err := parseFlags("json2csv", c.args, "", "d", nil)
	if err != nil {
		return nil, err
	}
	datas, _, err := s.inputs(c, f.args)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(datas[0]))
	dec.UseNumber()
	var rows []map[string]any
	if err := dec.Decode(&rows); err != nil {
		return nil, fmt.Errorf("expected a JSON array of objects: %v", err)
	}
	// Columns in first-seen order.
	var cols []string
	seen := map[string]bool{}
	for _, raw := range orderedKeys(datas[0]) {
		if !seen[raw] {
			seen[raw] = true
			cols = append(cols, raw)
		}
	}
	for _, r := range rows {
		var extra []string
		for k := range r {
			if !seen[k] {
				extra = append(extra, k)
			}
		}
		sort.Strings(extra)
		for _, k := range extra {
			seen[k] = true
			cols = append(cols, k)
		}
	}
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	if d := f.val("d", ""); d != "" {
		w.Comma, _ = utf8.DecodeRuneInString(strings.ReplaceAll(d, `\t`, "\t"))
	}
	w.Write(cols)
	for _, r := range rows {
		rec := make([]string, len(cols))
		for i, k := range cols {
			switch v := r[k].(type) {
			case nil:
			case string:
				rec[i] = v
			case json.Number:
				rec[i] = v.String()
			case bool:
				rec[i] = strconv.FormatBool(v)
			default:
				b, _ := json.Marshal(v)
				rec[i] = string(b)
			}
		}
		w.Write(rec)
	}
	w.Flush()
	return buf.Bytes(), w.Error()
}

// orderedKeys returns the keys of the first object in a JSON array, in order.
func orderedKeys(data []byte) []string {
	dec := json.NewDecoder(bytes.NewReader(data))
	if t, err := dec.Token(); err != nil || t != json.Delim('[') {
		return nil
	}
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil
	}
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return keys
		}
		if k, ok := t.(string); ok {
			keys = append(keys, k)
		}
		var skip json.RawMessage
		if err := dec.Decode(&skip); err != nil {
			return keys
		}
	}
	return keys
}

var jsonPathRe = regexp.MustCompile(`\.([^.\[\]]+)|\[(\d+)\]|\["([^"]+)"\]`)

func cmdJSON(s *session, c *call) ([]byte, error) {
	f, err := parseFlags(c.name, c.args, "cr", "", map[string]string{"compact": "c", "raw": "r"})
	if err != nil {
		return nil, err
	}
	var files []string
	query := ""
	for _, a := range f.args {
		if strings.HasPrefix(a, ".") && (a == "." || !strings.Contains(a, "/")) && query == "" {
			if _, err := s.read(a); err != nil {
				query = a
				continue
			}
		}
		files = append(files, a)
	}
	datas, _, err := s.inputs(c, files)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bytes.NewReader(datas[0]))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		var se *json.SyntaxError
		if errors.As(err, &se) {
			line := bytes.Count(datas[0][:min(int(se.Offset), len(datas[0]))], []byte("\n")) + 1
			return nil, fmt.Errorf("invalid JSON at line %d: %v", line, err)
		}
		return nil, fmt.Errorf("invalid JSON: %v", err)
	}
	if query != "" && query != "." {
		for _, m := range jsonPathRe.FindAllStringSubmatch(query, -1) {
			switch {
			case m[1] != "" || m[3] != "":
				key := m[1] + m[3]
				obj, ok := v.(map[string]any)
				if !ok {
					return nil, fmt.Errorf("%s: not an object", key)
				}
				v = obj[key]
			case m[2] != "":
				i, _ := strconv.Atoi(m[2])
				arr, ok := v.([]any)
				if !ok || i >= len(arr) {
					return nil, fmt.Errorf("[%d]: out of range", i)
				}
				v = arr[i]
			}
		}
	}
	if str, ok := v.(string); ok && f.has("r") {
		return []byte(str + "\n"), nil
	}
	var out []byte
	if f.has("c") {
		out, err = json.Marshal(v)
	} else {
		out, err = json.MarshalIndent(v, "", "  ")
	}
	if err != nil {
		return nil, err
	}
	return append(out, '\n'), nil
}

func cmdSeq(s *session, c *call) ([]byte, error) {
	first, last := 1, 0
	var err error
	switch len(c.args) {
	case 1:
		last, err = strconv.Atoi(c.args[0])
	case 2:
		if first, err = strconv.Atoi(c.args[0]); err == nil {
			last, err = strconv.Atoi(c.args[1])
		}
	default:
		return nil, errors.New("usage: seq [FIRST] LAST")
	}
	if err != nil {
		return nil, errors.New("seq takes whole numbers")
	}
	if last-first > 1_000_000 {
		return nil, errors.New("at most a million numbers")
	}
	var b strings.Builder
	w := bufio.NewWriter(&b)
	for i := first; i <= last; i++ {
		fmt.Fprintln(w, i)
	}
	w.Flush()
	return []byte(b.String()), nil
}
