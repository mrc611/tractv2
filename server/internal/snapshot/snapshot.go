// Package snapshot ports src/lib/server.ts snapshot() and the
// GET /api/tract handler to Go with byte-level JSON parity. The
// business rules (visibility, channel redaction, backfill, sweeps)
// intentionally mirror the TS code step by step; see the plan in
// docs/go-server-migration-plan.md, phase 2.
package snapshot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"tract/server/internal/store"
	"tract/server/internal/storyfiles"
)

var (
	ErrUnauthorized = errors.New("Требуется вход")
	ErrRateLimited  = errors.New("Слишком много попыток. Повторите через 15 минут.")
)

// Service builds snapshots. Sweep throttling mirrors the TS module
// globals (once a minute per sweep kind).
type Service struct {
	Store    *store.Store
	BasePath string
	Logger   *slog.Logger
	// Files holds story photos on disk; nil skips deleting expired files.
	Files *storyfiles.Store

	mu        sync.Mutex
	lastRate  time.Time
	lastCall  time.Time
	lastMedia time.Time
	lastStory time.Time
}

func (s *Service) logger() *slog.Logger {
	if s.Logger != nil {
		return s.Logger
	}
	return slog.Default()
}

// ISO formats a time like JS Date.toISOString() (UTC, millisecond precision).
func ISO(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

// --- Output shapes (mirror src/lib/types.ts) --------------------------------

type DeviceOut struct {
	ID        string `json:"id"`
	PublicKey string `json:"publicKey"`
	Name      string `json:"name,omitempty"`
}

type PersonOut struct {
	ID              string      `json:"id"`
	Name            string      `json:"name"`
	Handle          *string     `json:"handle"`
	Avatar          string      `json:"avatar"`
	Bio             string      `json:"bio"`
	Online          bool        `json:"online"`
	PublicKey       *string     `json:"publicKey"`
	Role            string      `json:"role"`
	Devices         []DeviceOut `json:"devices"`
	PublicKeys      []string    `json:"publicKeys"`
	WorkspaceMember *bool       `json:"workspaceMember,omitempty"`
}

type MeOut struct {
	PersonOut
	Email        *string         `json:"email"`
	Workspace    string          `json:"workspace"`
	Preferences  json.RawMessage `json:"preferences"`
	Discoverable bool            `json:"discoverable"`
}

type ChatOut struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Kind            string   `json:"kind"`
	Avatar          string   `json:"avatar"`
	Description     string   `json:"description"`
	Owner           string   `json:"owner"`
	TimerSeconds    int      `json:"timerSeconds"`
	PinText         string   `json:"pinText"`
	PinID           *string  `json:"pinId"`
	Pinned          bool     `json:"pinned"`
	Muted           bool     `json:"muted"`
	Unread          int      `json:"unread"`
	ReadAt          string   `json:"readAt"`
	TypingIDs       []string `json:"typingIds"`
	HasMessages     bool     `json:"hasMessages"`
	MemberIDs       []string `json:"memberIds"`
	SubscriberCount *int     `json:"subscriberCount,omitempty"`
	CreatedAt       string   `json:"createdAt"`
}

type MessageOut struct {
	ID              string              `json:"id"`
	ChatID          string              `json:"chatId"`
	SenderID        string              `json:"senderId"`
	Text            string              `json:"text"`
	Type            string              `json:"type"`
	Media           *string             `json:"media"`
	FileName        *string             `json:"fileName"`
	Duration        int                 `json:"duration"`
	ReplyTo         *string             `json:"replyTo"`
	ForwardedFrom   *string             `json:"forwardedFrom"`
	AuthorSignature *string             `json:"authorSignature"`
	RichJSON        *string             `json:"richJson"`
	Encrypted       bool                `json:"encrypted"`
	Edited          bool                `json:"edited"`
	Reactions       map[string][]string `json:"reactions"`
	Views           *int                `json:"views,omitempty"`
	Viewed          *bool               `json:"viewed,omitempty"`
	CreatedAt       string              `json:"createdAt"`
}

