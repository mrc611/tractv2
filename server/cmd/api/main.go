// Command api is the Go replacement for the Next.js API layer.
// It starts behind the phase-1 profile flag only; production traffic
// still goes to the TypeScript server until phase 8 cutover.
// See docs/go-server-migration-plan.md.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"tract/server/internal/config"
	"tract/server/internal/filestore"
	"tract/server/internal/httpapi"
	"tract/server/internal/push"
	"tract/server/internal/realtime"
	"tract/server/internal/secretrelay"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
	"tract/server/internal/storyfiles"
)

// Injected at image build time (-ldflags "-X main.buildID=...").
var (
	buildID    string
	appVersion string
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg := config.FromEnv()
	if appVersion != "" {
		cfg.AppVersion = appVersion
	}
	if buildID != "" && cfg.BuildID == "" {
		cfg.BuildID = buildID
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var st *store.Store
	if cfg.DatabaseURL != "" {
		var err error
		st, err = store.New(ctx, cfg.DatabaseURL)
		if err != nil {
			// Health must report not-ready, not crash: the TS server
			// behaves the same way when the DB is unreachable.
			logger.Error("store init failed, health will report 500", "error", err)
		} else {
			defer st.Close()
		}
	} else {
		logger.Warn("DATABASE_URL is empty, health will report 500")
	}

	srv := &httpapi.Server{
		Ping:    st,
		Version: cfg.AppVersion,
		BuildID: cfg.BuildID,
		Logger:  logger,
		Store:   st,
		Cfg:     cfg,
		Hub:     realtime.New(),
		Relay:   secretrelay.New(),
	}
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				srv.Relay.Prune(now)
				srv.PruneMailbox(now)
				if st != nil {
					_ = st.SweepCalls(ctx, now)
				}
			}
		}
	}()
	if files, err := storyfiles.New(cfg.StoriesDir); err != nil {
		logger.Error("story directory unavailable, stories are off",
			"dir", cfg.StoriesDir, "error", err)
	} else {
		srv.StoryFiles = files
	}
	if files, err := filestore.New(cfg.FilesDir); err != nil {
		logger.Error("file storage unavailable, large uploads are off",
			"dir", cfg.FilesDir, "error", err)
	} else {
		srv.Files = files
	}
	if st != nil {
		srv.Snapshot = &snapshot.Service{
			Files:    srv.StoryFiles,
			Store:    st,
			BasePath: cfg.BasePath,
			Logger:   logger,
		}
		srv.Push = &push.Service{
			Store:   st,
			Subject: cfg.VapidSubject,
			Logger:  logger,
		}
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Error("shutdown failed", "error", err)
		}
	}()

	if err := srv.ListenAndServe(":" + cfg.Port); err != nil &&
		!errors.Is(err, http.ErrServerClosed) {
		logger.Error("server failed", "error", err)
		os.Exit(1)
	}
}
