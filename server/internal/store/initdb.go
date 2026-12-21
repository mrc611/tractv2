package store

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

// InitParams mirrors the environment of scripts/initialize.ts.
type InitParams struct {
	// AdminPassword is BOOTSTRAP_ADMIN_PASSWORD; empty means "clean up only".
	AdminPassword string
	// AdminHandle is BOOTSTRAP_ADMIN_LOGIN, already lower-cased and validated
	// by the caller (default "admin").
	AdminHandle string
	// AdminName is BOOTSTRAP_ADMIN_NAME.
	AdminName string
	// PasswordHash is the scrypt hash of AdminPassword (empty when no
	// password was given).
	PasswordHash string
	// Workspace is TRACT_WORKSPACE_ID (default tract-main).
	Workspace string
	// NewID returns a fresh UUID for created rows.
	NewID func() string
}

// InitResult is what cmd/tract-init prints.
type InitResult struct {
	Removed   int
	Admin     bool
	Preserved int
}

var legacyAvatarRe = regexp.MustCompile(`(?i)^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$`)

var legacyAvatarPaths = []string{
	"/media/max.jpg", "/media/sofia.jpg", "/media/artem.jpg", "/media/anna.jpg",
	"/media/denis.jpg", "/media/lena.jpg", "/media/ivan.jpg", "/media/masha.jpg",
}

