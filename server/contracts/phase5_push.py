#!/usr/bin/env python3
"""Phase 5 push-subscribe/unsubscribe parity: same answers on TS and Go."""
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

AUTH = "A" * 22
P256DH = "B" * 87
ENDPOINT = "https://fcm.googleapis.com/wp/" + "c" * 20


def post(opener, port, payload):
    data = json.dumps(payload).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/tract", data=data,
                                 headers={"Content-Type": "application/json"})
    try:
        with opener.open(req, timeout=120) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def run(port):
    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    post(opener, port, {"action": "login", "login": "alice", "password": "password123"})
    steps = []

    def step(label, action, extra=None):
        body = {"action": action}
        if extra:
            body.update(extra)
        status, parsed = post(opener, port, body)
        steps.append({"step": label, "status": status, "body": parsed})

    step("no-sub", "push-subscribe", {})
    step("http", "push-subscribe", {"subscription": {"endpoint": "http://fcm.googleapis.com/x", "keys": {"auth": AUTH, "p256dh": P256DH}}})
    step("port", "push-subscribe", {"subscription": {"endpoint": "https://fcm.googleapis.com:8443/x", "keys": {"auth": AUTH, "p256dh": P256DH}}})
    step("host", "push-subscribe", {"subscription": {"endpoint": "https://evil.example.com/x", "keys": {"auth": AUTH, "p256dh": P256DH}}})
    step("keys", "push-subscribe", {"subscription": {"endpoint": ENDPOINT, "keys": {"auth": "short", "p256dh": P256DH}}})
    step("ok", "push-subscribe", {"subscription": {"endpoint": ENDPOINT, "keys": {"auth": AUTH, "p256dh": P256DH}}})
    for i in range(9):
        step(f"fill{i}", "push-subscribe", {"subscription": {"endpoint": f"https://fcm.googleapis.com/wp/{i:020d}", "keys": {"auth": AUTH, "p256dh": P256DH}}})
    step("cap", "push-subscribe", {"subscription": {"endpoint": "https://fcm.googleapis.com/wp/cap", "keys": {"auth": AUTH, "p256dh": P256DH}}})
    step("unsub-empty", "push-unsubscribe", {"endpoint": ""})
    step("unsub", "push-unsubscribe", {"endpoint": ENDPOINT})
    rows = subprocess.run(["psql", DB, "-t", "-A", "-F", "|", "-c",
                           "select count(*), count(distinct user_id) from tract_push_subscriptions"],
                          capture_output=True, text=True, check=True).stdout.strip()
    return steps, rows


if __name__ == "__main__":
    reset = len(sys.argv) > 2 and sys.argv[2] == "--reset"
    if reset:
        subprocess.run(["psql", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", SEED], check=True, capture_output=True)
    port = int(sys.argv[1])
    steps, rows = run(port)
    print(json.dumps({"steps": steps, "rows": rows}, ensure_ascii=False, indent=1))
