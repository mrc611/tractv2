#!/bin/sh
# Safe deploy wrapper for Tract.
# Backs up PostgreSQL and config files before rebuilding the app container.
# The db container keeps running, so sessions and data stay intact.
set -eu

cd "$(dirname "$0")/.."

TS=$(date +%Y%m%d-%H%M%S)
BACKUP_DIR="${BACKUP_DIR:-/opt/tract-backups}"
mkdir -p "$BACKUP_DIR"

echo "Backing up database to $BACKUP_DIR/tract-db-$TS.dump ..."
docker compose exec -T db pg_dump \
  -U "${POSTGRES_USER:-tract}" \
  -d "${POSTGRES_DB:-tract}" \
  -Fc > "$BACKUP_DIR/tract-db-$TS.dump"

echo "Backing up .env and compose.yaml ..."
cp .env "$BACKUP_DIR/tract-env-$TS" 2>/dev/null || true
cp compose.yaml "$BACKUP_DIR/tract-compose-$TS.yaml"

echo "Backup complete."
echo "Deploying application (database stays running)..."
./scripts/deploy.sh

echo "Deploy finished."
docker compose ps
SH