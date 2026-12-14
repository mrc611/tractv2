package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"tract/server/internal/apierr"
)

// UserByHandle loads a user by @ID handle (login/register/recovery).
func (s *Store) UserByHandle(ctx context.Context, handle string) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `select `+userColumns+` from tract_users where handle = $1 limit 1`, handle)
	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

// EmailTakenByOther reports whether another user owns the email.
func (s *Store) EmailTakenByOther(ctx context.Context, email, excludeUserID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `select exists(select 1 from tract_users where email = $1 and id <> $2)`, email, excludeUserID).Scan(&exists)
	return exists, err
}

// HandleTakenByOther reports whether another user owns the handle.
func (s *Store) HandleTakenByOther(ctx context.Context, handle, excludeUserID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx, `select exists(select 1 from tract_users where handle = $1 and id <> $2)`, handle, excludeUserID).Scan(&exists)
	return exists, err
}

// UpdatePassword sets a new scrypt hash.
func (s *Store) UpdatePassword(ctx context.Context, userID, hash string) error {
	_, err := s.pool.Exec(ctx, `update tract_users set password = $1 where id = $2`, hash, userID)
	return err
}

// Invite mirrors a tract_invites row (claim-relevant columns).
type Invite struct {
	Token     string
	Workspace string
	Role      string
	ExpiresAt time.Time
	UsedAt    *time.Time
}

// InviteByTokenDigest loads an invite by sha256(token).
func (s *Store) InviteByTokenDigest(ctx context.Context, tokenDigest string) (Invite, bool, error) {
	var inv Invite
	err := s.pool.QueryRow(ctx, `
		select token, workspace, role, expires_at, used_at
		from tract_invites where token = $1 limit 1`, tokenDigest).
		Scan(&inv.Token, &inv.Workspace, &inv.Role, &inv.ExpiresAt, &inv.UsedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Invite{}, false, nil
	}
	if err != nil {
		return Invite{}, false, err
	}
	return inv, true, nil
}

// RegisterParams carries everything the register tx needs.
type RegisterParams struct {
	UserID            string
	Workspace         string // resolved: invite workspace or env default
	Name              string
	Handle            string
	PasswordHash      string
	PreferencesJSON   []byte
	InviteTokenDigest string // "" when no invite (registration is closed then, caller guards)
	InviteRole        string // "" when no invite
	TractChannelID    string
	SavedChatID       string
}

// RegisterUser mirrors the register transaction in TS: advisory lock,
// handle-exists check, user + Избранное + official channel membership,
// atomic invite claim. Errors are *apierr.Error for user-facing cases.
func (s *Store) RegisterUser(ctx context.Context, p RegisterParams) (string, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(611611001)`); err != nil {
		return "", err
	}
	var exists bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from tract_users where handle = $1)`, p.Handle).Scan(&exists); err != nil {
		return "", err
	}
	if exists {
		return "", apierr.Api("Этот ID уже занят", 409)
	}
	var total int
	if err := tx.QueryRow(ctx, `select count(*)::int from tract_users`).Scan(&total); err != nil {
		return "", err
	}
	role := p.InviteRole
	if role == "" {
		role = "user"
		if total == 0 {
			role = "admin"
		}
	}
	if _, err := tx.Exec(ctx, `
		insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, demo, preferences)
		values ($1,$2,$3,$4,$5,'','',$6,false,$7::jsonb)`,
		p.UserID, p.Workspace, p.Name, p.Handle, p.PasswordHash, role, string(p.PreferencesJSON)); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `
		insert into tract_chats (id, name, kind, avatar, owner)
		values ($1,'Избранное','saved','group:saved',$2)`, p.SavedChatID, p.UserID); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `insert into tract_members (chat_id, user_id) values ($1,$2)`, p.SavedChatID, p.UserID); err != nil {
		return "", err
	}
	var channelExists bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from tract_chats where id = $1)`, p.TractChannelID).Scan(&channelExists); err != nil {
		return "", err
	}
	if channelExists {
		if _, err := tx.Exec(ctx, `
			insert into tract_members (chat_id, user_id) values ($1,$2)
			on conflict do nothing`, p.TractChannelID, p.UserID); err != nil {
			return "", err
		}
	}
	if p.InviteTokenDigest != "" {
		var claimed string
		err := tx.QueryRow(ctx, `
			update tract_invites set used_at = now(), used_by = $2
			where token = $1 and used_at is null
			returning token`, p.InviteTokenDigest, p.UserID).Scan(&claimed)
		if err != nil {
			if err == pgx.ErrNoRows {
				return "", apierr.Api("Приглашение уже использовано", 409)
			}
			return "", err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return p.UserID, nil
}

// InsertSession stores sha256(token) with the user agent, like TS.
func (s *Store) InsertSession(ctx context.Context, tokenDigest, userID, agent string, expires time.Time) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_sessions (token, user_id, agent, expires)
		values ($1,$2,$3,$4)`, tokenDigest, userID, agent, expires)
	return err
}

