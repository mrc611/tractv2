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
	// VapidSubject is the VAPID JWT subject (VAPID_SUBJECT); empty means
	// the request origin is used, like TS.
	VapidSubject string
	// TURN_* feed ice-config: comma-separated URLs, static login/password
	// or the TURN REST API secret (time-limited credentials).
	TurnURLs       []string
	TurnUsername   string
	TurnCredential string
	TurnAuthSecret string
	// BotSecret mirrors TELEGRAM_BOT_SECRET: shared secret for /api/bot/*.
	BotSecret string
	// PublicURL mirrors TRACT_PUBLIC_URL: the browser-facing base URL the
	// bot uses to build invite links.
	PublicURL string
	// StoriesDir is the directory that holds story photos (STORIES_DIR).
	// Production points it at the 400 GB data disk mounted in the
	// container, so photos never fill the 30 GB root disk.
	StoriesDir string
	// FilesDir holds chat attachments (FILES_DIR). Same disk rationale
	// as StoriesDir: 4 GB uploads never touch the small root disk.
	FilesDir string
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
		VapidSubject:             os.Getenv("VAPID_SUBJECT"),
		TurnURLs:                 splitList(os.Getenv("TURN_URLS")),
		TurnUsername:             os.Getenv("TURN_USERNAME"),
		TurnCredential:           os.Getenv("TURN_CREDENTIAL"),
		TurnAuthSecret:           os.Getenv("TURN_AUTH_SECRET"),
		BotSecret:                os.Getenv("TELEGRAM_BOT_SECRET"),
		PublicURL:                os.Getenv("TRACT_PUBLIC_URL"),
		StoriesDir:               envOr("STORIES_DIR", "/var/lib/tract/stories"),
		FilesDir:                 envOr("FILES_DIR", "/var/lib/tract/files"),
	}
	if cfg.WorkspaceID == "" {
		cfg.WorkspaceID = "tract-main"
	}
	if cfg.AppVersion == "" {
		cfg.AppVersion = "1.0.0"
	}
	return cfg
}

// splitList mirrors `env.split(",").map(trim).filter(Boolean)`.
func splitList(raw string) []string {
	out := []string{}
	for _, part := range strings.Split(raw, ",") {
		if v := strings.TrimSpace(part); v != "" {
			out = append(out, v)
		}
	}
	return out
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
