# ADR: Go backend migration

## ADR-001 — Go runs alongside; Next.js keeps serving the UI

Status: accepted (phase 0).

Context: the UI is React/Next (RSC, client components). Rewriting the
front-end is out of scope; only the API layer moves to Go.

Decision: add a Go service (`tract/server`, container `api`) that
implements the same HTTP surface. During transition the browser keeps
talking to the existing origin; `/api/*` is proxied to Go once a
domain lands. At cutover (phase 8) the proxy flag flips permanently;
Next remains the front-end server and Go is the only API backend.

Consequences: cookies and paths unchanged (no user logout), TS and Go
never serve writes simultaneously, rollback is a flag flip.

## ADR-002 — Proxy through Next first, revisit at cutover

Status: proposed; decide before phase 2.

Option A (default): Next rewrites/proxies `/api/*` to the Go service
in the internal docker network. Zero client-visible change; one hop.

Option B: publish Go on its own port behind nginx. Simpler topology
long-term, but needs a second public entry and cookie-path audit.

Recommendation: A for the whole transition; revisit B only if the
Next process is ever retired as a front-end server.
