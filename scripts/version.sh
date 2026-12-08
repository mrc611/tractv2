#!/bin/sh
# Prints the version of this checkout. Tags win; otherwise the commit count and
# short SHA make the version grow on every push. Used by scripts/deploy.sh and
# baked into the image as APP_VERSION.
set -eu
cd "$(dirname "$0")/.."

BASE=$(sed -n 's/^[[:space:]]*"version": "\([^"]*\)".*/\1/p' package.json | head -n 1)
[ -n "$BASE" ] || BASE=0.0.0

if git rev-parse --git-dir >/dev/null 2>&1; then
  if TAG=$(git describe --tags --exact-match 2>/dev/null); then
    printf '%s\n' "${TAG#v}"
    exit 0
  fi
  if DESC=$(git describe --tags --long --dirty 2>/dev/null); then
    printf '%s\n' "${DESC#v}"
    exit 0
  fi
  if SHA=$(git rev-parse --short HEAD 2>/dev/null); then
    COUNT=$(git rev-list --count HEAD 2>/dev/null || echo 0)
    DIRTY=""
    if ! git diff --quiet --ignore-submodules -- 2>/dev/null; then
      DIRTY="-dirty"
    fi
    printf '%s+build.%s.g%s%s\n' "$BASE" "$COUNT" "$SHA" "$DIRTY"
    exit 0
  fi
fi

printf '%s\n' "$BASE"
