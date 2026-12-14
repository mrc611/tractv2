package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"tract/server/internal/config"
)

func policyFor(t *testing.T, req *http.Request, cfg config.Config) Policy {
	t.Helper()
	return PolicyFromRequest(req, cfg)
}

func TestPolicyPlainHTTP(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "http://tract.internal/api/tract", nil)
	p := policyFor(t, req, config.Config{})
	if p.Secure || p.SameSite != "lax" || p.Partitioned {
		t.Fatalf("plain http policy = %+v, want insecure/lax", p)
	}
}

func TestPolicyForwardedHTTPS(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "http://tract.internal/api/tract", nil)
	req.Header.Set("X-Forwarded-Proto", "https")
	p := policyFor(t, req, config.Config{})
	if !p.Secure {
		t.Fatalf("forwarded https must be Secure, got %+v", p)
	}
	if p.SameSite != "lax" {
		t.Fatalf("SameSite = %q, want lax (no partition/none request)", p.SameSite)
	}
}

func TestPolicyEmbeddedPreviewPartitioned(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "http://x.arena.site:3000/api/tract", nil)
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Host = "x.arena.site:3000"
	p := policyFor(t, req, config.Config{})
	if !p.Secure || !p.Partitioned || p.SameSite != "none" {
		t.Fatalf("embedded preview policy = %+v, want secure+partitioned+none", p)
	}
}

func TestPolicyExplicitNone(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "http://tract.internal/api/tract", nil)
	req.Header.Set("X-Forwarded-Proto", "https")
	p := policyFor(t, req, config.Config{SessionCookieSameSite: "None"})
	if p.SameSite != "none" {
		t.Fatalf("SESSION_COOKIE_SAMESITE=none over https must yield none, got %q", p.SameSite)
	}
	// Over plain http SameSite stays lax even when none is requested.
	req2 := httptest.NewRequest(http.MethodPost, "http://tract.internal/api/tract", nil)
	p2 := policyFor(t, req2, config.Config{SessionCookieSameSite: "none"})
	if p2.SameSite != "lax" {
		t.Fatalf("plain http must stay lax, got %q", p2.SameSite)
	}
}

func TestCookieToken(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://x/", nil)
	if got := CookieToken(req); got != "" {
		t.Fatalf("empty cookie token = %q", got)
	}
	req.AddCookie(&http.Cookie{Name: CookieName, Value: "abc123"})
	if got := CookieToken(req); got != "abc123" {
		t.Fatalf("cookie token = %q", got)
	}
}
