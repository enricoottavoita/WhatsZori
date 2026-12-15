package repo

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"unicode"

	"github.com/whatszori/WhatsZori/internal/domain"
)

// ftsQuery turns what the user typed into an FTS5 query: every word is a quoted prefix term, so
// punctuation can't be read as FTS syntax and "hel wor" finds "hello world".
func ftsQuery(s string) string {
	words := strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) })
	var terms []string
	for _, w := range words {
		variants := yoVariants(w)
		parts := make([]string, len(variants))
		for i, v := range variants {
			parts[i] = `"` + strings.ReplaceAll(v, `"`, `""`) + `"*`
		}
		if len(parts) == 1 {
			terms = append(terms, parts[0])
		} else {
			terms = append(terms, "("+strings.Join(parts, " OR ")+")")
		}
	}
	return strings.Join(terms, " ")
}

// yoVariants spells a word with every е/ё swapped both ways ("елка" -> елка, ёлка): SQLite's
// tokenizer only folds Latin accents, and people rarely type ё. At most 8 spellings.
func yoVariants(w string) []string {
	out := []string{""}
	for _, r := range w {
		var opts []rune
		switch r {
		case 'е', 'ё':
			opts = []rune{'е', 'ё'}
		case 'Е', 'Ё':
			opts = []rune{'Е', 'Ё'}
		default:
			opts = []rune{r}
		}
		if len(opts) > 1 && len(out) >= 8 {
			opts = opts[:1]
		}
		next := make([]string, 0, len(out)*len(opts))
		for _, o := range out {
			for _, c := range opts {
				next = append(next, o+string(c))
			}
		}
		out = next
	}
	return out
}

// Search finds messages matching query, newest first; chat narrows it to one chat ("" = all).
func (v View) Search(ctx context.Context, q DBTX, query, chat string, limit int) ([]domain.SearchHit, error) {
	fq := ftsQuery(query)
	if fq == "" {
		return []domain.SearchHit{}, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := scanMessages(q.QueryContext(ctx, `
		SELECT `+prefixed("m.", msgCols)+` FROM messages_fts f JOIN messages m ON m.pk = f.rowid
		WHERE messages_fts MATCH ?1 AND (?2 = '' OR m.chat_jid = ?2)
			-- a hidden chat is searched only from inside it
			AND (?2 <> '' OR m.chat_jid NOT IN (SELECT jid FROM chats WHERE hidden = 1))
		ORDER BY m.ts DESC, m.pk DESC LIMIT ?3`, fq, chat, limit))
	if err != nil {
		return nil, err
	}
	msgs, err := v.Messages(ctx, q, rows)
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	out := make([]domain.SearchHit, 0, len(msgs))
	for _, m := range msgs {
		name, ok := names[m.ChatJID]
		if !ok {
			if c, err := GetChat(ctx, q, m.ChatJID); err == nil {
				if dto, err := v.Chat(ctx, q, c); err == nil {
					name = dto.Name
				}
			}
			names[m.ChatJID] = name
		}
		out = append(out, domain.SearchHit{ChatJID: m.ChatJID, ChatName: name, Message: m})
	}
	return out, nil
}

func prefixed(p, cols string) string {
	parts := strings.Split(cols, ",")
	for i, c := range parts {
		parts[i] = p + strings.TrimSpace(c)
	}
	return strings.Join(parts, ", ")
}

func (v View) ChatInfo(ctx context.Context, q DBTX, jid string) (domain.ChatInfo, error) {
	c, err := GetChat(ctx, q, jid)
	noChat := false
	if errors.Is(err, ErrNotFound) && !strings.HasSuffix(jid, "@g.us") {
		// a group member we never talked to directly
		c, noChat = ChatRow{JID: jid}, true
	} else if err != nil {
		return domain.ChatInfo{}, err
	}
	info := domain.ChatInfo{JID: jid, RecentMedia: []domain.MediaRef{}, NoChat: noChat, Name: c.Name}
	err = q.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(kind IN ('image', 'video', 'gif')), 0),
			COALESCE(SUM(kind = 'document'), 0),
			COALESCE(SUM(body LIKE '%http://%' OR body LIKE '%https://%'), 0),
			COALESCE(SUM(is_deleted = 1 AND raw IS NOT NULL), 0),
			COALESCE(SUM(edit_count > 0), 0)
		FROM messages WHERE chat_jid = ?`, jid).Scan(&info.MediaCount, &info.DocCount, &info.LinkCount, &info.DeletedKept, &info.Edited)
	if err != nil {
		return info, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT m.pk, m.kind, md.width, md.height, md.duration FROM messages m JOIN media md ON md.message_pk = m.pk
		WHERE m.chat_jid = ? AND m.kind IN ('image', 'video', 'gif') ORDER BY m.ts DESC LIMIT 6`, jid)
	if err != nil {
		return info, err
	}
	for rows.Next() {
		var pk int64
		var kind string
		var r domain.MediaRef
		if err := rows.Scan(&pk, &kind, &r.Width, &r.Height, &r.Duration); err != nil {
			rows.Close()
			return info, err
		}
		r.PK = strconv.FormatInt(pk, 10)
		r.Kind = UIKind(kind)
		info.RecentMedia = append(info.RecentMedia, r)
	}
	rows.Close()

	if !c.IsGroup {
		ct, _ := GetContact(ctx, q, jid)
		if info.Name == "" {
			info.Name = v.Name(ct, jid)
		}
		info.About = ct.About
		info.Phone = PhoneOf(jid)
		return info, nil
	}
	info.About = c.Description
	info.CreatedAt = c.CreatedAt
	if c.CreatedBy != "" {
		ct, _ := GetContact(ctx, q, c.CreatedBy)
		info.CreatedBy = v.Name(ct, c.CreatedBy)
	}
	ps, err := Participants(ctx, q, jid)
	if err != nil {
		return info, err
	}
	jids := make([]string, len(ps))
	for i, p := range ps {
		jids[i] = p.JID
	}
	contacts, err := ContactsFor(ctx, q, jids)
	if err != nil {
		return info, err
	}
	for _, p := range ps {
		info.Members = append(info.Members, domain.GroupMember{
			JID:     p.JID,
			Name:    v.Name(contacts[p.JID], p.JID),
			Phone:   PhoneOf(p.JID),
			IsMe:    p.JID == v.Me,
			IsAdmin: p.IsAdmin || p.IsSuperAdmin,
			IsOwner: p.IsSuperAdmin,
		})
	}
	return info, nil
}
