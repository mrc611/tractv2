package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"tract/server/internal/apierr"
)

// --- Login handoffs ---------------------------------------------------------

// ClaimHandoff atomically deletes a handoff code (digest) and returns
// its owner + expiry; found=false when the code does not exist.
func (s *Store) ClaimHandoff(ctx context.Context, codeDigest string) (userID string, expires time.Time, found bool, err error) {
	err = s.pool.QueryRow(ctx, `
		delete from tract_login_handoffs where code = $1
		returning user_id, expires_at`, codeDigest).Scan(&userID, &expires)
	if err != nil {
		if err == pgx.ErrNoRows {
			return "", time.Time{}, false, nil
		}
		return "", time.Time{}, false, err
	}
	return userID, expires, true, nil
}

// DeleteHandoffsForUserOrExpired prunes a user's handoffs and stale rows.
func (s *Store) DeleteHandoffsForUserOrExpired(ctx context.Context, userID string, now time.Time) error {
	_, err := s.pool.Exec(ctx, `
		delete from tract_login_handoffs
		where user_id = $1 or expires_at <= $2`, userID, now)
	return err
}

// InsertHandoff stores a handoff code digest; false on code collision.
func (s *Store) InsertHandoff(ctx context.Context, codeDigest, userID string, expires time.Time) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		insert into tract_login_handoffs (code, user_id, expires_at)
		values ($1,$2,$3) on conflict do nothing`, codeDigest, userID, expires)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// --- Recovery codes ---------------------------------------------------------

// RecoveryCodeByHash finds an unused recovery code by its digest.
func (s *Store) RecoveryCodeByHash(ctx context.Context, userID, codeHash string) (string, bool, error) {
	var id string
	err := s.pool.QueryRow(ctx, `
		select id from tract_recovery_codes
		where user_id = $1 and code_hash = $2 and used_at is null limit 1`,
		userID, codeHash).Scan(&id)
	if err != nil {
		if err == pgx.ErrNoRows {
			return "", false, nil
		}
		return "", false, err
	}
	return id, true, nil
}

// RedeemRecovery claims the code and rotates the password + sessions in
// one tx. claimed=false means a concurrent redeem won the race.
func (s *Store) RedeemRecovery(ctx context.Context, codeID, userID, newPasswordHash string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	var claimed string
	err = tx.QueryRow(ctx, `
		update tract_recovery_codes set used_at = now()
		where id = $1 and used_at is null returning id`, codeID).Scan(&claimed)
	if err != nil {
		if err == pgx.ErrNoRows {
			return false, nil
		}
		return false, err
	}
	if _, err := tx.Exec(ctx, `update tract_users set password = $1 where id = $2`, newPasswordHash, userID); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `delete from tract_sessions where user_id = $1`, userID); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// RecoveryCounts returns total/unused recovery codes for status.
func (s *Store) RecoveryCounts(ctx context.Context, userID string) (total, unused int, err error) {
	err = s.pool.QueryRow(ctx, `
		select count(*)::int, count(*) filter (where used_at is null)::int
		from tract_recovery_codes where user_id = $1`, userID).Scan(&total, &unused)
	return total, unused, err
}

// DeleteUnusedRecoveryCodes removes all still-unused codes.
func (s *Store) DeleteUnusedRecoveryCodes(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_recovery_codes where user_id = $1 and used_at is null`, userID)
	return err
}

// DeleteAllRecoveryCodes removes every code of the user.
func (s *Store) DeleteAllRecoveryCodes(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `delete from tract_recovery_codes where user_id = $1`, userID)
	return err
}

