//go:build !windows

package terminal

import (
	"bufio"
	"os"
	"os/exec"
	"os/user"
	"strings"
)

func lookShell(p string) (string, bool) {
	if strings.ContainsRune(p, '/') {
		if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Mode()&0o111 != 0 {
			return p, true
		}
		return "", false
	}
	if full, err := exec.LookPath(p); err == nil {
		return full, true
	}
	return "", false
}

// defaultShell is $SHELL, then the account's entry in /etc/passwd, then
// bash, then sh.
func defaultShell() string {
	if p, ok := lookShell(os.Getenv("SHELL")); ok && os.Getenv("SHELL") != "" {
		return p
	}
	if p := passwdShell(); p != "" {
		if full, ok := lookShell(p); ok {
			return full
		}
	}
	for _, p := range []string{"/bin/bash", "/usr/bin/bash", "/bin/sh"} {
		if full, ok := lookShell(p); ok {
			return full
		}
	}
	return "/bin/sh"
}

func passwdShell() string {
	u, err := user.Current()
	if err != nil {
		return ""
	}
	f, err := os.Open("/etc/passwd")
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Split(sc.Text(), ":")
		if len(fields) >= 7 && fields[0] == u.Username {
			return fields[6]
		}
	}
	return ""
}