type CallOut struct {
	ID        string `json:"id"`
	Caller    string `json:"caller"`
	Callee    string `json:"callee"`
	Status    string `json:"status"`
	Video     bool   `json:"video"`
	Duration  int    `json:"duration"`
	CreatedAt string `json:"createdAt"`
}

type StoryOut struct {
	ID     string `json:"id"`
	UserID string `json:"userId"`
	Kind   string `json:"kind"`
	// PeriodHours is the publication lifetime (6, 12 or 24 hours).
	PeriodHours int    `json:"periodHours"`
	Text        string `json:"text"`
	CreatedAt   string `json:"createdAt"`
}

type SnapshotOut struct {
	Me         MeOut        `json:"me"`
	People     []PersonOut  `json:"people"`
	ContactIDs []string     `json:"contactIds"`
	Chats      []ChatOut    `json:"chats"`
	Messages   []MessageOut `json:"messages"`
	Calls      []CallOut    `json:"calls"`
	Stories    []StoryOut   `json:"stories"`
}

// SnapshotByToken mirrors GET /api/tract: resolve session cookie,
// apply the sync rate limit, then build the snapshot.
func (s *Service) SnapshotByToken(ctx context.Context, token string) (*SnapshotOut, error) {
	if token == "" {
		return nil, ErrUnauthorized
	}
	u, ok, err := s.Store.UserBySessionToken(ctx, token)
	if err != nil {
		return nil, fmt.Errorf("current user: %w", err)
	}
	if !ok {
		return nil, ErrUnauthorized
	}
	blocked, err := s.Store.Limit(ctx, "sync:"+u.ID, 1800, time.Now())
	if err != nil {
		return nil, err
	}
	if blocked {
		return nil, ErrRateLimited
	}
	return s.Snapshot(ctx, u)
}

