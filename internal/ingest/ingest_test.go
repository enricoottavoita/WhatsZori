package ingest

import (
	"context"
	"database/sql"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	waStore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"github.com/whatszori/WhatsZori/internal/domain"
	evnames "github.com/whatszori/WhatsZori/internal/events"
	"github.com/whatszori/WhatsZori/internal/store"
	"github.com/whatszori/WhatsZori/internal/store/repo"
	"github.com/whatszori/WhatsZori/internal/wa"
)

var (
	me    = types.NewJID("10000000001", types.DefaultUserServer)
	alice = types.NewJID("491700000001", types.DefaultUserServer)
	bob   = types.NewJID("491700000002", types.DefaultUserServer)
	group = types.NewJID("120363000000000001", types.GroupServer)
)

// fakeClient only implements what ingest calls; anything else panics on the nil embedded interface.
type fakeClient struct {
	wa.Client
	real *whatsmeow.Client
}

func newFakeClient() *fakeClient {
	id := me
	return &fakeClient{real: whatsmeow.NewClient(&waStore.Device{ID: &id}, nil)}
}

func (f *fakeClient) OwnID() types.JID  { return me }
func (f *fakeClient) IsConnected() bool { return false }
func (f *fakeClient) ParseWebMessage(chat types.JID, m *waWeb.WebMessageInfo) (*events.Message, error) {
	return f.real.ParseWebMessage(chat, m)
}

type memLIDs struct {
	mu sync.Mutex
	m  map[types.JID]types.JID
}

func (l *memLIDs) PutManyLIDMappings(ctx context.Context, ms []waStore.LIDMapping) error {
	for _, m := range ms {
		l.PutLIDMapping(ctx, m.LID, m.PN)
	}
	return nil
}
func (l *memLIDs) PutLIDMapping(_ context.Context, lid, pn types.JID) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.m[lid] = pn
	return nil
}
func (l *memLIDs) GetPNForLID(_ context.Context, lid types.JID) (types.JID, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.m[lid], nil
}
func (l *memLIDs) GetLIDForPN(_ context.Context, pn types.JID) (types.JID, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for k, v := range l.m {
		if v == pn {
			return k, nil
		}
	}
	return types.EmptyJID, nil
}
func (l *memLIDs) GetManyLIDsForPNs(ctx context.Context, pns []types.JID) (map[types.JID]types.JID, error) {
	out := map[types.JID]types.JID{}
	for _, pn := range pns {
		if lid, _ := l.GetLIDForPN(ctx, pn); !lid.IsEmpty() {
			out[pn] = lid
		}
	}
	return out, nil
}

type rec struct {
	mu  sync.Mutex
	evs []namedEvent
}

func (r *rec) Emit(name string, data any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.evs = append(r.evs, namedEvent{name, data})
}

func (r *rec) take(name string) []any {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []any
	for _, e := range r.evs {
		if e.name == name {
			out = append(out, e.data)
		}
	}
	return out
}

func (r *rec) reset() {
	r.mu.Lock()
	r.evs = nil
	r.mu.Unlock()
}

type fakeMedia struct{ queued []int64 }

func (f *fakeMedia) Enqueue(pk int64) { f.queued = append(f.queued, pk) }
func (f *fakeMedia) Remove(string)    {}

type env struct {
	in     *Ingester
	db     *sql.DB
	rec    *rec
	lids   *memLIDs
	media  *fakeMedia
	policy domain.HistoryPolicy
}

func newEnv(t *testing.T) *env {
	t.Helper()
	db, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "whatszori.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	e := &env{db: db, rec: &rec{}, lids: &memLIDs{m: map[types.JID]types.JID{}}, media: &fakeMedia{},
		policy: domain.HistoryPolicy{KeepDeleted: true, KeepEditHistory: true, AutoDownload: true}}
	cli := newFakeClient()
	e.in = New(Options{
		DB:     db,
		JIDs:   wa.NewJIDs(func() waStore.LIDStore { return e.lids }),
		Emit:   e.rec,
		Policy: func() domain.HistoryPolicy { return e.policy },
		Client: func() wa.Client { return cli },
		Media:  e.media,
	})
	return e
}

var clock = time.Unix(1_750_000_000, 0)

func tick() time.Time {
	clock = clock.Add(time.Second)
	return clock
}

func info(chat, sender types.JID, id string) types.MessageInfo {
	return types.MessageInfo{
		MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: sender == me, IsGroup: chat.Server == types.GroupServer},
		ID:            id,
		PushName:      "Push " + sender.User,
		Timestamp:     tick(),
	}
}

func text(chat, sender types.JID, id, body string) *events.Message {
	return &events.Message{Info: info(chat, sender, id), Message: &waE2E.Message{Conversation: proto.String(body)}}
}

func revokeEvt(chat, revoker types.JID, targetID string, targetFromMe bool, participant string) *events.Message {
	key := &waCommon.MessageKey{ID: proto.String(targetID), FromMe: proto.Bool(targetFromMe), RemoteJID: proto.String(chat.String())}
	if participant != "" {
		key.Participant = proto.String(participant)
	}
	in := info(chat, revoker, "REVOKE-"+targetID+strconv.FormatInt(clock.Unix(), 10))
	in.Edit = types.EditAttributeSenderRevoke
	if participant != "" && participant != revoker.String() {
		in.Edit = types.EditAttributeAdminRevoke
	}
	return &events.Message{Info: in, Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: key,
	}}}
}