// InsertRecoveryCode stores one code digest.
func (s *Store) InsertRecoveryCode(ctx context.Context, id, userID, codeHash string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_recovery_codes (id, user_id, code_hash)
		values ($1,$2,$3)`, id, userID, codeHash)
	return err
}

// --- Devices ----------------------------------------------------------------

// DeviceFull is a tract_user_devices row with lifecycle timestamps.
type DeviceFull struct {
	DeviceID   string
	PublicKey  string
	Name       string
	CreatedAt  time.Time
	LastSeenAt time.Time
}

// RegisterDevice mirrors the device-key tx: slot/key binding, eviction
// of the stalest non-primary device at 20, legacy primary key set-once.
func (s *Store) RegisterDevice(ctx context.Context, userID, deviceID, publicKey, name string, savedPublicKey *string) (isNew bool, err error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	var existingKey string
	err = tx.QueryRow(ctx, `
		select public_key from tract_user_devices
		where user_id = $1 and device_id = $2`, userID, deviceID).Scan(&existingKey)
	found := err == nil
	if err != nil && err != pgx.ErrNoRows {
		return false, err
	}
	if found && existingKey != publicKey {
		return false, apierr.Api("Устройство уже зарегистрировано с другим ключом", 409)
	}
	if !found {
		rows, err := tx.Query(ctx, `
			select device_id, public_key from tract_user_devices
			where user_id = $1 order by last_seen_at`, userID)
		if err != nil {
			return false, err
		}
		type devRow struct{ id, key string }
		var devs []devRow
		for rows.Next() {
			var d devRow
			if err := rows.Scan(&d.id, &d.key); err != nil {
				rows.Close()
				return false, err
			}
			devs = append(devs, d)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return false, err
		}
		rows.Close()
		if len(devs) >= 20 {
			savedKey := ""
			if savedPublicKey != nil {
				savedKey = *savedPublicKey
			}
			victim := devs[0]
			for _, d := range devs {
				if d.key != savedKey {
					victim = d
					break
				}
			}
			if _, err := tx.Exec(ctx, `
				delete from tract_user_devices where user_id = $1 and device_id = $2`,
				userID, victim.id); err != nil {
				return false, err
			}
		}
	}
	now := time.Now()
	if name != "" {
		_, err = tx.Exec(ctx, `
			insert into tract_user_devices (user_id, device_id, public_key, name, created_at, last_seen_at)
			values ($1,$2,$3,$4,$5,$5)
			on conflict (user_id, device_id) do update
			set public_key = excluded.public_key, last_seen_at = now(), name = excluded.name`,
			userID, deviceID, publicKey, name, now)
	} else {
		_, err = tx.Exec(ctx, `
			insert into tract_user_devices (user_id, device_id, public_key, name, created_at, last_seen_at)
			values ($1,$2,$3,'',$4,$4)
			on conflict (user_id, device_id) do update
			set public_key = excluded.public_key, last_seen_at = now()`,
			userID, deviceID, publicKey, now)
	}
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
		update tract_users set public_key = $1
		where id = $2 and public_key is null`, publicKey, userID); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return !found, nil
}

// DeleteDevice removes one device registration.
func (s *Store) DeleteDevice(ctx context.Context, userID, deviceID string) error {
	_, err := s.pool.Exec(ctx, `
		delete from tract_user_devices where user_id = $1 and device_id = $2`, userID, deviceID)
	return err
}

// --- Security audit ---------------------------------------------------------

// LogSecurity is the fire-and-forget audit insert (TS logSecurity):
// failures are swallowed by design so telemetry never breaks requests.
func (s *Store) LogSecurity(ctx context.Context, kind string, userID *string, ip string, detail *string) {
	var ipHash any
	if ip != "" {
		h := Digest("ip:" + ip)
		ipHash = h[:16]
	}
	var detailVal any
	if detail != nil && *detail != "" {
		d := *detail
		if r := []rune(d); len(r) > 64 {
			d = string(r[:64])
		}
		detailVal = d
	}
	_, _ = s.pool.Exec(ctx, `
		insert into tract_security_events (id, kind, user_id, ip_hash, detail)
		values ($1,$2,$3,$4,$5)`, newUUID(), kind, userID, ipHash, detailVal)
}

// --- App keys (VAPID) -------------------------------------------------------

// VapidPair is the stored web-push keypair.
type VapidPair struct {
	PublicKey  string
	PrivateKey string
}

// AppKeyByID loads a stored keypair row.
func (s *Store) AppKeyByID(ctx context.Context, id string) (*VapidPair, bool, error) {
	var p VapidPair
	err := s.pool.QueryRow(ctx, `
		select public_key, private_key from tract_app_keys where id = $1`, id).
		Scan(&p.PublicKey, &p.PrivateKey)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, false, nil
		}
		return nil, false, err
	}
	return &p, true, nil
}

// InsertAppKeyIfAbsent stores a keypair unless the id already exists.
func (s *Store) InsertAppKeyIfAbsent(ctx context.Context, id, publicKey, privateKey string) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_app_keys (id, public_key, private_key)
		values ($1,$2,$3) on conflict do nothing`, id, publicKey, privateKey)
	return err
}
