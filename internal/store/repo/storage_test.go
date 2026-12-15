package repo_test

import (
	"context"
	"testing"

	"github.com/whatszori/WhatsZori/internal/store/repo"
)

func TestClearMedia(t *testing.T) {
	ctx := context.Background()
	db := openDB(t)
	add := func(chat, id string, ts int64, kind, path string) int64 {
		pk := insert(t, db, chat, id, ts, "")
		if _, err := db.ExecContext(ctx, `UPDATE messages SET kind = ? WHERE pk = ?`, kind, pk); err != nil {
			t.Fatal(err)
		}
		if err := repo.UpsertMedia(ctx, db, repo.MediaRow{MessagePK: pk, MediaType: "image", DirectPath: "/x", LocalPath: path, State: repo.MediaLocal}); err != nil {
			t.Fatal(err)
		}
		if err := repo.SetMediaLocal(ctx, db, pk, path); err != nil {
			t.Fatal(err)
		}
		return pk
	}
	oldPhoto := add("a@s.whatsapp.net", "1", 1000, repo.KindImage, "aa/1.jpg")
	newPhoto := add("a@s.whatsapp.net", "2", 9000, repo.KindImage, "aa/2.jpg")
	oldVideo := add("a@s.whatsapp.net", "3", 1000, repo.KindVideo, "aa/3.mp4")
	other := add("b@s.whatsapp.net", "4", 1000, repo.KindImage, "aa/1.jpg")

	all, _ := repo.StoredFiles(ctx, db)
	if len(all) != 4 {
		t.Fatalf("stored = %d", len(all))
	}
	// chat a, photos only, older than 5000
	files, err := repo.ClearMedia(ctx, db, "a@s.whatsapp.net", 5000, []string{"photos"})
	if err != nil || len(files) != 1 || files[0] != "aa/1.jpg" {
		t.Fatalf("files = %v, %v", files, err)
	}
	state := func(pk int64) string {
		m, _ := repo.GetMedia(ctx, db, pk)
		return m.State
	}
	if state(oldPhoto) != repo.MediaCleared || state(newPhoto) != repo.MediaLocal || state(oldVideo) != repo.MediaLocal {
		t.Errorf("states %s %s %s", state(oldPhoto), state(newPhoto), state(oldVideo))
	}
	// the same file is still used by chat b, so it must stay on disk
	if used, _ := repo.FileInUse(ctx, db, "aa/1.jpg"); !used || state(other) != repo.MediaLocal {
		t.Error("a shared file looks unused")
	}
	// everything, everywhere
	files, _ = repo.ClearMedia(ctx, db, "", 0, nil)
	if len(files) != 3 {
		t.Errorf("cleared %v", files)
	}
	if rest, _ := repo.StoredFiles(ctx, db); len(rest) != 0 {
		t.Errorf("left %d", len(rest))
	}
}