func editEvt(chat, editor types.JID, targetID, body string) *events.Message {
	at := tick()
	in := info(chat, editor, "EDIT-"+strconv.FormatInt(at.Unix(), 10))
	in.Edit = types.EditAttributeMessageEdit
	return &events.Message{Info: in, IsEdit: true, Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type:          waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
		Key:           &waCommon.MessageKey{ID: proto.String(targetID), RemoteJID: proto.String(chat.String()), FromMe: proto.Bool(editor == me)},
		EditedMessage: &waE2E.Message{Conversation: proto.String(body)},
		TimestampMS:   proto.Int64(at.UnixMilli()),
	}}}
}

func reactEvt(chat, sender types.JID, targetID, emoji string) *events.Message {
	at := tick()
	return &events.Message{Info: info(chat, sender, "R-"+strconv.FormatInt(at.UnixNano(), 10)), Message: &waE2E.Message{
		ReactionMessage: &waE2E.ReactionMessage{
			Key:               &waCommon.MessageKey{ID: proto.String(targetID), RemoteJID: proto.String(chat.String())},
			Text:              proto.String(emoji),
			SenderTimestampMS: proto.Int64(at.UnixMilli()),
		},
	}}
}

func (e *env) handle(t *testing.T, evt any) {
	t.Helper()
	if err := e.in.Handle(evt); err != nil {
		t.Fatalf("handle %T: %v", evt, err)
	}
}

func (e *env) msg(t *testing.T, chat types.JID, id string) repo.MessageRow {
	t.Helper()
	m, err := repo.GetMessageByID(context.Background(), e.db, chat.String(), id)
	if err != nil {
		t.Fatalf("message %s: %v", id, err)
	}
	return m
}

func TestNormalMessage(t *testing.T) {
	e := newEnv(t)
	e.handle(t, text(alice, alice, "M1", "hello there"))

	m := e.msg(t, alice, "M1")
	if m.Body != "hello there" || m.Kind != repo.KindText || m.FromMe || m.SenderJID != alice.String() || m.Raw == nil {
		t.Fatalf("row wrong: %+v", m)
	}
	c, _ := repo.GetChat(context.Background(), e.db, alice.String())
	if c.Unread != 1 || c.LastTS != m.TS {
		t.Errorf("chat wrong: %+v", c)
	}
	batches := e.rec.take(evnames.MsgBatch)
	if len(batches) != 1 || batches[0].(domain.MsgBatchEvent).Messages[0].Text != "hello there" {
		t.Fatalf("msg:batch wrong: %+v", batches)
	}
	if got := batches[0].(domain.MsgBatchEvent).Messages[0].SenderName; got != "Push "+alice.User {
		t.Errorf("sender name = %q, want the push name", got)
	}
	ups := e.rec.take(evnames.ChatUpdate)
	if len(ups) != 1 || ups[0].(domain.ChatUpdateEvent).Chat.Unread != 1 {
		t.Errorf("chat:update wrong: %+v", ups)
	}

	// a redelivery is a no-op
	e.rec.reset()
	again := text(alice, alice, "M1", "hello there")
	e.handle(t, again)
	if c, _ := repo.GetChat(context.Background(), e.db, alice.String()); c.Unread != 1 {
		t.Errorf("redelivery bumped unread to %d", c.Unread)
	}
}

func TestReplyAndMediaAndUnknown(t *testing.T) {
	e := newEnv(t)
	e.handle(t, text(group, alice, "Q1", "original"))
	reply := &events.Message{Info: info(group, bob, "R1"), Message: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
		Text:        proto.String("answer"),
		ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("Q1"), Participant: proto.String(alice.String())},
	}}}
	e.handle(t, reply)
	img := &events.Message{Info: info(group, bob, "IMG"), Message: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		Caption: proto.String("look"), Mimetype: proto.String("image/jpeg"), FileLength: proto.Uint64(1234),
		Width: proto.Uint32(640), Height: proto.Uint32(480), DirectPath: proto.String("/v/t62/x"), MediaKey: []byte{1, 2, 3},
		JPEGThumbnail: []byte{0xff, 0xd8},
	}}}
	e.handle(t, img)
	odd := &events.Message{Info: info(group, bob, "ODD"), Message: &waE2E.Message{OrderMessage: &waE2E.OrderMessage{OrderID: proto.String("x")}}}
	e.handle(t, odd)
	meta := &events.Message{Info: info(group, bob, "META"), Message: &waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{GroupID: proto.String("g")}}}
	e.handle(t, meta)

	ctx := context.Background()
	v := repo.View{Me: me.String()}
	rows, _, _ := repo.Page(ctx, e.db, group.String(), 0, 10)
	if len(rows) != 4 {
		t.Fatalf("got %d rows, want 4 (meta-only isn't stored): %+v", len(rows), rows)
	}
	dtos, err := v.Messages(ctx, e.db, rows)
	if err != nil {
		t.Fatal(err)
	}
	if dtos[1].ReplyTo == nil || dtos[1].ReplyTo.Text != "original" || dtos[1].ReplyTo.PK != dtos[0].PK {
		t.Errorf("reply not linked: %+v", dtos[1].ReplyTo)
	}
	if dtos[2].Kind != domain.KindImage || dtos[2].Media == nil || dtos[2].Media.Width != 640 || dtos[2].Text != "look" {
		t.Errorf("image wrong: %+v", dtos[2])
	}
	if len(e.media.queued) != 1 {
		t.Errorf("image not queued for auto-download: %v", e.media.queued)
	}
	if rows[3].Kind != repo.KindUnknown || rows[3].Raw == nil || dtos[3].Text == "" {
		t.Errorf("unknown type not kept with its raw proto: %+v", rows[3])
	}
}

