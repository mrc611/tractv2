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
}

func FromEnv() Config {
	cfg := Config{
		Port:        envOr("API_PORT", "8080"),
		DatabaseURL: os.Getenv("DATABASE_URL"),
		AppVersion:  envOr("APP_VERSION", ""),
		BuildID:     os.Getenv("TRACT_BUILD_ID"),
		BasePath:    strings.TrimRight(os.Getenv("TRACT_BASE_PATH"), "/"),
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
