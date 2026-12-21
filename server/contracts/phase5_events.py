#!/usr/bin/env python3
"""Phase 5 SSE check: same behaviour on the TS and Go servers.

Run both servers on one local database (see contracts/README.md), then:
    python3 server/contracts/phase5_events.py
Exits 0 only when TS and Go answer 401/headers/sync/cap identically."""
import http.client
import json
import sys
import threading
import time
import urllib.request
from http.cookiejar import CookieJar

import os

TS_URL = os.environ.get("PHASE5_TS", "127.0.0.1:3100")
GO_URL = os.environ.get("PHASE5_GO", "127.0.0.1:8080")
TARGETS = [("TS", *TS_URL.rsplit(":", 1)), ("GO", *GO_URL.rsplit(":", 1))]
TARGETS = [(n, h, int(p)) for n, h, p in TARGETS]


def login(port):
    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    data = json.dumps({"action": "login", "login": "alice", "password": "password123"}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/tract", data=data,
                                 headers={"Content-Type": "application/json"})
    with opener.open(req, timeout=120) as r:
        assert r.status == 200
    cookie = "; ".join(f"{c.name}={c.value}" for c in jar)
    return opener, cookie


def open_stream(port, cookie):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    conn.request("GET", "/api/events", headers={"Cookie": cookie})
    return conn, conn.getresponse()


def read_event(resp, box):
    deadline = time.time() + 15
    while time.time() < deadline:
        line = resp.readline()
        if not line:
            return
        box.append(line.decode(errors="replace").rstrip("\n"))
        if any("event: sync" in x for x in box):
            return


def send(opener, port, chat_id):
    body = json.dumps({"action": "send", "chatId": chat_id, "text": "ssе"}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/tract", data=body,
                                 headers={"Content-Type": "application/json"})
    with opener.open(req, timeout=120) as r:
        return r.status


results = {}
for name, host, port in TARGETS:
    opener, cookie = login(port)
    # unauthenticated stream
    conn, resp = open_stream(port, "")
    status_anon = resp.status
    resp.read()
    conn.close()
    headers = open_stream  # noqa: F841 (keep flake quiet)
    conn, resp = open_stream(port, cookie)
    ct = resp.getheader("Content-Type")
    cache = resp.getheader("Cache-Control")
    box = []
    th = threading.Thread(target=read_event, args=(resp, box), daemon=True)
    th.start()
    time.sleep(0.5)
    # find saved chat via snapshot
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/tract")
    with opener.open(req, timeout=120) as r:
        snap = json.loads(r.read())
    saved = next(c["id"] for c in snap["chats"] if c["kind"] == "saved")
    send_status = send(opener, port, saved)
    th.join(timeout=15)
    got_sync = any("event: sync" in x for x in box)
    conn.close()
    # per-user cap: four more streams after the first one is closed
    streams = []
    statuses = []
    for _ in range(5):
        c, r = open_stream(port, cookie)
        statuses.append(r.status)
        streams.append((c, r))
    for c, r in streams:
        try:
            r.read()
        except Exception:
            pass
        c.close()
    results[name] = {
        "anon": status_anon, "contentType": ct, "cacheControl": cache,
        "sync": got_sync, "send": send_status, "cap": statuses,
    }

for name, res in results.items():
    print(name, json.dumps(res, ensure_ascii=False))
ok = results["TS"] == results["GO"] and results["GO"]["sync"] and results["GO"]["cap"][-1] == 429
print("SSE parity:", "ok" if ok else "DIFF")
sys.exit(0 if ok else 1)
