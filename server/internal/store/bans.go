package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Ban blocks one identity from using the workspace. Kinds:
//   - "user": tract_users.id
//   - "device": tract_user_devices.device_id (secret-chat device)
//
// Addresses are not blocked: behind the proxy every request looks local.
// The SQL keeps the old row shape, so historical rows still load.
type Ban struct {
	ID        string
	Kind      string
	Value     string
	Reason    string
	CreatedAt time.Time
}

// AddBan stores a ban; a duplicate is not an error.
func (s *Store) AddBan(ctx context.Context, id, kind, value, reason, createdBy string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_bans (id, kind, value, reason, created_by)
		values ($1, $2, $3, $4, $5)
		on conflict (kind, value) do nothing`,
		id, kind, value, reason, createdBy)
	return err
}

// RemoveBan drops one ban by id.
func (s *Store) RemoveBan(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_bans where id = $1`, id)
	return err
}

// ListBans returns every ban, newest first.
func (s *Store) ListBans(ctx context.Context) ([]Ban, error) {
	rows, err := s.pool.Query(ctx, `
		select id, kind, value, reason, created_at
		from tract_bans order by created_at desc limit 200`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Ban
	for rows.Next() {
		var b Ban
		if err := rows.Scan(&b.ID, &b.Kind, &b.Value, &b.Reason, &b.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// BanFor reports the ban that matches one of the given identities, if any.
// Empty values are ignored.
func (s *Store) BanFor(ctx context.Context, userID, deviceID string) (Ban, bool, error) {
	pairs := [][2]string{{"user", userID}, {"device", deviceID}}
	for _, p := range pairs {
		if p[1] == "" {
			continue
		}
		var b Ban
		err := s.pool.QueryRow(ctx, `
			select id, kind, value, reason, created_at
			from tract_bans where kind = $1 and value = $2 limit 1`, p[0], p[1]).
			Scan(&b.ID, &b.Kind, &b.Value, &b.Reason, &b.CreatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return Ban{}, false, err
		}
		return b, true, nil
	}
	return Ban{}, false, nil
}
