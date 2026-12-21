// Command migrate applies the goose migrations in internal/migrate. It runs
// before tract-init at container start and replaces `drizzle-kit push`.
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"tract/server/internal/config"
	"tract/server/internal/migrate"
)

func main() {
	cfg := config.FromEnv()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	logf := func(format string, args ...any) {
		fmt.Printf(format+"\n", args...)
	}
	if err := migrate.Up(ctx, cfg.DatabaseURL, logf); err != nil {
		fmt.Fprintln(os.Stderr, "Migration failed:", err)
		os.Exit(1)
	}
	fmt.Println("Schema is up to date.")
}
