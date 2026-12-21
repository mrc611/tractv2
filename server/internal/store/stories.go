package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Story is one tract_stories row. Photo bytes live in the storyfiles
// directory under File; the row keeps only mime, size and the file name.
type Story struct {
	ID          string
	UserID      string
	Kind        string
	PeriodHours int
	Text        string
	Mime        *string
	File        *string
	Bytes       int64
	CreatedAt   time.Time
}

// ExpiresAt is the moment the story disappears (6, 12 or 24 hours after
// publication).
func (s Story) ExpiresAt() time.Time {
	return s.CreatedAt.Add(time.Duration(s.PeriodHours) * time.Hour)
}

// InsertStory stores the metadata of a new story.
func (s *Store) InsertStory(ctx context.Context, st Story) error {
	_, err := s.pool.Exec(ctx, `
		insert into tract_stories (id, user_id, kind, period_hours, text, mime, file, bytes)
		values ($1, $2, $3, $4, $5, $6, $7, $8)`,
		st.ID, st.UserID, st.Kind, st.PeriodHours, st.Text, st.Mime, st.File, st.Bytes)
	return err
}

// StoryByID loads one story; found is false when the row is gone.
func (s *Store) StoryByID(ctx context.Context, id string) (Story, bool, error) {
	var st Story
	err := s.pool.QueryRow(ctx, `
		select id, user_id, kind, period_hours, text, mime, file, bytes, created_at
		from tract_stories where id = $1`, id).
		Scan(&st.ID, &st.UserID, &st.Kind, &st.PeriodHours, &st.Text,
			&st.Mime, &st.File, &st.Bytes, &st.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Story{}, false, nil
	}
	if err != nil {
		return Story{}, false, err
	}
	return st, true, nil
}

// DeleteStory removes the author's own story and returns its file name, so
// the caller can drop the bytes too. An empty name means nothing matched.
func (s *Store) DeleteStory(ctx context.Context, id, userID string) (string, error) {
	var file *string
	err := s.pool.QueryRow(ctx, `
		delete from tract_stories where id = $1 and user_id = $2
		returning file`, id, userID).Scan(&file)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if file == nil {
		return "", nil
	}
	return *file, nil
}

// StoriesForUsers returns the stories of the given authors published after
// `since`, newest first, capped like the TS snapshot (200 rows).
func (s *Store) StoriesForUsers(ctx context.Context, userIDs []string, since time.Time) ([]Story, error) {
	if len(userIDs) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, `
		select id, user_id, kind, period_hours, text, mime, file, bytes, created_at
		from tract_stories
		where user_id = any($1) and created_at >= $2
		order by created_at desc
		limit 200`, userIDs, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Story
	for rows.Next() {
		var st Story
		if err := rows.Scan(&st.ID, &st.UserID, &st.Kind, &st.PeriodHours,
			&st.Text, &st.Mime, &st.File, &st.Bytes, &st.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// DeleteExpiredStories drops every story published before `before` (two
// days covers the widest 24-hour window) and returns the file names to
// delete from disk.
func (s *Store) DeleteExpiredStories(ctx context.Context, before time.Time) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		delete from tract_stories where created_at < $1 returning file`, before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var files []string
	for rows.Next() {
		var file *string
		if err := rows.Scan(&file); err != nil {
			return nil, err
		}
		if file != nil && *file != "" {
			files = append(files, *file)
		}
	}
	return files, rows.Err()
}
