//go:build !windows

package app

// Linux docks get the count from the launcher entry (launcher_linux.go); nothing to draw here.
type taskbarBadge struct{}

func newTaskbarBadge(*App) *taskbarBadge { return &taskbarBadge{} }
func (*taskbarBadge) set(int)            {}
func (*taskbarBadge) apply()             {}
