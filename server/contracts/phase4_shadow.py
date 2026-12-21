#!/usr/bin/env python3
"""Phase 4 shadow run (chats, messages, contacts, search, channels).

Replays one fixed scenario against the TS server and the Go server on the
same database and diffs both the action responses and the resulting rows.

Usage (local Postgres, both servers on one database):

    export PHASE4_DB=postgresql://postgres@127.0.0.1:55432/tract_test
    export PHASE4_SEED=server/contracts/phase4_seed.sql
    python3 server/contracts/phase4_shadow.py http://127.0.0.1:3100 /tmp/ts.json
    python3 server/contracts/phase4_shadow.py http://127.0.0.1:8080 /tmp/go.json
    python3 server/contracts/phase4_shadow.py --compare /tmp/ts.json /tmp/go.json

Random ids and timestamps are replaced with stable placeholders, so only
real behavioural differences show up. The seed file never touches prod."""

import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

DB = os.environ.get("PHASE4_DB", "postgresql://postgres@127.0.0.1:55432/tract_test")
BASE_SQL = os.environ.get("PHASE4_SEED", "server/contracts/phase4_seed.sql")
ALICE = "11111111-1111-4111-8111-111111111111"
BOB = "22222222-2222-4222-8222-222222222222"
CAROL = "33333333-3333-4333-8333-333333333333"
SAVED_A = "a1111111-1111-4111-8111-111111111111"
CHANNEL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
POST1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

M1 = "40000000-0000-4000-8000-000000000001"
M2 = "40000000-0000-4000-8000-000000000002"
M3 = "40000000-0000-4000-8000-000000000003"
M4 = "40000000-0000-4000-8000-000000000004"

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2})")
DATA_RE = re.compile(r'"data:[^"]{10,}"')

ids = {}


def norm_text(s):
    out = []
    last = 0
    for m in UUID_RE.finditer(s):
        out.append(s[last:m.start()])
        key = m.group(0).lower()
        if key not in ids:
            ids[key] = "<id%d>" % (len(ids) + 1)
        out.append(ids[key])
        last = m.end()
    out.append(s[last:])
    s = "".join(out)
    s = TS_RE.sub("<TS>", s)
    s = DATA_RE.sub('"<DATA>"', s)
    return s


def norm(obj):
    return norm_text(json.dumps(obj, ensure_ascii=False, sort_keys=True))


class Client:
    def __init__(self, base):
        self.base = base
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.steps = []

    def post(self, label, action, payload=None, record=True):
        body = {"action": action}
        if payload:
            body.update(payload)
        data = json.dumps(body).encode()
        req = urllib.request.Request(
            self.base + "/api/tract", data=data,
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with self.opener.open(req, timeout=180) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        try:
            parsed = json.loads(raw or b"null")
        except json.JSONDecodeError:
            parsed = raw.decode()[:200]
        if record:
            self.steps.append({"step": label, "status": status, "body": norm(parsed)})
        return status, parsed

    def get(self, path):
        req = urllib.request.Request(self.base + path)
        with self.opener.open(req, timeout=180) as r:
            return json.loads(r.read())


def run(target):
    global ids
    ids = {}
    c = Client(target)
    st, _ = c.post("login", "login", {"login": "alice", "password": "password123"})
    assert st == 200, ("login failed", st)
    snap = c.get("/api/tract")
    c.post("lookup-carol", "lookup", {"query": "@carol"})
    c.post("lookup-missing", "lookup", {"query": "@nobody"})
    c.post("lookup-self", "lookup", {"query": "@alice"})
    c.post("search-early", "search", {"query": "car"})
    c.post("add-contact", "add-contact", {"userId": CAROL})
    st, created = c.post("create-chat", "create-chat", {"kind": "direct", "people": [CAROL]})
    chat = created["id"]
    c.post("create-chat-again", "create-chat", {"kind": "direct", "people": [CAROL]})
    c.post("create-chat-bad", "create-chat", {"kind": "direct", "people": [BOB, CAROL]})
    c.post("create-chat-secret", "create-chat", {"kind": "secret", "people": [CAROL]})
    c.post("send-text", "send", {"chatId": chat, "id": M1, "text": "Привет, Кэрол!"})
    c.post("send-reply", "send", {"chatId": chat, "id": M2, "text": "Ответ", "replyTo": M1})
    c.post("send-file", "send", {"chatId": chat, "id": M3, "type": "file",
                                 "media": "data:text/plain;base64,0J/RgNC40LLQtdGCLCDQvNC40YA=",
                                 "fileName": "note.txt"})
    c.post("send-photo-bad", "send", {"chatId": chat, "type": "photo", "media": "data:text/plain;base64,0J/RgNC4"})
    c.post("send-empty", "send", {"chatId": chat, "text": ""})
    c.post("typing", "typing", {"chatId": chat})
    c.post("chat-unread", "chat-unread", {"chatId": chat})
    c.post("read", "read", {"chatId": chat})
    c.post("edit-text", "edit-message", {"id": M1, "text": "Привет, мир!"})
    c.post("edit-empty", "edit-message", {"id": M1, "text": ""})
    c.post("react-on", "react", {"id": M1, "emoji": "👍"})
    c.post("react-off", "react", {"id": M1, "emoji": "👍"})
    c.post("react-on2", "react", {"id": M1, "emoji": "❤️"})
    c.post("react-bad", "react", {"id": M1, "emoji": "x"})
    c.post("pin-message", "pin-message", {"id": M1})
    c.post("forward-to-saved", "forward-message", {"id": M1, "chatId": SAVED_A})
    c.post("save-message", "save-message", {"id": M1})
    c.post("delete-message", "delete-message", {"id": M2})
    c.post("delete-many-me", "delete-messages", {"chatId": chat, "scope": "me", "ids": [M1]})
    c.post("delete-many-all", "delete-messages", {"chatId": chat, "ids": [M1]})
    c.post("delete-many-secret-scope", "delete-messages", {"chatId": SAVED_A, "ids": []})
    c.post("chat-pin", "chat-pin", {"chatId": chat})
    c.post("chat-mute", "chat-mute", {"chatId": chat})
    c.post("chat-timer-bad", "chat-timer", {"chatId": chat, "seconds": 300})
    st, g = c.post("create-group", "create-chat",
                   {"kind": "group", "name": "Проект", "description": "Тест",
                    "style": "design", "people": [BOB, CAROL]})
    group = g["id"]
    c.post("chat-edit-group", "chat-edit",
           {"chatId": group, "name": "Проект 2", "description": "", "style": "weekend", "people": [BOB]})
    c.post("chat-delete-group", "chat-delete", {"chatId": group})
    c.post("access-denied", "send", {"chatId": "b1111111-1111-4111-8111-111111111111", "text": "нет"})
    c.post("send-channel-article", "send", {"chatId": CHANNEL, "id": M4,
        "richJson": {"type": "doc", "content": [
            {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "Новость"}]},
            {"type": "paragraph", "content": [
                {"type": "text", "text": "Жирный", "marks": [{"type": "bold"}]},
                {"type": "text", "text": " текст"}]}]},
        "authorSignatureMode": "name"})
    c.post("send-channel-signed", "send", {"chatId": CHANNEL, "text": "Подпись", "signatureMode": "handle"})
    c.post("send-channel-as-subscriber-not-allowed", "send", {"chatId": CHANNEL, "text": "ещё"})
    c.post("pin-channel-post", "pin-message", {"id": POST1})
    c.post("search-car", "search", {"query": "car"})
    c.post("search-empty", "search", {"query": ""})
    c.post("search-channel", "search", {"query": "Нов"})
    # carol: second session
    carol = Client(target)
    st, _ = carol.post("carol-login", "login", {"login": "carol", "password": "password123"})
    assert st == 200, ("carol login failed", st)
    carol.post("carol-mark-views", "mark-views", {"ids": [POST1, M4]})
    carol.post("carol-delete-channel-message", "delete-message", {"id": POST1})
    carol.post("carol-leave-channel", "channel-leave", {"chatId": CHANNEL})
    carol.post("carol-search-left", "search", {"query": "Нов"})
    carol.post("carol-join-channel", "channel-join", {"chatId": CHANNEL})
    carol.post("carol-search-joined", "search", {"query": "Нов"})
    carol.post("carol-remove-contact", "remove-contact", {"userId": ALICE})
    c.post("remove-contact", "remove-contact", {"userId": CAROL})
    return c.steps + carol.steps


