package services

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"

	"github.com/whatszori/WhatsZori/internal/assets"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/settings"
	"github.com/whatszori/WhatsZori/internal/sticker"
	"github.com/whatszori/WhatsZori/internal/store/repo"
	"github.com/whatszori/WhatsZori/internal/themes"
	"github.com/whatszori/WhatsZori/internal/wa"
)

// Sticker packs live in <stickers>/packs/<id>/: the WebP files and pack.json (name, publisher,
// order). A pack comes from a chat (someone shared one) or is made here and filled by hand.
// Their stickers' ids are "packs/<id>/<file>".

const (
	packsDir   = "packs"
	packMeta   = "pack.json"
	maxPacks   = 200
	maxPerPack = 120
	// a shared pack's zip
	maxPackZip = 40 << 20
)

type packFile struct {
	Name      string   `json:"name"`
	Publisher string   `json:"publisher,omitempty"`
	Created   int64    `json:"created"`
	Order     []string `json:"order,omitempty"`
}

func (s *Stickers) packDir(id string) (string, error) {
	if !assets.ValidPluginID(id) {
		return "", errors.New("no such sticker pack")
	}
	return filepath.Join(s.dir, packsDir, id), nil
}

func readPack(dir string) (packFile, error) {
	var p packFile
	raw, err := os.ReadFile(filepath.Join(dir, packMeta))
	if err != nil {
		return p, err
	}
	err = json.Unmarshal(raw, &p)
	return p, err
}

func writePack(dir string, p packFile) error {
	raw, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	return settings.WriteFileAtomic(filepath.Join(dir, packMeta), raw)
}

func packStickerRef(pack, name string) domain.Sticker {
	id := packsDir + "/" + pack + "/" + name
	return domain.Sticker{ID: id, URL: assets.StickersPrefix + id}
}

func (s *Stickers) packOf(id string) (domain.StickerPack, error) {
	dir, err := s.packDir(id)
	if err != nil {
		return domain.StickerPack{}, err
	}
	meta, err := readPack(dir)
	if err != nil {
		return domain.StickerPack{}, errors.New("no such sticker pack")
	}
	entries, _ := os.ReadDir(dir)
	have := map[string]bool{}
	for _, e := range entries {
		if !e.IsDir() && strings.EqualFold(filepath.Ext(e.Name()), ".webp") && assets.ValidPluginID(e.Name()) {
			have[e.Name()] = true
		}
	}
	out := domain.StickerPack{ID: id, Name: meta.Name, Publisher: meta.Publisher, Stickers: []domain.Sticker{}}
	add := func(name string) {
		if have[name] {
			delete(have, name)
			out.Stickers = append(out.Stickers, packStickerRef(id, name))
		}
	}
	for _, name := range meta.Order {
		add(name)
	}
	rest := make([]string, 0, len(have))
	for name := range have {
		rest = append(rest, name)
	}
	sort.Strings(rest)
	for _, name := range rest {
		add(name)
	}
	return out, nil
}

// Packs lists the sticker packs, oldest first (the order their tabs keep).
func (s *Stickers) Packs() ([]domain.StickerPack, error) {
	entries, err := os.ReadDir(filepath.Join(s.dir, packsDir))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	type item struct {
		p  domain.StickerPack
		at int64
	}
	var items []item
	for _, e := range entries {
		if !e.IsDir() || !assets.ValidPluginID(e.Name()) {
			continue
		}
		p, err := s.packOf(e.Name())
		if err != nil {
			continue
		}
		meta, _ := readPack(filepath.Join(s.dir, packsDir, e.Name()))
		items = append(items, item{p, meta.Created})
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].at < items[j].at })
	out := make([]domain.StickerPack, len(items))
	for i, it := range items {
		out[i] = it.p
	}
	return out, nil
}

func (s *Stickers) countPacks() int {
	entries, _ := os.ReadDir(filepath.Join(s.dir, packsDir))
	return len(entries)
}

// CreatePack makes an empty pack to fill with AddTo.
func (s *Stickers) CreatePack(name string) (domain.StickerPack, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 64 {
		return domain.StickerPack{}, errors.New("the name can be 1 to 64 characters")
	}
	if s.countPacks() >= maxPacks {
		return domain.StickerPack{}, errors.New("that's a lot of packs already; remove some first")
	}
	id := sticker.PackID("my-", fmt.Sprintf("%d", time.Now().UnixNano()))
	dir, _ := s.packDir(id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return domain.StickerPack{}, err
	}
	if err := writePack(dir, packFile{Name: name, Created: time.Now().UnixMilli()}); err != nil {
		return domain.StickerPack{}, err
	}
	return s.packOf(id)
}

// RenamePack changes a pack's name.
func (s *Stickers) RenamePack(id, name string) error {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 64 {
		return errors.New("the name can be 1 to 64 characters")
	}
	dir, err := s.packDir(id)
	if err != nil {
		return err
	}
	meta, err := readPack(dir)
	if err != nil {
		return errors.New("no such sticker pack")
	}
	meta.Name = name
	return writePack(dir, meta)
}

// RemovePack deletes a pack and its stickers.
func (s *Stickers) RemovePack(id string) error {
	dir, err := s.packDir(id)
	if err != nil {
		return err
	}
	if _, err := readPack(dir); err != nil {
		return nil
	}
	return os.RemoveAll(dir)
}

