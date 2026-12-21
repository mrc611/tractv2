package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Channel-seed queries behind internal/channels (cmd/channel). They mirror
// src/lib/channels.ts line by line.

// UserByHandleInWorkspace finds the @611 account of a workspace.
func (s *Store) UserByHandleInWorkspace(ctx context.Context, handle, workspace string) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select `+userColumns+` from tract_users
		where handle = $1 and workspace = $2
		limit 1`, handle, workspace)
	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

// FirstAdmin returns the first administrator account, like the TS fallback
// owner lookup (no workspace filter).
func (s *Store) FirstAdmin(ctx context.Context) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select `+userColumns+` from tract_users where role = 'admin' limit 1`)
	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

// UpsertTractChannel creates the official channel when missing and always
// stamps its owner (TS insert ... on conflict do nothing + update owner).
func (s *Store) UpsertTractChannel(ctx context.Context, id, name, description, owner string) error {
	if _, err := s.pool.Exec(ctx, `
		insert into tract_chats (id, name, kind, avatar, description, owner)
		values ($1, $2, 'channel', 'group:channel', $3, $4)
		on conflict do nothing`, id, name, description, owner); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `update tract_chats set owner = $2 where id = $1`, id, owner)
	return err
}

// ChannelSubscriberIDs lists every user except the ones who opted out.
func (s *Store) ChannelSubscriberIDs(ctx context.Context, chatID string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		select u.id from tract_users u
		where not exists (
			select 1 from tract_channel_optouts o
			where o.chat_id = $1 and o.user_id = u.id)`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// SeedPostSeeds returns the ledger of already published seed posts.
func (s *Store) SeedPostSeeds(ctx context.Context) (map[string]bool, error) {
	rows, err := s.pool.Query(ctx, `select seed from tract_seed_posts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var seed string
		if err := rows.Scan(&seed); err != nil {
			return nil, err
		}
		out[seed] = true
	}
	return out, rows.Err()
}

// SeedPost is one pending channel publication.
type SeedPost struct {
	Seed string
	ID   string
	Text string
}

// PublishSeedPosts inserts the pending posts and records them in the ledger
// in one transaction.
func (s *Store) PublishSeedPosts(ctx context.Context, chatID, owner string, posts []SeedPost, start time.Time) error {
	if len(posts) == 0 {
		return nil
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for i, p := range posts {
		if _, err := tx.Exec(ctx, `
			insert into tract_messages (id, chat_id, sender_id, text, type, created_at)
			values ($1, $2, $3, $4, 'text', $5)
			on conflict do nothing`,
			p.ID, chatID, owner, p.Text, start.Add(time.Duration(i)*time.Second)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			insert into tract_seed_posts (seed) values ($1)
			on conflict do nothing`, p.Seed); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// ChatOwner reads the owner column of a chat.
func (s *Store) ChatOwner(ctx context.Context, chatID string) (string, bool, error) {
	var owner string
	err := s.pool.QueryRow(ctx, `select owner from tract_chats where id = $1`, chatID).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return owner, true, nil
}
