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
	"tract/server/internal/httpapi"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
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
	}
	if st != nil {
		srv.Snapshot = &snapshot.Service{
			Store:    st,
			BasePath: cfg.BasePath,
			Logger:   logger,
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
