package services

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/redact"
	"github.com/whatszori/WhatsZori/internal/store/repo"
	"github.com/whatszori/WhatsZori/internal/wa"
)

// Group admin actions (Group info). WhatsApp decides who may do what; when it refuses, the error
// says so. After a change the group is fetched again, so names, admins and members are current.

func (s *Chats) groupCall(jid string) (context.Context, context.CancelFunc, wa.Client, types.JID, error) {
	ctx, cancel := call()
	cli, err := s.c().Mgr.Ready()
	if err != nil {
		cancel()
		return nil, nil, nil, types.JID{}, err
	}
	g, err := types.ParseJID(jid)
	if err != nil || g.Server != types.GroupServer {
		cancel()
		return nil, nil, nil, types.JID{}, errors.New("not a group")
	}
	return ctx, cancel, cli, g, nil
}

// refreshGroup fetches the group from WhatsApp and stores it; it returns the info for callers
// that want the settings too.
func (s *Chats) refreshGroup(ctx context.Context, cli wa.Client, g types.JID) *types.GroupInfo {
	info, err := cli.GetGroupInfo(ctx, g)
	if err != nil {
		slog.Warn("group info", "error", redact.Digits(err.Error()))
		return nil
	}
	forgetGroupSettings(g.String())
	if err := s.c().In.StoreGroup(ctx, info); err != nil {
		slog.Warn("store group info", "error", err)
	}
	s.emitChat(ctx, g.String())
	return info
}

// the info panel asks on every open and every new message; WhatsApp is asked at most this often
// per group (a change made here clears it)
const groupSettingsTTL = 30 * time.Second

var groupCache struct {
	sync.Mutex
	at  map[string]time.Time
	val map[string]*domain.GroupSettings
}

func forgetGroupSettings(jid string) {
	groupCache.Lock()
	delete(groupCache.at, jid)
	groupCache.Unlock()
}

// groupSettings reads what the admins control; nil when WhatsApp can't be asked.
func (s *Chats) groupSettings(ctx context.Context, jid string) *domain.GroupSettings {
	groupCache.Lock()
	if t, ok := groupCache.at[jid]; ok && time.Since(t) < groupSettingsTTL {
		v := groupCache.val[jid]
		groupCache.Unlock()
		return v
	}
	groupCache.Unlock()
	v := s.fetchGroupSettings(ctx, jid)
	if v != nil {
		groupCache.Lock()
		if groupCache.at == nil {
			groupCache.at, groupCache.val = map[string]time.Time{}, map[string]*domain.GroupSettings{}
		}
		groupCache.at[jid], groupCache.val[jid] = time.Now(), v
		groupCache.Unlock()
	}
	return v
}

func (s *Chats) fetchGroupSettings(ctx context.Context, jid string) *domain.GroupSettings {
	cli, err := s.c().Mgr.Ready()
	if err != nil {
		return nil
	}
	g, err := types.ParseJID(jid)
	if err != nil {
		return nil
	}
	info := s.refreshGroup(ctx, cli, g)
	if info == nil {
		return nil
	}
	me := s.c().In.Me(ctx)
	out := &domain.GroupSettings{
		Announce:     info.IsAnnounce,
		Locked:       info.IsLocked,
		JoinApproval: info.IsJoinApprovalRequired,
		AdminsAdd:    info.MemberAddMode == types.GroupMemberAddModeAdmin,
	}
	for _, p := range info.Participants {
		if s.c().JIDs.Key(ctx, p.JID) == me {
			out.IsAdmin, out.IsOwner = p.IsAdmin || p.IsSuperAdmin, p.IsSuperAdmin
		}
	}
	if out.IsAdmin {
		if on, known := cli.GroupAdminsShareHistory(ctx, g); known {
			out.AdminsShareHistory = &on
		}
	}
	if out.IsAdmin && out.JoinApproval {
		if reqs, err := cli.GroupJoinRequests(ctx, g); err == nil {
			out.Requests = len(reqs)
		}
	}
	return out
}

