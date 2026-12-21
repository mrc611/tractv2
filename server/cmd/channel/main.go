// Command channel ports scripts/ensure-tract-channel.ts and
// scripts/publish-channel-posts.ts.
//
//	channel ensure   create the official Tract channel and its subscriptions
//	channel publish  post the changelog entries that are not out yet
package main

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"tract/server/internal/channels"
	"tract/server/internal/config"
	"tract/server/internal/store"
)

func main() {
	mode := "ensure"
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	cfg := config.FromEnv()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	st, err := store.New(ctx, cfg.DatabaseURL)
	if err != nil {
		fmt.Fprintln(os.Stderr, "Failed to open the database:", err)
		os.Exit(1)
	}
	defer st.Close()

	log := func(msg string) { fmt.Println(msg) }
	switch mode {
	case "ensure":
		id, err := channels.Ensure(ctx, st, cfg.WorkspaceID, log)
		if err != nil {
			fmt.Fprintln(os.Stderr, "Failed to ensure the Tract channel:", err)
			os.Exit(1)
		}
		if id == "" {
			fmt.Println("Official Tract channel skipped (no administrator account).")
			return
		}
		fmt.Printf("Official Tract channel ready (%s).\n", id)
	case "publish":
		published, total, err := channels.Publish(ctx, st)
		if err != nil {
			fmt.Fprintln(os.Stderr, "Failed to publish channel posts:", err)
			os.Exit(1)
		}
		if published == 0 {
			fmt.Printf("Nothing to publish: all %d channel posts are already out.\n", total)
			return
		}
		fmt.Printf("Published %d of %d channel posts.\n", published, total)
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q; use ensure or publish.\n", strings.TrimSpace(mode))
		os.Exit(2)
	}
}
