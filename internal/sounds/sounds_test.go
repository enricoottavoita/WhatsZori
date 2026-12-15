package sounds

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func TestBuiltinsAreWAV(t *testing.T) {
	for _, b := range builtins {
		f, err := parseWAV(b.wav())
		if err != nil {
			t.Fatalf("%s: %v", b.id, err)
		}
		if f.durationMS() < 50 || f.durationMS() > 2000 {
			t.Errorf("%s lasts %d ms", b.id, f.durationMS())
		}
	}
}

func TestLibrary(t *testing.T) {
	dir := t.TempDir()
	l, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.Add("x", []byte("not a wav at all, clearly, no header here at all......")); err == nil {
		t.Error("took something that isn't a WAV")
	}
	wav := encodeWAV(make([]float64, rate/10), rate)
	info, err := l.Add("  My sound  ", wav)
	if err != nil {
		t.Fatal(err)
	}
	if info.Name != "My sound" || info.Duration != 100 || info.Builtin {
		t.Errorf("info = %+v", info)
	}
	if got, err := l.WAV(info.ID); err != nil || !bytes.Equal(got, wav) {
		t.Fatalf("read back: %v", err)
	}
	if err := l.SetStickerSound("abcd", info.ID); err != nil {
		t.Fatal(err)
	}
	if err := l.SetStickerSound("abcd", "nope"); err == nil {
		t.Error("gave a sticker a sound that doesn't exist")
	}

	// it's all there after a restart
	l2, _ := Open(dir)
	if !l2.Has(info.ID) || l2.StickerSounds()["abcd"] != info.ID || l2.Bytes() != int64(len(wav)) {
		t.Fatalf("not kept: %+v", l2.List())
	}
	if err := l2.Remove(info.ID); err != nil {
		t.Fatal(err)
	}
	if l2.Has(info.ID) || len(l2.StickerSounds()) != 0 {
		t.Error("removed sound still around")
	}
	if _, err := os.Stat(filepath.Join(dir, info.ID+".wav")); !os.IsNotExist(err) {
		t.Error("file left behind")
	}
	if len(l2.List()) != len(builtins) {
		t.Errorf("list = %d", len(l2.List()))
	}
}

func TestBuiltinsSoundSane(t *testing.T) {
	for _, b := range builtins {
		s := render(b.notes, b.wet)
		var peak, sum float64
		for _, x := range s {
			if math.IsNaN(x) || math.IsInf(x, 0) {
				t.Fatalf("%s: not a number", b.id)
			}
			peak = max(peak, math.Abs(x))
			sum += x * x
		}
		if peak > 0.81 || peak < 0.2 {
			t.Errorf("%s: peak %.2f", b.id, peak)
		}
		if dir := os.Getenv("WZ_DUMP_SOUNDS"); dir != "" {
			_ = os.WriteFile(filepath.Join(dir, b.id+".wav"), b.wav(), 0o644)
		}
	}
}
