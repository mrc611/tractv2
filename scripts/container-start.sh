#!/bin/sh
set -eu

printf '%s\n' 'Dropping legacy secret-chat relay table...'
node ./scripts/drop-legacy-secret-relay.mjs
printf '%s\n' 'Dropping legacy schema columns (phone, passcode_hash)...'
node ./scripts/drop-legacy-schema-columns.mjs
printf '%s\n' 'Waiting for PostgreSQL schema synchronization...'
drizzle-kit push
printf '%s\n' 'Removing legacy demo data and applying first-run administrator settings...'
./node_modules/.bin/tsx scripts/initialize.ts
printf '%s\n' 'Ensuring the official Tract channel (owned by @611)...'
./node_modules/.bin/tsx scripts/ensure-tract-channel.ts
printf '%s\n' 'Starting Tract Messenger.'
exec node server.js
