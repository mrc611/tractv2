package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// ChatAccess mirrors TS access(): the caller's membership plus the chat
// row, or not-found when the user is not a member (route returns 403).
func (s *Store) ChatAccess(ctx context.Context, userID, chatID string) (Chat, Member, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select c.id, c.name, c.kind, c.avatar, c.description, c.owner,
		       c.timer_seconds, c.pin_text, c.pin_id, c.created_at,
		       m.chat_id, m.user_id, m.pinned, m.muted, m.unread, m.read_at, m.typing_at
		from tract_members m
		join tract_chats c on c.id = m.chat_id
		where m.user_id = $1 and m.chat_id = $2
		limit 1`, userID, chatID)
	var c Chat
	var m Member
	err := row.Scan(
		&c.ID, &c.Name, &c.Kind, &c.Avatar, &c.Description, &c.Owner,
		&c.TimerSeconds, &c.PinText, &c.PinID, &c.CreatedAt,
		&m.ChatID, &m.UserID, &m.Pinned, &m.Muted, &m.Unread, &m.ReadAt, &m.TypingAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Chat{}, Member{}, false, nil
	}
	if err != nil {
		return Chat{}, Member{}, false, err
	}
	return c, m, true, nil
}

// ChatByID loads one chat row.
func (s *Store) ChatByID(ctx context.Context, id string) (Chat, bool, error) {
	row := s.pool.QueryRow(ctx, `select `+chatColumns+` from tract_chats where id = $1`, id)
	var c Chat
	err := row.Scan(&c.ID, &c.Name, &c.Kind, &c.Avatar, &c.Description,
		&c.Owner, &c.TimerSeconds, &c.PinText, &c.PinID, &c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Chat{}, false, nil
	}
	if err != nil {
		return Chat{}, false, err
	}
	return c, true, nil
}

// HasMember reports whether the user belongs to the chat (call-start).
func (s *Store) HasMember(ctx context.Context, chatID, userID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `
		select exists(select 1 from tract_members where chat_id = $1 and user_id = $2)`,
		chatID, userID).Scan(&exists)
	return exists, err
}

// ChatMemberIDs lists the members of a chat.
func (s *Store) ChatMemberIDs(ctx context.Context, chatID string) ([]string, error) {
	return s.idList(ctx, `select user_id from tract_members where chat_id = $1 order by user_id`, chatID)
}

// ExistingRoomWithPeer mirrors the create-chat fast path: a direct room
// shared with the peer, or (for groups) no lookup at all.
func (s *Store) ExistingRoomWithPeer(ctx context.Context, userID, peerID, kind string) (string, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select m2.chat_id
		from tract_members m1
		join tract_chats c on c.id = m1.chat_id
		join tract_members m2 on m2.chat_id = m1.chat_id
		where m1.user_id = $1 and m2.user_id = $2 and c.kind = $3
		limit 1`, userID, peerID, kind)
	var id string
	err := row.Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return id, true, nil
}

// InsertChat writes the chat row and its memberships in one transaction.
func (s *Store) InsertChat(ctx context.Context, c Chat, memberIDs []string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		insert into tract_chats (id, name, kind, avatar, description, owner, timer_seconds, pin_text)
		values ($1, $2, $3, $4, $5, $6, $7, $8)`,
		c.ID, c.Name, c.Kind, c.Avatar, c.Description, c.Owner, c.TimerSeconds, c.PinText); err != nil {
		return err
	}
	for _, uid := range memberIDs {
		if _, err := tx.Exec(ctx, `
			insert into tract_members (chat_id, user_id) values ($1, $2)
			on conflict do nothing`, c.ID, uid); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// UpdateChatFields applies a whitelisted set of chat columns. Supported
// keys: name, description, avatar, timer_seconds, pin_id, pin_text.
func (s *Store) UpdateChatFields(ctx context.Context, chatID string, fields map[string]any) error {
	if len(fields) == 0 {
		return nil
	}
	set := ""
	args := []any{chatID}
	i := 2
	for _, key := range []string{"name", "description", "avatar", "timer_seconds", "pin_id", "pin_text"} {
		v, ok := fields[key]
		if !ok {
			continue
		}
		if set != "" {
			set += ", "
		}
		set += key + " = $" + itoa(i)
		args = append(args, v)
		i++
	}
	if set == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `update tract_chats set `+set+` where id = $1`, args...)
	return err
}

// DeleteChat removes a chat; memberships and messages cascade.
func (s *Store) DeleteChat(ctx context.Context, chatID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_chats where id = $1`, chatID)
	return err
}

