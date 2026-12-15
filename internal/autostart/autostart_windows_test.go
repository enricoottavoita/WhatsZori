package autostart

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWriteLink(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "x.lnk")
	if err := writeLink(exe, p); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	// a shell link starts with its header size, 0x4C
	if len(b) < 76 || b[0] != 0x4C {
		t.Fatalf("not a shell link: %d bytes", len(b))
	}
}
