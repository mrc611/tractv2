#!/usr/bin/env python3
"""Shadow comparison for phase 2: fetch GET /api/tract from the TS
server and the Go server with the same session cookie and deep-compare
the snapshots.

Usage:
  TRACT_SESSION_TOKEN=<token> python3 shadow_compare.py \
      --ts http://127.0.0.1:3001 --go http://127.0.0.1:18090

Arrays whose order the TS queries leave unspecified (people, chats,
calls, contactIds, memberIds, devices) are compared as multisets;
messages keep their order (DESC window reversed to ASC in both).

Exits non-zero and prints the first differing paths on mismatch.
"""
import argparse
import json
import os
import sys
import urllib.request


def fetch(base, token):
    req = urllib.request.Request(
        base.rstrip("/") + "/api/tract",
        headers={"Cookie": f"tract_session={token}"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


def canon(value, key=None):
    if isinstance(value, dict):
        return {k: canon(v, k) for k, v in value.items()}
    if isinstance(value, list):
        items = [canon(v, key) for v in value]
        if key in SORTED_LIST_KEYS:
            return sorted(items, key=lambda v: json.dumps(v, sort_keys=True, ensure_ascii=False))
        return items
    return value


SORTED_LIST_KEYS = {
    "people", "chats", "calls", "contactIds", "memberIds",
    "devices", "publicKeys", "typingIds",
}


def diff(a, b, path="$", out=None, limit=20):
    if out is None:
        out = []
    if len(out) >= limit:
        return out
    if type(a) is not type(b) and not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
        out.append(f"{path}: type {type(a).__name__} != {type(b).__name__} ({a!r} vs {b!r})")
        return out
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a:
                out.append(f"{path}.{k}: only in Go ({b[k]!r})")
            elif k not in b:
                out.append(f"{path}.{k}: only in TS ({a[k]!r})")
            else:
                diff(a[k], b[k], f"{path}.{k}", out, limit)
    elif isinstance(a, list):
        if len(a) != len(b):
            out.append(f"{path}: len {len(a)} != {len(b)}")
        for i, (x, y) in enumerate(zip(a, b)):
            diff(x, y, f"{path}[{i}]", out, limit)
    elif a != b:
        out.append(f"{path}: {a!r} != {b!r}")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ts", required=True)
    ap.add_argument("--go", required=True)
    args = ap.parse_args()
    token = os.environ.get("TRACT_SESSION_TOKEN", "")
    if not token:
        sys.exit("TRACT_SESSION_TOKEN is required")
    ts = fetch(args.ts, token)
    go = fetch(args.go, token)
    problems = diff(canon(ts), canon(go))
    if problems:
        print("MISMATCH:")
        for line in problems:
            print(" ", line)
        return 1
    print("OK: snapshots match")
    return 0


if __name__ == "__main__":
    sys.exit(main())