def dump():
    tables = [
        ("tract_chats", "id,name,kind,avatar,description,owner,timer_seconds,pin_text,pin_id"),
        ("tract_members", "chat_id,user_id,pinned,muted,unread,read_at"),
        ("tract_messages", "id,chat_id,sender_id,text,type,media,file_name,duration,reply_to,expires_at,forwarded_from,author_signature,rich_json,encrypted,edited,media_version,reactions"),
        ("tract_contacts", "owner_id,contact_id"),
        ("tract_contact_removals", "owner_id,contact_id"),
        ("tract_message_hidden", "message_id,user_id"),
        ("tract_message_views", "message_id,user_id"),
        ("tract_media_deliveries", "message_id,user_id"),
        ("tract_channel_optouts", "user_id,chat_id"),
    ]
    lines = []
    for name, cols in tables:
        out = subprocess.run(
            ["psql", DB, "-t", "-A", "-F", "\t", "-c", f"select {cols} from {name}"],
            capture_output=True, text=True, check=True).stdout
        for row in out.splitlines():
            if row.strip():
                lines.append(norm_text(name + "|" + row))
    return sorted(lines)


def reset():
    subprocess.run(["psql", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", BASE_SQL],
                   check=True, capture_output=True)


if __name__ == "__main__":
    if sys.argv[1] == "--compare":
        ts = json.load(open(sys.argv[2]))
        go = json.load(open(sys.argv[3]))
        diffs = [(a, b) for a, b in zip(ts["steps"], go["steps"]) if a != b]
        for a, b in diffs:
            print("STEP", a["step"], "TS", a["status"], "GO", b["status"])
            if a["body"] != b["body"]:
                print("  TS:", a["body"][:400])
                print("  GO:", b["body"][:400])
        only_ts = [x for x in ts["db"] if x not in go["db"]]
        only_go = [x for x in go["db"] if x not in ts["db"]]
        for row in only_ts:
            print("db only TS:", row[:250])
        for row in only_go:
            print("db only GO:", row[:250])
        failed = bool(diffs or only_ts or only_go)
        if not failed:
            print("parity ok:", len(ts["steps"]), "steps,", len(ts["db"]), "db rows")
        sys.exit(1 if failed else 0)
    target = sys.argv[1]
    reset()
    steps = run(target)
    result = {"steps": steps, "db": dump()}
    with open(sys.argv[2], "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print("steps:", len(steps), "db rows:", len(result["db"]))
