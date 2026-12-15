//go:build !windows

package app

import "github.com/wailsapp/wails/v3/pkg/application"

// setMemoryTarget: WebKit has no such setting.
func setMemoryTarget(*application.WebviewWindow, bool) {}
