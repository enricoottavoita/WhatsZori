//go:build !linux

package notify

// NewFreedesktop: the freedesktop (D-Bus) notifications are Linux only; elsewhere the app uses
// Wails' or its own window, so this is never shown and D-Bus stays out of the binary.
func NewFreedesktop(entry, appName, icon string) Desktop { return Nop{} }
