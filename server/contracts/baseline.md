# Phase 0 baseline (TypeScript server)

Recorded before any Go code takes traffic. Go phases compare against
these numbers; regressions block the phase gate.

| Metric | TS value | How measured |
|---|---|---|
| `GET /api/health` | 200 `{"ok":true}` with DB, 500 without | route source `src/app/api/health/route.ts` |
| `GET /api/version` | body `{build,version}`, `Cache-Control: no-store` | route source, parity-tested in Go (`server_test.go`) |
| `/api/tract` actions | 57 unique action names (60 branches) | `grep -o 'action === "[^"]*"' src/app/api/tract/route.ts` → `actions.txt` |
| Postgres tables | 22 `tract_*` tables | `src/db/schema.ts` |
| Session cookie | `tract_session`, DB stores sha256 hex of token | `src/lib/server.ts` `session()` |
| Password hash | `saltHex:scryptHex`, N=16384 r=8 p=1, 64 bytes | `src/lib/password.ts` |
| SSE limits | 4 streams/user, 1000 total | `src/app/api/events/route.ts` |

Latency p95 and RSS numbers are captured on the staging/prod host
with the seeded load script at the start of phase 2 (shadow mode),
using the same queries against both implementations.