func (s *Chats) people(ctx context.Context, jids []string) ([]types.JID, error) {
	var out []types.JID
	for _, j := range jids {
		p, err := types.ParseJID(j)
		if err != nil || p.Server == types.GroupServer || p.User == "" {
			return nil, fmt.Errorf("not a person: %q", redact.Digits(j))
		}
		out = append(out, p)
	}
	if len(out) == 0 {
		return nil, errors.New("nobody chosen")
	}
	return out, nil
}

// GroupNameMax is how long WhatsApp lets a new group's name be (longer ones are refused).
const GroupNameMax = 100

// CreateGroup makes a group with these members, us as owner, and an optional photo (square JPEG
// as base64). People whose privacy settings don't let us add them come back with the reason, as
// in AddMembers; the group is made anyway and an invite link reaches them. adminsShare: only
// admins may share recent messages with people they add (else every member may).
func (s *Chats) CreateGroup(name string, members []string, photo string, adminsShare bool) (domain.CreatedGroup, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return domain.CreatedGroup{}, errors.New("the group needs a name")
	}
	if len([]rune(name)) > GroupNameMax {
		return domain.CreatedGroup{}, fmt.Errorf("the name can be up to %d characters", GroupNameMax)
	}
	var jpeg []byte
	if photo != "" {
		var err error
		if jpeg, err = decodeJPEG(photo); err != nil {
			return domain.CreatedGroup{}, err
		}
	}
	ctx, cancel := call()
	defer cancel()
	cli, err := s.c().Mgr.Ready()
	if err != nil {
		return domain.CreatedGroup{}, err
	}
	who, err := s.people(ctx, members)
	if err != nil {
		return domain.CreatedGroup{}, err
	}
	info, err := cli.CreateGroup(ctx, name, who, adminsShare)
	if err != nil {
		return domain.CreatedGroup{}, fmt.Errorf("couldn't create the group: %w", err)
	}
	jid := info.JID.String()
	if err := s.c().In.StoreGroup(ctx, info); err != nil {
		slog.Warn("store new group", "error", err)
	}
	if jpeg != nil {
		if err := cli.SetGroupPhoto(ctx, info.JID, jpeg); err != nil {
			slog.Warn("new group photo", "error", redact.Digits(err.Error()))
		} else if s.c().Avatars != nil {
			s.c().Avatars.Invalidate(ctx, jid)
		}
	}
	// who couldn't be added: asked for but not among the participants
	in := map[string]bool{}
	for _, p := range info.Participants {
		in[s.c().JIDs.Key(ctx, p.JID)] = p.Error == 0
	}
	out := domain.CreatedGroup{}
	keys := make([]string, len(who))
	for i, j := range who {
		keys[i] = s.c().JIDs.Key(ctx, j)
	}
	contacts, _ := repo.ContactsFor(ctx, s.c().DB, keys)
	v := s.c().View(ctx)
	for _, k := range keys {
		if !in[k] {
			out.Failed = append(out.Failed, domain.AddResult{JID: k, Name: v.Name(contacts[k], k), Reason: "privacy"})
		}
	}
	row, err := repo.GetChat(ctx, s.c().DB, jid)
	if err != nil {
		return out, err
	}
	out.Chat, err = v.Chat(ctx, s.c().DB, row)
	if err != nil {
		return out, err
	}
	s.emitChat(ctx, jid)
	return out, nil
}

func decodeJPEG(b64 string) ([]byte, error) {
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(data) < 4 || data[0] != 0xFF || data[1] != 0xD8 {
		return nil, errors.New("not a JPEG")
	}
	if len(data) > 1<<20 {
		return nil, errors.New("the picture is too big")
	}
	return data, nil
}

