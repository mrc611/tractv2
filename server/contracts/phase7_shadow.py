#!/usr/bin/env python3
"""Phase 7 shadow run: media, avatar, invites, admin actions, bot, channel seed.

Two modes:

    # HTTP actions on one shared database (reset before every run)
    export PHASE7_DB=postgresql://postgres@127.0.0.1:55432/tract_test
    export PHASE7_SEED=server/contracts/phase7_seed.sql
    export PHASE7_BOT_SECRET=phase7-bot-secret-0123456789
    python3 server/contracts/phase7_shadow.py http http://127.0.0.1:3100 /tmp/ts7.json
    python3 server/contracts/phase7_shadow.py http http://127.0.0.1:8080 /tmp/go7.json
    python3 server/contracts/phase7_shadow.py --compare /tmp/ts7.json /tmp/go7.json

    # channel ensure + publish, each implementation on its own database
    export PHASE7_CHANNEL_SEED=server/contracts/phase7_channel_seed.sql
    python3 server/contracts/phase7_shadow.py channel ts /tmp/ch_ts.json
    python3 server/contracts/phase7_shadow.py channel go /tmp/ch_go.json
    python3 server/contracts/phase7_shadow.py --compare /tmp/ch_ts.json /tmp/ch_go.json

Random ids, tokens and timestamps are replaced with placeholders, so only
real behavioural differences show up.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

DB = os.environ.get("PHASE7_DB", "postgresql://postgres@127.0.0.1:55432/tract_test")
SEED = os.environ.get("PHASE7_SEED", "server/contracts/phase7_seed.sql")
CHANNEL_SEED = os.environ.get(
    "PHASE7_CHANNEL_SEED", "server/contracts/phase7_channel_seed.sql")
BOT_SECRET = os.environ.get("PHASE7_BOT_SECRET", "phase7-bot-secret-0123456789")

ALICE = "11111111-1111-4111-8111-111111111111"
BOB = "22222222-2222-4222-8222-222222222222"
CAROL = "33333333-3333-4333-8333-333333333333"
ADMIN = "00000000-0000-4000-8000-000000000611"

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2})")
TOKEN_RE = re.compile(r'"(?:token|url)":\s*"[^"]*"')
PASSWORD_RE = re.compile(r"[0-9a-f]{32}:[0-9a-f]{128}")

ids = {}


def norm_text(text, token_values):
    def uuid_sub(m):
        key = m.group(0).lower()
        if key not in ids:
            ids[key] = "<id%d>" % (len(ids) + 1)
        return ids[key]
    text = UUID_RE.sub(uuid_sub, text)
    text = TS_RE.sub("<TS>", text)
    text = TOKEN_RE.sub('"<token>"', text)
    text = PASSWORD_RE.sub("<password>", text)
    for value in token_values:
        text = text.replace(value, "<token>")
    return text


class Client:
    def __init__(self, base):
        self.base = base
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar))
        self.steps = []
        self.tokens = []

    def post(self, label, path, payload=None, headers=None):
        data = json.dumps(payload or {}).encode()
        req = urllib.request.Request(
            self.base + path, data=data,
            headers={"Content-Type": "application/json", **(headers or {})},
            method="POST")
        try:
            with self.opener.open(req, timeout=180) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        try:
            parsed = json.loads(raw or b"null")
        except json.JSONDecodeError:
            parsed = raw.decode()[:300]
        if isinstance(parsed, dict):
            for key in ("token",):
                if isinstance(parsed.get(key), str):
                    self.tokens.append(parsed[key])
        return status, parsed

    def action(self, label, action, payload=None):
        status, parsed = self.post(label, "/api/tract", {"action": action, **(payload or {})})
        body = norm_text(json.dumps(parsed, ensure_ascii=False, sort_keys=True), self.tokens)
        self.steps.append({"step": label, "status": status, "body": body})
        return status, parsed

    def raw(self, label, path, headers=None, body_limit=400):
        req = urllib.request.Request(self.base + path, headers=headers or {})
        try:
            with self.opener.open(req, timeout=180) as r:
                status, data, hdrs = r.status, r.read(), dict(r.headers)
        except urllib.error.HTTPError as e:
            try:
                data = e.read()
            except Exception:
                data = b""
            status, hdrs = e.code, dict(e.headers)
        keep = {k.lower(): v for k, v in hdrs.items()
                if k.lower() in ("content-type", "content-length", "cache-control",
                                 "etag", "accept-ranges", "x-content-type-options",
                                 "content-disposition", "content-range")}
        out = {
            "status": status,
            "headers": {k: v for k, v in keep.items() if k != "content-length"},
            "sha": hashlib.sha256(data).hexdigest()[:16],
            "size": len(data),
        }
        if len(data) <= body_limit and not data.startswith(b"\x89PNG"):
            out["body"] = norm_text(data.decode("utf-8", "replace"), self.tokens)
        self.steps.append({"step": label, **out})
        return out

    def get(self, path):
        req = urllib.request.Request(self.base + path)
        with self.opener.open(req, timeout=180) as r:
            return json.loads(r.read())


def run(target):
    global ids
    ids = {}
    c = Client(target)
    st, _ = c.action("alice-login", "login", {"login": "alice", "password": "password123"})
    assert st == 200, ("alice login failed", st)

    # media: photo, generic file, voice, expired, pointer-only, unknown
    c.raw("media-photo", "/api/media/e0000000-0000-4000-8000-000000000001")
    c.raw("media-file", "/api/media/e0000000-0000-4000-8000-000000000002")
    c.raw("media-file-range", "/api/media/e0000000-0000-4000-8000-000000000002",
          headers={"Range": "bytes=0-3"})
    c.raw("media-file-range-bad", "/api/media/e0000000-0000-4000-8000-000000000002",
          headers={"Range": "bytes=900-999"})
    c.raw("media-voice", "/api/media/e0000000-0000-4000-8000-000000000003")
    c.raw("media-expired", "/api/media/e0000000-0000-4000-8000-000000000004")
    c.raw("media-pointer", "/api/media/e0000000-0000-4000-8000-000000000005")
    c.raw("media-unknown", "/api/media/e0000000-0000-4000-8000-0000000000ff")

    # avatars: own, no photo, other user before/after contact, etag revalidation
    c.raw("avatar-self", "/api/avatar/" + ALICE)
    c.raw("avatar-bob-missing", "/api/avatar/" + BOB)
    c.raw("avatar-carol-before-contact", "/api/avatar/" + CAROL)
    c.action("add-contact-carol", "add-contact", {"userId": CAROL})
    c.raw("avatar-carol-after-contact", "/api/avatar/" + CAROL)
    c.raw("avatar-etag", "/api/avatar/" + CAROL, headers={"If-None-Match": '"carol1"'})

    # invites and admin actions
    c.action("invite-create-user", "invite-create")
    admin = Client(target)
    st, _ = admin.action("admin-login", "login", {"login": "611", "password": "password123"})
    assert st == 200, ("admin login failed", st)
    admin.action("admin-invite-create", "invite-create")
    admin.action("admin-edit-rename", "admin-edit",
                 {"id": BOB, "name": "Боб Второй", "handle": "bob2", "role": "admin",
                  "password": "newpassword1"})
    admin.action("admin-edit-bad-name", "admin-edit", {"id": BOB, "name": "x", "role": "user"})
    admin.action("admin-edit-reserved", "admin-edit",
                 {"id": CAROL, "name": "Кэрол", "handle": "611", "role": "user"})
    admin.action("admin-edit-self", "admin-edit", {"id": ADMIN, "name": "Я", "role": "admin"})
    admin.action("admin-edit-unknown", "admin-edit",
                 {"id": "ffffffff-ffff-4fff-8fff-ffffffffffff", "name": "Никто", "role": "user"})
    admin.action("admin-delete-protected", "admin-delete", {"id": ADMIN})
    admin.action("admin-delete-alice", "admin-delete", {"id": ALICE})
    bob = Client(target)
    bob.action("bob-login-new-password", "login", {"login": "bob2", "password": "newpassword1"})
    bob.action("bob-login-old-password", "login", {"login": "bob", "password": "password123"})
    admin.action("admin-delete-unknown", "admin-delete",
                 {"id": "ffffffff-ffff-4fff-8fff-ffffffffffff"})

    # bot endpoints: rejected without the secret, then invite + stats
    c2 = Client(target)
    st, body = c2.post("bot-invite-forbidden", "/api/bot/invite", {})
    c2.steps.append({"step": "bot-invite-forbidden", "status": st,
                     "body": norm_text(json.dumps(body, ensure_ascii=False, sort_keys=True), [])})
    st, body = c2.post("bot-invite", "/api/bot/invite",
                       {"hours": 999, "telegramId": "123456789",
                        "username": "@tester", "name": "  Тест  "},
                       headers={"x-bot-secret": BOT_SECRET})
    if isinstance(body, dict) and isinstance(body.get("url"), str):
        c2.tokens.append(body["url"].split("invite=")[-1])
    c2.steps.append({"step": "bot-invite", "status": st,
                     "body": norm_text(json.dumps(body, ensure_ascii=False, sort_keys=True), c2.tokens)})
    st, body = c2.post("bot-invite-bad-hours", "/api/bot/invite", {"hours": 0},
                       headers={"x-bot-secret": BOT_SECRET})
    if isinstance(body, dict) and isinstance(body.get("url"), str):
        c2.tokens.append(body["url"].split("invite=")[-1])
    c2.steps.append({"step": "bot-invite-bad-hours", "status": st,
                     "body": norm_text(json.dumps(body, ensure_ascii=False, sort_keys=True), c2.tokens)})
    st, body = c2.post("bot-stats", "/api/bot/stats", {},
                       headers={"x-bot-secret": BOT_SECRET})
    c2.steps.append({"step": "bot-stats", "status": st,
                     "body": norm_text(json.dumps(body, ensure_ascii=False, sort_keys=True), c2.tokens)})

    steps = c.steps + admin.steps + bob.steps + c2.steps
    return steps, c.tokens + admin.tokens + c2.tokens


def dump(tokens):
    tables = [
        ("tract_users", "id,workspace,name,handle,role,demo,avatar,bio,discoverable,password,preferences"),
        ("tract_invites", "workspace,created_by,role,telegram_id,telegram_username,telegram_name,(used_at is not null),(expires_at > now())"),
        ("tract_avatars", "user_id,mime,etag,length(data)"),
        ("tract_messages", "id,chat_id,sender_id,text,type,media,file_name,media_version,(expires_at is not null)"),
        ("tract_media_deliveries", "message_id,user_id"),
        ("tract_chats", "id,name,kind,avatar,description,owner"),
        ("tract_members", "chat_id,user_id"),
        ("tract_contacts", "owner_id,contact_id"),
    ]
    lines = []
    for name, cols in tables:
        out = subprocess.run(
            ["psql", DB, "-t", "-A", "-F", "\t", "-c", f"select {cols} from {name}"],
            capture_output=True, text=True, check=True).stdout
        for row in out.splitlines():
            if row.strip():
                lines.append(norm_text(name + "|" + row, tokens))
    return sorted(lines)


def channel_rows(db):
    tables = [
        ("tract_chats", "id,name,kind,avatar,description,owner"),
        ("tract_members", "chat_id,user_id"),
        ("tract_seed_posts", "seed"),
        ("tract_messages", "id,chat_id,sender_id,text,type"),
    ]
    lines = []
    for name, cols in tables:
        out = subprocess.run(
            ["psql", db, "-t", "-A", "-F", "\t", "-c", f"select {cols} from {name}"],
            capture_output=True, text=True, check=True).stdout
        for row in out.splitlines():
            if row.strip():
                lines.append(norm_text(name + "|" + row, []))
    return sorted(lines)


def run_channel(kind):
    db = ("postgresql://postgres@127.0.0.1:55432/"
          + ("tract_ts_seed" if kind == "ts" else "tract_go_seed"))
    subprocess.run(["psql", db, "-q", "-v", "ON_ERROR_STOP=1", "-f", CHANNEL_SEED],
                   check=True, capture_output=True)
    env = dict(os.environ, DATABASE_URL=db, TRACT_WORKSPACE_ID="tract-main")
    if kind == "ts":
        for script in ("scripts/ensure-tract-channel.ts", "scripts/publish-channel-posts.ts"):
            proc = subprocess.run(["npx", "tsx", script], cwd=".", env=env,
                                  capture_output=True, text=True, timeout=300)
            print(proc.stdout.strip() or proc.stderr.strip())
            if proc.returncode != 0:
                raise SystemExit(proc.stderr)
    else:
        for mode in ("ensure", "publish"):
            proc = subprocess.run(["/tmp/tract-channel", mode], env=env,
                                  capture_output=True, text=True, timeout=120)
            print(proc.stdout.strip() or proc.stderr.strip())
            if proc.returncode != 0:
                raise SystemExit(proc.stderr)
    return {"steps": [], "db": channel_rows(db)}


def compare(left, right):
    diffs = [(a, b) for a, b in zip(left["steps"], right["steps"]) if a != b]
    for a, b in diffs:
        print("STEP", a["step"], "TS", a.get("status"), "GO", b.get("status"))
        if a.get("body") != b.get("body"):
            print("  TS:", str(a.get("body"))[:400])
            print("  GO:", str(b.get("body"))[:400])
        for key in ("headers", "sha", "size"):
            if a.get(key) != b.get(key):
                print(f"  {key} TS:", a.get(key), "GO:", b.get(key))
    if len(left["steps"]) != len(right["steps"]):
        print("step count TS", len(left["steps"]), "GO", len(right["steps"]))
    only_left = [x for x in left["db"] if x not in right["db"]]
    only_right = [x for x in right["db"] if x not in left["db"]]
    for row in only_left:
        print("db only TS:", row[:250])
    for row in only_right:
        print("db only GO:", row[:250])
    failed = bool(diffs or only_left or only_right or
                  len(left["steps"]) != len(right["steps"]))
    if not failed:
        print("parity ok:", len(left["steps"]), "steps,", len(left["db"]), "db rows")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    if sys.argv[1] == "--compare":
        compare(json.load(open(sys.argv[2])), json.load(open(sys.argv[3])))
    elif sys.argv[1] == "channel":
        result = run_channel(sys.argv[2])
        json.dump(result, open(sys.argv[3], "w"), ensure_ascii=False, indent=1)
        print("db rows:", len(result["db"]))
    else:
        target = sys.argv[2]
        subprocess.run(["psql", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", SEED],
                       check=True, capture_output=True)
        steps, tokens = run(target)
        result = {"steps": steps, "db": dump(tokens)}
        json.dump(result, open(sys.argv[3], "w"), ensure_ascii=False, indent=1)
        print("steps:", len(steps), "db rows:", len(result["db"]))
