#!/bin/sh
set -eu

printf '%s\n' 'Starting Tract Messenger.'
exec node server.js
