package autostart

import (
	"html"
	"os"
	"path/filepath"
	"strings"

	"github.com/whatszori/WhatsZori/internal/settings"
)

// macOS: a LaunchAgent that runs at login. The Dock and Launchpad are where apps live there, so
// no desktop shortcut.

const agentLabel = "app.whatszori.autostart"

func supported() bool         { return agentFile() != "" }
func shortcutSupported() bool { return false }
func shortcutExists() bool    { return false }
func createShortcut(string) error {
	return ErrUnsupported
}

func agentFile() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, "Library", "LaunchAgents", agentLabel+".plist")
}

func enabled() (on, tray bool) {
	b, err := os.ReadFile(agentFile())
	if err != nil {
		return false, false
	}
	return true, strings.Contains(string(b), TrayFlag)
}

func enable(exe string, tray bool) error {
	args := "<string>" + html.EscapeString(exe) + "</string>"
	if tray {
		args += "<string>" + TrayFlag + "</string>"
	}
	plist := `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>` + agentLabel + `</string>
<key>ProgramArguments</key><array>` + args + `</array>
<key>RunAtLoad</key><true/>
</dict></plist>
`
	f := agentFile()
	if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
		return err
	}
	return settings.WriteFileAtomic(f, []byte(plist))
}

func disable() error {
	if err := os.Remove(agentFile()); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}
