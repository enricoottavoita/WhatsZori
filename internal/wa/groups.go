package wa

import (
	"context"

	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
)

// Group admin actions and calls. WhatsApp itself checks who may do what (an admin, the owner);
// these just pass the request on.

// GroupAdmin is what an admin can do to a group.
type GroupAdmin interface {
	// CreateGroup makes a new group with us as its owner; adminsShare: only admins may share recent
	// messages with people they add (else every member may)
	CreateGroup(ctx context.Context, name string, members []types.JID, adminsShare bool) (*types.GroupInfo, error)
	// ChangeParticipants adds, removes, promotes or demotes; each member comes back with its own
	// result (Error != 0 when that one didn't go through)
	ChangeParticipants(ctx context.Context, group types.JID, members []types.JID, action whatsmeow.ParticipantChange) ([]types.GroupParticipant, error)
	SetGroupName(ctx context.Context, group types.JID, name string) error
	SetGroupDescription(ctx context.Context, group types.JID, description string) error
	// SetGroupPhoto sets a JPEG (nil removes the photo)
	SetGroupPhoto(ctx context.Context, group types.JID, jpeg []byte) error
	GroupInviteLink(ctx context.Context, group types.JID, reset bool) (string, error)
	// only admins send messages
	SetGroupAnnounce(ctx context.Context, group types.JID, on bool) error
	// only admins edit the name, photo and description
	SetGroupLocked(ctx context.Context, group types.JID, on bool) error
	// new members need an admin's approval
	SetGroupJoinApproval(ctx context.Context, group types.JID, on bool) error
	// only admins add members
	SetGroupAdminsAdd(ctx context.Context, group types.JID, on bool) error
	// only admins share recent messages with people they add; known is false when WhatsApp didn't say
	GroupAdminsShareHistory(ctx context.Context, group types.JID) (on, known bool)
	SetGroupAdminsShareHistory(ctx context.Context, group types.JID, on bool) error
	GroupJoinRequests(ctx context.Context, group types.JID) ([]types.GroupParticipantRequest, error)
	AnswerJoinRequests(ctx context.Context, group types.JID, who []types.JID, approve bool) ([]types.GroupParticipant, error)
}

// Calls is what WhatsZori can do about a call: it can't answer one, only decline it.
type Calls interface {
	RejectCall(ctx context.Context, from types.JID, callID string) error
}

func (m *Meow) CreateGroup(ctx context.Context, name string, members []types.JID, adminsShare bool) (*types.GroupInfo, error) {
	req := whatsmeow.ReqCreateGroup{Name: name, Participants: members}
	if adminsShare {
		req.MemberShareGroupHistoryMode = types.GroupMemberShareGroupHistoryModeAdmin
	}
	return m.Cli.CreateGroup(ctx, req)
}

// whatsmeow reads and sets the other admin settings but not this one: the same group query and
// set, by hand
const shareHistoryTag = "member_share_group_history_mode"

func (m *Meow) GroupAdminsShareHistory(ctx context.Context, group types.JID) (bool, bool) {
	res, err := m.Cli.DangerousInternals().SendGroupIQ(ctx, "get", group, waBinary.Node{Tag: "query", Attrs: waBinary.Attrs{"request": "interactive"}})
	if err != nil {
		return false, false
	}
	g, ok := res.GetOptionalChildByTag("group")
	if !ok {
		return false, false
	}
	mode, ok := g.GetOptionalChildByTag(shareHistoryTag)
	if !ok {
		return false, false
	}
	v, _ := mode.Content.([]byte)
	return string(v) == string(types.GroupMemberShareGroupHistoryModeAdmin), len(v) > 0
}

func (m *Meow) SetGroupAdminsShareHistory(ctx context.Context, group types.JID, on bool) error {
	mode := types.GroupMemberShareGroupHistoryModeAllMember
	if on {
		mode = types.GroupMemberShareGroupHistoryModeAdmin
	}
	_, err := m.Cli.DangerousInternals().SendGroupIQ(ctx, "set", group, waBinary.Node{Tag: shareHistoryTag, Content: []byte(mode)})
	return err
}

func (m *Meow) ChangeParticipants(ctx context.Context, group types.JID, members []types.JID, action whatsmeow.ParticipantChange) ([]types.GroupParticipant, error) {
	return m.Cli.UpdateGroupParticipants(ctx, group, members, action)
}

func (m *Meow) SetGroupName(ctx context.Context, group types.JID, name string) error {
	return m.Cli.SetGroupName(ctx, group, name)
}

func (m *Meow) SetGroupDescription(ctx context.Context, group types.JID, description string) error {
	return m.Cli.SetGroupDescription(ctx, group, description)
}

func (m *Meow) SetGroupPhoto(ctx context.Context, group types.JID, jpeg []byte) error {
	_, err := m.Cli.SetGroupPhoto(ctx, group, jpeg)
	return err
}

func (m *Meow) GroupInviteLink(ctx context.Context, group types.JID, reset bool) (string, error) {
	return m.Cli.GetGroupInviteLink(ctx, group, reset)
}

func (m *Meow) SetGroupAnnounce(ctx context.Context, group types.JID, on bool) error {
	return m.Cli.SetGroupAnnounce(ctx, group, on)
}

func (m *Meow) SetGroupLocked(ctx context.Context, group types.JID, on bool) error {
	return m.Cli.SetGroupLocked(ctx, group, on)
}

func (m *Meow) SetGroupJoinApproval(ctx context.Context, group types.JID, on bool) error {
	return m.Cli.SetGroupJoinApprovalMode(ctx, group, on)
}

func (m *Meow) SetGroupAdminsAdd(ctx context.Context, group types.JID, on bool) error {
	mode := types.GroupMemberAddModeAllMember
	if on {
		mode = types.GroupMemberAddModeAdmin
	}
	return m.Cli.SetGroupMemberAddMode(ctx, group, mode)
}

func (m *Meow) GroupJoinRequests(ctx context.Context, group types.JID) ([]types.GroupParticipantRequest, error) {
	return m.Cli.GetGroupRequestParticipants(ctx, group)
}

func (m *Meow) AnswerJoinRequests(ctx context.Context, group types.JID, who []types.JID, approve bool) ([]types.GroupParticipant, error) {
	action := whatsmeow.ParticipantChangeReject
	if approve {
		action = whatsmeow.ParticipantChangeApprove
	}
	return m.Cli.UpdateGroupRequestParticipants(ctx, group, who, action)
}

func (m *Meow) RejectCall(ctx context.Context, from types.JID, callID string) error {
	return m.Cli.RejectCall(ctx, from, callID)
}
