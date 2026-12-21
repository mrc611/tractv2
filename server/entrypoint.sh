#!/bin/sh
# Container start for the Go API: same order as the TS container-start.sh
# (schema and cleanup first, then the official channel, then the server).
set -eu

printf '%s\n' 'Applying database migrations...'
/usr/local/bin/tract-migrate

printf '%s\n' 'Applying first-run cleanup and administrator settings...'
/usr/local/bin/tract-init

printf '%s\n' 'Ensuring the official Tract channel (owned by @611)...'
/usr/local/bin/tract-channel ensure

printf '%s\n' 'Starting the Tract Go API.'
exec /usr/local/bin/tract-api
