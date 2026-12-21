// Command tract-init ports scripts/initialize.ts. It runs once at container
// start, before the API: legacy demo cleanup, workspace fold, inline avatars,
// "Избранное" backfill and the optional first administrator.
package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"os"
	"regexp"
	"strings"
	"time"

	"tract/server/internal/auth"
	"tract/server/internal/config"
	"tract/server/internal/store"
)

var handleRe = regexp.MustCompile(`^[a-z0-9_]{3,32}$`)

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "Database initialization failed:", err)
	os.Exit(1)
}

func main() {
	password := os.Getenv("BOOTSTRAP_ADMIN_PASSWORD")
	if password != "" && len([]rune(password)) < 12 {
		fail(fmt.Errorf("BOOTSTRAP_ADMIN_PASSWORD must have at least 12 characters."))
	}
	handle := strings.ToLower(strings.TrimLeft(
		envOr("BOOTSTRAP_ADMIN_LOGIN", "admin"), "@"))
	if password != "" && !handleRe.MatchString(handle) {
		fail(fmt.Errorf("BOOTSTRAP_ADMIN_LOGIN must be 3-32 characters: latin letters, digits and underscore."))
	}
	passwordHash := ""
	if password != "" {
		// Validate before touching existing data, like the TS script.
		hash, err := auth.HashPassword(password)
		if err != nil {
			fail(err)
		}
		passwordHash = hash
	}

	cfg := config.FromEnv()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	st, err := store.New(ctx, cfg.DatabaseURL)
	if err != nil {
		fail(err)
	}
	defer st.Close()

	res, err := st.Initialize(ctx, store.InitParams{
		AdminPassword: password,
		AdminHandle:   handle,
		AdminName:     envOr("BOOTSTRAP_ADMIN_NAME", "Tract Administrator"),
		PasswordHash:  passwordHash,
		Workspace:     cfg.WorkspaceID,
		NewID:         newUUID,
	})
	if err != nil {
		fail(err)
	}
	if res.Removed > 0 {
		fmt.Printf("Removed %d legacy demo profile(s) and their demo chats.\n", res.Removed)
	}
	if res.Admin {
		fmt.Println("Created the configured first administrator account.")
		return
	}
	fmt.Printf("Database cleanup complete; preserved %d existing account(s).\n", res.Preserved)
}
