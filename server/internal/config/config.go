package config

import (
	"os"
	"strings"
)

// Config mirrors the env knobs the TypeScript server reads today
// (compose.yaml `app` service). Keeping the same names means the Go
// service can inherit the deployment environment unchanged.
type Config struct {
	// Port the HTTP server listens on (container-internal).
	Port string
	// DatabaseURL is the Postgres DSN (DATABASE_URL in compose).
	DatabaseURL string
	// AppVersion mirrors APP_VERSION / package.json version fallback
	// in src/lib/build.ts (default "1.0.0").
	AppVersion string
	// BuildID mirrors the Next BUILD_ID the PWA watches; injected at
	// image build time via -ldflags or TRACT_BUILD_ID.
	BuildID string
	// BasePath mirrors TRACT_BASE_PATH: the app may live under a secret
	// sub-path, and snapshot media URLs are prefixed with it.
	BasePath string
	// TrustProxy mirrors TRUST_PROXY=true: only then is the client IP
	// taken from X-Forwarded-For (login throttling depends on it).
	TrustProxy bool
	// WorkspaceID mirrors TRACT_WORKSPACE_ID (default tract-main).
	WorkspaceID string
	// SessionCookieSameSite mirrors SESSION_COOKIE_SAMESITE.
	SessionCookieSameSite string
	// SessionCookiePartitioned mirrors SESSION_COOKIE_PARTITIONED=true.
	SessionCookiePartitioned bool
	// VAPID keypair from env; when both are set they win over the
	// stored tract_app_keys row (same precedence as TS vapid()).
	VapidPublicKey  string
	VapidPrivateKey string
}

func FromEnv() Config {
	cfg := Config{
		Port:                     envOr("API_PORT", "8080"),
		DatabaseURL:              os.Getenv("DATABASE_URL"),
		AppVersion:               envOr("APP_VERSION", ""),
		BuildID:                  os.Getenv("TRACT_BUILD_ID"),
		BasePath:                 strings.TrimRight(os.Getenv("TRACT_BASE_PATH"), "/"),
		TrustProxy:               os.Getenv("TRUST_PROXY") == "true",
		WorkspaceID:              strings.TrimSpace(os.Getenv("TRACT_WORKSPACE_ID")),
		SessionCookieSameSite:    os.Getenv("SESSION_COOKIE_SAMESITE"),
		SessionCookiePartitioned: os.Getenv("SESSION_COOKIE_PARTITIONED") == "true",
		VapidPublicKey:           os.Getenv("VAPID_PUBLIC_KEY"),
		VapidPrivateKey:          os.Getenv("VAPID_PRIVATE_KEY"),
	}
	if cfg.WorkspaceID == "" {
		cfg.WorkspaceID = "tract-main"
	}
	if cfg.AppVersion == "" {
		cfg.AppVersion = "1.0.0"
	}
	return cfg
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
