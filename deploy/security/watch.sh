#!/bin/sh
# Remote integrity watch for the files the server sends to browsers.
#
# Run it from a machine that is NOT the Tract server (a VPS, a laptop, a
# separate host) and on a timer. It remembers the hashes of the last run and
# exits non-zero when anything changed, so a hash change outside a deploy is
# an alert.
#
#   ./watch.sh                              # create/reset the baseline, exit 0
#   ./watch.sh https://tract.611.su state   # compare with an existing baseline
#
# Exit codes: 0 same, 2 changed, 1 fetch failed.
#
# Limits: this detects substituted client files and build ids. A fully
# compromised server can also fake these answers, so keep the baseline on
# the watching machine and compare over time, not by trusting the server.

set -eu

BASE="${1:-https://tract.611.su}"
STATE="${2:-./hashwatch.state}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fetch() {
  curl -fsS --max-time 20 --compressed "$1" -o "$TMP/$(printf '%s' "$1" | sha1sum | cut -d' ' -f1)"
}

page="$(curl -fsS --max-time 20 --compressed "$BASE/" 2>/dev/null)" || {
  echo "watch: cannot fetch $BASE/" >&2
  exit 1
}
printf '%s' "$page" > "$TMP/index.html"

# Every script/style the page loads, plus the build id and version.
assets="$(printf '%s' "$page" |
  grep -oE '(src|href)="[^"]*/_next/static/[^"]+"' |
  sed -E 's/^[a-z]+="//; s/"$//' | sort -u)"

version="$(curl -fsS --max-time 20 --compressed "$BASE/api/version" 2>/dev/null || echo '{"error":"unreachable"}')"

{
  printf 'version %s\n' "$version"
  printf 'index %s\n' "$(sha256sum "$TMP/index.html" | cut -d' ' -f1)"
  for asset in $assets; do
    url="$asset"
    case "$url" in
      http*) ;;
      *) url="$BASE$asset" ;;
    esac
    file="$TMP/$(printf '%s' "$url" | sha1sum | cut -d' ' -f1)"
    if curl -fsS --max-time 20 --compressed "$url" -o "$file" 2>/dev/null; then
      printf '%s %s\n' "$(sha256sum "$file" | cut -d' ' -f1)" "$asset"
    else
      printf 'missing %s\n' "$asset"
    fi
  done
} | sort > "$TMP/current"

if [ ! -f "$STATE" ]; then
  cp "$TMP/current" "$STATE"
  echo "watch: baseline written to $STATE ($(wc -l < "$STATE" | tr -d ' ') entries)"
  exit 0
fi

if diff -u "$STATE" "$TMP/current" > "$TMP/diff"; then
  echo "watch: no change ($(wc -l < "$STATE" | tr -d ' ') entries)"
  exit 0
fi

echo "watch: CHANGED since the baseline was taken" >&2
sed -n '1,40p' "$TMP/diff" >&2
if [ -n "${ALERT_WEBHOOK:-}" ]; then
  curl -fsS --max-time 10 -X POST -H 'Content-Type: text/plain' \
    --data-binary "@$TMP/diff" "$ALERT_WEBHOOK" >/dev/null 2>&1 || true
fi
exit 2
