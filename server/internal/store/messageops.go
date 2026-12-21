package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// MessageRow is the full tract_messages row the write path needs (the
// snapshot uses the narrower Message projection).
type MessageRow struct {
	ID              string
	ChatID          string
	SenderID        string
	Text            string
	Type            string
	Media           *string
	FileName        *string
	Duration        int
	ReplyTo         *string
	ExpiresAt       *time.Time
	ForwardedFrom   *string
	AuthorSignature string
	RichJSON        *string
	Encrypted       bool
	Edited          bool
	MediaVersion    int
	Reactions       map[string][]string
	CreatedAt       time.Time
}

const messageColumns = `id, chat_id, sender_id, text, type, media, file_name,
	duration, reply_to, expires_at, forwarded_from, author_signature,
	rich_json, encrypted, edited, media_version, reactions, created_at`

func scanMessageRow(row interface {
	Scan(dest ...any) error
}) (MessageRow, error) {
	var m MessageRow
	var reactionsRaw []byte
	err := row.Scan(
		&m.ID, &m.ChatID, &m.SenderID, &m.Text, &m.Type, &m.Media, &m.FileName,
		&m.Duration, &m.ReplyTo, &m.ExpiresAt, &m.ForwardedFrom, &m.AuthorSignature,
		&m.RichJSON, &m.Encrypted, &m.Edited, &m.MediaVersion, &reactionsRaw, &m.CreatedAt,
	)
	if err != nil {
		return MessageRow{}, err
	}
	m.Reactions = map[string][]string{}
	if len(reactionsRaw) > 0 {
		_ = json.Unmarshal(reactionsRaw, &m.Reactions)
		if m.Reactions == nil {
			m.Reactions = map[string][]string{}
		}
	}
	return m, nil
}

// MessageByID loads one message row.
func (s *Store) MessageByID(ctx context.Context, id string) (MessageRow, bool, error) {
	row := s.pool.QueryRow(ctx, `select `+messageColumns+` from tract_messages where id = $1`, id)
	m, err := scanMessageRow(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return MessageRow{}, false, nil
	}
	if err != nil {
		return MessageRow{}, false, err
	}
	return m, true, nil
}

// SendParams is the insert payload for "send" and "forward-message".
type SendParams struct {
	ID              string
	ChatID          string
	SenderID        string
	Text            string
	Type            string
	Media           *string
	FileName        *string
	Duration        int
	ReplyTo         *string
	ExpiresAt       *time.Time
	ForwardedFrom   *string
	AuthorSignature string
	RichJSON        *string
	Encrypted       bool
	// Edited is only set by save-message, which keeps the source flag
	// (TS spreads the original row, so an edited post stays edited).
	Edited bool
}

