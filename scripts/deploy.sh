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

# Keep exactly one previous image for a quick rollback:
#   docker tag tract-messenger:rollback tract-messenger:latest && docker compose up -d
if docker image inspect tract-messenger:latest >/dev/null 2>&1; then
  docker tag tract-messenger:latest tract-messenger:rollback
fi

docker compose build app
docker compose up -d --wait
docker compose ps

# Every build leaves ~2 GB of layers and build cache behind; on a small disk
# that fills up within a day of deploys. Drop all of it except what the
# running containers and the rollback image use.
docker image prune -f >/dev/null
docker builder prune -af >/dev/null
docker system df
