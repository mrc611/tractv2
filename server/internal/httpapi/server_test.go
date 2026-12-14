package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"tract/server/internal/snapshot"
)

type fakePinger struct{ err error }

func (f fakePinger) Ping(context.Context) error { return f.err }

func doGet(t *testing.T, s *Server, path string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	return rec
}

func TestHealthOk(t *testing.T) {
	s := &Server{Ping: fakePinger{}, Version: "1.0.0"}
	rec := doGet(t, s, "/api/health")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Body.String(); got != `{"ok":true}` {
		t.Fatalf("body = %s, want {\"ok\":true}", got)
	}
}

func TestHealthDbDown(t *testing.T) {
	s := &Server{Ping: fakePinger{err: errors.New("connection refused")}}
	rec := doGet(t, s, "/api/health")
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if got := rec.Body.String(); got != `{"ok":false}` {
		t.Fatalf("body = %s, want {\"ok\":false}", got)
	}
}

func TestHealthNoStore(t *testing.T) {
	s := &Server{}
	rec := doGet(t, s, "/api/health")
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 without a store", rec.Code)
	}
}

func TestVersionParity(t *testing.T) {
	s := &Server{Version: "2.3.4", BuildID: "build-abc"}
	rec := doGet(t, s, "/api/version")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	want := `{"build":"build-abc","version":"2.3.4"}`
	if got := rec.Body.String(); got != want {
		t.Fatalf("body = %s, want %s", got, want)
	}
}

func TestSnapshotUnauthorized(t *testing.T) {
	s := &Server{Snapshot: &snapshot.Service{}}
	rec := doGet(t, s, "/api/tract")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q, want private, no-store", got)
	}
	if got := rec.Body.String(); got != `{"error":"Требуется вход"}` {
		t.Fatalf("body = %s", got)
	}
}

func TestUnknownRouteIs404(t *testing.T) {
	s := &Server{}
	rec := doGet(t, s, "/api/tract")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 before the snapshot lands", rec.Code)
	}
}

func TestMethodNotAllowed(t *testing.T) {
	s := &Server{}
	req := httptest.NewRequest(http.MethodPost, "/api/health", strings.NewReader(""))
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want 405", rec.Code)
	}
}
