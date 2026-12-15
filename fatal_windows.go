package main

import (
	"syscall"
	"unsafe"
)

// showFatal puts the error in a message box: the exe is built without a console, so a start
// that fails would otherwise just vanish.
func showFatal(msg string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	box := user32.NewProc("MessageBoxW")
	text, _ := syscall.UTF16PtrFromString(msg)
	title, _ := syscall.UTF16PtrFromString("WhatsZori couldn't start")
	const mbIconError = 0x10
	_, _, _ = box.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), mbIconError)
}
