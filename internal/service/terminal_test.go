package service

import "testing"

func TestTerminalLoopbackHost(t *testing.T) {
	for host, want := range map[string]bool{
		"localhost": true, "LOCALHOST": true, "127.0.0.1": true, "127.8.0.1": true, "::1": true, "[::1]": true,
		"0.0.0.0": false, "": false, "192.168.1.4": false, "example.com": false, "localhost.example.com": false,
	} {
		if got := loopbackHost(host); got != want {
			t.Errorf("%q: got %v", host, got)
		}
	}
}

func TestTerminalAvailableOnDesktop(t *testing.T) {
	if serverBuild {
		t.Setenv(terminalOptIn, "")
		if ok, reason := terminalAvailability(); ok || reason == "" {
			t.Fatal("server build offers the terminal without the opt-in")
		}
		t.Setenv(terminalOptIn, "1")
		t.Setenv("WAILS_SERVER_HOST", "0.0.0.0")
		if ok, _ := terminalAvailability(); ok {
			t.Fatal("server build offers the terminal on a public address")
		}
		t.Setenv("WAILS_SERVER_HOST", "127.0.0.1")
		if ok, _ := terminalAvailability(); !ok {
			t.Fatal("opted-in loopback server has no terminal")
		}
		return
	}
	if ok, _ := terminalAvailability(); !ok {
		t.Fatal("desktop build has no terminal")
	}
}
