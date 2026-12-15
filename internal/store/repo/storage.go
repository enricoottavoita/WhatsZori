package repo

import (
	"context"
	"strings"
)

// MediaCleared is a file removed to free space: the message stays, with its thumbnail, and the
// file comes back from WhatsApp on demand while WhatsApp still has it.
const MediaCleared = "cleared"

// StorageKind groups message kinds the way Settings → Storage shows them.
func StorageKind(kind string) string {
	switch kind {
	case KindImage:
		return "photos"
	case KindVideo, KindRound, KindGif:
		return "videos"
	case KindVoice, KindAudio:
		return "audio"
	case KindSticker:
		return "stickers"
	}
	return "documents"
}

// StoredFile is one downloaded attachment.
type StoredFile struct {
	ChatJID string
	Kind    string
	Path    string
}

// StoredFiles lists every attachment that's on disk.
func StoredFiles(ctx context.Context, q DBTX) ([]StoredFile, error) {
	rows, err := q.QueryContext(ctx, `SELECT m.chat_jid, m.kind, md.local_path FROM media md
		JOIN messages m ON m.pk = md.message_pk
		WHERE md.state = 'local' AND md.local_path <> ''
		UNION ALL
		SELECT m.chat_jid, m.kind, md.sound_local_path FROM media md
		JOIN messages m ON m.pk = md.message_pk
		WHERE md.sound_local_path <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []StoredFile
	for rows.Next() {
		var f StoredFile
		if err := rows.Scan(&f.ChatJID, &f.Kind, &f.Path); err != nil {
			return nil, err
		}
		f.Kind = StorageKind(f.Kind)
		out = append(out, f)
	}
	return out, rows.Err()
}

// ClearMedia forgets the downloaded files of chat ("" = every chat) from messages sent before
// `before` (ms; 0 = any time), of these storage kinds (none = all). The messages stay. It returns
// the files that were in use; the caller deletes the ones nothing else points at.
func ClearMedia(ctx context.Context, q DBTX, chat string, before int64, kinds []string) ([]string, error) {
	want := map[string]bool{}
	for _, k := range kinds {
		want[strings.TrimSpace(k)] = true
	}
	rows, err := q.QueryContext(ctx, `SELECT md.message_pk, m.kind, md.local_path FROM media md
		JOIN messages m ON m.pk = md.message_pk
		WHERE md.state = 'local' AND md.local_path <> ''
			AND (?1 = '' OR m.chat_jid = ?1) AND (?2 = 0 OR m.ts < ?2)`, chat, before)
	if err != nil {
		return nil, err
	}
	type hit struct {
		pk   int64
		path string
	}
	var hits []hit
	for rows.Next() {
		var h hit
		var kind string
		if err := rows.Scan(&h.pk, &kind, &h.path); err != nil {
			rows.Close()
			return nil, err
		}
		if len(want) == 0 || want[StorageKind(kind)] {
			hits = append(hits, h)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var files []string
	for _, h := range hits {
		var sound string
		_ = q.QueryRowContext(ctx, `SELECT sound_local_path FROM media WHERE message_pk = ?`, h.pk).Scan(&sound)
		if _, err := q.ExecContext(ctx, `UPDATE media SET state = 'cleared', local_path = '', sound_local_path = '' WHERE message_pk = ?`, h.pk); err != nil {
			return files, err
		}
		files = append(files, h.path)
		if sound != "" {
			files = append(files, sound)
		}
	}
	return files, nil
}