func TestRevokeAfterOriginal(t *testing.T) {
	e := newEnv(t)
	e.handle(t, text(alice, alice, "M1", "secret"))
	e.rec.reset()
	e.handle(t, revokeEvt(alice, alice, "M1", false, ""))

	m := e.msg(t, alice, "M1")
	if !m.IsDeleted || m.Body != "secret" || m.Raw == nil || m.DeleteKind != "sender" || m.DeletedBy != alice.String() {
		t.Fatalf("revoke wrong: %+v", m)
	}
	dels := e.rec.take(evnames.MsgDeleted)
	if len(dels) != 1 || dels[0].(domain.MsgDeletedEvent).Purged {
		t.Fatalf("msg:deleted wrong: %+v", dels)
	}
	// revoking twice changes nothing
	e.rec.reset()
	e.handle(t, revokeEvt(alice, alice, "M1", false, ""))
	if len(e.rec.take(evnames.MsgDeleted)) != 0 {
		t.Error("second revoke emitted again")
	}
}

func TestRevokeByAdmin(t *testing.T) {
	e := newEnv(t)
	e.handle(t, text(group, alice, "G1", "rude"))
	e.handle(t, revokeEvt(group, bob, "G1", false, alice.String()))
	if m := e.msg(t, group, "G1"); m.DeleteKind != "admin" || m.DeletedBy != bob.String() {
		t.Fatalf("admin revoke wrong: %+v", m)
	}
}

func TestRevokeWithoutKeeping(t *testing.T) {
	e := newEnv(t)
	e.policy.KeepDeleted = false
	e.handle(t, text(alice, alice, "M1", "secret"))
	e.handle(t, revokeEvt(alice, alice, "M1", false, ""))
	m := e.msg(t, alice, "M1")
	if !m.IsDeleted || m.Body != "" || m.Raw != nil {
		t.Fatalf("content kept with keepDeleted off: %+v", m)
	}
	if dels := e.rec.take(evnames.MsgDeleted); len(dels) != 1 || !dels[0].(domain.MsgDeletedEvent).Purged {
		t.Fatalf("purged flag not set: %+v", dels)
	}
}

func TestRevokeBeforeOriginal(t *testing.T) {
	e := newEnv(t)
	e.handle(t, revokeEvt(alice, alice, "M1", false, ""))

	m := e.msg(t, alice, "M1")
	if !m.IsPlaceholder || !m.IsDeleted || m.Raw != nil || m.Kind != repo.KindUnknown {
		t.Fatalf("placeholder wrong: %+v", m)
	}
	dto, _ := repo.View{Me: me.String()}.Message(context.Background(), e.db, m.PK)
	if !dto.ContentUnknown || dto.Deleted == nil {
		t.Errorf("placeholder dto: %+v", dto)
	}

	e.rec.reset()
	orig := text(alice, alice, "M1", "now you see it")
	orig.Info.Timestamp = clock.Add(-time.Hour)
	e.handle(t, orig)

	m = e.msg(t, alice, "M1")
	if !m.IsPlaceholder || !m.IsDeleted || m.Body != "now you see it" || m.Raw == nil || m.TS != orig.Info.Timestamp.UnixMilli() {
		t.Fatalf("placeholder not filled (or flags cleared): %+v", m)
	}
	batches := e.rec.take(evnames.MsgBatch)
	if len(batches) != 1 {
		t.Fatalf("filled placeholder not emitted: %+v", batches)
	}
	got := batches[0].(domain.MsgBatchEvent).Messages[0]
	if got.ContentUnknown || got.Deleted == nil || got.Text != "now you see it" {
		t.Errorf("filled dto wrong: %+v", got)
	}
	if c, _ := repo.GetChat(context.Background(), e.db, alice.String()); c.Unread != 0 {
		t.Errorf("a revoked message counted as unread: %d", c.Unread)
	}
}

func TestEditChain(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	e.handle(t, text(alice, alice, "M1", "v0"))
	orig := e.msg(t, alice, "M1")
	for _, body := range []string{"v1", "v2", "v3"} {
		e.handle(t, editEvt(alice, alice, "M1", body))
	}
	m := e.msg(t, alice, "M1")
	if m.Body != "v3" || m.EditCount != 3 || m.EditedAt == 0 {
		t.Fatalf("after edits: %+v", m)
	}
	edits, _ := repo.Edits(ctx, e.db, m.PK)
	if len(edits) != 4 {
		t.Fatalf("got %d versions, want 4: %+v", len(edits), edits)
	}
	for i, ed := range edits {
		if ed.Version != i || ed.Body != "v"+strconv.Itoa(i) {
			t.Errorf("version %d = %+v", i, ed)
		}
	}
	if edits[0].EditedAt != orig.TS {
		t.Errorf("version 0 should carry the original time")
	}
	evs := e.rec.take(evnames.MsgEdited)
	if len(evs) != 3 || evs[2].(domain.MsgEditedEvent).EditCount != 3 {
		t.Errorf("msg:edited events: %+v", evs)
	}
}

