package services

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/whatszori/WhatsZori/internal/sticker"
)

func pngB64(t *testing.T, c color.Color) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 64, 64))
	for y := range 64 {
		for x := range 64 {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func TestStickerPacks(t *testing.T) {
	s := NewStickers(nil, t.TempDir())
	p, err := s.CreatePack("  Cats ")
	if err != nil || p.Name != "Cats" || len(p.Stickers) != 0 {
		t.Fatalf("%+v %v", p, err)
	}
	a, err := s.AddTo(pngB64(t, color.NRGBA{255, 0, 0, 255}), p.ID)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := s.AddTo(pngB64(t, color.NRGBA{0, 0, 255, 255}), p.ID)
	if _, err := s.AddTo(pngB64(t, color.White), "../../etc"); err == nil {
		t.Error("added to a path outside the packs")
	}
	packs, _ := s.Packs()
	if len(packs) != 1 || len(packs[0].Stickers) != 2 || packs[0].Stickers[0].ID != a.ID || packs[0].Stickers[1].ID != b.ID {
		t.Fatalf("packs %+v", packs)
	}
	// My stickers stays the loose files only
	if mine, _ := s.Mine(); len(mine) != 0 {
		t.Errorf("mine = %+v", mine)
	}
	if err := s.RenamePack(p.ID, "Kittens"); err != nil {
		t.Fatal(err)
	}
	if err := s.Remove(a.ID); err != nil {
		t.Fatal(err)
	}
	packs, _ = s.Packs()
	if packs[0].Name != "Kittens" || len(packs[0].Stickers) != 1 {
		t.Fatalf("after rename/remove %+v", packs)
	}
	for _, bad := range []string{"packs/../x.webp", "packs/a/b/c.webp", "packs/" + p.ID + "/pack.json", "../x.webp"} {
		if _, ok := s.packSticker(bad); ok {
			t.Errorf("%q resolved", bad)
		}
	}
	if err := s.RemovePack(p.ID); err != nil {
		t.Fatal(err)
	}
	if packs, _ = s.Packs(); len(packs) != 0 {
		t.Errorf("left %+v", packs)
	}
}

func TestUnpackStickers(t *testing.T) {
	raw, _ := base64.StdEncoding.DecodeString(pngB64(t, color.NRGBA{0, 200, 0, 255}))
	webp, err := sticker.Prepare(raw)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, data := range map[string][]byte{"b.webp": webp, "a.webp": webp, "tray.png": raw, "evil.webp": []byte("not a webp")} {
		w, _ := zw.Create("pack/" + name)
		w.Write(data)
	}
	zw.Close()
	got, err := UnpackStickers(buf.Bytes(), []string{"b.webp", "missing.webp", "evil.webp"})
	if err != nil || len(got) != 1 {
		t.Fatalf("listed: %d %v", len(got), err)
	}
	got, _ = UnpackStickers(buf.Bytes(), nil)
	if len(got) != 2 {
		t.Errorf("unlisted: %d", len(got))
	}
	if _, err := UnpackStickers([]byte("nope"), nil); err == nil {
		t.Error("not a zip")
	}
	if sticker.SharedPackID("com.example.cats/1", "") != "wa-com.example.cats-1" ||
		sticker.SharedPackID("", "Котики") != sticker.SharedPackID("", "Котики") || sticker.SharedPackID("", "Котики") == "wa-" {
		t.Error("pack ids")
	}
}
