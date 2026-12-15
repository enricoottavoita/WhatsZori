package sounds

import (
	"net/http"
	"strings"
	"sync"
)

// The app's library; the notification code plays from it without carrying it around.
var (
	defMu  sync.Mutex
	defLib *Library
)

// SetDefault makes l the library Play and the handler use.
func SetDefault(l *Library) {
	defMu.Lock()
	defLib = l
	defMu.Unlock()
}

// Default is the app's library (nil before startup).
func Default() *Library {
	defMu.Lock()
	defer defMu.Unlock()
	return defLib
}

// Play plays sound id for a notification. False means it's not one of ours (System, empty, or
// gone): the caller lets the system make its usual sound.
func Play(id string) bool {
	if id == "" || id == System {
		return false
	}
	l := Default()
	if l == nil {
		return false
	}
	wav, err := l.WAV(id)
	if err != nil {
		return false
	}
	return playWAV(wav)
}

// Handler serves /wz-sound/<id> as WAV, for the settings' preview and stickers' sounds.
func Handler(prefix string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimPrefix(r.URL.Path, prefix)
		l := Default()
		if l == nil || strings.ContainsAny(id, "/\\.") {
			http.NotFound(w, r)
			return
		}
		wav, err := l.WAV(id)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		h.Set("Content-Type", "audio/wav")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "no-cache")
		_, _ = w.Write(wav)
	})
}
