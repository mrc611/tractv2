package httpapi

import (
	"fmt"
	"net/http"
	"time"

	"tract/server/internal/auth"
)

// Stream caps mirror src/app/api/events/route.ts: four tabs/devices per
// user and a global ceiling are enough for the UI.
const (
	maxStreamsPerUser = 4
	maxStreamsTotal   = 1000
)

// acquireStream reserves a slot; the returned release must run exactly once.
func (s *Server) acquireStream(userID string) (func(), bool) {
	s.eventsMu.Lock()
	defer s.eventsMu.Unlock()
	if s.eventsPerUser == nil {
		s.eventsPerUser = map[string]int{}
	}
	if s.eventsPerUser[userID] >= maxStreamsPerUser || s.eventsTotal >= maxStreamsTotal {
		return nil, false
	}
	s.eventsPerUser[userID]++
	s.eventsTotal++
	released := false
	return func() {
		s.eventsMu.Lock()
		defer s.eventsMu.Unlock()
		if released {
			return
		}
		released = true
		if left := s.eventsPerUser[userID] - 1; left > 0 {
			s.eventsPerUser[userID] = left
		} else {
			delete(s.eventsPerUser, userID)
		}
		if s.eventsTotal > 0 {
			s.eventsTotal--
		}
	}, true
}

// handleEvents mirrors GET /api/events: an SSE stream that sends
// "event: sync" whenever anything in the user's workspace changes.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	u, ok, err := s.Store.UserBySessionToken(r.Context(), auth.CookieToken(r))
	if err != nil {
		s.log().Error("events: session lookup failed", "error", err)
		return
	}
	if !ok {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("Требуется вход"))
		return
	}
	release, allowed := s.acquireStream(u.ID)
	if !allowed {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Retry-After", "15")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte("Слишком много подключений"))
		return
	}
	defer release()

	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	write := func(chunk string) bool {
		if _, err := fmt.Fprint(w, chunk); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	if !write("retry: 3000\n\n") {
		return
	}
	sub := s.Hub.Subscribe(u.Workspace)
	defer sub.Close()
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-sub.Wake:
			if !write("event: sync\ndata: 1\n\n") {
				return
			}
		case <-heartbeat.C:
			if !write(": keep-alive\n\n") {
				return
			}
		}
	}
}