func TestEditWithoutHistory(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	e.policy.KeepEditHistory = false
	e.handle(t, text(alice, alice, "M1", "v0"))
	e.handle(t, editEvt(alice, alice, "M1", "v1"))
	m := e.msg(t, alice, "M1")
	edits, _ := repo.Edits(ctx, e.db, m.PK)
	if m.Body != "v1" || m.EditCount != 1 || len(edits) != 0 {
		t.Fatalf("keepEditHistory off: body=%q count=%d edits=%d", m.Body, m.EditCount, len(edits))
	}
}

func TestEditFromWrongSenderIgnored(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	e.handle(t, text(group, alice, "G1", "alice wrote this"))
	e.rec.reset()
	e.handle(t, editEvt(group, bob, "G1", "bob says alice wrote this"))
	m := e.msg(t, group, "G1")
	edits, _ := repo.Edits(ctx, e.db, m.PK)
	if m.Body != "alice wrote this" || m.EditCount != 0 || len(edits) != 0 {
		t.Fatalf("foreign edit applied: %+v", m)
	}
	if len(e.rec.take(evnames.MsgEdited)) != 0 {
		t.Error("foreign edit emitted")
	}
	// and someone editing our own message isn't us either
	e.handle(t, text(group, me, "MINE", "mine"))
	e.handle(t, editEvt(group, bob, "MINE", "not mine"))
	if m := e.msg(t, group, "MINE"); m.Body != "mine" {
		t.Errorf("edit of my message by someone else applied")
	}
}

func TestReactions(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	e.handle(t, text(group, alice, "G1", "party?"))
	last := func() []domain.Reaction {
		evs := e.rec.take(evnames.MsgReaction)
		if len(evs) == 0 {
			t.Fatal("no msg:reaction")
		}
		return evs[len(evs)-1].(domain.MsgReactionEvent).Reactions
	}

	e.handle(t, reactEvt(group, bob, "G1", "👍"))
	if r := last(); len(r) != 1 || r[0].Emoji != "👍" || r[0].Count != 1 || r[0].Mine {
		t.Fatalf("add: %+v", r)
	}
	e.handle(t, reactEvt(group, me, "G1", "👍"))
	if r := last(); len(r) != 1 || r[0].Count != 2 || !r[0].Mine {
		t.Fatalf("second person: %+v", r)
	}
	e.handle(t, reactEvt(group, bob, "G1", "🎉"))
	if r := last(); len(r) != 2 {
		t.Fatalf("change: %+v", r)
	}
	e.handle(t, reactEvt(group, bob, "G1", ""))
	if r := last(); len(r) != 1 || r[0].Emoji != "👍" || r[0].Count != 1 {
		t.Fatalf("remove: %+v", r)
	}
	// reacting to a message we don't have yet is kept for later
	e.handle(t, reactEvt(group, bob, "LATER", "❤️"))
	e.handle(t, text(group, alice, "LATER", "late"))
	m := e.msg(t, group, "LATER")
	dto, _ := repo.View{Me: me.String()}.Message(ctx, e.db, m.PK)
	if len(dto.Reactions) != 1 || dto.Reactions[0].Emoji != "❤️" {
		t.Errorf("early reaction lost: %+v", dto.Reactions)
	}
}

func TestReceiptsDriveStatus(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	mine := text(alice, me, "OUT", "hi")
	e.handle(t, mine)
	if m := e.msg(t, alice, "OUT"); m.Status != "sent" {
		t.Fatalf("own message status = %q", m.Status)
	}
	receipt := func(typ types.ReceiptType) *events.Receipt {
		return &events.Receipt{MessageSource: types.MessageSource{Chat: alice, Sender: alice}, MessageIDs: []string{"OUT"}, Timestamp: tick(), Type: typ}
	}
	e.handle(t, receipt(types.ReceiptTypeDelivered))
	if m := e.msg(t, alice, "OUT"); m.Status != "delivered" {
		t.Fatalf("after delivered: %q", m.Status)
	}
	e.handle(t, receipt(types.ReceiptTypeRead))
	e.handle(t, receipt(types.ReceiptTypeDelivered))
	if m := e.msg(t, alice, "OUT"); m.Status != "read" {
		t.Fatalf("status went backwards or didn't move: %q", m.Status)
	}
	if n, _ := repo.ReceiptCount(ctx, e.db, alice.String(), "OUT", []string{"read"}); n != 1 {
		t.Errorf("receipt not stored")
	}

	// read-self: another device of ours read the chat
	e.handle(t, text(alice, alice, "IN1", "one"))
	e.handle(t, text(alice, alice, "IN2", "two"))
	e.handle(t, &events.Receipt{MessageSource: types.MessageSource{Chat: alice, Sender: me, IsFromMe: true}, MessageIDs: []string{"IN2"}, Timestamp: tick(), Type: types.ReceiptTypeReadSelf})
	if c, _ := repo.GetChat(ctx, e.db, alice.String()); c.Unread != 0 {
		t.Errorf("unread after read-self = %d", c.Unread)
	}
	if m := e.msg(t, alice, "IN2"); !m.ReadSent {
		t.Error("read-self didn't mark the receipt as sent")
	}

	// after a restart the phone's read receipt can come before the offline message it's about:
	// that message is already read, a newer one isn't
	early := text(alice, alice, "IN3", "sent while we were off")
	e.handle(t, &events.Receipt{MessageSource: types.MessageSource{Chat: alice, Sender: me, IsFromMe: true}, MessageIDs: []string{"IN3"}, Timestamp: tick(), Type: types.ReceiptTypeReadSelf})
	e.handle(t, early)
	if c, _ := repo.GetChat(ctx, e.db, alice.String()); c.Unread != 0 {
		t.Errorf("a message read on the phone came back unread: %d", c.Unread)
	}
	e.handle(t, text(alice, alice, "IN4", "new"))
	if c, _ := repo.GetChat(ctx, e.db, alice.String()); c.Unread != 1 {
		t.Errorf("a new message after it: unread = %d", c.Unread)
	}

	// with read receipts on, the phone's read comes as a plain "read" from ourselves
	e.handle(t, &events.Receipt{MessageSource: types.MessageSource{Chat: alice, Sender: me, IsFromMe: true}, MessageIDs: []string{"IN4"}, Timestamp: tick(), Type: types.ReceiptTypeRead})
	if c, _ := repo.GetChat(ctx, e.db, alice.String()); c.Unread != 0 {
		t.Errorf("unread after our own read receipt = %d", c.Unread)
	}
	if m := e.msg(t, alice, "OUT"); m.Status != "read" {
		t.Errorf("our own read receipt touched our message's status: %q", m.Status)
	}

	// a reply written on the phone: what came before it is read
	e.handle(t, text(alice, alice, "IN5", "question"))
	e.handle(t, text(alice, me, "OUT2", "answer"))
	if c, _ := repo.GetChat(ctx, e.db, alice.String()); c.Unread != 0 {
		t.Errorf("unread after replying on the phone = %d", c.Unread)
	}
}

