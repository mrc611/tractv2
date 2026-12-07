#!/bin/sh
set -eu

printf '%s\n' 'Waiting for PostgreSQL schema synchronization...'
drizzle-kit push
printf '%s\n' 'Removing legacy demo data and applying first-run administrator settings...'
./node_modules/.bin/tsx scripts/initialize.ts
printf '%s\n' 'Starting Tract Messenger.'
exec node server.js
