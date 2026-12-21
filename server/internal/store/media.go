package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// MarkMediaDelivered records that a member downloaded a generic attachment
// and reports whether every member has now done so (TS markDelivered).
func (s *Store) MarkMediaDelivered(ctx context.Context, messageID, userID string) (bool, error) {
	if _, err := s.pool.Exec(ctx, `
		insert into tract_media_deliveries (message_id, user_id) values ($1, $2)
		on conflict do nothing`, messageID, userID); err != nil {
		return false, err
	}
	var total, done int
	if err := s.pool.QueryRow(ctx, `
		select (select count(*)::int from tract_members where chat_id = m.chat_id),
		       (select count(*)::int from tract_media_deliveries where message_id = m.id)
		from tract_messages m where m.id = $1`, messageID).Scan(&total, &done); err != nil {
		return false, err
	}
	return done >= total, nil
}

// TruncateMessageMedia drops the bytes of a delivered attachment, leaving
// only the /api/media/<id> pointer.
func (s *Store) TruncateMessageMedia(ctx context.Context, messageID string) error {
	_, err := s.pool.Exec(ctx, `
		update tract_messages set media = '/api/media/' || id where id = $1`, messageID)
	return err
}

// AvatarBlob is one tract_avatars row without the updated_at column.
type AvatarBlob struct {
	Mime string
	Etag string
	Data []byte
}

// AvatarByUserID loads a profile photo.
func (s *Store) AvatarByUserID(ctx context.Context, userID string) (AvatarBlob, bool, error) {
	var a AvatarBlob
	err := s.pool.QueryRow(ctx, `
		select mime, etag, data from tract_avatars where user_id = $1`, userID).
		Scan(&a.Mime, &a.Etag, &a.Data)
	if errors.Is(err, pgx.ErrNoRows) {
		return AvatarBlob{}, false, nil
	}
	if err != nil {
		return AvatarBlob{}, false, err
	}
	return a, true, nil
}

// ContactLinkExists mirrors the either-way contact check in the avatar route.
func (s *Store) ContactLinkExists(ctx context.Context, a, b string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `
		select exists(
			select 1 from tract_contacts
			where (owner_id = $1 and contact_id = $2)
			   or (owner_id = $2 and contact_id = $1))`, a, b).Scan(&exists)
	return exists, err
}

// SharedChatExists reports whether two users share at least one chat.
func (s *Store) SharedChatExists(ctx context.Context, a, b string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `
		select exists(
			select 1 from tract_members m1
			join tract_members m2 on m2.chat_id = m1.chat_id
			where m1.user_id = $1 and m2.user_id = $2)`, a, b).Scan(&exists)
	return exists, err
}