func TestHistorySyncBatch(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	web := func(id string, fromMe bool, ts int64, msg *waE2E.Message) *waHistorySync.HistorySyncMsg {
		return &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
			Key:              &waCommon.MessageKey{ID: proto.String(id), FromMe: proto.Bool(fromMe), RemoteJID: proto.String(alice.String())},
			Message:          msg,
			MessageTimestamp: proto.Uint64(uint64(ts)),
		}}
	}
	groupMsg := &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String("GH1"), RemoteJID: proto.String(group.String()), Participant: proto.String(bob.String())},
		Message:          &waE2E.Message{Conversation: proto.String("group history")},
		MessageTimestamp: proto.Uint64(1_700_000_100),
		PushName:         proto.String("Bob"),
	}}
	revoked := &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{ID: proto.String("GONE"), RemoteJID: proto.String(alice.String())},
		MessageStubType:  waWeb.WebMessageInfo_REVOKE.Enum(),
		MessageTimestamp: proto.Uint64(1_700_000_050),
	}}
	hs := &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType:  waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(),
		Progress:  proto.Uint32(40),
		Pushnames: []*waHistorySync.Pushname{{ID: proto.String(alice.String()), Pushname: proto.String("Alice")}},
		Conversations: []*waHistorySync.Conversation{
			{
				ID:          proto.String(alice.String()),
				UnreadCount: proto.Uint32(1),
				Pinned:      proto.Uint32(1_700_000_000),
				Messages: []*waHistorySync.HistorySyncMsg{
					web("H3", false, 1_700_000_030, &waE2E.Message{Conversation: proto.String("third")}),
					web("H2", true, 1_700_000_020, &waE2E.Message{Conversation: proto.String("mine")}),
					web("H1", false, 1_700_000_010, &waE2E.Message{Conversation: proto.String("first")}),
					revoked,
				},
			},
			{ID: proto.String(group.String()), Name: proto.String("History Group"), Messages: []*waHistorySync.HistorySyncMsg{groupMsg}},
			{ID: proto.String("status@broadcast"), Messages: []*waHistorySync.HistorySyncMsg{web("S1", false, 1, &waE2E.Message{Conversation: proto.String("status")})}},
		},
	}}
	e.handle(t, hs)

	rows, _, _ := repo.Page(ctx, e.db, alice.String(), 0, 10)
	if len(rows) != 4 {
		t.Fatalf("alice has %d rows, want 4", len(rows))
	}
	if rows[0].Body != "first" || rows[2].Body != "third" || !rows[1].FromMe || rows[1].SenderJID != me.String() {
		t.Errorf("history order or sender wrong: %+v", rows)
	}
	if !rows[3].IsDeleted || !rows[3].IsPlaceholder {
		t.Errorf("revoked stub not kept as a deleted placeholder: %+v", rows[3])
	}
	for _, r := range rows[:3] {
		if !r.ReadSent {
			t.Errorf("history message %s would get a read receipt later", r.MsgID)
		}
	}
	c, _ := repo.GetChat(ctx, e.db, alice.String())
	if c.Unread != 1 || !c.Pinned {
		t.Errorf("chat flags from history: %+v", c)
	}
	g, _ := repo.GetChat(ctx, e.db, group.String())
	if g.Name != "History Group" || !g.IsGroup {
		t.Errorf("group from history: %+v", g)
	}
	// statuses are kept (for the Status screen) but never listed as a chat
	chats, _ := repo.View{Me: me.String()}.Chats(ctx, e.db)
	for _, c := range chats {
		if c.JID == "status@broadcast" {
			t.Error("status broadcast listed as a chat")
		}
	}
	ct, _ := repo.GetContact(ctx, e.db, alice.String())
	if ct.PushName != "Alice" {
		t.Errorf("push name from history: %+v", ct)
	}
	prog := e.rec.take(evnames.SyncProgress)
	if len(prog) != 1 || prog[0].(domain.SyncProgressEvent).Progress != 40 {
		t.Errorf("sync:progress: %+v", prog)
	}
	if len(e.media.queued) != 0 {
		t.Error("history queued auto-downloads")
	}

	// the same blob again doesn't duplicate anything
	e.handle(t, hs)
	rows, _, _ = repo.Page(ctx, e.db, alice.String(), 0, 10)
	if len(rows) != 4 {
		t.Errorf("replayed history duplicated rows: %d", len(rows))
	}
}

