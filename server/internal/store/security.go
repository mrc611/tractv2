package store

import (
	"context"
	"encoding/json"
	"time"
)

// OverviewUser is one workspace user row for security-overview.
type OverviewUser struct {
	ID          string
	Name        string
	Handle      *string
	Role        string
	LastSeen    time.Time
	Preferences json.RawMessage
}

// OverviewCall is one calls row for security-overview.
type OverviewCall struct {
	ID        string
	Caller    string
	Callee    string
	Status    string
	Video     bool
	Duration  int
	CreatedAt time.Time
}

// OverviewEvent is one security_events row.
type OverviewEvent struct {
	Kind      string
	UserID    *string
	IPHash    *string
	Detail    *string
	CreatedAt time.Time
}

// OverviewSession is one sessions row.
type OverviewSession struct {
	UserID    string
	CreatedAt time.Time
	Expires   time.Time
	Agent     string
}

// LockoutRow is one rate_limits row inside the recent window.
type LockoutRow struct {
	Key    string
	Count  int
	Starts time.Time
}

// SecurityData bundles every query behind security-overview, mirroring
// the Promise.all block in TS (assembly happens in the http layer).
type SecurityData struct {
	Users        []OverviewUser
	ActiveCalls  []OverviewCall
	Calls24      []OverviewCall
	RecentEvents []OverviewEvent
	Events7      []OverviewEvent
	ChatKinds    []string
	Sessions     []OverviewSession
	Lockouts     []LockoutRow
	Env2         int
	Env1         int
}

// SecurityOverviewData runs all overview queries for a workspace.
func (s *Store) SecurityOverviewData(ctx context.Context, workspace string, now time.Time) (*SecurityData, error) {
	since24 := now.Add(-24 * time.Hour)
	since7 := now.Add(-7 * 24 * time.Hour)
	d := &SecurityData{}

	rows, err := s.pool.Query(ctx, `
		select id, name, handle, role, last_seen, preferences
		from tract_users where workspace = $1`, workspace)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var u OverviewUser
		if err := rows.Scan(&u.ID, &u.Name, &u.Handle, &u.Role, &u.LastSeen, &u.Preferences); err != nil {
			rows.Close()
			return nil, err
		}
		d.Users = append(d.Users, u)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	d.ActiveCalls, err = s.overviewCalls(ctx, `
		select id, caller, callee, status, video, duration, created_at
		from tract_calls where status in ('ringing','connected')
		order by created_at desc limit 50`)
	if err != nil {
		return nil, err
	}
	d.Calls24, err = s.overviewCalls(ctx, `
		select id, caller, callee, status, video, duration, created_at
		from tract_calls where created_at >= $1`, since24)
	if err != nil {
		return nil, err
	}
	d.RecentEvents, err = s.overviewEvents(ctx, `
		select kind, user_id, ip_hash, detail, created_at
		from tract_security_events order by created_at desc limit 50`)
	if err != nil {
		return nil, err
	}
	d.Events7, err = s.overviewEvents(ctx, `
		select kind, user_id, ip_hash, detail, created_at
		from tract_security_events where created_at >= $1`, since7)
	if err != nil {
		return nil, err
	}

	rows, err = s.pool.Query(ctx, `
		select c.kind from tract_chats c
		join tract_users u on u.id = c.owner
		where u.workspace = $1`, workspace)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var kind string
		if err := rows.Scan(&kind); err != nil {
			rows.Close()
			return nil, err
		}
		d.ChatKinds = append(d.ChatKinds, kind)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rows, err = s.pool.Query(ctx, `
		select user_id, created_at, expires, agent from tract_sessions`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r OverviewSession
		if err := rows.Scan(&r.UserID, &r.CreatedAt, &r.Expires, &r.Agent); err != nil {
			rows.Close()
			return nil, err
		}
		d.Sessions = append(d.Sessions, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rows, err = s.pool.Query(ctx, `
		select key, count, starts from tract_rate_limits
		where starts > $1 order by count desc limit 20`, now.Add(-30*time.Minute))
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r LockoutRow
		if err := rows.Scan(&r.Key, &r.Count, &r.Starts); err != nil {
			rows.Close()
			return nil, err
		}
		d.Lockouts = append(d.Lockouts, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	for _, env := range []struct {
		prefix string
		dest   *int
	}{
		{"611.2.%", &d.Env2},
		{"611.1.%", &d.Env1},
	} {
		err := s.pool.QueryRow(ctx, `
			select count(*)::int from tract_messages m
			join tract_chats c on c.id = m.chat_id
			join tract_users u on u.id = c.owner
			where m.text like $1 and u.workspace = $2`, env.prefix, workspace).Scan(env.dest)
		if err != nil {
			return nil, err
		}
	}
	return d, nil
}

func (s *Store) overviewCalls(ctx context.Context, query string, args ...any) ([]OverviewCall, error) {
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []OverviewCall
	for rows.Next() {
		var c OverviewCall
		if err := rows.Scan(&c.ID, &c.Caller, &c.Callee, &c.Status, &c.Video, &c.Duration, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) overviewEvents(ctx context.Context, query string, args ...any) ([]OverviewEvent, error) {
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []OverviewEvent
	for rows.Next() {
		var e OverviewEvent
		if err := rows.Scan(&e.Kind, &e.UserID, &e.IPHash, &e.Detail, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
