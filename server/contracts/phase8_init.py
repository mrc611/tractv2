#!/usr/bin/env python3
"""Phase 8 check: scripts/initialize.ts vs cmd/tract-init on the same seed.

    export PHASE8_TS_DB=postgresql://postgres@127.0.0.1:55432/tract_ts_init
    export PHASE8_GO_DB=postgresql://postgres@127.0.0.1:55432/tract_go_init
    export PHASE8_SEED=server/contracts/phase8_init_seed.sql
    python3 server/contracts/phase8_init.py ts /tmp/init_ts.json
    python3 server/contracts/phase8_init.py go /tmp/init_go.json
    python3 server/contracts/phase8_init.py --compare /tmp/init_ts.json /tmp/init_go.json

Env for both runs: BOOTSTRAP_ADMIN_PASSWORD=adminpass12345,
BOOTSTRAP_ADMIN_LOGIN=Owner (upper case on purpose), TRACT_WORKSPACE_ID=tract-main.
"""

import json
import os
import re
import subprocess
import sys

TS_DB = os.environ.get("PHASE8_TS_DB", "postgresql://postgres@127.0.0.1:55432/tract_ts_init")
GO_DB = os.environ.get("PHASE8_GO_DB", "postgresql://postgres@127.0.0.1:55432/tract_go_init")
SEED = os.environ.get("PHASE8_SEED", "server/contracts/phase8_init_seed.sql")

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
PASSWORD_RE = re.compile(r"[0-9a-f]{32}:[0-9a-f]{128}")

FIXED = {
    "d0000000-0000-4000-8000-00000000000d",
    "a0000000-0000-4000-8000-00000000000a",
    "b0000000-0000-4000-8000-00000000000b",
    "c0000000-0000-4000-8000-00000000000c",
    "e0000000-0000-4000-8000-00000000000e",
}


def norm(text):
    def sub(m):
        key = m.group(0).lower()
        return key if key in FIXED else "<new>"
    text = UUID_RE.sub(sub, text)
    return PASSWORD_RE.sub("<password>", text)


def run(kind):
    db = TS_DB if kind == "ts" else GO_DB
    subprocess.run(["psql", db, "-q", "-v", "ON_ERROR_STOP=1", "-f", SEED],
                   check=True, capture_output=True)
    env = dict(os.environ, DATABASE_URL=db, TRACT_WORKSPACE_ID="tract-main",
               BOOTSTRAP_ADMIN_PASSWORD="adminpass12345",
               BOOTSTRAP_ADMIN_LOGIN="Owner")
    if kind == "ts":
        proc = subprocess.run(["npx", "tsx", "scripts/initialize.ts"], env=env,
                              capture_output=True, text=True, timeout=300)
    else:
        proc = subprocess.run(["go", "run", "./cmd/tract-init"], cwd="server", env=env,
                              capture_output=True, text=True, timeout=300)
    print((proc.stdout or proc.stderr).strip())
    if proc.returncode != 0:
        raise SystemExit(proc.stderr)

    tables = [
        ("tract_users", "id,workspace,name,handle,role,demo,avatar,bio,preferences,password"),
        ("tract_chats", "id,name,kind,avatar,description,owner"),
        ("tract_members", "chat_id,user_id"),
        ("tract_avatars", "user_id,mime,etag,length(data)"),
    ]
    lines = []
    for name, cols in tables:
        out = subprocess.run(["psql", db, "-t", "-A", "-F", "\t", "-c",
                              f"select {cols} from {name}"],
                             capture_output=True, text=True, check=True).stdout
        for row in out.splitlines():
            if row.strip():
                lines.append(norm(name + "|" + row))
    relay = subprocess.run(["psql", db, "-tA", "-c",
                            "select to_regclass('public.tract_secret_relay') is null"],
                           capture_output=True, text=True, check=True).stdout.strip()
    lines.append("secret_relay_dropped|" + relay)
    return {"steps": [], "db": sorted(lines)}


if __name__ == "__main__":
    if sys.argv[1] == "--compare":
        left = json.load(open(sys.argv[2]))
        right = json.load(open(sys.argv[3]))
        only_left = [x for x in left["db"] if x not in right["db"]]
        only_right = [x for x in right["db"] if x not in left["db"]]
        for row in only_left:
            print("db only TS:", row[:300])
        for row in only_right:
            print("db only GO:", row[:300])
        if only_left or only_right:
            sys.exit(1)
        print("parity ok:", len(left["db"]), "db rows")
    else:
        result = run(sys.argv[1])
        json.dump(result, open(sys.argv[2], "w"), ensure_ascii=False, indent=1)
        print("db rows:", len(result["db"]))