// AddMembers adds people to a group. Each comes back added or with the reason: "privacy" (their
// settings don't allow it; an invite link works), "not-on-whatsapp", "already" or "error".
func (s *Chats) AddMembers(group string, members []string) ([]domain.AddResult, error) {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return nil, err
	}
	defer cancel()
	who, err := s.people(ctx, members)
	if err != nil {
		return nil, err
	}
	res, err := cli.ChangeParticipants(ctx, g, who, whatsmeow.ParticipantChangeAdd)
	if err != nil {
		return nil, fmt.Errorf("couldn't add: %w", err)
	}
	keys := make([]string, 0, len(res))
	for _, p := range res {
		keys = append(keys, s.c().JIDs.Key(ctx, p.JID))
	}
	contacts, _ := repo.ContactsFor(ctx, s.c().DB, keys)
	v := s.c().View(ctx)
	out := make([]domain.AddResult, 0, len(res))
	for i, p := range res {
		r := domain.AddResult{JID: keys[i], Name: v.Name(contacts[keys[i]], keys[i]), Added: p.Error == 0}
		switch p.Error {
		case 0:
		case 403:
			r.Reason = "privacy"
		case 404:
			r.Reason = "not-on-whatsapp"
		case 409:
			r.Reason, r.Added = "already", true
		default:
			r.Reason = "error"
		}
		if r.Added && r.Reason == "" {
			_ = repo.AddGroupEvent(ctx, s.c().DB, group, repo.GroupEvent{TS: time.Now().UnixMilli(), Kind: repo.GroupAdd, Actor: s.c().In.Me(ctx), Target: keys[i]})
		}
		out = append(out, r)
	}
	s.refreshGroup(ctx, cli, g)
	return out, nil
}

// SetAdmin makes a member an admin or takes it away.
func (s *Chats) SetAdmin(group, member string, admin bool) error {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	who, err := s.people(ctx, []string{member})
	if err != nil {
		return err
	}
	action := whatsmeow.ParticipantChangeDemote
	if admin {
		action = whatsmeow.ParticipantChangePromote
	}
	res, err := cli.ChangeParticipants(ctx, g, who, action)
	if err != nil {
		return fmt.Errorf("WhatsApp didn't take the change: %w", err)
	}
	for _, p := range res {
		if p.Error != 0 {
			return fmt.Errorf("WhatsApp refused the change (error %d)", p.Error)
		}
	}
	s.refreshGroup(ctx, cli, g)
	return nil
}

func (s *Chats) SetGroupName(group, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return errors.New("the group needs a name")
	}
	if len([]rune(name)) > 100 {
		return errors.New("the name can be up to 100 characters")
	}
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	if err := cli.SetGroupName(ctx, g, name); err != nil {
		return fmt.Errorf("couldn't rename: %w", err)
	}
	s.refreshGroup(ctx, cli, g)
	return nil
}

func (s *Chats) SetGroupDescription(group, description string) error {
	description = strings.TrimSpace(description)
	if len([]rune(description)) > 2048 {
		return errors.New("the description can be up to 2048 characters")
	}
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	if err := cli.SetGroupDescription(ctx, g, description); err != nil {
		return fmt.Errorf("couldn't change the description: %w", err)
	}
	s.refreshGroup(ctx, cli, g)
	return nil
}

// SetGroupPhoto sets the group's photo: a square JPEG as base64 (the window crops and scales
// it); "" removes it.
func (s *Chats) SetGroupPhoto(group, jpegBase64 string) error {
	var data []byte
	if jpegBase64 != "" {
		var err error
		if data, err = decodeJPEG(jpegBase64); err != nil {
			return err
		}
	}
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	if err := cli.SetGroupPhoto(ctx, g, data); err != nil {
		return fmt.Errorf("couldn't change the photo: %w", err)
	}
	if s.c().Avatars != nil {
		s.c().Avatars.Invalidate(ctx, group)
	}
	s.refreshGroup(ctx, cli, g)
	return nil
}

// InviteLink is the group's invite link; reset makes a new one (the old one stops working).
func (s *Chats) InviteLink(group string, reset bool) (string, error) {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return "", err
	}
	defer cancel()
	link, err := cli.GroupInviteLink(ctx, g, reset)
	if err != nil {
		return "", fmt.Errorf("couldn't get the invite link: %w", err)
	}
	return link, nil
}

