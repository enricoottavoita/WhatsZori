package sounds

import (
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	winmm     = windows.NewLazySystemDLL("winmm.dll")
	playSound = winmm.NewProc("PlaySoundW")

	// PlaySound reads an async in-memory sound while it plays: keep it alive until the next one
	playing   []byte
	playingMu sync.Mutex
)

const (
	sndAsync     = 0x0001
	sndNoDefault = 0x0002
	sndMemory    = 0x0004
	sndAlias     = 0x00010000
)

// PlaySystem plays the user's sound scheme entry for instant messages, so it sounds like (and is
// muted like) every other notification on the machine.
func PlaySystem() {
	for _, alias := range []string{"Notification.IM", "Notification.Default"} {
		p, err := windows.UTF16PtrFromString(alias)
		if err != nil {
			continue
		}
		if r, _, _ := playSound.Call(uintptr(unsafe.Pointer(p)), 0, sndAlias|sndAsync|sndNoDefault); r != 0 {
			return
		}
	}
}

func playWAV(wav []byte) bool {
	if len(wav) == 0 || playSound.Find() != nil {
		return false
	}
	playingMu.Lock()
	defer playingMu.Unlock()
	// stop the one before, then it's safe to let go of its bytes
	playSound.Call(0, 0, 0)
	playing = wav
	r, _, _ := playSound.Call(uintptr(unsafe.Pointer(&playing[0])), 0, sndMemory|sndAsync|sndNoDefault)
	return r != 0
}
