package auth

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/url"
	"strings"
	"time"

	"tract/server/internal/config"
	"tract/server/internal/store"
)

// CookieName is the session cookie (same as TS).
const CookieName = "tract_session"

// Policy mirrors TS SessionCookiePolicy.
type Policy struct {
	Secure      bool
	SameSite    string // "lax" | "none"
	Partitioned bool
}

// PolicyFromRequest mirrors sessionCookiePolicy in src/lib/server.ts.
func PolicyFromRequest(r *http.Request, cfg config.Config) Policy {
	forwardedProto := strings.ToLower(strings.TrimSpace(firstHeader(r.Header.Get("X-Forwarded-Proto"))))
	originIsSecure := false
	if origin := r.Header.Get("Origin"); origin != "" {
		if u, err := url.Parse(origin); err == nil && u.Scheme == "https" {
			originIsSecure = true
		}
	}
	secure := r.TLS != nil || forwardedProto == "https" || originIsSecure

	forwardedHost := strings.TrimSpace(firstHeader(r.Header.Get("X-Forwarded-Host")))
	hostname := forwardedHost
	if hostname == "" {
		hostname = r.Host
	}
	hostname = strings.ToLower(strings.Split(hostname, ":")[0])
	embeddedPreview := hostname == "arena.site" || strings.HasSuffix(hostname, ".arena.site")
	partitioned := secure && (embeddedPreview || cfg.SessionCookiePartitioned)
	requestNone := strings.ToLower(cfg.SessionCookieSameSite) == "none"

	sameSite := "lax"
	if secure && (partitioned || requestNone) {
		sameSite = "none"
	}
	return Policy{Secure: secure, SameSite: sameSite, Partitioned: partitioned}
}

func firstHeader(v string) string {
	if i := strings.Index(v, ","); i >= 0 {
		return v[:i]
	}
	return v
}

// CookieToken extracts the tract_session cookie value ("" when absent).
func CookieToken(r *http.Request) string {
	if c, err := r.Cookie(CookieName); err == nil {
		return c.Value
	}
	return ""
}

func sessionCookie(value string, policy Policy, maxAge int) *http.Cookie {
	c := &http.Cookie{
		Name:     CookieName,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   policy.Secure,
	}
	if policy.SameSite == "none" {
		c.SameSite = http.SameSiteNoneMode
	} else {
		c.SameSite = http.SameSiteLaxMode
	}
	c.Partitioned = policy.Partitioned
	return c
}

// Issue creates a session row and sets the cookie, mirroring TS
// session(): 36 random bytes base64url, sha256 in DB, 30-day expiry.
func Issue(ctx context.Context, w http.ResponseWriter, r *http.Request, st *store.Store, userID string, policy Policy) error {
	raw := make([]byte, 36)
	if _, err := rand.Read(raw); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	agent := r.UserAgent()
	if runes := []rune(agent); len(runes) > 200 {
		agent = string(runes[:200])
	}
	expires := time.Now().Add(30 * 24 * time.Hour)
	if err := st.InsertSession(ctx, store.Digest(token), userID, agent, expires); err != nil {
		return err
	}
	w.Header().Add("Set-Cookie", sessionCookie(token, policy, 30*86400).String())
	return nil
}

// Clear mirrors TS logout(): drop the current session row (if the
// cookie names one) and expire the cookie.
func Clear(ctx context.Context, w http.ResponseWriter, r *http.Request, st *store.Store, policy Policy) {
	if token := CookieToken(r); token != "" {
		_ = st.DeleteSessionByToken(ctx, store.Digest(token))
	}
	w.Header().Add("Set-Cookie", sessionCookie("", policy, -1).String())
}
