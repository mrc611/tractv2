// Package migrate replaces `drizzle-kit push` at container start with
// versioned goose migrations. The first migration is a baseline of the
// production schema: an existing database is stamped as "already applied"
// instead of recreated, and a fresh database gets the baseline executed.
package migrate

import (
	"context"
	"database/sql"
	"embed"
	"fmt"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

//go:embed migrations/*.sql
var files embed.FS

const dir = "migrations"

// Up applies pending migrations. It is safe to run on every start.
func Up(ctx context.Context, dsn string, logf func(format string, args ...any)) error {
	if dsn == "" {
		return fmt.Errorf("DATABASE_URL is required")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return err
	}
	defer db.Close()

	goose.SetBaseFS(files)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	goose.SetLogger(goose.NopLogger())

	stamped, err := stampBaseline(ctx, db)
	if err != nil {
		return err
	}
	if stamped {
		logf("Existing tract schema found; baseline migration marked as applied.")
	}
	return goose.UpContext(ctx, db, dir)
}

// stampBaseline records the baseline as applied when the schema already
// exists but goose has never run here (every database created by
// `drizzle-kit push` before this change).
func stampBaseline(ctx context.Context, db *sql.DB) (bool, error) {
	var hasSchema, hasGoose bool
	if err := db.QueryRowContext(ctx,
		`select to_regclass('public.tract_users') is not null`).Scan(&hasSchema); err != nil {
		return false, err
	}
	if err := db.QueryRowContext(ctx,
		`select to_regclass('public.goose_db_version') is not null`).Scan(&hasGoose); err != nil {
		return false, err
	}
	if !hasSchema || hasGoose {
		return false, nil
	}
	if _, err := db.ExecContext(ctx, `
		create table goose_db_version (
			id serial not null,
			version_id bigint not null,
			is_applied boolean not null,
			tstamp timestamp default now() not null,
			primary key (id)
		)`); err != nil {
		return false, err
	}
	if _, err := db.ExecContext(ctx, `
		insert into goose_db_version (version_id, is_applied) values (1, true)`); err != nil {
		return false, err
	}
	return true, nil
}