// AddTo makes a sticker from a picture (base64) and puts it in a pack ("" = My stickers).
func (s *Stickers) AddTo(data, pack string) (domain.Sticker, error) {
	if pack == "" {
		return s.Add(data)
	}
	dir, err := s.packDir(pack)
	if err != nil {
		return domain.Sticker{}, err
	}
	meta, err := readPack(dir)
	if err != nil {
		return domain.Sticker{}, errors.New("no such sticker pack")
	}
	if len(meta.Order) >= maxPerPack {
		return domain.Sticker{}, fmt.Errorf("a pack holds up to %d stickers", maxPerPack)
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return domain.Sticker{}, sticker.ErrNotImage
	}
	webp, err := sticker.Prepare(raw)
	if err != nil {
		return domain.Sticker{}, err
	}
	name := themes.Hash(webp) + ".webp"
	if err := os.WriteFile(filepath.Join(dir, name), webp, 0o644); err != nil {
		return domain.Sticker{}, err
	}
	if !slices.Contains(meta.Order, name) {
		meta.Order = append(meta.Order, name)
		if err := writePack(dir, meta); err != nil {
			return domain.Sticker{}, err
		}
	}
	return packStickerRef(pack, name), nil
}

// packSticker resolves "packs/<id>/<file>" to its path.
func (s *Stickers) packSticker(id string) (string, bool) {
	parts := strings.Split(id, "/")
	if len(parts) != 3 || parts[0] != packsDir || !assets.ValidPluginID(parts[1]) || !assets.ValidPluginID(parts[2]) ||
		!strings.EqualFold(filepath.Ext(parts[2]), ".webp") {
		return "", false
	}
	return filepath.Join(s.dir, packsDir, parts[1], parts[2]), true
}

// SaveSharedPack keeps the sticker pack shared in message pk among ours.
func (s *Stickers) SaveSharedPack(pk string) (domain.StickerPack, error) {
	n, err := parsePK(pk)
	if err != nil {
		return domain.StickerPack{}, err
	}
	ctx, cancel := call()
	defer cancel()
	row, err := repo.GetMessage(ctx, s.c().DB, n)
	if err != nil {
		return domain.StickerPack{}, err
	}
	m := repo.StickerPackMessage(row.Raw)
	if m == nil {
		return domain.StickerPack{}, errors.New("that message isn't a sticker pack")
	}
	id := sticker.SharedPackID(m.GetStickerPackID(), m.GetName())
	if p, err := s.packOf(id); err == nil {
		return p, nil
	}
	if s.countPacks() >= maxPacks {
		return domain.StickerPack{}, errors.New("that's a lot of packs already; remove some first")
	}
	if m.GetFileLength() > maxPackZip {
		return domain.StickerPack{}, errors.New("the pack is too big")
	}
	cli, err := s.c().Mgr.Ready()
	if err != nil {
		return domain.StickerPack{}, err
	}
	data, err := cli.DownloadMedia(ctx, wa.MediaRef{DirectPath: m.GetDirectPath(), MediaKey: m.GetMediaKey(),
		FileSHA256: m.GetFileSHA256(), FileEncSHA256: m.GetFileEncSHA256(), MediaType: whatsmeow.MediaStickerPack})
	if err != nil {
		return domain.StickerPack{}, fmt.Errorf("couldn't download the pack: %w", err)
	}
	var want []string
	for _, st := range m.GetStickers() {
		if !st.GetIsLottie() && st.GetFileName() != "" {
			want = append(want, st.GetFileName())
		}
	}
	files, err := UnpackStickers(data, want)
	if err != nil {
		return domain.StickerPack{}, err
	}
	meta := packFile{Name: firstNonEmpty(m.GetName(), "Stickers"), Publisher: m.GetPublisher(), Created: time.Now().UnixMilli()}
	if err := s.writeNewPack(id, meta, files); err != nil {
		return domain.StickerPack{}, err
	}
	return s.packOf(id)
}

// writeNewPack writes the pack beside its place and moves it in, so a half-written one never shows.
func (s *Stickers) writeNewPack(id string, meta packFile, files [][]byte) error {
	dir, err := s.packDir(id)
	if err != nil {
		return err
	}
	tmp := dir + ".part"
	_ = os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return err
	}
	fail := func(err error) error {
		_ = os.RemoveAll(tmp)
		return err
	}
	for _, f := range files {
		name := themes.Hash(f) + ".webp"
		if err := os.WriteFile(filepath.Join(tmp, name), f, 0o644); err != nil {
			return fail(err)
		}
		if !slices.Contains(meta.Order, name) {
			meta.Order = append(meta.Order, name)
		}
	}
	if err := writePack(tmp, meta); err != nil {
		return fail(err)
	}
	if err := os.Rename(tmp, dir); err != nil {
		return fail(err)
	}
	return nil
}

// UnpackStickers reads the WebP stickers out of a pack's zip: the files named in want (in that
// order), or every .webp when the message didn't list them. Lottie and oversized ones are left out.
func UnpackStickers(data []byte, want []string) ([][]byte, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("the pack isn't a zip")
	}
	byName := map[string]*zip.File{}
	var names []string
	for _, f := range zr.File {
		base := path.Base(f.Name)
		if f.FileInfo().IsDir() || !strings.EqualFold(path.Ext(base), ".webp") {
			continue
		}
		byName[base] = f
		names = append(names, base)
	}
	if len(want) == 0 {
		sort.Strings(names)
		want = names
	}
	var out [][]byte
	for _, name := range want {
		f := byName[path.Base(name)]
		if f == nil || f.UncompressedSize64 > sticker.MaxBytes {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			continue
		}
		b, err := io.ReadAll(io.LimitReader(rc, sticker.MaxBytes+1))
		rc.Close()
		if err != nil || len(b) > sticker.MaxBytes || !sticker.IsWebP(b) {
			continue
		}
		out = append(out, b)
		if len(out) >= maxPerPack {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no stickers WhatsZori can show in this pack")
	}
	return out, nil
}