func TestLIDChatFoldsIntoPhoneNumber(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	lid := types.NewJID("200000000000001", types.HiddenUserServer)
	// first message arrives addressed by LID only
	e.handle(t, text(lid, lid, "L1", "from lid"))
	if _, err := repo.GetChat(ctx, e.db, lid.String()); err != nil {
		t.Fatalf("lid chat missing: %v", err)
	}
	// the next one carries the phone number as SenderAlt
	m := text(lid, lid, "L2", "now with pn")
	m.Info.SenderAlt = alice
	m.Info.AddressingMode = types.AddressingModeLID
	e.handle(t, m)

	if _, err := repo.GetChat(ctx, e.db, lid.String()); err != repo.ErrNotFound {
		t.Errorf("lid chat still around: %v", err)
	}
	rows, _, _ := repo.Page(ctx, e.db, alice.String(), 0, 10)
	if len(rows) != 2 {
		t.Fatalf("pn chat has %d messages, want 2", len(rows))
	}
	for _, r := range rows {
		if r.SenderJID != alice.String() {
			t.Errorf("sender not normalized: %s", r.SenderJID)
		}
	}
	if len(e.rec.take(evnames.ChatRemoved)) != 1 {
		t.Error("chat:removed not emitted for the lid chat")
	}
}

type fakeAvatars struct{ invalidated []string }

func (f *fakeAvatars) Invalidate(_ context.Context, jid string) {
	f.invalidated = append(f.invalidated, jid)
}

func TestPictureChange(t *testing.T) {
	e := newEnv(t)
	av := &fakeAvatars{}
	e.in.avatars = av
	lid := types.NewJID("200000000000009", types.HiddenUserServer)
	e.lids.PutLIDMapping(context.Background(), lid, alice)
	e.handle(t, &events.Picture{JID: lid, Author: lid, Timestamp: tick()})
	if len(av.invalidated) != 1 || av.invalidated[0] != alice.String() {
		t.Fatalf("invalidated %v, want the canonical jid", av.invalidated)
	}
	evs := e.rec.take(evnames.AvatarChange)
	if len(evs) != 1 || evs[0].(domain.AvatarChangedEvent).JID != alice.String() {
		t.Errorf("avatar:changed: %+v", evs)
	}
}

func TestVideoNote(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	note := &events.Message{Info: info(alice, alice, "PTV"), Message: &waE2E.Message{PtvMessage: &waE2E.VideoMessage{
		Mimetype: proto.String("video/mp4"), Seconds: proto.Uint32(9), FileLength: proto.Uint64(400_000),
		Width: proto.Uint32(400), Height: proto.Uint32(400), DirectPath: proto.String("/v/p"), MediaKey: []byte{1},
	}}}
	e.handle(t, note)
	m := e.msg(t, alice, "PTV")
	if m.Kind != repo.KindRound {
		t.Fatalf("kind %q, want round", m.Kind)
	}
	dto, _ := repo.View{Me: me.String()}.Message(ctx, e.db, m.PK)
	if dto.Kind != domain.KindVideo || dto.Media == nil || !dto.Media.Round || dto.Media.Duration != 9 {
		t.Errorf("dto: %+v %+v", dto, dto.Media)
	}
	if len(e.media.queued) != 1 {
		t.Error("video note not auto-downloaded")
	}
}

