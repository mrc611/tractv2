#!/usr/bin/env bash
# Phase 9: moderator role, redacted monitoring and bans.
# Local only. Starts a throwaway Postgres and a Go API on empty data, then
# checks the rules with curl. Leaves nothing behind.
#
#   bash server/contracts/phase9_roles_bans.sh
set -euo pipefail
export LC_ALL=C LANG=C

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR=/tmp/tract-pg9
PORT=55439
DB=tract9
API_PORT=8091
BASE="http://127.0.0.1:$API_PORT"
DATABASE_URL="postgres://postgres@127.0.0.1:$PORT/$DB?sslmode=disable"
export DATABASE_URL
JAR=/tmp/tract-pg9-cookies
JAR_MOD=/tmp/tract-pg9-cookies-mod
JAR_A=/tmp/tract-pg9-cookies-a

cleanup() {
  [ -n "${API_PID:-}" ] && kill "$API_PID" 2>/dev/null || true
  pg_ctl -D "$DIR" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DIR" "$JAR" "$JAR_MOD" "$JAR_A" "$ROOT/server/tmp_hash9"
}
trap cleanup EXIT

fail() { echo "FAIL: $*"; exit 1; }
ok() { echo "ok: $*"; }

rm -rf "$DIR" "$JAR" "$JAR_MOD" "$JAR_A"
initdb -D "$DIR" -U postgres >/dev/null
pg_ctl -D "$DIR" -o "-p $PORT -k /tmp" -l "$DIR/log" start >/dev/null
createdb -h 127.0.0.1 -p "$PORT" -U postgres "$DB"
ok "postgres on $PORT"

# Schema straight from src/db/schema.ts, so the new bans table is included.
(cd "$ROOT" && npx drizzle-kit push --force >/dev/null 2>&1)
ok "schema pushed"

# The goose migration must build the same bans table on an empty database.
createdb -h 127.0.0.1 -p "$PORT" -U postgres mig9
(cd "$ROOT/server" && DATABASE_URL="postgres://postgres@127.0.0.1:$PORT/mig9?sslmode=disable" \
  go run ./cmd/migrate >/dev/null)
[ "$(psql -h 127.0.0.1 -p "$PORT" -U postgres -d mig9 -tAc "select count(*) from tract_bans")" = 0 ] \
  || fail "goose migration did not create tract_bans"
ok "goose migration builds tract_bans"

# bcrypt hash for password123, generated once.
mkdir -p "$ROOT/server/tmp_hash9"
cat >"$ROOT/server/tmp_hash9/main.go" <<'GO'
package main

import (
	"fmt"
	"log"

	"tract/server/internal/auth"
)

func main() {
	h, err := auth.HashPassword("password123")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Print(h)
}
GO
HASH="$(cd "$ROOT/server" && go run ./tmp_hash9)"
rm -rf "$ROOT/server/tmp_hash9"
[ -n "$HASH" ] || fail "hash"

psql -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -v ON_ERROR_STOP=1 -q <<SQL
insert into tract_users (id, workspace, name, handle, password, role, last_seen, preferences)
values
 ('00000000-0000-4000-8000-000000000611','tract-main','Super','611','$HASH','admin', now(), '{}'),
 ('11111111-0000-4000-8000-000000000001','tract-main','Mod','moder','$HASH','moderator', now(), '{}'),
 ('22222222-0000-4000-8000-000000000002','tract-main','Alice','alice','$HASH','user', now(), '{}');
SQL
ok "seeded 611 / moder / alice"

(cd "$ROOT/server" && API_PORT="$API_PORT" TRUST_PROXY=false \
  go run ./cmd/api >/tmp/tract-pg9-api.log 2>&1) &
API_PID=$!
for _ in $(seq 1 60); do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "$BASE/api/health" >/dev/null || { cat /tmp/tract-pg9-api.log; fail "api did not start"; }
ok "api on $API_PORT"

post() { # jar action json
  curl -sS -o /tmp/p9-out.json -w '%{http_code}' -b "$1" -c "$1" \
    -H 'Content-Type: application/json' -d "$3" "$BASE/api/tract"
}

login() { # jar handle
  rm -f "$1"
  code=$(post "$1" login "{\"action\":\"login\",\"login\":\"$2\",\"password\":\"password123\"}")
  [ "$code" = 200 ] || fail "login $2 -> $code $(cat /tmp/p9-out.json)"
}

login "$JAR" 611
code=$(post "$JAR" security-overview '{"action":"security-overview"}')
[ "$code" = 200 ] || fail "overview 611 -> $code"
python3 - "$JAR" <<'PY'
import json, sys
d = json.load(open('/tmp/p9-out.json'))
leaks = [k for k in ('totalUsers','admins','secretChats','channels','groups',
                     'envelopes611_2','envelopes611_1legacy','failureByTarget')
         if k in d['stats'] or k in d]
assert not leaks, f"private keys still present: {leaks}"
assert d.get('summary', {}).get('status') in ('ok','warn','alert'), 'no summary'
assert isinstance(d.get('bans'), list), 'superuser gets no ban list'
for e in d['recentEvents']:
    assert 'user' not in e and 'detail' not in e, 'event leaks identity'
for s in d['recentSessions']:
    assert 'user' not in s, 'session leaks identity'
print('ok: overview redacted for superuser')
PY

login "$JAR_MOD" moder
code=$(post "$JAR_MOD" security-overview '{"action":"security-overview"}')
[ "$code" = 200 ] || fail "moderator overview -> $code"
python3 - <<'PY'
import json
d = json.load(open('/tmp/p9-out.json'))
assert 'bans' not in d, 'moderator sees the ban list'
print('ok: moderator reads the monitoring without the ban list')
PY
code=$(post "$JAR_MOD" ban-add '{"action":"ban-add","kind":"user","value":"22222222-0000-4000-8000-000000000002"}')
[ "$code" = 403 ] || fail "moderator ban-add -> $code"
ok "moderator cannot ban"
code=$(post "$JAR_MOD" invite-create '{"action":"invite-create"}')
[ "$code" = 403 ] || fail "moderator invite -> $code"
ok "moderator cannot invite"
code=$(post "$JAR_MOD" admin-edit '{"action":"admin-edit","id":"22222222-0000-4000-8000-000000000002","name":"X"}')
[ "$code" = 403 ] || fail "moderator admin-edit -> $code"
ok "moderator cannot edit accounts"

code=$(post "$JAR" ban-add '{"action":"ban-add","kind":"user","value":"22222222-0000-4000-8000-000000000002","reason":"test"}')
[ "$code" = 200 ] || fail "superuser ban-add -> $code $(cat /tmp/p9-out.json)"
ok "superuser banned alice"
rm -f "$JAR_A"
code=$(post "$JAR_A" login '{"action":"login","login":"alice","password":"password123"}')
[ "$code" = 403 ] || fail "banned login -> $code"
ok "banned account cannot log in"

code=$(post "$JAR" security-overview '{"action":"security-overview"}')
[ "$code" = 200 ] || fail "overview after ban"
BAN_ID=$(python3 -c "import json;d=json.load(open('/tmp/p9-out.json'));print(d['bans'][0]['id'] if d.get('bans') else '')")
[ -n "$BAN_ID" ] || fail "ban not listed"
code=$(post "$JAR" ban-remove "{\"action\":\"ban-remove\",\"id\":\"$BAN_ID\"}")
[ "$code" = 200 ] || fail "ban-remove -> $code"
login "$JAR_A" alice
ok "ban removed, alice logs in again"

echo "PASS: phase 9 roles, redaction and bans"
