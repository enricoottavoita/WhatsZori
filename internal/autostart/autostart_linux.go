package autostart

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/whatszori/WhatsZori/internal/settings"
)

// freedesktop: an entry in ~/.config/autostart, and a launcher on the desktop

func supported() bool         { return true }
func shortcutSupported() bool { return desktopDir() != "" }

func autostartFile() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "autostart", "whatszori.desktop")
}

func desktopDir() string {
	if d := os.Getenv("XDG_DESKTOP_DIR"); d != "" {
		return d
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	d := filepath.Join(home, "Desktop")
	if st, err := os.Stat(d); err == nil && st.IsDir() {
		return d
	}
	return ""
}

// a path with spaces goes in quotes in Exec
func execLine(exe string, args ...string) string {
	q := exe
	if strings.ContainsAny(exe, " \t\"\\") {
		q = `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(exe) + `"`
	}
	return strings.Join(append([]string{q}, args...), " ")
}

func entry(exe string, args ...string) []byte {
	return []byte("[Desktop Entry]\nType=Application\nName=WhatsZori\nComment=WhatsApp for the desktop\n" +
		"Exec=" + execLine(exe, args...) + "\nIcon=whatszori\nTerminal=false\nCategories=Network;Chat;\n" +
		"X-GNOME-Autostart-enabled=true\n")
}

func enabled() (on, tray bool) {
	b, err := os.ReadFile(autostartFile())
	if err != nil {
		return false, false
	}
	return true, strings.Contains(string(b), TrayFlag)
}

func enable(exe string, tray bool) error {
	f := autostartFile()
	if f == "" {
		return ErrUnsupported
	}
	if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
		return err
	}
	var args []string
	if tray {
		args = append(args, TrayFlag)
	}
	return settings.WriteFileAtomic(f, entry(exe, args...))
}

func disable() error {
	if err := os.Remove(autostartFile()); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func shortcutExists() bool {
	_, err := os.Stat(filepath.Join(desktopDir(), "whatszori.desktop"))
	return err == nil
}

func createShortcut(exe string) error {
	p := filepath.Join(desktopDir(), "whatszori.desktop")
	if err := settings.WriteFileAtomic(p, entry(exe)); err != nil {
		return err
	}
	// desktops only run launchers marked executable
	return os.Chmod(p, 0o755)
}
