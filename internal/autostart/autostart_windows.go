package autostart

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	runKey  = `Software\Microsoft\Windows\CurrentVersion\Run`
	runName = "WhatsZori"
)

func supported() bool         { return true }
func shortcutSupported() bool { return true }

func enabled() (on, tray bool) {
	k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.QUERY_VALUE)
	if err != nil {
		return false, false
	}
	defer k.Close()
	v, _, err := k.GetStringValue(runName)
	if err != nil || v == "" {
		return false, false
	}
	return true, strings.Contains(v, TrayFlag)
}

func enable(exe string, tray bool) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	cmd := `"` + exe + `"`
	if tray {
		cmd += " " + TrayFlag
	}
	return k.SetStringValue(runName, cmd)
}

func disable() error {
	k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return nil
	}
	defer k.Close()
	if err := k.DeleteValue(runName); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}

func shortcutPath() (string, error) {
	desk, err := windows.KnownFolderPath(windows.FOLDERID_Desktop, windows.KF_FLAG_DEFAULT)
	if err != nil {
		return "", err
	}
	return filepath.Join(desk, "WhatsZori.lnk"), nil
}

func shortcutExists() bool {
	p, err := shortcutPath()
	if err != nil {
		return false
	}
	_, err = os.Stat(p)
	return err == nil
}

// The shell link is made through COM by hand (IShellLinkW, IPersistFile), the vtable slots
// counted from the Windows SDK headers.
var (
	ole32            = windows.NewLazySystemDLL("ole32.dll")
	coCreateInstance = ole32.NewProc("CoCreateInstance")

	clsidShellLink  = windows.GUID{Data1: 0x00021401, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIShellLinkW  = windows.GUID{Data1: 0x000214F9, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIPersistFile = windows.GUID{Data1: 0x0000010B, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
)

const (
	clsctxInproc = 0x1

	slotQueryInterface      = 0
	slotRelease             = 2
	slotSetDescription      = 7
	slotSetWorkingDirectory = 9
	slotSetIconLocation     = 17
	slotSetPath             = 20
	slotPersistSave         = 6
)

func comCall(obj unsafe.Pointer, slot int, args ...uintptr) uintptr {
	vtbl := *(*unsafe.Pointer)(obj)
	fn := *(*uintptr)(unsafe.Add(vtbl, uintptr(slot)*unsafe.Sizeof(uintptr(0))))
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{uintptr(obj)}, args...)...)
	return r
}

func createShortcut(exe string) error {
	path, err := shortcutPath()
	if err != nil {
		return err
	}
	return writeLink(exe, path)
}

// writeLink saves a .lnk at path that starts exe.
func writeLink(exe, path string) error {
	// the strings handed to COM stay referenced until it's done with them
	var keep [][]uint16
	defer runtime.KeepAlive(&keep)
	wstr := func(s string) uintptr {
		p, _ := windows.UTF16FromString(s)
		keep = append(keep, p)
		return uintptr(unsafe.Pointer(&p[0]))
	}
	// COM wants the same thread from start to end
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err == nil {
		defer windows.CoUninitialize()
	}
	var link unsafe.Pointer
	if r, _, _ := coCreateInstance.Call(uintptr(unsafe.Pointer(&clsidShellLink)), 0, clsctxInproc,
		uintptr(unsafe.Pointer(&iidIShellLinkW)), uintptr(unsafe.Pointer(&link))); r != 0 || link == nil {
		return errors.New("Windows couldn't make the shortcut")
	}
	defer comCall(link, slotRelease)
	comCall(link, slotSetPath, wstr(exe))
	comCall(link, slotSetWorkingDirectory, wstr(filepath.Dir(exe)))
	comCall(link, slotSetIconLocation, wstr(exe), 0)
	comCall(link, slotSetDescription, wstr("WhatsZori"))
	var file unsafe.Pointer
	if r := comCall(link, slotQueryInterface, uintptr(unsafe.Pointer(&iidIPersistFile)), uintptr(unsafe.Pointer(&file))); r != 0 || file == nil {
		return errors.New("Windows couldn't save the shortcut")
	}
	defer comCall(file, slotRelease)
	if r := comCall(file, slotPersistSave, wstr(path), 1); r != 0 {
		return errors.New("Windows couldn't save the shortcut")
	}
	return nil
}
