#!/usr/bin/env python3
"""Phase 6 parity: calls and the secret relay.

Run both servers on one local database (see contracts/README.md), with the
same TURN_* env, then run this per server and diff the two JSON files:
    python3 server/contracts/phase6_calls_secret.py 3100 --reset /tmp/ts.json
    python3 server/contracts/phase6_calls_secret.py 8080 --reset /tmp/go.json
"""
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

DB = os.environ.get("PHASE4_DB", "postgresql://postgres@127.0.0.1:55432/tract_test")
SEED = os.environ.get("PHASE4_SEED", "server/contracts/phase4_seed.sql")
CAROL = "33333333-3333-4333-8333-333333333333"
ALICE = "11111111-1111-4111-8111-111111111111"
SDP = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n"

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2})")
ids = {}


def norm_text(s):
    out, last = [], 0
    for m in UUID_RE.finditer(s):
        out.append(s[last:m.start()])
        key = m.group(0).lower()
        ids.setdefault(key, "<id%d>" % (len(ids) + 1))
        out.append(ids[key])
        last = m.end()
    out.append(s[last:])
    return TS_RE.sub("<TS>", "".join(out))


class Client:
    def __init__(self, port):
        self.base = f"http://127.0.0.1:{port}/api/tract"
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(CookieJar()))

    def post(self, label, action, extra=None, steps=None):
        body = {"action": action}
        if extra:
            body.update(extra)
        req = urllib.request.Request(self.base, data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=120) as r:
                status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        parsed = json.loads(raw or b"null")
        if steps is not None:
            steps.append({"step": label, "status": status, "body": norm_text(json.dumps(parsed, ensure_ascii=False, sort_keys=True))})
        return status, parsed


def run(port):
    global ids
    ids = {}
    steps = []
    alice = Client(port)
    alice.post("login", "login", {"login": "alice", "password": "password123"}, steps)
    carol = Client(port)
    carol.post("carol-login", "login", {"login": "carol", "password": "password123"}, steps)
    st, chat = alice.post("create-chat", "create-chat", {"kind": "direct", "people": [CAROL]}, steps)
    chat_id = chat["id"]

    alice.post("ice-config", "ice-config", None, steps)
    alice.post("call-start-bad-sdp", "call-start", {"chatId": chat_id, "callee": CAROL, "sdp": "nope"}, steps)
    alice.post("call-start-no-peer", "call-start", {"chatId": chat_id, "callee": ALICE, "sdp": SDP}, steps)
    st, call = alice.post("call-start", "call-start", {"chatId": chat_id, "callee": CAROL, "video": True, "sdp": SDP}, steps)
    call_id = call["id"]
    alice.post("call-status-1", "call-status", {"id": call_id}, steps)
    alice.post("call-answer-wrong-user", "call-answer", {"id": call_id, "sdp": SDP}, steps)
    carol.post("call-answer", "call-answer", {"id": call_id, "sdp": SDP}, steps)
    carol.post("call-answer-again", "call-answer", {"id": call_id, "sdp": SDP}, steps)
    alice.post("call-ice-bad", "call-ice", {"id": call_id, "candidate": {"candidate": "x" * 4000}}, steps)
    alice.post("call-ice", "call-ice", {"id": call_id, "candidate": {"candidate": "candidate:1 1 udp 1 127.0.0.1 5000 typ host"}}, steps)
    alice.post("call-status-2", "call-status", {"id": call_id}, steps)
    alice.post("call-end", "call-end", {"id": call_id, "duration": 42}, steps)
    alice.post("call-end-again", "call-end", {"id": call_id}, steps)
    alice.post("call-status-3", "call-status", {"id": call_id}, steps)
    alice.post("call-delete-empty", "call-delete", {}, steps)
    alice.post("call-delete-all", "call-delete", {"all": True}, steps)
    alice.post("call-status-missing", "call-status", {"id": "99999999-9999-4999-8999-999999999999"}, steps)

    st, c2 = alice.post("call-start-2", "call-start", {"chatId": chat_id, "callee": CAROL, "sdp": SDP}, steps)
    carol.post("call-decline", "call-end", {"id": c2["id"], "decline": True}, steps)
    alice.post("call-status-declined", "call-status", {"id": c2["id"]}, steps)
    st, c3 = alice.post("call-start-3", "call-start", {"chatId": chat_id, "callee": CAROL, "sdp": SDP}, steps)
    alice.post("call-cancel", "call-end", {"id": c3["id"]}, steps)

    alice.post("secret-bad-kind", "secret-send", {"toUser": CAROL, "kind": "nope", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "text": "x"}, steps)
    alice.post("secret-bad-envelope", "secret-send", {"toUser": CAROL, "kind": "message", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "text": "plain"}, steps)
    alice.post("secret-delete-no-id", "secret-send", {"toUser": CAROL, "kind": "delete", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}, steps)
    alice.post("secret-unknown-user", "secret-send", {"toUser": "77777777-7777-4777-8777-777777777777", "kind": "invite", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}, steps)
    alice.post("secret-invite", "secret-send", {"toUser": CAROL, "kind": "invite", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "text": ALICE}, steps)
    alice.post("secret-message", "secret-send", {"toUser": CAROL, "kind": "message", "chatId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                                                 "messageId": "m1", "text": "611.2.YWJj.YWJj.YWJj"}, steps)
    carol.post("secret-fetch-bad-device", "secret-fetch", {"deviceId": "!!! bad !!!"}, steps)
    carol.post("secret-fetch", "secret-fetch", None, steps)
    carol.post("secret-fetch-empty", "secret-fetch", None, steps)
    carol.post("secret-ack", "secret-ack", None, steps)

    calls = subprocess.run(
        ["psql", DB, "-t", "-A", "-F", "|", "-c",
         "select id, caller, callee, video, status, offer, answer, candidates, duration, created_at from tract_calls"],
        capture_output=True, text=True, check=True).stdout
    rows = sorted(norm_text("calls|" + r) for r in calls.splitlines() if r.strip())
    secrets_rows = subprocess.run(
        ["psql", DB, "-t", "-A", "-c",
         "select count(*) from tract_messages where chat_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'"],
        capture_output=True, text=True, check=True).stdout.strip()
    return steps, rows, secrets_rows


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[2] == "--reset":
        subprocess.run(["psql", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", SEED], check=True, capture_output=True)
    steps, rows, secrets_rows = run(int(sys.argv[1]))
    json.dump({"steps": steps, "db": rows, "secret_messages": secrets_rows},
              open(sys.argv[3], "w"), ensure_ascii=False, indent=1)
    print("steps:", len(steps), "call rows:", len(rows), "secret msgs:", secrets_rows)
