package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// CallRow is a full tract_calls row (the snapshot uses the narrow Call).
type CallRow struct {
	ID         string
	Caller     string
	Callee     string
	Video      bool
	Status     string
	Offer      json.RawMessage
	Answer     json.RawMessage
	Candidates json.RawMessage
	CreatedAt  time.Time
	Duration   int
}

const callColumns = `id, caller, callee, video, status, offer, answer,
	candidates, created_at, duration`

func scanCallRow(row interface {
	Scan(dest ...any) error
}) (CallRow, error) {
	var c CallRow
	err := row.Scan(&c.ID, &c.Caller, &c.Callee, &c.Video, &c.Status,
		&c.Offer, &c.Answer, &c.Candidates, &c.CreatedAt, &c.Duration)
	return c, err
}

// CallByIDForParticipant mirrors the TS lookup: only the caller or the
// callee can read a call.
func (s *Store) CallByIDForParticipant(ctx context.Context, id, userID string) (CallRow, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select `+callColumns+` from tract_calls
		where id = $1 and (caller = $2 or callee = $2)
		limit 1`, id, userID)
	c, err := scanCallRow(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return CallRow{}, false, nil
	}
	if err != nil {
		return CallRow{}, false, err
	}
	return c, true, nil
}

// InsertCall writes a ringing call with its offer.
func (s *Store) InsertCall(ctx context.Context, id, caller, callee string, video bool, offer json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_calls (id, caller, callee, video, offer)
		values ($1, $2, $3, $4, $5)`, id, caller, callee, video, offer)
	return err
}

// AnswerCall moves a ringing call to connected and stores the answer.
func (s *Store) AnswerCall(ctx context.Context, id string, answer json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `
		update tract_calls set answer = $2, status = 'connected' where id = $1`, id, answer)
	return err
}

// EndCall stores the final status/duration and drops the signaling blobs.
func (s *Store) EndCall(ctx context.Context, id, status string, duration int) error {
	_, err := s.pool.Exec(ctx, `
		update tract_calls
		set status = $2, duration = $3, offer = null, answer = null, candidates = '[]'::jsonb
		where id = $1`, id, status, duration)
	return err
}

// AppendCallCandidate adds one ICE candidate to the call.
func (s *Store) AppendCallCandidate(ctx context.Context, id, from string, candidate json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `
		update tract_calls
		set candidates = candidates || jsonb_build_array(jsonb_build_object('from', $2::text, 'data', $3::jsonb))
		where id = $1`, id, from, candidate)
	return err
}

// DeleteFinishedCalls is the calls-screen cleanup: only finished rows of
// the caller are removed (a call ringing longer than a minute counts as
// finished, matching the snapshot).
func (s *Store) DeleteFinishedCalls(ctx context.Context, userID string, ids []string, all bool, now time.Time) error {
	if !all && len(ids) == 0 {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		delete from tract_calls
		where (caller = $1 or callee = $1)
		  and ($2::boolean or id = any($3::text[]))
		  and (
		    status not in ('ringing', 'connected')
		    or (status = 'ringing' and created_at <= $4)
		  )`, userID, all, ids, now.Add(-60*time.Second))
	return err
}

// UserDeviceByID confirms an addressed device belongs to the target user.
func (s *Store) UserDeviceByID(ctx context.Context, userID, deviceID string) (publicKey string, found bool, err error) {
	row := s.pool.QueryRow(ctx, `
		select public_key from tract_user_devices
		where user_id = $1 and device_id = $2 limit 1`, userID, deviceID)
	err = row.Scan(&publicKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return publicKey, true, nil
}
