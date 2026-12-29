package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"tract/server/internal/config"
	"tract/server/internal/filestore"
	"tract/server/internal/push"
	"tract/server/internal/realtime"
	"tract/server/internal/secretrelay"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
	"tract/server/internal/storyfiles"
)

// Pinger abstracts the DB readiness check so handlers stay testable
// without a live Postgres.
type Pinger interface {
	Ping(ctx context.Context) error
}

type Server struct {
	Ping    Pinger
	Version string
	BuildID string
	Logger  *slog.Logger
	// Snapshot serves GET /api/tract when wired (nil until phase 2).
	Snapshot *snapshot.Service
	// Store + Cfg back POST /api/tract (phase 3+). POST is registered
	// only when Store is set, mirroring the snapshot gate.
	Store *store.Store
	// Hub fans out SSE wake-ups; nil disables GET /api/events.
	Hub *realtime.Hub
	// Push sends WebPush notifications; nil disables the push actions.
	Push *push.Service
	// Relay holds secret-chat envelopes in RAM only.
	Relay *secretrelay.Relay
	mail  mailbox
	// StoryFiles keeps story photos on the data disk; nil disables story
	// photos (the actions answer 500 and the route answers 404).
	StoryFiles *storyfiles.Store
	// Files keeps chat attachments on the data disk; nil disables chunked
	// uploads and file-backed attachments (legacy inline media still works).
	Files      *filestore.Store
	Cfg        config.Config
	httpServer *http.Server

	eventsMu      sync.Mutex
	eventsPerUser map[string]int
	eventsTotal   int
}

// Handler returns the API mux. Routes added here must keep byte-level
// parity with the TS handlers they replace (see contracts/).
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/version", s.handleVersion)
	// The Android updater checks /api/android/latest first and falls back to
	// the static manifest in the Next public folder. Redirect to the single
	// source of truth so both URLs always agree.
	mux.HandleFunc("GET /api/android/latest", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, s.Cfg.BasePath+"/android/latest.json", http.StatusFound)
	})
	if s.Snapshot != nil {
		mux.HandleFunc("GET /api/tract", s.handleSnapshot)
	}
	if s.Store != nil {
		mux.HandleFunc("POST /api/tract", s.handleTractPost)
		mux.HandleFunc("GET /api/media/{id}", s.handleMedia)
		mux.HandleFunc("GET /api/avatar/{id}", s.handleAvatar)
		mux.HandleFunc("GET /api/story/{id}", s.handleStory)
 mux.HandleFunc("POST /api/story/upload", s.uploadVideoStory)
		mux.HandleFunc("POST /api/files/init", s.handleFileInit)
		mux.HandleFunc("PUT /api/files/{id}", s.handleFileChunk)
		mux.HandleFunc("POST /api/files/{id}/complete", s.handleFileComplete)
		mux.HandleFunc("DELETE /api/files/{id}", s.handleFileCancel)
		mux.HandleFunc("POST /api/bot/invite", s.handleBotInvite)
		mux.HandleFunc("POST /api/bot/stats", s.handleBotStats)
	}
	if s.Store != nil && s.Hub != nil {
		mux.HandleFunc("GET /api/events", s.handleEvents)
	}
	// Next.js adds X-Content-Type-Options: nosniff to every response; the
	// handled routes keep the same header for byte-level parity.
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) ListenAndServe(addr string) error {
	s.httpServer = &http.Server{
		Addr:              addr,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	s.log().Info("tract api listening", "addr", addr, "version", s.Version)
	return s.httpServer.ListenAndServe()
}

func (s *Server) Shutdown(ctx context.Context) error {
	if s.httpServer == nil {
		return nil
	}
	return s.httpServer.Shutdown(ctx)
}

func (s *Server) log() *slog.Logger {
	if s.Logger != nil {
		return s.Logger
	}
	return slog.Default()
}

type healthResponse struct {
	Ok bool `json:"ok"`
}

// handleHealth mirrors src/app/api/health/route.ts: 200 {"ok":true}
// when Postgres answers, 500 {"ok":false} otherwise.
func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if s.Ping == nil {
		writeJSON(w, http.StatusInternalServerError, healthResponse{Ok: false})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if err := s.Ping.Ping(ctx); err != nil {
		s.log().Warn("health ping failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, healthResponse{Ok: false})
		return
	}
	writeJSON(w, http.StatusOK, healthResponse{Ok: true})
}

type versionResponse struct {
	Build   string `json:"build"`
	Version string `json:"version"`
}

// handleVersion mirrors src/app/api/version/route.ts, including the
// Cache-Control: no-store header.
func (s *Server) handleVersion(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, versionResponse{
		Build:   s.BuildID,
		Version: s.Version,
	})
}

// handleSnapshot mirrors GET /api/tract in TS: tract helper sets
// Cache-Control: private, no-store on every response.
func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	token := ""
	if cookie, err := r.Cookie("tract_session"); err == nil {
		token = cookie.Value
	}
	// A blocked account gets no data, even with a live session.
	if s.Store != nil && token != "" {
		if u, ok, err := s.Store.UserBySessionToken(r.Context(), token); err == nil && ok {
			if banned, berr := s.banFor(r.Context(), u.ID, ""); berr == nil && banned {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": banMessage})
				return
			}
		}
	}
	out, err := s.Snapshot.SnapshotByToken(r.Context(), token)
	if err != nil {
		switch {
		case errors.Is(err, snapshot.ErrUnauthorized):
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": snapshot.ErrUnauthorized.Error()})
		case errors.Is(err, snapshot.ErrRateLimited):
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": snapshot.ErrRateLimited.Error()})
		default:
			s.log().Error("snapshot failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{
				"error": "Не удалось сохранить изменения. Попробуйте ещё раз.",
			})
		}
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"encode failed"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}
