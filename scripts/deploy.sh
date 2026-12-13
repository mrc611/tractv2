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

# Keep the build cache: it holds the apt (ffmpeg), npm and Next layers. Wiping
# it after every deploy makes the next one download ffmpeg and all npm packages
# again, which is where most of the deploy time goes. Cap the cache instead, so
# old builds are evicted but the layers shared by every deploy stay. The cap is
# 12 GB because the shared layers alone sit close to 8 GB; at the old limit a
# deploy could evict the ffmpeg layer and pay for a full apt rebuild.
docker image prune -f >/dev/null
docker buildx prune -f --max-used-space 12GB >/dev/null
docker system df
