package store

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// Chat mirrors a tract_chats row.
type Chat struct {
	ID           string
	Name         string
	Kind         string
	Avatar       string
	Description  string
	Owner        string
	TimerSeconds int
	PinText      string
	PinID        *string
	CreatedAt    time.Time
}

// Member mirrors a tract_members row.
type Member struct {
	ChatID   string
	UserID   string
	Pinned   bool
	Muted    bool
	Unread   int
	ReadAt   time.Time
	TypingAt *time.Time
}

// MineChat is one (chat, my membership) pair from the snapshot query.
type MineChat struct {
	Chat   Chat
	Member Member
}

const chatColumns = `id, name, kind, avatar, description, owner,
	timer_seconds, pin_text, pin_id, created_at`

// MineChats returns every chat the user belongs to, with their membership.
func (s *Store) MineChats(ctx context.Context, userID string) ([]MineChat, error) {
	rows, err := s.pool.Query(ctx, `
		select `+prefixCols("c", chatColumns)+`,
		       m.chat_id, m.user_id, m.pinned, m.muted, m.unread, m.read_at, m.typing_at
		from tract_members m
		join tract_chats c on c.id = m.chat_id
		where m.user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MineChat
	for rows.Next() {
		var mc MineChat
		if err := rows.Scan(
			&mc.Chat.ID, &mc.Chat.Name, &mc.Chat.Kind, &mc.Chat.Avatar,
			&mc.Chat.Description, &mc.Chat.Owner, &mc.Chat.TimerSeconds,
			&mc.Chat.PinText, &mc.Chat.PinID, &mc.Chat.CreatedAt,
			&mc.Member.ChatID, &mc.Member.UserID, &mc.Member.Pinned,
			&mc.Member.Muted, &mc.Member.Unread, &mc.Member.ReadAt,
			&mc.Member.TypingAt,
		); err != nil {
			return nil, err
		}
		out = append(out, mc)
	}
	return out, rows.Err()
}

func prefixCols(prefix, cols string) string {
	parts := strings.Split(cols, ",")
	for i, p := range parts {
		parts[i] = prefix + "." + strings.TrimSpace(p)
	}
	return strings.Join(parts, ", ")
}

// AllMembers returns every membership of the given chats.
func (s *Store) AllMembers(ctx context.Context, chatIDs []string) ([]Member, error) {
	if len(chatIDs) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, `
		select chat_id, user_id, pinned, muted, unread, read_at, typing_at
		from tract_members
		where chat_id = any($1::text[])
		order by chat_id, user_id`, chatIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ChatID, &m.UserID, &m.Pinned, &m.Muted, &m.Unread, &m.ReadAt, &m.TypingAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// Message mirrors the snapshot's selected tract_messages columns.
// Media is already rewritten by SQL to the /api/media/<id>?v=N form
// exactly like the TS case-expression.
type Message struct {
	ID              string
	ChatID          string
	SenderID        string
	Text            string
	Type            string
	Media           *string
	FileName        *string
	Duration        int
	ReplyTo         *string
	ForwardedFrom   *string
	AuthorSignature string
	RichJSON        *string
	Encrypted       bool
	Edited          bool
	Reactions       map[string][]string
	CreatedAt       time.Time
}

// MessagesForViewer mirrors the TS snapshot message query: newest 600,
// hidden-for-me excluded, media URLs rewritten in SQL.
func (s *Store) MessagesForViewer(ctx context.Context, chatIDs []string, viewerID, mediaBase string) ([]Message, error) {
	if len(chatIDs) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, `
		select id, chat_id, sender_id, text, type, file_name, duration,
		       reply_to, forwarded_from, author_signature, rich_json,
		       encrypted, edited, reactions, created_at,
		       case
		         when type = 'voice' then $3::text || id::text || '?v=' || media_version::text
		         when media like 'data:%' or media like '/api/media/%'
		           then $3::text || id::text || '?v=' || media_version::text
		         else media
		       end as media_url
		from tract_messages m
		where chat_id = any($1::text[]) and (expires_at is null or expires_at>now())
		  and not exists (
		    select 1 from tract_message_hidden h
		    where h.message_id = m.id and h.user_id = $2)
		order by created_at desc, id desc
		limit 600`, chatIDs, viewerID, mediaBase)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Message
	for rows.Next() {
		var m Message
		var reactionsRaw []byte
		if err := rows.Scan(
			&m.ID, &m.ChatID, &m.SenderID, &m.Text, &m.Type, &m.FileName,
			&m.Duration, &m.ReplyTo, &m.ForwardedFrom, &m.AuthorSignature,
			&m.RichJSON, &m.Encrypted, &m.Edited, &reactionsRaw,
			&m.CreatedAt, &m.Media,
		); err != nil {
			return nil, err
		}
		m.Reactions = map[string][]string{}
		if len(reactionsRaw) > 0 {
			_ = json.Unmarshal(reactionsRaw, &m.Reactions)
			if m.Reactions == nil {
				m.Reactions = map[string][]string{}
			}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// MessageViews returns per-message view counts and whether the viewer
// has seen each (channel posts only, mirroring TS).
func (s *Store) MessageViews(ctx context.Context, messageIDs []string, viewerID string) (map[string]int, map[string]bool, error) {
	viewed := map[string]bool{}
	counts := map[string]int{}
	if len(messageIDs) == 0 {
		return counts, viewed, nil
	}
	rows, err := s.pool.Query(ctx, `
		select message_id, count(*)::int, bool_or(user_id = $2)
		from tract_message_views
		where message_id = any($1::text[])
		group by message_id`, messageIDs, viewerID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var n int
		var seen bool
		if err := rows.Scan(&id, &n, &seen); err != nil {
			return nil, nil, err
		}
		counts[id] = n
		viewed[id] = seen
	}
	return counts, viewed, rows.Err()
}

// ChatsWithMessages returns the set of chats containing any message.
func (s *Store) ChatsWithMessages(ctx context.Context, chatIDs []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(chatIDs) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select distinct chat_id from tract_messages where chat_id = any($1::text[])`, chatIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// Call mirrors one tract_calls row as exposed by the snapshot.
type Call struct {
	ID        string
	Caller    string
	Callee    string
	Status    string
	Video     bool
	Duration  int
	CreatedAt time.Time
}

// --- Sweeps (run throttled by the snapshot service, like TS) -----------------

// DeleteExpiredMessages removes self-destructed messages in the chats.
func (s *Store) DeleteExpiredMessages(ctx context.Context, chatIDs []string) error {
	if len(chatIDs) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		delete from tract_messages
		where chat_id = any($1::text[]) and expires_at is not null and expires_at <= now()`, chatIDs)
	return err
}

// SweepRateAndSecurity prunes old rate-limit and security rows.
func (s *Store) SweepRateAndSecurity(ctx context.Context, now time.Time) error {
	if _, err := s.pool.Exec(ctx, `delete from tract_rate_limits where starts < $1`, now.Add(-24*time.Hour)); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `delete from tract_security_events where created_at < $1`, now.Add(-30*24*time.Hour))
	return err
}

// SweepMedia drops inline file payloads older than an hour, replacing
// them with the canonical media URL (TS: concat('/api/media/', id)).
func (s *Store) SweepMedia(ctx context.Context, chatIDs []string, now time.Time) error {
	if len(chatIDs) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		update tract_messages
		set media = concat('/api/media/', id)
		where chat_id = any($1::text[])
		  and media is not null and media like 'data:%'
		  and type = 'file' and created_at < $2`, chatIDs, now.Add(-time.Hour))
	return err
}

// Abuse counters expire in this process. Neither IPs nor stable hashes of
// user identifiers are written to the database.
type rateWindow struct {
	until time.Time
	count int
}

func (s *Store) Limit(_ context.Context, key string, max int, now time.Time) (bool, error) {
	s.limitMu.Lock()
	defer s.limitMu.Unlock()
	if s.counters == nil {
		s.counters = make(map[string]rateWindow)
	}
	if !now.Before(s.nextSweep) {
		for k, v := range s.counters {
			if !v.until.After(now) {
				delete(s.counters, k)
			}
		}
		s.nextSweep = now.Add(time.Minute)
	}
	k := Digest(key)
	v := s.counters[k]
	if !now.Before(v.until) {
		if len(s.counters) >= 100000 {
			return true, nil
		}
		v = rateWindow{until: now.Add(15 * time.Minute)}
	}
	v.count++
	s.counters[k] = v
	return v.count > max, nil
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
