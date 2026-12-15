//go:build !linux

package app

// Windows draws its own badge (badge_windows.go); nothing extra here.
type launcherEntry struct{}

func newLauncherEntry(string) *launcherEntry { return &launcherEntry{} }
func (*launcherEntry) set(int)               {}
