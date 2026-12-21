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

## Phase 4 shadow run

`phase4_seed.sql` + `phase4_shadow.py` replay a fixed chat/message/contact/
search/channel scenario against the TS and Go servers on one local database
and diff both the action responses and the resulting rows (random ids and
timestamps are replaced with placeholders first).

```sh
npx drizzle-kit push                       # DATABASE_URL points at the local DB
export PHASE4_SEED=server/contracts/phase4_seed.sql
python3 server/contracts/phase4_shadow.py http://127.0.0.1:3100 /tmp/ts.json
python3 server/contracts/phase4_shadow.py http://127.0.0.1:8080 /tmp/go.json
python3 server/contracts/phase4_shadow.py --compare /tmp/ts.json /tmp/go.json
```

The seed truncates every `tract_*` table, so point it at a throwaway
database only. Local result (2026-12-15): 54 steps, 31 rows, no diffs.

## Phase 5 checks

`phase5_events.py` opens SSE streams on both servers and compares the
anonymous answer, headers, the `event: sync` wake-up after a write and
the four-streams-per-user cap. `phase5_push.py` compares every
`push-subscribe`/`push-unsubscribe` answer and the stored rows; pass
`--reset` to reseed first. WebPush delivery itself needs a real browser
or device and is not covered here.

`phase6_calls_secret.py` replays the call-signaling and secret-relay
scenario (SDP validation, answer/ice/end/delete, envelopes, fetch and
the one-shot queue) and dumps the `tract_calls` rows. Local result
(2026-12-15, same TURN_* env on both servers): 35 steps, 0 diffs, and
zero secret rows in PostgreSQL.

## Phase 7 checks

`phase7_seed.sql` + `phase7_shadow.py http <url> <out.json>` replay media
(photo/file/voice, Range 206/416, expired, pointer-only), avatars
(visibility, ETag 304), invites, `admin-edit`/`admin-delete`, and the bot
endpoints, then dump the affected rows. Local result (2026-12-14): 32
steps, 0 diffs, 14 rows matched.

The `channel` mode runs `ensure` and `publish` on its own database
(`tract_ts_seed` for `npx tsx scripts/…`, `tract_go_seed` for
`/tmp/tract-channel`) and compares the resulting chats, memberships,
seed ledger and post texts: 29 rows, no diffs, and a second publish
posts nothing.

```sh
export PHASE7_DB=postgresql://postgres@127.0.0.1:55432/tract_test
export PHASE7_BOT_SECRET=phase7-bot-secret-0123456789
python3 server/contracts/phase7_shadow.py http http://127.0.0.1:3100 /tmp/ts7.json
python3 server/contracts/phase7_shadow.py http http://127.0.0.1:8080 /tmp/go7.json
python3 server/contracts/phase7_shadow.py --compare /tmp/ts7.json /tmp/go7.json
```

## Phase 8 check (`tract-init`)

`phase8_init.py` runs `scripts/initialize.ts` and `go run ./cmd/tract-init`
on two databases with the same seed and diffs the rows. Two scenarios:
legacy cleanup (`phase8_init_seed.sql`: demo profile, inline and sample
avatars, secret chat, secret-relay table) and empty install
(`phase8_init_empty.sql`: first administrator). Local result
(2026-12-14): 14 and 4 rows, no diffs.

```sh
export PHASE8_TS_DB=postgresql://postgres@127.0.0.1:55432/tract_ts_init
export PHASE8_GO_DB=postgresql://postgres@127.0.0.1:55432/tract_go_init
python3 server/contracts/phase8_init.py ts /tmp/init_ts.json
python3 server/contracts/phase8_init.py go /tmp/init_go.json
python3 server/contracts/phase8_init.py --compare /tmp/init_ts.json /tmp/init_go.json
```
