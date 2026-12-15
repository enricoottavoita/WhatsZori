package app

import (
	"log/slog"
	"reflect"
	"sync"
	"syscall"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

// WebView2's memory target (ICoreWebView2_19.MemoryUsageTargetLevel): "low" makes the browser
// drop caches and compact the page's memory while nobody is looking at it. Wails keeps the
// ICoreWebView2 inside unexported fields, so it's read by reflection and the COM method called
// here. Wails is pinned (go.mod); if its layout ever changes this finds nothing and does nothing.

var iidWebView2_19 = windows.GUID{Data1: 0x6921f954, Data2: 0x79b0, Data3: 0x437f, Data4: [8]byte{0xa9, 0x97, 0xc8, 0x58, 0x11, 0x89, 0x7c, 0x68}}

// vtable slots: IUnknown is 0-2; ICoreWebView2 through _18 make 119 in all (counted from Wails'
// own bindings), then _19's get_ and put_MemoryUsageTargetLevel
const (
	slotQueryInterface = 0
	slotRelease        = 2
	slotGetMemTarget   = 119
	slotPutMemTarget   = 120
)

var memTargetOff struct {
	sync.Once
	broken bool
}

// coreWebView reads window.impl.chromium.webview (a *ICoreWebView2) by reflection.
func coreWebView(w *application.WebviewWindow) (p unsafe.Pointer) {
	if w == nil {
		return nil
	}
	defer func() {
		if recover() != nil {
			p = nil
		}
	}()
	impl := reflect.ValueOf(w).Elem().FieldByName("impl")
	if !impl.IsValid() || impl.IsNil() {
		return nil
	}
	win := impl.Elem()
	if win.Kind() != reflect.Pointer || win.IsNil() {
		return nil
	}
	chromium := win.Elem().FieldByName("chromium")
	if !chromium.IsValid() || chromium.IsNil() {
		return nil
	}
	wv := chromium.Elem().FieldByName("webview")
	if !wv.IsValid() || wv.Kind() != reflect.Pointer || wv.IsNil() {
		return nil
	}
	return wv.UnsafePointer()
}

// comCall calls a COM method by its vtable slot.
func comCall(obj unsafe.Pointer, slot int, args ...uintptr) uintptr {
	vtbl := *(*unsafe.Pointer)(obj)
	fn := *(*uintptr)(unsafe.Add(vtbl, slot*int(unsafe.Sizeof(uintptr(0)))))
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{uintptr(obj)}, args...)...)
	return r
}

// setMemoryTarget asks the window's webview to keep its memory low (or back to normal).
// Main thread only.
func setMemoryTarget(w *application.WebviewWindow, low bool) {
	if memTargetOff.broken {
		return
	}
	wv := coreWebView(w)
	if wv == nil {
		return
	}
	var wv19 unsafe.Pointer
	if hr := comCall(wv, slotQueryInterface, uintptr(unsafe.Pointer(&iidWebView2_19)), uintptr(unsafe.Pointer(&wv19))); hr != 0 || wv19 == nil {
		// an older WebView2 runtime: nothing to set
		return
	}
	defer comCall(wv19, slotRelease)
	// first time: check the slot by reading the level back
	ok := true
	memTargetOff.Do(func() {
		var level int32 = -1
		if hr := comCall(wv19, slotGetMemTarget, uintptr(unsafe.Pointer(&level))); hr != 0 || (level != 0 && level != 1) {
			ok = false
			memTargetOff.broken = true
			slog.Warn("webview memory target unavailable", "hr", hr, "level", level)
		}
	})
	if !ok {
		return
	}
	var level uintptr
	if low {
		level = 1
	}
	if hr := comCall(wv19, slotPutMemTarget, level); hr != 0 {
		slog.Debug("webview memory target", "hr", hr)
	}
}
