package store

import (
	"context"
	"time"
)

// InviteParams is the insert payload for "invite-create" and the bot's
// /api/bot/invite (same tract_invites row shape as TS).
type InviteParams struct {
	TokenDigest      string
	Workspace        string
	CreatedBy        string
	Role             string
	ExpiresAt        time.Time
	TelegramID       *string
	TelegramUsername *string
	TelegramName     *string
}

// InsertInvite stores one invite row.
func (s *Store) InsertInvite(ctx context.Context, p InviteParams) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_invites
			(token, workspace, created_by, role, expires_at,
			 telegram_id, telegram_username, telegram_name)
		values ($1, $2, $3, $4, $5, $6, $7, $8)`,
		p.TokenDigest, p.Workspace, p.CreatedBy, p.Role, p.ExpiresAt,
		p.TelegramID, p.TelegramUsername, p.TelegramName)
	return err
}

// AdminDeleteUser mirrors the TS transaction: drop the target's "Избранное"
// chat, hand every other owned chat to the acting administrator, then
// delete the account (memberships and messages cascade).
func (s *Store) AdminDeleteUser(ctx context.Context, id, newOwner string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		delete from tract_chats where owner = $1 and kind = 'saved'`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update tract_chats set owner = $2 where owner = $1`, id, newOwner); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from tract_users where id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AdminUpdateUser applies the admin-edit fields. handle/password are only
// written when given, exactly like the TS conditional spread.
func (s *Store) AdminUpdateUser(ctx context.Context, id, name, role string, handle, passwordHash *string) error {
	set := "name = $2, role = $3"
	args := []any{id, name, role}
	if handle != nil {
		args = append(args, *handle)
		set += ", handle = $" + itoa(len(args))
	}
	if passwordHash != nil {
		args = append(args, *passwordHash)
		set += ", password = $" + itoa(len(args)) + ", demo = false"
	}
	_, err := s.pool.Exec(ctx, `update tract_users set `+set+` where id = $1`, args...)
	return err
}

// InviteTotals is the aggregate block of /api/bot/stats.
type InviteTotals struct {
	Issued       int `json:"issued"`
	Used         int `json:"used"`
	Active       int `json:"active"`
	Expired      int `json:"expired"`
	UniquePeople int `json:"uniquePeople"`
}

// BotInviteTotals counts the bot's issued invites.
func (s *Store) BotInviteTotals(ctx context.Context, createdBy string) (InviteTotals, error) {
	var t InviteTotals
	err := s.pool.QueryRow(ctx, `
		select count(*)::int,
		       count(used_at)::int,
		       count(*) filter (where used_at is null and expires_at > now())::int,
		       count(*) filter (where used_at is null and expires_at <= now())::int,
		       count(distinct telegram_id)::int
		from tract_invites
		where created_by = $1`, createdBy).
		Scan(&t.Issued, &t.Used, &t.Active, &t.Expired, &t.UniquePeople)
	return t, err
}

// BotInviteRow is one row of the stats "recent" list.
type BotInviteRow struct {
	TelegramID *string
	Username   *string
	Name       *string
	CreatedAt  time.Time
	ExpiresAt  time.Time
	UsedAt     *time.Time
	UserHandle *string
	UserName   *string
}

// RecentBotInvites lists the latest invites the bot handed out.
func (s *Store) RecentBotInvites(ctx context.Context, createdBy string, limit int) ([]BotInviteRow, error) {
	rows, err := s.pool.Query(ctx, `
		select i.telegram_id, i.telegram_username, i.telegram_name,
		       i.created_at, i.expires_at, i.used_at,
		       u.handle, u.name
		from tract_invites i
		left join tract_users u on u.id = i.used_by
		where i.created_by = $1
		order by i.created_at desc
		limit $2`, createdBy, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BotInviteRow
	for rows.Next() {
		var r BotInviteRow
		if err := rows.Scan(&r.TelegramID, &r.Username, &r.Name,
			&r.CreatedAt, &r.ExpiresAt, &r.UsedAt, &r.UserHandle, &r.UserName); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
