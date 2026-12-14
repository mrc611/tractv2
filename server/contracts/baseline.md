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

## Phase 2 shadow results (local Postgres, TS dev server)

`GET /api/tract` compared with `shadow_compare.py` for three users:
regular user `aD`, admin + channel owner, channel subscriber.
Second run per user: byte-identical snapshots (first run differs
only in `me.online` — TS builds `me` from the user row loaded
*before* its own `lastSeen` heartbeat update, a stale-object quirk
the Go port reproduces within a single request). No-cookie parity:
401 `{"error":"Требуется вход"}` on both.

Latency spot check (5 requests each, local DB, TS in dev mode):
TS ~25–31 ms, Go ~4–6 ms per snapshot.

## Phase 3 live cross-check (auth on write)

`auth_shadow.py` runs both servers against one local Postgres
(29 checks, all green): invite-only register on Go, Go-issued
session accepted by TS and vice versa, logout propagation,
scrypt parity both ways (TS login with a Go-set password, Go
login after a TS change-password, Node-vector unit test),
recovery generate/redeem, handoff create/redeem cross-impl,
device-key slot binding + revoke, profile/preferences visible
in the other server's snapshot, and deep-equal
`security-overview` responses (modulo `generatedAt`).

Found and fixed during the phase: single-row store lookups must
map `pgx.ErrNoRows` to found=false (unknown invite/user/token
used to surface as 500).
