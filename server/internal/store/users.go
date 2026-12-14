package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// User mirrors a tract_users row (src/db/schema.ts).
type User struct {
	ID           string
	Workspace    string
	Name         string
	Email        *string
	Handle       *string
	Discoverable bool
	Password     *string
	Avatar       string
	Bio          string
	Role         string
	Demo         bool
	PublicKey    *string
	LastSeen     time.Time
	Preferences  json.RawMessage
}

const userColumns = `id, workspace, name, email, handle, discoverable,
	password, avatar, bio, role, demo, public_key, last_seen, preferences`

func scanUser(row interface {
	Scan(dest ...any) error
}) (User, error) {
	var u User
	err := row.Scan(
		&u.ID, &u.Workspace, &u.Name, &u.Email, &u.Handle, &u.Discoverable,
		&u.Password, &u.Avatar, &u.Bio, &u.Role, &u.Demo, &u.PublicKey,
		&u.LastSeen, &u.Preferences,
	)
	return u, err
}

// PreferencesMap decodes the jsonb preferences column. Non-object or
// empty values behave like the TS `{}` default.
func (u User) PreferencesMap() map[string]any {
	out := map[string]any{}
	if len(u.Preferences) == 0 {
		return out
	}
	_ = json.Unmarshal(u.Preferences, &out)
	return out
}

// UserByID loads one user row.
func (s *Store) UserByID(ctx context.Context, id string) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `select `+userColumns+` from tract_users where id = $1`, id)
	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

// UserBySessionToken resolves the tract_session cookie exactly like
// TS currentUser(): sessions.token stores sha256(token) hex.
func (s *Store) UserBySessionToken(ctx context.Context, token string) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select `+userColumnsPrefix("u")+`
		from tract_sessions s
		join tract_users u on u.id = s.user_id
		where s.token = $1 and s.expires > now()
		limit 1`, Digest(token))
	u, err := scanUserPrefixed(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

func userColumnsPrefix(p string) string {
	cols := []string{
		"id", "workspace", "name", "email", "handle", "discoverable",
		"password", "avatar", "bio", "role", "demo", "public_key",
		"last_seen", "preferences",
	}
	out := ""
	for i, c := range cols {
		if i > 0 {
			out += ", "
		}
		out += p + "." + c
	}
	return out
}

func scanUserPrefixed(row interface {
	Scan(dest ...any) error
}) (User, error) {
	return scanUser(row)
}

// TouchLastSeen mirrors the snapshot heartbeat update.
func (s *Store) TouchLastSeen(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `update tract_users set last_seen = now() where id = $1`, userID)
	return err
}

// UsersByIDs loads users preserving no particular order (callers that
// need TS row order re-sort by their input list).
func (s *Store) UsersByIDs(ctx context.Context, ids []string) ([]User, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, `
		select `+userColumns+` from tract_users where id = any($1::text[])`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// UsersByWorkspace loads every user of a workspace (admin directory).
func (s *Store) UsersByWorkspace(ctx context.Context, workspace string) ([]User, error) {
	rows, err := s.pool.Query(ctx, `
		select `+userColumns+` from tract_users where workspace = $1`, workspace)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// Device mirrors a tract_user_devices row.
type Device struct {
	ID        string
	PublicKey string
	Name      string
}

// DevicesByUsers returns devices grouped by user, ordered by created_at
// (matching publicUsersWithDevices in TS).
func (s *Store) DevicesByUsers(ctx context.Context, ids []string) (map[string][]Device, error) {
	out := map[string][]Device{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select user_id, device_id, public_key, name
		from tract_user_devices
		where user_id = any($1::text[])
		order by created_at, device_id`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var userID string
		var d Device
		if err := rows.Scan(&userID, &d.ID, &d.PublicKey, &d.Name); err != nil {
			return nil, err
		}
		out[userID] = append(out[userID], d)
	}
	return out, rows.Err()
}

// ContactIDs lists explicit contacts of a user (insertion order
// unspecified, like the TS query).
func (s *Store) ContactIDs(ctx context.Context, userID string) ([]string, error) {
	return s.idList(ctx, `select contact_id from tract_contacts where owner_id = $1`, userID)
}

// ContactRemovalIDs lists explicitly removed contacts.
func (s *Store) ContactRemovalIDs(ctx context.Context, userID string) ([]string, error) {
	return s.idList(ctx, `select contact_id from tract_contact_removals where owner_id = $1`, userID)
}

func (s *Store) idList(ctx context.Context, query, arg string) ([]string, error) {
	rows, err := s.pool.Query(ctx, query, arg)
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

// InsertContacts backfills direct-chat peers into contacts.
func (s *Store) InsertContacts(ctx context.Context, ownerID string, contactIDs []string) error {
	if len(contactIDs) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		insert into tract_contacts (owner_id, contact_id)
		select $1, unnest($2::text[])
		on conflict do nothing`, ownerID, contactIDs)
	if err != nil {
		return fmt.Errorf("insert contacts: %w", err)
	}
	return nil
}
