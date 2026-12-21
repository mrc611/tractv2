package store

import (
	"context"
	"encoding/json"
)

// PushKeys mirrors the stored subscription keys object.
type PushKeys struct {
	Auth   string `json:"auth"`
	P256dh string `json:"p256dh"`
}

// PushSubscription is one device endpoint.
type PushSubscription struct {
	Endpoint string
	UserID   string
	Keys     json.RawMessage
}

// PushRecipient is a subscription plus the account's preferences, used to
// honor the notifications toggle.
type PushRecipient struct {
	PushSubscription
	Preferences json.RawMessage
}

// PushSubscriptionsByUser lists the device endpoints of one user.
func (s *Store) PushSubscriptionsByUser(ctx context.Context, userID string) ([]PushSubscription, error) {
	rows, err := s.pool.Query(ctx, `
		select endpoint, user_id, keys from tract_push_subscriptions
		where user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PushSubscription
	for rows.Next() {
		var p PushSubscription
		if err := rows.Scan(&p.Endpoint, &p.UserID, &p.Keys); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// UpsertPushSubscription stores (or refreshes) one endpoint.
func (s *Store) UpsertPushSubscription(ctx context.Context, endpoint, userID string, keys json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_push_subscriptions (endpoint, user_id, keys)
		values ($1, $2, $3)
		on conflict (endpoint) do update set user_id = $2, keys = $3`,
		endpoint, userID, keys)
	return err
}

// DeletePushSubscription removes one endpoint.
func (s *Store) DeletePushSubscription(ctx context.Context, endpoint string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_push_subscriptions where endpoint = $1`, endpoint)
	return err
}

// DeletePushSubscriptionForUser is the push-unsubscribe query: only the
// caller's own endpoint is removed.
func (s *Store) DeletePushSubscriptionForUser(ctx context.Context, userID, endpoint string) error {
	_, err := s.pool.Exec(ctx, `
		delete from tract_push_subscriptions where user_id = $1 and endpoint = $2`, userID, endpoint)
	return err
}

// PushRecipientsForUser lists the callee's endpoints with preferences
// (notifyCall).
func (s *Store) PushRecipientsForUser(ctx context.Context, userID string) ([]PushRecipient, error) {
	rows, err := s.pool.Query(ctx, `
		select ps.endpoint, ps.user_id, ps.keys, u.preferences
		from tract_push_subscriptions ps
		join tract_users u on u.id = ps.user_id
		where ps.user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PushRecipient
	for rows.Next() {
		var r PushRecipient
		if err := rows.Scan(&r.Endpoint, &r.UserID, &r.Keys, &r.Preferences); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// PushRecipientsForChat mirrors notifyChat's join: members of the chat,
// not the sender, not muted, with their notification preference.
func (s *Store) PushRecipientsForChat(ctx context.Context, chatID, senderID string) ([]PushRecipient, error) {
	rows, err := s.pool.Query(ctx, `
		select ps.endpoint, ps.user_id, ps.keys, u.preferences
		from tract_push_subscriptions ps
		join tract_members m on m.user_id = ps.user_id
		join tract_users u on u.id = m.user_id
		where m.chat_id = $1 and m.user_id <> $2 and m.muted = false`, chatID, senderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PushRecipient
	for rows.Next() {
		var r PushRecipient
		if err := rows.Scan(&r.Endpoint, &r.UserID, &r.Keys, &r.Preferences); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// UnreadTotals is the app-icon badge number per user (saved chats excluded,
// same rule as the client).
func (s *Store) UnreadTotals(ctx context.Context, userIDs []string) (map[string]int, error) {
	out := map[string]int{}
	if len(userIDs) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select m.user_id, coalesce(sum(m.unread), 0)::int
		from tract_members m
		join tract_chats c on c.id = m.chat_id
		where m.user_id = any($1::text[]) and c.kind <> 'saved'
		group by m.user_id`, userIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var total int
		if err := rows.Scan(&id, &total); err != nil {
			return nil, err
		}
		out[id] = total
	}
	return out, rows.Err()
}

// ChatTitleForPush picks the push title the way route.ts does: the chat
// name for groups and channels, the sender's name for direct chats.
func (s *Store) ChatTitleForPush(ctx context.Context, chatID, fallbackName string) string {
	chat, found, err := s.ChatByID(ctx, chatID)
	if err != nil || !found {
		return fallbackName
	}
	if chat.Kind == "group" || chat.Kind == "channel" {
		return chat.Name
	}
	return fallbackName
}
