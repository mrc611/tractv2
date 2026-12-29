package store

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"sort"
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
	finished   time.Time
}

// Signaling can contain client IPs. Keep it in the same single API process
// as the relay. Terminal states survive briefly so the other participant
// can observe hangup, but SDP and ICE are removed synchronously.
func (s *Store) CallByIDForParticipant(_ context.Context, id, user string) (CallRow, bool, error) {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	c, ok := s.calls[id]
	if !ok || (c.Caller != user && c.Callee != user) {
		return CallRow{}, false, nil
	}
	return c, true, nil
}
func (s *Store) InsertCall(_ context.Context, id, caller, callee string, video bool, offer json.RawMessage) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	if s.calls == nil {
		s.calls = map[string]CallRow{}
	}
	if len(s.calls) >= 2048 {
		return errors.New("call limit")
	}
	s.calls[id] = CallRow{ID: id, Caller: caller, Callee: callee, Video: video, Status: "ringing", Offer: offer, CreatedAt: time.Now()}
	return nil
}
func (s *Store) AnswerCall(_ context.Context, id string, answer json.RawMessage) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	c := s.calls[id]
	if c.Status != "ringing" {
		return errors.New("call no longer ringing")
	}
	c.Status = "connected"
	c.Answer = answer
	s.calls[id] = c
	return nil
}
func (s *Store) EndCall(_ context.Context, id, status string, duration int) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	c, ok := s.calls[id]
	if !ok {
		return nil
	}
	c.Status = status
	c.Duration = duration
	c.Offer = nil
	c.Answer = nil
	c.Candidates = nil
	c.finished = time.Now()
	s.calls[id] = c
	return nil
}
func (s *Store) AppendCallCandidate(_ context.Context, id, from string, candidate json.RawMessage) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	c := s.calls[id]
	if c.Status != "ringing" && c.Status != "connected" {
		return errors.New("call ended")
	}
	var items []json.RawMessage
	if len(c.Candidates) > 0 {
		if err := json.Unmarshal(c.Candidates, &items); err != nil {
			return err
		}
	}
	if len(items) >= 256 {
		return errors.New("candidate limit")
	}
	b, err := json.Marshal(map[string]any{"from": from, "data": candidate})
	if err != nil {
		return err
	}
	c.Candidates, err = json.Marshal(append(items, b))
	if err == nil {
		s.calls[id] = c
	}
	return err
}
func (s *Store) DeleteFinishedCalls(_ context.Context, user string, ids []string, all bool, now time.Time) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	for id, c := range s.calls {
		if (c.Caller == user || c.Callee == user) && (all || slices.Contains(ids, id)) && (!c.finished.IsZero() || (c.Status == "ringing" && now.Sub(c.CreatedAt) > time.Minute)) {
			delete(s.calls, id)
		}
	}
	return nil
}
func (s *Store) SweepCalls(_ context.Context, now time.Time) error {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	for id, c := range s.calls {
		if (!c.finished.IsZero() && now.Sub(c.finished) > 2*time.Minute) || (c.Status == "ringing" && now.Sub(c.CreatedAt) > 2*time.Minute) || now.Sub(c.CreatedAt) > 24*time.Hour {
			delete(s.calls, id)
		}
	}
	return nil
}
func (s *Store) CallsForUser(_ context.Context, user string) ([]Call, error) {
	s.callMu.Lock()
	defer s.callMu.Unlock()
	var out []Call
	for _, c := range s.calls {
		if user == c.Caller || user == c.Callee {
			out = append(out, Call{ID: c.ID, Caller: c.Caller, Callee: c.Callee, Video: c.Video, CreatedAt: c.CreatedAt, Status: c.Status, Duration: c.Duration})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out[:min(len(out), 70)], nil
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
