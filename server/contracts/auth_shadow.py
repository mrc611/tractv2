#!/usr/bin/env python3
"""Live cross-implementation auth check (migration phase 3).

Assumes both servers are up against the same local Postgres:
  TS:  http://127.0.0.1:3001     Go: http://127.0.0.1:18090

Exercises register/login/logout/change-password/recovery/devices/
security-overview across both implementations: sessions issued by one
must be accepted by the other, and passwords set by one must verify
on the other (scrypt format parity). Test users are created and
removed again; run only against a local/staging DB.

Usage: python3 auth_shadow.py [--ts URL] [--go URL] [--db DSN]
"""
import argparse
import hashlib
import json
import secrets
import subprocess
import sys
import urllib.error
import urllib.request
import uuid

PASS = 0
FAIL = 0


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ok  {name}")
    else:
        FAIL += 1
        print(f"FAIL  {name} {extra}")


def psql(db, sql):
    out = subprocess.run(
        ["psql", db, "-v", "ON_ERROR_STOP=1", "-Atc", sql],
        capture_output=True, text=True, timeout=60,
    )
    if out.returncode != 0:
        raise RuntimeError(f"psql failed: {out.stderr.strip()}")
    return out.stdout.strip()


class Client:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.cookie = None

    def call(self, method, path, body=None):
        data = None
        headers = {"Content-Type": "application/json"}
        if self.cookie:
            headers["Cookie"] = f"tract_session={self.cookie}"
        if body is not None:
            data = json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                payload = resp.read().decode()
                self._grab_cookie(resp)
                return resp.status, json.loads(payload) if payload else {}
        except urllib.error.HTTPError as e:
            payload = e.read().decode()
            self._grab_cookie(e)
            try:
                return e.code, json.loads(payload) if payload else {}
            except json.JSONDecodeError:
                return e.code, {"raw": payload}

    def _grab_cookie(self, resp):
        for hdr in resp.headers.get_all("Set-Cookie") or []:
            if hdr.startswith("tract_session="):
                value = hdr.split(";", 1)[0].split("=", 1)[1]
                self.cookie = value or None

    def post(self, action, **kw):
        return self.call("POST", "/api/tract", {"action": action, **kw})

    def snapshot(self):
        return self.call("GET", "/api/tract")


def scrypt_hash(password):
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64
    )
    return f"{salt}:{derived.hex()}"