// Initialize ports scripts/initialize.ts: demo cleanup, legacy secret-chat
// rows, workspace fold, legacy inline avatars, "Избранное" backfill and the
// optional first administrator. Everything runs in one transaction under the
// same advisory lock as first-account registration.
func (s *Store) Initialize(ctx context.Context, p InitParams) (InitResult, error) {
	var res InitResult
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return res, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(611611001)`); err != nil {
		return res, err
	}

	// Legacy demo profiles and every chat they own or belong to.
	rows, err := tx.Query(ctx, `select id from tract_users where demo = true`)
	if err != nil {
		return res, err
	}
	var demoIDs []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return res, err
		}
		demoIDs = append(demoIDs, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, err
	}
	res.Removed = len(demoIDs)
	if len(demoIDs) > 0 {
		if _, err := tx.Exec(ctx, `
			delete from tract_chats
			where owner = any($1::text[])
			   or id in (select chat_id from tract_members where user_id = any($1::text[]))`,
			demoIDs); err != nil {
			return res, err
		}
		if _, err := tx.Exec(ctx, `delete from tract_users where id = any($1::text[])`, demoIDs); err != nil {
			return res, err
		}
	}

	// Secret chats must never live on the server; 611/1 envelopes are RAM-only.
	if _, err := tx.Exec(ctx, `delete from tract_chats where kind = 'secret'`); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx, `drop table if exists tract_secret_relay`); err != nil {
		return res, err
	}

	// Fold old per-demo workspaces into the real installation workspace and
	// drop the bundled sample avatars.
	if _, err := tx.Exec(ctx,
		`update tract_users set workspace = $1`, p.Workspace); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx,
		`update tract_users set avatar = '' where avatar = any($1::text[])`,
		legacyAvatarPaths); err != nil {
		return res, err
	}

	// Older builds kept base64 profile photos inline; move them out once.
	legacy, err := tx.Query(ctx, `
		select id, avatar from tract_users where avatar like 'data:image/%'`)
	if err != nil {
		return res, err
	}
	type legacyAvatar struct{ id, avatar string }
	var legacyRows []legacyAvatar
	for legacy.Next() {
		var row legacyAvatar
		if err := legacy.Scan(&row.id, &row.avatar); err != nil {
			legacy.Close()
			return res, err
		}
		legacyRows = append(legacyRows, row)
	}
	legacy.Close()
	if err := legacy.Err(); err != nil {
		return res, err
	}
	for _, row := range legacyRows {
		match := legacyAvatarRe.FindStringSubmatch(row.avatar)
		if match == nil {
			if _, err := tx.Exec(ctx, `update tract_users set avatar = '' where id = $1`, row.id); err != nil {
				return res, err
			}
			continue
		}
		data, err := base64.StdEncoding.DecodeString(match[2])
		if err != nil || len(data) == 0 {
			if _, err := tx.Exec(ctx, `update tract_users set avatar = '' where id = $1`, row.id); err != nil {
				return res, err
			}
			continue
		}
		mime := "image/" + strings.ToLower(match[1])
		sum := sha256.Sum256(data)
		etag := hex.EncodeToString(sum[:])[:12]
		if _, err := tx.Exec(ctx, `
			insert into tract_avatars (user_id, mime, data, etag)
			values ($1, $2, $3, $4)
			on conflict (user_id) do update
			set mime = excluded.mime, data = excluded.data,
			    etag = excluded.etag, updated_at = now()`,
			row.id, mime, data, etag); err != nil {
			return res, err
		}
		if _, err := tx.Exec(ctx,
			`update tract_users set avatar = $2 where id = $1`,
			row.id, fmt.Sprintf("/api/avatar/%s?v=%s", row.id, etag)); err != nil {
			return res, err
		}
	}

	// Every account needs its "Избранное" chat.
	savedRows, err := tx.Query(ctx, `
		select m.user_id from tract_members m
		join tract_chats c on c.id = m.chat_id
		where c.kind = 'saved'`)
	if err != nil {
		return res, err
	}
	saved := map[string]bool{}
	for savedRows.Next() {
		var id string
		if err := savedRows.Scan(&id); err != nil {
			savedRows.Close()
			return res, err
		}
		saved[id] = true
	}
	savedRows.Close()
	if err := savedRows.Err(); err != nil {
		return res, err
	}
	userRows, err := tx.Query(ctx, `select id from tract_users`)
	if err != nil {
		return res, err
	}
	var userIDs []string
	for userRows.Next() {
		var id string
		if err := userRows.Scan(&id); err != nil {
			userRows.Close()
			return res, err
		}
		userIDs = append(userIDs, id)
	}
	userRows.Close()
	if err := userRows.Err(); err != nil {
		return res, err
	}
	for _, id := range userIDs {
		if saved[id] {
			continue
		}
		chatID := p.NewID()
		if _, err := tx.Exec(ctx, `
			insert into tract_chats (id, name, kind, avatar, owner)
			values ($1, 'Избранное', 'saved', 'group:saved', $2)`, chatID, id); err != nil {
			return res, err
		}
		if _, err := tx.Exec(ctx,
			`insert into tract_members (chat_id, user_id) values ($1, $2)`, chatID, id); err != nil {
			return res, err
		}
	}
	res.Preserved = len(userIDs)

	if p.AdminPassword == "" {
		return commitInit(tx, ctx, res)
	}

	var existingID, existingRole string
	err = tx.QueryRow(ctx,
		`select id, role from tract_users where handle = $1 limit 1`, p.AdminHandle).
		Scan(&existingID, &existingRole)
	if err != nil && err != pgx.ErrNoRows {
		return res, err
	}
	if err == nil {
		if existingRole != "admin" {
			return res, fmt.Errorf("The configured bootstrap login belongs to a non-admin account. Refusing to change its role.")
		}
		return commitInit(tx, ctx, res)
	}

	var count int
	if err := tx.QueryRow(ctx, `select count(*)::int from tract_users`).Scan(&count); err != nil {
		return res, err
	}
	if count != 0 {
		return commitInit(tx, ctx, res)
	}

	adminID := p.NewID()
	if _, err := tx.Exec(ctx, `
		insert into tract_users
			(id, workspace, name, handle, password, avatar, bio, role, demo, preferences)
		values ($1, $2, $3, $4, $5, '', '', 'admin', false, $6)`,
		adminID, p.Workspace, p.AdminName, p.AdminHandle, p.PasswordHash,
		`{"notifications":false,"sounds":false,"compact":false,"enterSend":true,"wallpaper":true}`); err != nil {
		return res, err
	}
	savedID := p.NewID()
	if _, err := tx.Exec(ctx, `
		insert into tract_chats (id, name, kind, avatar, owner)
		values ($1, 'Избранное', 'saved', 'group:saved', $2)`, savedID, adminID); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx,
		`insert into tract_members (chat_id, user_id) values ($1, $2)`, savedID, adminID); err != nil {
		return res, err
	}
	res.Admin = true
	res.Preserved++
	return commitInit(tx, ctx, res)
}

func commitInit(tx pgx.Tx, ctx context.Context, res InitResult) (InitResult, error) {
	if err := tx.Commit(ctx); err != nil {
		return res, err
	}
	return res, nil
}