// DeleteSessionByToken removes one session row by digest.
func (s *Store) DeleteSessionByToken(ctx context.Context, tokenDigest string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_sessions where token = $1`, tokenDigest)
	return err
}

// DeleteUserSessions deletes all sessions of a user except one digest
// (pass "" to delete every session).
func (s *Store) DeleteUserSessions(ctx context.Context, userID, exceptTokenDigest string) error {
	_, err := s.pool.Exec(ctx, `
		delete from tract_sessions where user_id = $1 and token <> $2`, userID, exceptTokenDigest)
	return err
}

// SessionRow is one tract_sessions row for sessions-list.
type SessionRow struct {
	Token     string
	Agent     string
	CreatedAt time.Time
	Expires   time.Time
}

// ListSessions returns every session of a user (unsorted; TS sorts in JS).
func (s *Store) ListSessions(ctx context.Context, userID string) ([]SessionRow, error) {
	rows, err := s.pool.Query(ctx, `
		select token, agent, created_at, expires from tract_sessions where user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SessionRow
	for rows.Next() {
		var r SessionRow
		if err := rows.Scan(&r.Token, &r.Agent, &r.CreatedAt, &r.Expires); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SetPreferences replaces the preferences jsonb.
func (s *Store) SetPreferences(ctx context.Context, userID string, prefs json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `update tract_users set preferences = $1::jsonb where id = $2`, string(prefs), userID)
	return err
}

// UpdateProfile applies profile changes. Keys are column names handled
// here in fixed order; a nil value sets NULL (email/handle clearing).
func (s *Store) UpdateProfile(ctx context.Context, userID string, fields map[string]any) error {
	order := []string{"name", "bio", "email", "handle", "discoverable", "avatar"}
	var sets []string
	args := []any{}
	for _, col := range order {
		v, ok := fields[col]
		if !ok {
			continue
		}
		args = append(args, v)
		sets = append(sets, fmt.Sprintf("%s = $%d", col, len(args)))
	}
	if len(sets) == 0 {
		return nil
	}
	args = append(args, userID)
	query := fmt.Sprintf(`update tract_users set %s where id = $%d`, strings.Join(sets, ", "), len(args))
	_, err := s.pool.Exec(ctx, query, args...)
	return err
}

// DeleteAvatar removes the stored avatar bytes.
func (s *Store) DeleteAvatar(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_avatars where user_id = $1`, userID)
	return err
}

// UpsertAvatar stores avatar bytes with content etag.
func (s *Store) UpsertAvatar(ctx context.Context, userID, mime string, data []byte, etag string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_avatars (user_id, mime, data, etag, updated_at)
		values ($1,$2,$3,$4,now())
		on conflict (user_id) do update
		set mime = excluded.mime, data = excluded.data, etag = excluded.etag, updated_at = now()`,
		userID, mime, data, etag)
	return err
}
