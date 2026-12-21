package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// AddContact creates the relationship and clears a remembered removal.
func (s *Store) AddContact(ctx context.Context, ownerID, contactID string) error {
	if _, err := s.pool.Exec(ctx, `
		insert into tract_contacts (owner_id, contact_id) values ($1, $2)
		on conflict do nothing`, ownerID, contactID); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `
		delete from tract_contact_removals where owner_id = $1 and contact_id = $2`,
		ownerID, contactID)
	return err
}

// RemoveContact deletes the relationship and remembers the removal so the
// snapshot backfill does not resurrect it.
func (s *Store) RemoveContact(ctx context.Context, ownerID, contactID string) error {
	if _, err := s.pool.Exec(ctx, `
		delete from tract_contacts where owner_id = $1 and contact_id = $2`,
		ownerID, contactID); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `
		insert into tract_contact_removals (owner_id, contact_id) values ($1, $2)
		on conflict do nothing`, ownerID, contactID)
	return err
}

// DiscoverableUserByHandle is the lookup() query: visible in search only.
func (s *Store) DiscoverableUserByHandle(ctx context.Context, handle string) (User, bool, error) {
	row := s.pool.QueryRow(ctx, `
		select `+userColumns+` from tract_users
		where handle = $1 and discoverable = true limit 1`, handle)
	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, err
	}
	return u, true, nil
}

// SearchUsers ports the search() people query: discoverable only, not the
// viewer, matched by handle or name, with the TS relevance order.
func (s *Store) SearchUsers(ctx context.Context, viewerID, q string, limit int) ([]User, error) {
	contains := "%" + escapeLike(q) + "%"
	starts := escapeLike(q) + "%"
	rows, err := s.pool.Query(ctx, `
		select `+userColumns+` from tract_users
		where discoverable = true and id <> $1
		  and (lower(handle) like $2 or lower(name) like $2)
		order by
		  case
		    when lower(handle) = $3 then 0
		    when lower(handle) like $4 then 1
		    when lower(handle) like $2 then 2
		    when lower(name) like $4 then 3
		    else 4
		  end,
		  lower(name)
		limit $5`, viewerID, contains, q, starts, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// ChannelSearchRow is one channel hit from search().
type ChannelSearchRow struct {
	ID          string
	Name        string
	Avatar      string
	Description string
	MemberCount int
	Joined      bool
}

// SearchChannels mirrors the search() channel block: channels owned by
// workspace members (or the official channel), not opted out, with counts.
func (s *Store) SearchChannels(ctx context.Context, viewerID, workspace, officialID, q string, limit int) ([]ChannelSearchRow, error) {
	contains := "%" + escapeLike(q) + "%"
	rows, err := s.pool.Query(ctx, `
		select c.id, c.name, c.avatar, c.description,
		       (select count(*)::int from tract_members mm where mm.chat_id = c.id),
		       exists(select 1 from tract_members me where me.chat_id = c.id and me.user_id = $1)
		from tract_chats c
		where c.kind = 'channel'
		  and (c.id = $2 or exists(
		        select 1 from tract_users u where u.id = c.owner and u.workspace = $3))
		  and lower(c.name) like $4
		  and not exists(
		        select 1 from tract_channel_optouts o
		        where o.user_id = $1 and o.chat_id = c.id)
		order by lower(c.name)
		limit $5`, viewerID, officialID, workspace, contains, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChannelSearchRow{}
	for rows.Next() {
		var r ChannelSearchRow
		if err := rows.Scan(&r.ID, &r.Name, &r.Avatar, &r.Description, &r.MemberCount, &r.Joined); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// UsersByWorkspaceIDs is the search() workspace gate helper.
func (s *Store) UsersByWorkspaceIDs(ctx context.Context, workspace string) ([]string, error) {
	return s.idList(ctx, `select id from tract_users where workspace = $1`, workspace)
}

// escapeLike mirrors q.replace(/[%_\\]/g, "\\$&").
func escapeLike(q string) string {
	out := make([]byte, 0, len(q))
	for i := 0; i < len(q); i++ {
		switch q[i] {
		case '%', '_', '\\':
			out = append(out, '\\')
		}
		out = append(out, q[i])
	}
	return string(out)
}