// DeleteMember removes one membership.
func (s *Store) DeleteMember(ctx context.Context, chatID, userID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_members where chat_id = $1 and user_id = $2`, chatID, userID)
	return err
}

// UpsertMembers adds memberships, ignoring duplicates.
func (s *Store) UpsertMembers(ctx context.Context, chatID string, userIDs []string) error {
	for _, uid := range userIDs {
		if _, err := s.pool.Exec(ctx, `
			insert into tract_members (chat_id, user_id) values ($1, $2)
			on conflict do nothing`, chatID, uid); err != nil {
			return err
		}
	}
	return nil
}

// DeleteMembers removes several memberships at once.
func (s *Store) DeleteMembers(ctx context.Context, chatID string, userIDs []string) error {
	if len(userIDs) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		delete from tract_members where chat_id = $1 and user_id = any($2::text[])`, chatID, userIDs)
	return err
}

// AddChannelOptOut remembers that a user left a channel.
func (s *Store) AddChannelOptOut(ctx context.Context, userID, chatID string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_channel_optouts (user_id, chat_id) values ($1, $2)
		on conflict do nothing`, userID, chatID)
	return err
}

// DeleteChannelOptOut clears the opt-out so joining works again.
func (s *Store) DeleteChannelOptOut(ctx context.Context, userID, chatID string) error {
	_, err := s.pool.Exec(ctx, `
		delete from tract_channel_optouts where user_id = $1 and chat_id = $2`, userID, chatID)
	return err
}

// SetTyping stamps the member's typing_at (route.ts "typing").
func (s *Store) SetTyping(ctx context.Context, chatID, userID string, at time.Time) error {
	_, err := s.pool.Exec(ctx, `
		update tract_members set typing_at = $3 where chat_id = $1 and user_id = $2`, chatID, userID, at)
	return err
}

// ClearTyping resets typing_at after a send.
func (s *Store) ClearTyping(ctx context.Context, chatID, userID string) error {
	_, err := s.pool.Exec(ctx, `
		update tract_members set typing_at = null where chat_id = $1 and user_id = $2`, chatID, userID)
	return err
}

// MemberReadState mirrors the four one-column membership toggles.
func (s *Store) SetMemberReadState(ctx context.Context, chatID, userID string, action string, currentUnread int) error {
	switch action {
	case "read":
		_, err := s.pool.Exec(ctx, `
			update tract_members set unread = 0, read_at = now() where chat_id = $1 and user_id = $2`, chatID, userID)
		return err
	case "chat-unread":
		n := currentUnread
		if n < 1 {
			n = 1
		}
		_, err := s.pool.Exec(ctx, `
			update tract_members set unread = $3, read_at = to_timestamp(0) where chat_id = $1 and user_id = $2`, chatID, userID, n)
		return err
	case "chat-pin":
		_, err := s.pool.Exec(ctx, `
			update tract_members set pinned = not pinned where chat_id = $1 and user_id = $2`, chatID, userID)
		return err
	case "chat-mute":
		_, err := s.pool.Exec(ctx, `
			update tract_members set muted = not muted where chat_id = $1 and user_id = $2`, chatID, userID)
		return err
	}
	return nil
}

// IncrementUnread bumps unread for every member except the sender.
func (s *Store) IncrementUnread(ctx context.Context, chatID, exceptUserID string) error {
	_, err := s.pool.Exec(ctx, `
		update tract_members set unread = unread + 1
		where chat_id = $1 and user_id <> $2`, chatID, exceptUserID)
	return err
}

// SetChatPin stores the pinned message preview.
func (s *Store) SetChatPin(ctx context.Context, chatID string, pinID *string, pinText string) error {
	_, err := s.pool.Exec(ctx, `update tract_chats set pin_id = $2, pin_text = $3 where id = $1`,
		chatID, pinID, pinText)
	return err
}

// itoa is a tiny dependency-free int formatter for placeholder numbers.
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
