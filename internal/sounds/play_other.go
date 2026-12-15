//go:build !windows

package sounds

// Elsewhere the system's notification makes the sound.
func playWAV([]byte) bool { return false }

// PlaySystem: the system's notification makes its own sound.
func PlaySystem() {}