func TestBackfillRoundVideos(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	raw, _ := proto.Marshal(&waE2E.Message{PtvMessage: &waE2E.VideoMessage{Seconds: proto.Uint32(3)}})
	plain, _ := proto.Marshal(&waE2E.Message{VideoMessage: &waE2E.VideoMessage{Seconds: proto.Uint32(3)}})
	repo.EnsureChat(ctx, e.db, alice.String(), false)
	for id, r := range map[string][]byte{"OLD-PTV": raw, "OLD-VID": plain} {
		if _, _, err := repo.InsertMessage(ctx, e.db, &repo.MessageRow{ChatJID: alice.String(), MsgID: id, SenderJID: alice.String(), TS: 1, Kind: repo.KindVideo, Raw: r}); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.in.Backfill(ctx); err != nil {
		t.Fatal(err)
	}
	if k := e.msg(t, alice, "OLD-PTV").Kind; k != repo.KindRound {
		t.Errorf("old video note kind %q", k)
	}
	if k := e.msg(t, alice, "OLD-VID").Kind; k != repo.KindVideo {
		t.Errorf("plain video changed to %q", k)
	}
	// runs once
	e.db.ExecContext(ctx, `UPDATE messages SET kind = 'video' WHERE msg_id = 'OLD-PTV'`)
	e.in.Backfill(ctx)
	if k := e.msg(t, alice, "OLD-PTV").Kind; k != repo.KindVideo {
		t.Error("backfill ran twice")
	}
}

func TestGroupMembershipHistory(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	carol := types.NewJID("491700000003", types.DefaultUserServer)
	e.handle(t, &events.GroupInfo{JID: group, Sender: &alice, Timestamp: tick(), Join: []types.JID{bob}, Promote: []types.JID{bob}})
	e.handle(t, &events.GroupInfo{JID: group, Sender: &bob, Timestamp: tick(), Leave: []types.JID{bob}})
	e.handle(t, &events.GroupInfo{JID: group, Sender: &alice, Timestamp: tick(), Leave: []types.JID{carol}})

	hs := &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(group.String()), Messages: []*waHistorySync.HistorySyncMsg{{
			Message: &waWeb.WebMessageInfo{
				Key:                   &waCommon.MessageKey{ID: proto.String("STUB"), RemoteJID: proto.String(group.String()), Participant: proto.String(alice.String())},
				MessageStubType:       waWeb.WebMessageInfo_GROUP_PARTICIPANT_ADD.Enum(),
				MessageStubParameters: []string{carol.String()},
				MessageTimestamp:      proto.Uint64(1_700_000_000),
			},
		}}}},
	}}
	e.handle(t, hs)

	evs, err := repo.GroupEvents(ctx, e.db, group.String(), 0)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, ev := range evs {
		got = append(got, ev.Kind+" "+ev.Actor+" "+ev.Target)
	}
	want := []string{
		"remove " + alice.String() + " " + carol.String(),
		"leave " + bob.String() + " " + bob.String(),
		"add " + alice.String() + " " + bob.String(),
		"promote " + alice.String() + " " + bob.String(),
		"add " + alice.String() + " " + carol.String(), // from history, oldest
	}
	// same timestamp for add and promote of bob: compare as sets per position pair
	if len(got) != len(want) {
		t.Fatalf("events %v, want %v", got, want)
	}
	seen := map[string]int{}
	for _, g := range got {
		seen[g]++
	}
	for _, w := range want {
		if seen[w] == 0 {
			t.Errorf("missing event %q in %v", w, got)
		}
		seen[w]--
	}
	if got[len(got)-1] != want[len(want)-1] {
		t.Errorf("oldest event = %q, want the history one", got[len(got)-1])
	}
	if _, err := repo.GetMessageByID(ctx, e.db, group.String(), "STUB"); err != repo.ErrNotFound {
		t.Error("membership stub stored as a message")
	}
}

func TestGif(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	e.handle(t, &events.Message{Info: info(alice, alice, "GIF"), Message: &waE2E.Message{VideoMessage: &waE2E.VideoMessage{
		GifPlayback: proto.Bool(true), Mimetype: proto.String("video/mp4"), FileLength: proto.Uint64(9000),
	}}})
	m := e.msg(t, alice, "GIF")
	dto, _ := repo.View{Me: me.String()}.Message(ctx, e.db, m.PK)
	if m.Kind != repo.KindGif || dto.Kind != domain.KindVideo || !dto.Media.Gif {
		t.Errorf("gif: kind=%s dto=%+v", m.Kind, dto.Media)
	}
}

type fakeNotifier struct {
	got      []string
	offStart int
	offDone  int
}

func (f *fakeNotifier) Incoming(m domain.Message, chat domain.Chat) {
	f.got = append(f.got, chat.Name+":"+m.Text)
}
func (f *fakeNotifier) OfflineStart() { f.offStart++ }
func (f *fakeNotifier) OfflineDone()  { f.offDone++ }

func TestNotifierGetsOnlyNewIncoming(t *testing.T) {
	e := newEnv(t)
	n := &fakeNotifier{}
	e.in.notify = n
	repo.SetContactName(context.Background(), e.db, alice.String(), "Alice", "Alice", 0)

	e.handle(t, text(alice, alice, "N1", "hello"))
	e.handle(t, text(alice, alice, "N1", "hello")) // redelivery
	e.handle(t, text(alice, me, "N2", "mine"))
	e.handle(t, revokeEvt(alice, alice, "N1", false, ""))
	e.handle(t, &events.HistorySync{Data: &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Conversations: []*waHistorySync.Conversation{{ID: proto.String(alice.String()), Messages: []*waHistorySync.HistorySyncMsg{{
			Message: &waWeb.WebMessageInfo{
				Key:              &waCommon.MessageKey{ID: proto.String("OLD"), RemoteJID: proto.String(alice.String())},
				Message:          &waE2E.Message{Conversation: proto.String("old")},
				MessageTimestamp: proto.Uint64(1_700_000_000),
			},
		}}}},
	}})
	if len(n.got) != 1 || n.got[0] != "Alice:hello" {
		t.Fatalf("notified %v, want just the one new incoming message", n.got)
	}
	e.handle(t, &events.OfflineSyncPreview{Total: 10, Messages: 4})
	e.handle(t, &events.OfflineSyncCompleted{Count: 10})
	e.handle(t, &events.OfflineSyncPreview{Total: 3, Receipts: 3})
	if n.offStart != 1 || n.offDone != 1 {
		t.Errorf("offline start=%d done=%d", n.offStart, n.offDone)
	}
}