// SetGroupSetting switches one of the admins' settings: "announce" (only admins send),
// "locked" (only admins edit the info), "approval" (admins approve new members) or "adminsAdd"
// (only admins add members) or "adminsShareHistory" (only admins share recent messages with
// people they add).
func (s *Chats) SetGroupSetting(group, key string, on bool) error {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	switch key {
	case "announce":
		err = cli.SetGroupAnnounce(ctx, g, on)
	case "locked":
		err = cli.SetGroupLocked(ctx, g, on)
	case "approval":
		err = cli.SetGroupJoinApproval(ctx, g, on)
	case "adminsAdd":
		err = cli.SetGroupAdminsAdd(ctx, g, on)
	case "adminsShareHistory":
		err = cli.SetGroupAdminsShareHistory(ctx, g, on)
	default:
		return fmt.Errorf("unknown setting %q", key)
	}
	if err != nil {
		return fmt.Errorf("WhatsApp didn't take the change: %w", err)
	}
	s.refreshGroup(ctx, cli, g)
	return nil
}

// JoinRequests lists who asked to join (groups where admins approve new members).
func (s *Chats) JoinRequests(group string) ([]domain.JoinRequest, error) {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return nil, err
	}
	defer cancel()
	reqs, err := cli.GroupJoinRequests(ctx, g)
	if err != nil {
		return nil, fmt.Errorf("couldn't read the requests: %w", err)
	}
	keys := make([]string, 0, len(reqs))
	for _, r := range reqs {
		keys = append(keys, s.c().JIDs.Key(ctx, r.JID))
	}
	contacts, _ := repo.ContactsFor(ctx, s.c().DB, keys)
	v := s.c().View(ctx)
	out := make([]domain.JoinRequest, 0, len(reqs))
	for i, r := range reqs {
		out = append(out, domain.JoinRequest{JID: keys[i], Name: v.Name(contacts[keys[i]], keys[i]),
			Phone: repo.PhoneOf(keys[i]), At: r.RequestedAt.UnixMilli()})
	}
	return out, nil
}

// AnswerJoinRequests approves or turns down people who asked to join.
func (s *Chats) AnswerJoinRequests(group string, members []string, approve bool) error {
	ctx, cancel, cli, g, err := s.groupCall(group)
	if err != nil {
		return err
	}
	defer cancel()
	who, err := s.people(ctx, members)
	if err != nil {
		return err
	}
	res, err := cli.AnswerJoinRequests(ctx, g, who, approve)
	if err != nil {
		return fmt.Errorf("WhatsApp didn't take the answer: %w", err)
	}
	for _, p := range res {
		if p.Error != 0 {
			return fmt.Errorf("WhatsApp refused it for someone (error %d)", p.Error)
		}
	}
	if approve {
		s.refreshGroup(ctx, cli, g)
	}
	return nil
}

// Blocked lists the people we blocked, fresh from WhatsApp.
func (s *Chats) Blocked() ([]domain.Contact, error) {
	ctx, cancel := call()
	defer cancel()
	cli, err := s.c().Mgr.Ready()
	if err != nil {
		return nil, err
	}
	list, err := cli.Blocked(ctx)
	if err != nil {
		return nil, fmt.Errorf("couldn't read the block list: %w", err)
	}
	seen := map[string]bool{}
	var keys []string
	for _, j := range list {
		k := s.c().JIDs.Key(ctx, j)
		if !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	blocked.Lock()
	blocked.jids, blocked.at = seen, time.Now()
	blocked.Unlock()
	contacts, _ := repo.ContactsFor(ctx, s.c().DB, keys)
	v := s.c().View(ctx)
	out := make([]domain.Contact, 0, len(keys))
	for _, k := range keys {
		out = append(out, domain.Contact{JID: k, Name: v.Name(contacts[k], k), Phone: repo.PhoneOf(k)})
	}
	return out, nil
}
