package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Digest is the sha256-hex token/key digest used across the TS server
// (session tokens, rate-limit keys).
func Digest(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// Store owns the Postgres pool. It is intentionally tiny at this stage:
// later phases add sqlc-generated queries next to each domain.
type Store struct {
	pool      *pgxpool.Pool
	callMu    sync.Mutex
	calls     map[string]CallRow
	limitMu   sync.Mutex
	counters  map[string]rateWindow
	nextSweep time.Time
}

func New(ctx context.Context, databaseURL string) (*Store, error) {
	if databaseURL == "" {
		return nil, fmt.Errorf("DATABASE_URL is required")
	}
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, fmt.Errorf("open pool: %w", err)
	}
	return &Store{pool: pool}, nil
}

// Ping is the readiness probe behind GET /api/health, mirroring the
// TS `select 1` check in src/app/api/health/route.ts.
func (s *Store) Ping(ctx context.Context) error {
	if s == nil || s.pool == nil {
		return fmt.Errorf("store not initialized")
	}
	return s.pool.Ping(ctx)
}

func (s *Store) Close() {
	if s != nil && s.pool != nil {
		s.pool.Close()
	}
}