func TestBackfillRecheckUnknown(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	tmpl, _ := proto.Marshal(&waE2E.Message{TemplateMessage: &waE2E.TemplateMessage{
		HydratedTemplate: &waE2E.TemplateMessage_HydratedFourRowTemplate{HydratedContentText: proto.String("Your code")},
	}})
	album, _ := proto.Marshal(&waE2E.Message{AlbumMessage: &waE2E.AlbumMessage{ExpectedImageCount: proto.Uint32(2)}})
	child, _ := proto.Marshal(&waE2E.Message{AssociatedChildMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		VideoMessage: &waE2E.VideoMessage{Seconds: proto.Uint32(3), DirectPath: proto.String("/v")},
	}}})
	odd, _ := proto.Marshal(&waE2E.Message{OrderMessage: &waE2E.OrderMessage{OrderID: proto.String("x")}})
	// stored before whatsmeow opened these wrappers
	astk, _ := proto.Marshal(&waE2E.Message{AudioStickerMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		StickerMessage: &waE2E.StickerMessage{DirectPath: proto.String("/s"), Audio: &waE2E.StickerMessage_AudioMessage{
			AudioMessage: &waE2E.AudioMessage{DirectPath: proto.String("/a")}}},
	}}})
	spoil, _ := proto.Marshal(&waE2E.Message{SpoilerMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		Conversation: proto.String("psst")}}})
	poll5, _ := proto.Marshal(&waE2E.Message{PollCreationMessageV5: &waE2E.PollCreationMessage{Name: proto.String("Lunch?")}})
	repo.EnsureChat(ctx, e.db, alice.String(), false)
	for id, r := range map[string][]byte{"TMPL": tmpl, "ALBUM": album, "CHILD": child, "ODD": odd, "ASTK": astk, "SPOIL": spoil, "POLL5": poll5} {
		if _, _, err := repo.InsertMessage(ctx, e.db, &repo.MessageRow{ChatJID: alice.String(), MsgID: id, SenderJID: alice.String(), TS: 1, Kind: repo.KindUnknown, Raw: r}); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.in.Backfill(ctx); err != nil {
		t.Fatal(err)
	}
	if m := e.msg(t, alice, "TMPL"); m.Kind != repo.KindBusiness || m.Body != "Your code" {
		t.Errorf("template: %q %q", m.Kind, m.Body)
	}
	if m := e.msg(t, alice, "CHILD"); m.Kind != repo.KindVideo {
		t.Errorf("album video: %q", m.Kind)
	}
	if med, err := repo.GetMedia(ctx, e.db, e.msg(t, alice, "CHILD").PK); err != nil || med.DirectPath != "/v" {
		t.Errorf("album video media: %+v %v", med, err)
	}
	if _, err := repo.GetMessageByID(ctx, e.db, alice.String(), "ALBUM"); err == nil {
		t.Error("album marker kept")
	}
	if m := e.msg(t, alice, "ODD"); m.Kind != repo.KindUnknown {
		t.Errorf("still-unknown type changed to %q", m.Kind)
	}
	if m := e.msg(t, alice, "ASTK"); m.Kind != repo.KindSticker {
		t.Errorf("audio sticker: %q", m.Kind)
	} else if med, _ := repo.GetMedia(ctx, e.db, m.PK); !med.HasSound() {
		t.Error("audio sticker lost its sound")
	}
	if m := e.msg(t, alice, "SPOIL"); m.Kind != repo.KindText || !m.IsSpoiler || m.Body != "psst" {
		t.Errorf("spoiler: %q %v", m.Kind, m.IsSpoiler)
	}
	if m := e.msg(t, alice, "POLL5"); m.Kind != repo.KindPoll {
		t.Errorf("poll v5: %q", m.Kind)
	}
}

func TestSpoilerAndAudioSticker(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	// whatsmeow unwraps the spoiler wrapper and flags the event
	e.handle(t, &events.Message{Info: info(alice, alice, "SPOIL"), IsSpoiler: true,
		Message: &waE2E.Message{Conversation: proto.String("the butler did it")}})
	m := e.msg(t, alice, "SPOIL")
	dto, _ := repo.View{Me: me.String()}.Message(ctx, e.db, m.PK)
	if !m.IsSpoiler || !dto.Spoiler {
		t.Errorf("spoiler: row=%v dto=%v", m.IsSpoiler, dto.Spoiler)
	}

	e.handle(t, &events.Message{Info: info(alice, alice, "ASTK"), Message: &waE2E.Message{StickerMessage: &waE2E.StickerMessage{
		Mimetype: proto.String("image/webp"), DirectPath: proto.String("/s"), FileSHA256: []byte{1, 2, 3},
		Audio: &waE2E.StickerMessage_AudioMessage{AudioMessage: &waE2E.AudioMessage{
			Mimetype: proto.String("audio/ogg"), DirectPath: proto.String("/a"), Seconds: proto.Uint32(2)}},
	}}})
	m = e.msg(t, alice, "ASTK")
	dto, _ = repo.View{Me: me.String()}.Message(ctx, e.db, m.PK)
	if dto.Media == nil || !dto.Media.Sound || dto.Media.StickerKey != "010203" {
		t.Errorf("audio sticker: %+v", dto.Media)
	}
}
