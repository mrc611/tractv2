package store

import (
	"context"
	"encoding/json"
	"time"
)

type Notice struct {
	ID        string          `json:"id"`
	Title     string          `json:"title"`
	Items     json.RawMessage `json:"items"`
	PublishAt *time.Time      `json:"publishAt"`
}

func (s *Store) Notices(ctx context.Context, workspace string, admin bool) ([]Notice, error) {
	q := "select id,title,items,publish_at from tract_notices where workspace=$1"
	if admin {
		q += " order by updated_at desc limit 100"
	} else {
		q += " and publish_at<=now() order by publish_at desc,updated_at desc limit 1"
	}
	rows, err := s.pool.Query(ctx, q, workspace)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Notice{}
	for rows.Next() {
		var n Notice
		if err := rows.Scan(&n.ID, &n.Title, &n.Items, &n.PublishAt); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}
func (s *Store) SaveNotice(ctx context.Context, workspace string, n Notice, create bool) (bool, error) {
	q := "update tract_notices set title=$3, items=$4, publish_at=$5, updated_at=now() where id=$1 and workspace=$2"
	if create {
		q = "insert into tract_notices(id,workspace,title,items,publish_at) values ($1,$2,$3,$4,$5)"
	}
	tag, err := s.pool.Exec(ctx, q, n.ID, workspace, n.Title, n.Items, n.PublishAt)
	return tag.RowsAffected() == 1, err
}