def cleanup(db):
    # Rate-limit windows are shared with the TS server and survive
    # user deletion (keyed by ip/login name); clear them so repeated
    # local runs do not trip the 15-minute throttles.
    psql(db, "delete from tract_rate_limits")
    psql(db, """
        delete from tract_chats where owner in
          (select id from tract_users where handle like 'shadowx%');
        delete from tract_users where handle like 'shadowx%';
        delete from tract_invites where created_by in
          (select id from tract_users where handle like 'shadowx%');
    """)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ts", default="http://127.0.0.1:3001")
    ap.add_argument("--go", default="http://127.0.0.1:18090")
    ap.add_argument("--db", default="postgresql://tract:tract@127.0.0.1:5432/tract")
    args = ap.parse_args()

    go = Client(args.go)
    ts = Client(args.ts)
    cleanup(args.db)

    # --- invite-only registration on Go -------------------------------
    raw_invite = secrets.token_urlsafe(24)
    digest = hashlib.sha256(raw_invite.encode()).hexdigest()
    seed_user = psql(args.db, "select id from tract_users where role='admin' limit 1")
    psql(args.db, f"""
        insert into tract_invites (token, workspace, created_by, role, expires_at)
        values ('{digest}', 'tract-main', '{seed_user}', 'user', now() + interval '1 day')
    """)

    st, body = go.post("register", login="shadowx1", invite="nope-not-real",
                       password="correct horse battery staple", name="Shadow One")
    check("register bad invite -> 403", st == 403 and
          body.get("error") == "Приглашение недействительно или уже использовано", f"{st} {body}")
    st, body = go.post("register", login="shadowx1",
                       password="correct horse battery staple", name="Shadow One")
    check("register without invite -> 403 closed", st == 403 and
          "Самостоятельная регистрация закрыта" in body.get("error", ""), f"{st} {body}")

    st, body = go.post("register", login="@shadowx1", invite=raw_invite,
                       password="correct horse battery staple", name="Shadow One")
    check("Go register via invite", st == 200 and body.get("ok") is True, f"{st} {body}")
    go_cookie = go.cookie

    # Go-issued cookie must work on TS (session compat).
    ts.cookie = go_cookie
    st, snap = ts.snapshot()
    check("TS accepts Go session cookie", st == 200 and
          snap.get("me", {}).get("handle") == "shadowx1", f"{st}")

    # logout on Go kills the session everywhere.
    st, body = go.post("logout")
    check("Go logout", st == 200 and body.get("ok") is True, f"{st} {body}")
    ts.cookie = go_cookie
    st, _ = ts.snapshot()
    check("TS rejects logged-out cookie", st == 401, f"{st}")

    # wrong password 401 parity wording; correct login on TS.
    go2 = Client(args.go)
    st, body = go2.post("login", login="shadowx1", password="wrong password 1")
    check("Go login wrong password", st == 401 and
          body.get("error") == "Неверный логин или пароль", f"{st} {body}")
    st, body = ts.post("login", login="shadowx1", password="correct horse battery staple")
    check("TS login with Go-set password (scrypt parity)", st == 200, f"{st} {body}")
    ts_cookie = ts.cookie

    # TS-issued cookie must work on Go.
    go2.cookie = ts_cookie
    st, snap = go2.snapshot()
    check("Go accepts TS session cookie", st == 200 and
          snap.get("me", {}).get("handle") == "shadowx1", f"{st}")

    # change-password on Go, then TS must accept the new password.
    st, body = go2.post("change-password", current="correct horse battery staple",
                        next="new password 123")
    check("Go change-password", st == 200 and body.get("ok") is True, f"{st} {body}")
    ts2 = Client(args.ts)
    st, _ = ts2.post("login", login="shadowx1", password="correct horse battery staple")
    check("TS rejects old password after Go change", st == 401, f"{st}")
    st, _ = ts2.post("login", login="shadowx1", password="new password 123")
    check("TS accepts Go-changed password", st == 200, f"{st}")

    # recovery codes: generate on Go, redeem wrong/right, login on TS.
    go3 = Client(args.go)
    st, _ = go3.post("login", login="shadowx1", password="new password 123")
    check("Go login fresh", st == 200, f"{st}")
    st, body = go3.post("recovery-codes-generate")
    codes = body.get("codes") or []
    check("Go recovery-codes-generate", st == 200 and len(codes) == 8, f"{st} {body}")
    st, body = go3.post("recovery-redeem", login="shadowx1", code="000000000000",
                        password="recovered pass 1")
    check("Go recovery-redeem wrong code -> 401", st == 401 and
          body.get("error") == "Код восстановления недействителен", f"{st} {body}")
    st, body = go3.post("recovery-redeem", login="shadowx1", code=codes[0],
                        password="recovered pass 1")
    check("Go recovery-redeem right code", st == 200 and body.get("ok") is True, f"{st} {body}")
    ts3 = Client(args.ts)
    st, _ = ts3.post("login", login="shadowx1", password="recovered pass 1")
    check("TS login after Go recovery", st == 200, f"{st}")

    # handoff: create on Go, redeem on TS.
    st, body = go3.post("login", login="shadowx1", password="recovered pass 1")
    check("Go re-login", st == 200, f"{st}")
    st, body = go3.post("handoff-create")
    code = body.get("code") or ""
    check("Go handoff-create", st == 200 and len(code) == 6, f"{st} {body}")
    ts4 = Client(args.ts)
    st, body = ts4.post("handoff-login", code=code)
    check("TS handoff-login with Go-created code", st == 200 and body.get("ok") is True, f"{st} {body}")

    # devices: register/slot-conflict/revoke on Go, visible via TS sessions-list shape.
    pub1 = "A" * 43 + "="
    pub2 = "B" * 43 + "="
    st, body = go3.post("device-key", publicKey=pub1, deviceId="shadowdev1", name="ShadowDev")
    check("Go device-key register", st == 200 and body.get("deviceId") == "shadowdev1", f"{st} {body}")
    st, body = go3.post("device-key", publicKey=pub2, deviceId="shadowdev1")
    check("Go device-key slot conflict -> 409", st == 409 and
          body.get("error") == "Устройство уже зарегистрировано с другим ключом", f"{st} {body}")
    st, body = go3.post("device-revoke", deviceId="shadowdev1")
    check("Go device-revoke", st == 200 and body.get("ok") is True, f"{st} {body}")

    # profile + preferences on Go reflect in TS snapshot.
    st, body = go3.post("profile", bio="shadow bio", name="Shadow Renamed")
    check("Go profile update", st == 200 and body.get("ok") is True, f"{st} {body}")
    st, snap = ts4.snapshot()
    check("TS snapshot sees Go profile", st == 200 and
          snap.get("me", {}).get("bio") == "shadow bio" and
          snap.get("me", {}).get("name") == "Shadow Renamed", f"{st}")
    st, body = go3.post("security-overview")
    check("non-admin security-overview -> 403", st == 403 and
          body.get("error") == "Нужны права администратора", f"{st} {body}")

    # --- admin overview parity ----------------------------------------
    admin_id = str(uuid.uuid4())
    psql(args.db, f"""
        insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, demo, preferences)
        values ('{admin_id}', 'tract-main', 'Shadow Admin', 'shadowxadm',
                '{scrypt_hash("admin password 1")}', '', '', 'admin', false, '{{}}'::jsonb)
    """)
    adm_go = Client(args.go)
    st, _ = adm_go.post("login", login="shadowxadm", password="admin password 1")
    check("Go admin login", st == 200, f"{st}")
    adm_ts = Client(args.ts)
    st, _ = adm_ts.post("login", login="shadowxadm", password="admin password 1")
    check("TS admin login with python-scrypt hash", st == 200, f"{st}")
    # Both logins happen BEFORE both overview calls: security-overview
    # reads live counters, so an intervening login would (correctly)
    # show up as a diff between the two responses.
    st1, ov_go = adm_go.post("security-overview")
    st2, ov_ts = adm_ts.post("security-overview")
    ov_go.pop("generatedAt", None)
    ov_ts.pop("generatedAt", None)
    check("security-overview parity Go vs TS", st1 == 200 and st2 == 200 and ov_go == ov_ts,
          f"go={st1} ts={st2}")
    if ov_go != ov_ts:
        for key in sorted(set(ov_go) | set(ov_ts)):
            if ov_go.get(key) != ov_ts.get(key):
                print(f"    diff {key}: go={json.dumps(ov_go.get(key), ensure_ascii=False)[:300]}")
                print(f"    diff {key}: ts={json.dumps(ov_ts.get(key), ensure_ascii=False)[:300]}")

    cleanup(args.db)
    psql(args.db, "delete from tract_invites where token = '%s'" % digest)
    print(f"\n{PASS} passed, {FAIL} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
