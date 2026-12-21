#!/bin/sh
# Server integrity watch: image digest, API binary hash, open ports.
#
# Run from the watching machine (VPS/laptop), not from the Tract server.
# Baseline on the first run, diff on every next run.
#
#   ./check-server.sh            # create baseline ./server.state
#   ./check-server.sh state      # compare
#
# Needs SSH access to the Proxmox host with the key from docs/server-access.md.
# Exit codes: 0 same, 2 changed, 1 cannot read the server.

set -eu

SSH_HOST="${SSH_HOST:-pve611}"
STATE="${1:-./server.state}"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# SSH_HOST=local runs the commands on this machine (used on the Proxmox
# host itself, where pct is available and no SSH hop is needed).
run() {
  if [ "$SSH_HOST" = "local" ]; then
    sh -c "$1"
  else
    ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" "$1"
  fi
}

{
  echo "== image"
  run 'pct exec 105 -- docker image inspect tract-api:prod --format "{{.Id}} {{index .RepoDigests 0}}"' 2>/dev/null || {
    echo "check-server: cannot read the image" >&2
    exit 1
  }
  echo "== binary"
  run 'pct exec 105 -- docker exec tract-api sha256sum /usr/local/bin/tract-api' 2>/dev/null || true
  echo "== containers"
  run 'pct exec 105 -- docker ps --format "{{.Names}} {{.Image}} {{.Status}}"' 2>/dev/null | sed 's/Up [0-9].*//' || true
  echo "== ports"
  run 'pct exec 105 -- bash -c "ss -ltnuH | awk \"{print \\\$1, \\\$5}\" | sort -u"' 2>/dev/null || true
} > "$TMP"

if [ ! -f "$STATE" ]; then
  cp "$TMP" "$STATE"
  echo "check-server: baseline written to $STATE"
  exit 0
fi

if diff -u "$STATE" "$TMP" > "$TMP.diff"; then
  echo "check-server: no change"
  exit 0
fi

echo "check-server: CHANGED since the baseline" >&2
sed -n '1,40p' "$TMP.diff" >&2
exit 2
