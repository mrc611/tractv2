#!/bin/sh
# Rebuild and restart Tract with a version derived from the current git tag or
# commit. Run from anywhere; it operates on this repository.
set -eu
cd "$(dirname "$0")/.."

VERSION=$(./scripts/version.sh)
echo "Tract version: $VERSION"
export APP_VERSION="$VERSION"

# Fail before touching running containers if .env or compose is broken.
docker compose config >/dev/null

docker compose build app
docker compose up -d --wait
docker compose ps
