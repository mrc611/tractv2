# Contract fixtures (migration phase 0)

Golden request/response pairs captured from the TypeScript server.
Every Go phase replays its slice of these fixtures and must match
status, JSON body and contract-relevant headers byte-for-byte
(JSON key order included where the client depends on it).

Format: one JSON file per scenario in this directory,

```json
{
  "name": "login-ok",
  "request": { "method": "POST", "path": "/api/tract",
               "body": { "action": "login", "login": "alice", "password": "…" } },
  "response": { "status": 200, "body": { "ok": true } }
}
```

`actions.txt` is the frozen inventory of the 60 `action ===` branches in
`src/app/api/tract/route.ts` at migration start (57 unique names).
`baseline.md` records the TS server numbers from phase 0.

Capture procedure (staging DB + seeded users, never prod):

1. Seed two users A/B and a chat A↔B (existing seed scripts / manual).
2. For each scenario: send request to the TS server, store the pair.
3. Replay against the Go server with the same seed; diff.

Seeded passwords and tokens never leave the staging environment;
fixtures store digests/placeholders instead of real tokens.