// InsertMessage writes the message and reports whether the row was new
// (onConflictDoNothing + returning, like TS).
func (s *Store) InsertMessage(ctx context.Context, p SendParams) (bool, error) {
	var id string
	err := s.pool.QueryRow(ctx, `
		insert into tract_messages (id, chat_id, sender_id, text, type, media,
			file_name, duration, reply_to, expires_at, forwarded_from,
			author_signature, rich_json, encrypted, edited)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		on conflict do nothing
		returning id`,
		p.ID, p.ChatID, p.SenderID, p.Text, p.Type, p.Media, p.FileName,
		p.Duration, p.ReplyTo, p.ExpiresAt, p.ForwardedFrom, p.AuthorSignature,
		p.RichJSON, p.Encrypted, p.Edited).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

// EditParams carries the optional columns an edit may change.
type EditParams struct {
	Text             string
	AuthorSignature  *string
	RichJSON         *string
	RichJSONSet      bool
	Media            *string
	Type             string
	FileName         *string
	MediaVersionBump bool
}

// EditMessage applies the whitelisted edit columns.
func (s *Store) EditMessage(ctx context.Context, id string, p EditParams) error {
	set := `text = $2, edited = true`
	args := []any{id, p.Text}
	if p.AuthorSignature != nil {
		set += `, author_signature = $3`
		args = append(args, *p.AuthorSignature)
	}
	if p.RichJSONSet {
		idx := len(args) + 1
		set += `, rich_json = $` + itoa(idx)
		args = append(args, p.RichJSON)
	}
	if p.Media != nil {
		idx := len(args) + 1
		set += `, media = $` + itoa(idx)
		args = append(args, *p.Media)
		idx++
		set += `, file_name = $` + itoa(idx)
		args = append(args, p.FileName)
		idx++
		set += `, type = $` + itoa(idx)
		args = append(args, p.Type)
		set += `, duration = 0`
		if p.MediaVersionBump {
			set += `, media_version = media_version + 1`
		}
	}
	_, err := s.pool.Exec(ctx, `update tract_messages set `+set+` where id = $1`, args...)
	return err
}

// DeleteMessage removes one message (cascades hide/view rows).
func (s *Store) DeleteMessage(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_messages where id = $1`, id)
	return err
}

// MessageIDsInChat mirrors the delete-messages selection.
func (s *Store) MessageIDsInChat(ctx context.Context, chatID string, ids []string, limit int) ([]string, error) {
	var rows pgx.Rows
	var err error
	if ids == nil {
		rows, err = s.pool.Query(ctx, `
			select id from tract_messages where chat_id = $1 limit $2`, chatID, limit)
	} else {
		rows, err = s.pool.Query(ctx, `
			select id from tract_messages where chat_id = $1 and id = any($2::text[]) limit $3`,
			chatID, ids, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// DeleteMessagesInChat removes every matching message (or the listed ids).
func (s *Store) DeleteMessagesInChat(ctx context.Context, chatID string, ids []string) error {
	if ids == nil {
		_, err := s.pool.Exec(ctx, `delete from tract_messages where chat_id = $1`, chatID)
		return err
	}
	_, err := s.pool.Exec(ctx, `
		delete from tract_messages where chat_id = $1 and id = any($2::text[])`, chatID, ids)
	return err
}

// HideMessages batches "delete for me" rows under the Postgres parameter cap.
func (s *Store) HideMessages(ctx context.Context, userID string, messageIDs []string) error {
	const batch = 500
	for start := 0; start < len(messageIDs); start += batch {
		end := start + batch
		if end > len(messageIDs) {
			end = len(messageIDs)
		}
		_, err := s.pool.Exec(ctx, `
			insert into tract_message_hidden (message_id, user_id)
			select unnest($1::text[]), $2
			on conflict do nothing`, messageIDs[start:end], userID)
		if err != nil {
			return err
		}
	}
	return nil
}

// ToggleReaction mirrors the TS transaction: lock the row, flip the emoji
// membership, write the new map back.
func (s *Store) ToggleReaction(ctx context.Context, messageID, userID, emoji string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var raw []byte
	err = tx.QueryRow(ctx, `
		select reactions from tract_messages where id = $1 for update`, messageID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	reactions := map[string][]string{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &reactions)
		if reactions == nil {
			reactions = map[string][]string{}
		}
	}
	ids := reactions[emoji]
	found := false
	next := make([]string, 0, len(ids)+1)
	for _, id := range ids {
		if id == userID {
			found = true
			continue
		}
		next = append(next, id)
	}
	if !found {
		next = append(next, userID)
	}
	reactions[emoji] = next
	out, err := json.Marshal(reactions)
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `update tract_messages set reactions = $2 where id = $1`, messageID, out); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// MessageDeliveriesDrop clears delivery rows for a replaced attachment.
func (s *Store) MessageDeliveriesDrop(ctx context.Context, messageID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_media_deliveries where message_id = $1`, messageID)
	return err
}

// MessageDeliveryAdd records that the uploader's device holds the file.
func (s *Store) MessageDeliveryAdd(ctx context.Context, messageID, userID string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_media_deliveries (message_id, user_id) values ($1, $2)
		on conflict do nothing`, messageID, userID)
	return err
}

// MessageViewAdd marks channel posts as seen by the user.
func (s *Store) MessageViewAdd(ctx context.Context, messageIDs []string, userID string) error {
	if len(messageIDs) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		insert into tract_message_views (message_id, user_id)
		select unnest($1::text[]), $2
		on conflict do nothing`, messageIDs, userID)
	return err
}

// ChannelMessagesVisible returns the requested ids that live in channels
// the user belongs to (mark-views gate). The query shape (in-list, same
// join order, no distinct) matches the TS statement so row order — and
// therefore the response order of the mark-views action — is the same.
func (s *Store) ChannelMessagesVisible(ctx context.Context, userID string, ids []string) ([]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args := make([]any, 0, len(ids)+1)
	placeholders := ""
	for _, id := range ids {
		if placeholders != "" {
			placeholders += ", "
		}
		args = append(args, id)
		placeholders += "$" + itoa(len(args))
	}
	args = append(args, userID)
	rows, err := s.pool.Query(ctx, `
		select m.id
		from tract_messages m
		join tract_chats c on m.chat_id = c.id
		join tract_members me on c.id = me.chat_id
		where m.id in (`+placeholders+`) and c.kind = 'channel' and me.user_id = $`+itoa(len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	seen := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, rows.Err()
}

// SavedChatID resolves the user's «Избранное» chat.
func (s *Store) SavedChatID(ctx context.Context, userID string) (string, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select c.id
		from tract_chats c
		join tract_members m on c.id = m.chat_id
		where m.user_id = $1 and c.kind = 'saved'
		limit 1`, userID)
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

// DirectPeerOf returns the other member of a direct chat (first match).
func (s *Store) DirectPeerOf(ctx context.Context, chatID, userID string) (string, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select user_id from tract_members
		where chat_id = $1 and user_id <> $2 limit 1`, chatID, userID)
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

// PinStillExists reports whether a pinned message is still in the chat.
func (s *Store) PinStillExists(ctx context.Context, messageID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `
		select exists(select 1 from tract_messages where id = $1)`, messageID).Scan(&exists)
	return exists, err
}
