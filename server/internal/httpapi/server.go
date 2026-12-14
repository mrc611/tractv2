package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"tract/server/internal/config"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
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
	Store      *store.Store
	Cfg        config.Config
	httpServer *http.Server
}

// Handler returns the API mux. Routes added here must keep byte-level
// parity with the TS handlers they replace (see contracts/).
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/version", s.handleVersion)
	if s.Snapshot != nil {
		mux.HandleFunc("GET /api/tract", s.handleSnapshot)
	}
	if s.Store != nil {
		mux.HandleFunc("POST /api/tract", s.handleTractPost)
	}
	return mux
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