// Snapshot builds the full read model for an authenticated user.
func (s *Service) Snapshot(ctx context.Context, u store.User) (*SnapshotOut, error) {
	now := time.Now()
	if u.LastSeen.Before(now.Add(-30 * time.Second)) {
		if err := s.Store.TouchLastSeen(ctx, u.ID); err != nil {
			return nil, err
		}
	}
	mine, err := s.Store.MineChats(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(mine))
	var channels []string
	chatByID := map[string]store.Chat{}
	for _, mc := range mine {
		ids = append(ids, mc.Chat.ID)
		chatByID[mc.Chat.ID] = mc.Chat
		if mc.Chat.Kind == "channel" {
			channels = append(channels, mc.Chat.ID)
		}
	}
	if len(ids) > 0 {
		if err := s.Store.DeleteExpiredMessages(ctx, channels); err != nil {
			return nil, err
		}
	}
	s.runSweeps(ctx, channels, now)

	allMembers, err := s.Store.AllMembers(ctx, ids)
	if err != nil {
		return nil, err
	}
	mediaBase := s.BasePath + "/api/media/"
	allMessagesDesc, err := s.Store.MessagesForViewer(ctx, channels, u.ID, mediaBase)
	if err != nil {
		return nil, err
	}
	callRows, err := s.Store.CallsForUser(ctx, u.ID)
	if err != nil {
		return nil, err
	}

	// Channel-post view counts (aggregate only).
	viewCounts := map[string]int{}
	viewedByMe := map[string]bool{}
	if len(allMessagesDesc) > 0 {
		msgIDs := make([]string, 0, len(allMessagesDesc))
		for _, m := range allMessagesDesc {
			msgIDs = append(msgIDs, m.ID)
		}
		viewCounts, viewedByMe, err = s.Store.MessageViews(ctx, msgIDs, u.ID)
		if err != nil {
			return nil, err
		}
	}
	hasMessagesSet, err := s.Store.ChatsWithMessages(ctx, channels)
	if err != nil {
		return nil, err
	}

	memberIDsByChat := map[string][]string{}
	for _, m := range allMembers {
		memberIDsByChat[m.ChatID] = append(memberIDsByChat[m.ChatID], m.UserID)
	}
	// Direct/secret peers of chats with history (contact backfill source).
	directPeerIds := orderedSet{}
	for _, mc := range mine {
		if (mc.Chat.Kind == "direct" || mc.Chat.Kind == "secret") && hasMessagesSet[mc.Chat.ID] {
			for _, pid := range memberIDsByChat[mc.Chat.ID] {
				if pid != u.ID {
					directPeerIds.add(pid)
				}
			}
		}
	}
	groupPeerIds := orderedSet{}
	for _, mc := range mine {
		if mc.Chat.Kind == "group" || mc.Chat.Kind == "direct" {
			for _, pid := range memberIDsByChat[mc.Chat.ID] {
				if pid != u.ID {
					groupPeerIds.add(pid)
				}
			}
		}
	}
	ownedChannelPeerIds := orderedSet{}
	for _, mc := range mine {
		if mc.Chat.Kind == "channel" && mc.Chat.Owner == u.ID {
			for _, pid := range memberIDsByChat[mc.Chat.ID] {
				if pid != u.ID {
					ownedChannelPeerIds.add(pid)
				}
			}
		}
	}

	contactIds, err := s.Store.ContactIDs(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	contactSet := setOf(contactIds)
	removedIds, err := s.Store.ContactRemovalIDs(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	removedSet := setOf(removedIds)

	var missing []string
	for _, id := range directPeerIds.list {
		if !contactSet[id] && !removedSet[id] {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		if err := s.Store.InsertContacts(ctx, u.ID, missing); err != nil {
			return nil, err
		}
		for _, id := range missing {
			contactSet[id] = true
		}
		contactIds = append(contactIds, missing...)
	}
	filtered := contactIds[:0]
	// Rebuild without mutating the slice we just appended to semantics:
	// TS splices removed entries out, preserving order.
	filtered = nil
	for _, id := range contactIds {
		if !removedSet[id] {
			filtered = append(filtered, id)
		}
	}
	contactIds = filtered
	if contactIds == nil {
		contactIds = []string{}
	}

	var visibleRows []store.User
	if u.Role == "admin" {
		visibleRows, err = s.Store.UsersByWorkspace(ctx, u.Workspace)
		if err != nil {
			return nil, err
		}
	} else {
		// TS spreads ...contactSet (including removed contacts, which stay
		// visible inside shared chats) — mirror that, not the filtered list.
		candidates := []string{u.ID}
		for id := range contactSet {
			candidates = append(candidates, id)
		}
		candidates = append(candidates, directPeerIds.list...)
		candidates = append(candidates, groupPeerIds.list...)
		candidates = append(candidates, ownedChannelPeerIds.list...)
		visibleRows, err = s.Store.UsersByIDs(ctx, candidates)
		if err != nil {
			return nil, err
		}
	}
	// TS filters after the query; row order from the DB is preserved.
	kept := visibleRows[:0]
	kept = nil
	for _, p := range visibleRows {
		if p.ID == u.ID || u.Role == "admin" || contactSet[p.ID] ||
			groupPeerIds.has(p.ID) || ownedChannelPeerIds.has(p.ID) {
			kept = append(kept, p)
		}
	}
	visibleRows = kept

	people, err := s.buildPeople(ctx, visibleRows, u, contactSet, now)
	if err != nil {
		return nil, err
	}
	mePeople, err := s.buildPeople(ctx, []store.User{u}, u, contactSet, now)
	if err != nil {
		return nil, err
	}
	me := MeOut{
		Email:        u.Email,
		Workspace:    u.Workspace,
		Preferences:  rawPreferences(u),
		Discoverable: u.Discoverable,
	}
	if len(mePeople) > 0 {
		me.PersonOut = mePeople[0]
		me.PersonOut.WorkspaceMember = nil
	}

	chats := make([]ChatOut, 0, len(mine))
	for _, mc := range mine {
		c := mc.Chat
		fullMemberIds := memberIDsByChat[c.ID]
		isChannel := c.Kind == "channel"
		ownsChannel := isChannel && c.Owner == u.ID
		peerName, peerAvatar := c.Name, c.Avatar
		if c.Kind == "direct" || c.Kind == "secret" {
			// TS: people.find(p => p.id !== u.id && memberIds.includes(p.id))
			for _, p := range people {
				if p.ID != u.ID && contains(fullMemberIds, p.ID) {
					peerName, peerAvatar = p.Name, p.Avatar
					break
				}
			}
		}
		memberIds := fullMemberIds
		if isChannel && !ownsChannel {
			memberIds = []string{u.ID}
		}
		readAt := time.Unix(0, 0).UTC()
		if !(isChannel && !ownsChannel) {
			var minRead *time.Time
			for _, m := range allMembers {
				if m.ChatID == c.ID && m.UserID != u.ID {
					if minRead == nil || m.ReadAt.Before(*minRead) {
						t := m.ReadAt
						minRead = &t
					}
				}
			}
			if minRead != nil {
				readAt = *minRead
			}
		}
		typingIds := []string{}
		if !isChannel {
			for _, m := range allMembers {
				if m.ChatID == c.ID && m.UserID != u.ID && m.TypingAt != nil &&
					m.TypingAt.After(now.Add(-5900*time.Millisecond)) {
					typingIds = append(typingIds, m.UserID)
				}
			}
		}
		out := ChatOut{
			ID: c.ID, Name: peerName, Kind: c.Kind, Avatar: peerAvatar,
			Description: c.Description, Owner: c.Owner,
			TimerSeconds: c.TimerSeconds, PinText: c.PinText, PinID: c.PinID,
			Pinned: mc.Member.Pinned, Muted: mc.Member.Muted, Unread: mc.Member.Unread,
			ReadAt: ISO(readAt), TypingIDs: typingIds,
			HasMessages: hasMessagesSet[c.ID],
			MemberIDs:   nonNilStrings(memberIds),
			CreatedAt:   ISO(c.CreatedAt),
		}
		if !isChannel {
			out.PinText = ""
			out.PinID = nil
			out.Unread = 0
		}
		if isChannel {
			n := len(fullMemberIds)
			out.SubscriberCount = &n
		}
		chats = append(chats, out)
	}

	// Messages: TS reverses the DESC window to ascending order.
	messages := make([]MessageOut, 0, len(allMessagesDesc))
	for i := len(allMessagesDesc) - 1; i >= 0; i-- {
		m := allMessagesDesc[i]
		sourceChat, hasChat := chatByID[m.ChatID]
		isChannel := hasChat && sourceChat.Kind == "channel"
		ownsChannel := isChannel && sourceChat.Owner == u.ID
		out := MessageOut{
			ID: m.ID, ChatID: m.ChatID, SenderID: m.SenderID, Text: m.Text,
			Type: m.Type, Media: m.Media, FileName: m.FileName,
			Duration: m.Duration, ReplyTo: m.ReplyTo,
			ForwardedFrom: m.ForwardedFrom, Encrypted: m.Encrypted,
			Edited: m.Edited, Reactions: m.Reactions,
			CreatedAt: ISO(m.CreatedAt),
		}
		if isChannel {
			out.Reactions = redactChannelReactions(m, u.ID, ownsChannel)
			if !(ownsChannel) && m.SenderID != u.ID {
				out.SenderID = m.ChatID
			}
			views := viewCounts[m.ID]
			if views < 1 {
				views = 1
			}
			viewed := viewedByMe[m.ID]
			out.Views = &views
			out.Viewed = &viewed
			if m.AuthorSignature != "" {
				sig := m.AuthorSignature
				out.AuthorSignature = &sig
			}
			out.RichJSON = m.RichJSON
			if out.RichJSON != nil && *out.RichJSON == "" {
				out.RichJSON = nil
			}
		}
		messages = append(messages, out)
	}

	calls := make([]CallOut, 0, len(callRows))
	for _, c := range callRows {
		status := c.Status
		if status == "ringing" && c.CreatedAt.Before(now.Add(-60*time.Second)) {
			if c.Callee == u.ID {
				status = "missed"
			} else {
				status = "cancelled"
			}
		}
		calls = append(calls, CallOut{
			ID: c.ID, Caller: c.Caller, Callee: c.Callee, Status: status,
			Video: c.Video, Duration: c.Duration, CreatedAt: ISO(c.CreatedAt),
		})
	}

	if people == nil {
		people = []PersonOut{}
	}
	// Stories: contacts of the viewer (the whole workspace for an admin).
	// Two days is the widest window; each story expires after its own
	// 6/12/24 hours, so rows still in the two-day window can be dropped
	// here. Photo bytes are not part of the snapshot.
	storyUserIDs := []string{u.ID}
	if u.Role == "admin" {
		for _, p := range visibleRows {
			if p.ID != u.ID {
				storyUserIDs = append(storyUserIDs, p.ID)
			}
		}
	} else {
		for id := range contactSet {
			if id != u.ID {
				storyUserIDs = append(storyUserIDs, id)
			}
		}
	}
	storyRows, err := s.Store.StoriesForUsers(ctx, storyUserIDs, now.Add(-48*time.Hour))
	if err != nil {
		return nil, err
	}
	stories := make([]StoryOut, 0, len(storyRows))
	for _, st := range storyRows {
		if !st.ExpiresAt().After(now) {
			continue
		}
		stories = append(stories, StoryOut{
			ID: st.ID, UserID: st.UserID, Kind: st.Kind,
			PeriodHours: st.PeriodHours, Text: st.Text,
			CreatedAt: ISO(st.CreatedAt),
		})
	}
	return &SnapshotOut{
		Me: me, People: people, ContactIDs: contactIds,
		Chats: chats, Messages: messages, Calls: calls, Stories: stories,
	}, nil
}

// People exposes buildPeople for the write-path handlers (lookup,
// search) so public person JSON stays identical to the snapshot.
func (s *Service) People(ctx context.Context, rows []store.User, viewer store.User, contactSet map[string]bool) ([]PersonOut, error) {
	return s.buildPeople(ctx, rows, viewer, contactSet, time.Now())
}

// buildPeople mirrors publicUsersWithDevices + visibleAvatar +
// workspaceMember, preserving input row order.
func (s *Service) buildPeople(ctx context.Context, rows []store.User, viewer store.User, contactSet map[string]bool, now time.Time) ([]PersonOut, error) {
	if len(rows) == 0 {
		return []PersonOut{}, nil
	}
	ids := make([]string, 0, len(rows))
	for _, u := range rows {
		ids = append(ids, u.ID)
	}
	devicesByUser, err := s.Store.DevicesByUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make([]PersonOut, 0, len(rows))
	for _, p := range rows {
		devices := devicesByUser[p.ID]
		devOut := make([]DeviceOut, 0, len(devices))
		for _, d := range devices {
			devOut = append(devOut, DeviceOut{ID: d.ID, PublicKey: d.PublicKey, Name: d.Name})
		}
		if p.PublicKey != nil && *p.PublicKey != "" {
			found := false
			for _, d := range devOut {
				if d.PublicKey == *p.PublicKey {
					found = true
					break
				}
			}
			if !found {
				devOut = append([]DeviceOut{{ID: "primary", PublicKey: *p.PublicKey}}, devOut...)
			}
		}
		publicKeys := make([]string, 0, len(devOut))
		for _, d := range devOut {
			publicKeys = append(publicKeys, d.PublicKey)
		}
		isMember := p.Workspace == viewer.Workspace
		out = append(out, PersonOut{
			ID: p.ID, Name: p.Name, Handle: p.Handle,
			Avatar: visibleAvatar(p, viewer.ID, contactSet),
			Bio:    p.Bio, Online: isOnline(p, now),
			PublicKey: p.PublicKey, Role: p.Role,
			Devices: devOut, PublicKeys: publicKeys,
			WorkspaceMember: &isMember,
		})
	}
	return out, nil
}

func visibleAvatar(p store.User, viewerID string, contactSet map[string]bool) string {
	if p.ID == viewerID {
		return p.Avatar
	}
	mode := "everyone"
	if v, ok := p.PreferencesMap()["avatarVisibility"].(string); ok && v != "" {
		mode = v
	}
	if mode == "none" {
		return ""
	}
	if mode == "contacts" && !contactSet[p.ID] {
		return ""
	}
	return p.Avatar
}

func isOnline(u store.User, now time.Time) bool {
	if off, ok := u.PreferencesMap()["onlineStatus"].(bool); ok && off == false {
		// TS: preferences?.onlineStatus !== false
		return false
	}
	return u.LastSeen.After(now.Add(-180 * time.Second))
}

func redactChannelReactions(m store.Message, viewerID string, ownsChannel bool) map[string][]string {
	out := make(map[string][]string, len(m.Reactions))
	keys := make([]string, 0, len(m.Reactions))
	for k := range m.Reactions {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, emoji := range keys {
		ids := m.Reactions[emoji]
		mapped := make([]string, len(ids))
		for i, id := range ids {
			if id == viewerID || ownsChannel {
				mapped[i] = id
			} else {
				sum := store.Digest(m.ID + ":" + id)
				mapped[i] = "hidden:" + sum[:16]
			}
		}
		out[emoji] = mapped
	}
	return out
}

func rawPreferences(u store.User) json.RawMessage {
	if len(u.Preferences) == 0 {
		return json.RawMessage(`{}`)
	}
	return u.Preferences
}

func (s *Service) runSweeps(ctx context.Context, ids []string, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if now.Sub(s.lastRate) > time.Minute {
		s.lastRate = now
		if err := s.Store.SweepRateAndSecurity(ctx, now); err != nil {
			s.logger().Error("rate/security sweep failed", "error", err)
		}
	}
	if now.Sub(s.lastCall) > time.Minute {
		s.lastCall = now
		if err := s.Store.SweepCalls(ctx, now); err != nil {
			s.logger().Error("call sweep failed", "error", err)
		}
	}
	if len(ids) > 0 && now.Sub(s.lastMedia) > time.Minute {
		s.lastMedia = now
		if err := s.Store.SweepMedia(ctx, ids, now); err != nil {
			s.logger().Error("media sweep failed", "error", err)
		}
	}
	if now.Sub(s.lastStory) > time.Minute {
		s.lastStory = now
		files, err := s.Store.DeleteExpiredStories(ctx, now.Add(-48*time.Hour))
		if err != nil {
			s.logger().Error("story sweep failed", "error", err)
		}
		if s.Files != nil {
			for _, file := range files {
				if err := s.Files.Delete(file); err != nil {
					s.logger().Error("story photo delete failed", "error", err)
				}
			}
		}
	}
}

// SnapshotForToken is a small adapter for tests/tools.
func (s *Service) SnapshotForToken(ctx context.Context, token string) (*SnapshotOut, error) {
	return s.SnapshotByToken(ctx, token)
}

type orderedSet struct {
	seen map[string]bool
	list []string
}

func (o *orderedSet) add(id string) {
	if o.seen == nil {
		o.seen = map[string]bool{}
	}
	if !o.seen[id] {
		o.seen[id] = true
		o.list = append(o.list, id)
	}
}

func (o *orderedSet) has(id string) bool { return o.seen != nil && o.seen[id] }

func setOf(ids []string) map[string]bool {
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out
}

func contains(list []string, id string) bool {
	for _, v := range list {
		if v == id {
			return true
		}
	}
	return false
}

func nonNilStrings(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}
