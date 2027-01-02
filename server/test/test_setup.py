#!/usr/bin/env python3
"""測試 setup.py：python3 server/test/test_setup.py

用假的 gcloud（fake_gcloud.py）和本機的假後端、假 OpenAI，在真的偽終端裏跑整個程式。
不會連到 Google 或 OpenAI。電腦上有真的 gcloud 時，另外用它核對每一個用過的旗標。
"""

import fcntl
import hashlib
import json
import os
import re
import select
import shutil
import struct
import subprocess
import sys
import tempfile
import termios
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
ME = Path(__file__).resolve()
sys.path.insert(0, str(ME.parent.parent))
import setup  # noqa: E402

PROJECT = "my-study-1"
GOOD = "sk-proj-" + "Ab3dEf6h" * 8
NEXT = "sk-proj-" + "Zz9yXx8w" * 8
ANT = "sk-ant-api03-" + "Qq7wEe5r" * 8
PERSONAL = "sk-ant-usr-" + "F4_ke-9x" * 8
ACCOUNT = "student@example.net"
ALL = [m for _, group in setup.MODELS for m in group]


# ================================================================ 假後端和假 OpenAI


class Web(BaseHTTPRequestHandler):
    world = None

    def log_message(self, *_):
        pass

    def reply(self, code, body, html=False, **headers):
        raw = body.encode() if html else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(raw)))
        for k, v in headers.items():
            self.send_header(k.replace("_", "-"), v)
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        self.do_GET()

    do_PATCH = do_POST

    def do_GET(self):
        w, origin = self.world, self.headers.get("Origin")
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or "{}")
        if self.path.startswith("/google/"):
            return self.google(w, self.path[8:], body)
        if self.path == "/window/__/auth/handler":
            return self.reply(200 if w.fb["sites"] else 404, "<html></html>", html=True)
        if self.path == "/openai/v1/models":
            key = (self.headers.get("Authorization") or "").removeprefix("Bearer ")
            w.bearer = self.headers.get("Authorization")
            code, error = w.openai.pop(0) if w.openai else (200, None)
            if error:
                return self.reply(code, {"error": {"message": f"Incorrect API key provided: {key}", **error}})
            return self.reply(200, {"data": [{"id": m} for m in w.models]})
        if self.path.startswith("/anthropic/"):
            assert self.path == "/anthropic/v1/models/" + setup.CLAUDE and self.headers.get("anthropic-version")
            w.xkey = self.headers.get("x-api-key")
            code, message = w.claude.pop(0) if w.claude else (200, "")
            return self.reply(code, {"type": "error", "error": {"type": "x", "message": message + str(w.xkey)}} if message else {"id": setup.CLAUDE})
        state = w.state()
        svc = state["service"]
        if not svc or state["walled"]:
            return self.reply(403, "<html>Forbidden</html>", html=True)
        if origin != setup.SITE and not w.leaky:
            return self.reply(403, {"error": {"code": "forbidden", "message": "origin"}})
        allow = {"Access_Control_Allow_Origin": origin}
        if self.path == "/run/v1/status":
            return self.reply(200, {
                "ok": True, "ready": w.owner or "OWNER_EMAIL" in svc["env"], "version": "9.9",
                **({"google": {"apiKey": "x"}} if "OWNER_EMAIL" in svc["env"] else {})}, **allow)
        if self.path == "/run/v1/setup/options":
            env = svc["env"]
            good = (hashlib.sha256(body["code"].encode()).hexdigest() == env.get("SETUP_HASH")
                    and int(env["SETUP_UNTIL"]) > time.time())
            return self.reply(200 if good else 403, {})
        self.reply(401, {"error": {"code": "login_required", "message": "sign in"}}, **allow)

    def google(self, w, path, body):
        """假的 Firebase、Identity Toolkit 和 Firebase Hosting。路徑和欄位照官方的 discovery 文件。"""
        fb, home, what = w.fb, f"projects/{PROJECT}", self.command + " " + path
        assert self.headers["Authorization"] == "Bearer ya29.fake-token" and self.headers["X-Goog-User-Project"] == PROJECT
        fb["calls"].append(what)
        if "identitytoolkit.googleapis.com" not in w.state()["apis"]:
            return self.reply(403, {"error": {"code": 403, "status": "PERMISSION_DENIED", "details": [{"reason": "SERVICE_DISABLED"}]}})
        if fb["busy"]:
            fb["busy"] -= 1
            return self.reply(503, {"error": {"code": 503, "status": "UNAVAILABLE"}})
        if what == f"GET firebase/v1beta1/{home}":
            return self.reply(200, {"projectId": PROJECT}) if fb["added"] else self.reply(403, {"error": {"code": 403, "message": "The caller does not have permission"}})
        if what == f"POST firebase/v1beta1/{home}:addFirebase":
            if not fb["tos"]:
                return self.reply(403, {"error": {"code": 403, "details": [{"detail": "x" * 400 + "Firebase Tos Not Accepted"}]}})
            fb["added"] = True
            return self.reply(200, {"name": "operations/1"})
        if what.startswith(("GET firebase/v1beta1/operations/", "GET firebase/v1alpha/operations/")):
            return self.reply(200, {"done": True, "response": fb["apps"][-1] if path.endswith("/2") else {}})
        assert fb["added"], what
        if what == f"GET firebase/v1beta1/{home}/webApps?pageSize=100":
            return self.reply(200, {"apps": fb["apps"]} if fb["apps"] else {})
        if what == f"POST firebase/v1beta1/{home}/webApps":
            fb["apps"].append({"appId": "1:2:web:3", "displayName": body["displayName"]})
            return self.reply(200, {"name": "operations/2"})
        if what == f"GET firebase/v1beta1/{home}/webApps/1:2:web:3/config":
            return self.reply(200, {"apiKey": "AIza-fake-web-key-0000000000", "authDomain": PROJECT + ".firebaseapp.com", "projectId": PROJECT})
        if what == f"GET hosting/v1beta1/{home}/sites":
            return self.reply(200, {"sites": fb["sites"]} if fb["sites"] else {})
        if what == f"POST hosting/v1beta1/{home}/sites?siteId={PROJECT}":
            fb["sites"].append({"name": home + "/sites/" + PROJECT})
            return self.reply(200, fb["sites"][0])
        if what == f"GET identity/v2/{home}/defaultSupportedIdpConfigs/google.com":
            fb["asked"] += 1
            if fb["hand"] and fb["asked"] >= fb["hand"]:
                fb["on"] = True  # 使用者在網頁按好了
            return self.reply(200, {"enabled": True, "clientSecret": "GOCSPX-hidden"}) if fb["on"] else self.reply(404, {"error": {"code": 404, "message": "CONFIGURATION_NOT_FOUND"}})
        if what == "POST firebase/v1alpha/firebase:provisionFirebaseApp":
            auth = body["firebaseAuthInput"]
            assert body["parent"] == home and body["appNamespace"] == "1:2:web:3" and auth["googleSigninProviderConfig"]["customerSupportEmail"] == ACCOUNT
            if not fb["auto"]:
                return self.reply(400, {"error": {"code": 400, "message": "brand of owner@example.com cannot be created"}})
            fb["on"] = auth["googleSigninProviderMode"] == "PROVIDER_ENABLED"
            return self.reply(200, {"name": "operations/3"})
        if what == f"GET identity/v2/{home}/config":
            return self.reply(200, {"authorizedDomains": fb["domains"]})
        if what == f"PATCH identity/v2/{home}/config?updateMask=authorizedDomains":
            fb["domains"] = body["authorizedDomains"]
            return self.reply(200, {})
        raise AssertionError(what)


def as_setup(argv):
    """在子程序內執行真的 setup.py，只換走網絡目的地和等候時間。"""
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)  # getpass 會直接找控制終端
    base, real = os.environ["FAKE_WEB"], setup.Request

    def request(url, **kw):
        url = re.sub(r"^https://kokugo-ai-[a-z0-9.-]+\.run\.app", base + "/run", url)
        url = url.replace("https://api.openai.com", base + "/openai").replace("https://api.anthropic.com", base + "/anthropic")
        for name in ("firebase", "identitytoolkit", "firebasehosting"):
            url = url.replace(f"https://{name}.googleapis.com", f"{base}/google/" + {"identitytoolkit": "identity", "firebasehosting": "hosting"}.get(name, name))
        url = re.sub(r"^https://[a-z0-9-]+\.firebaseapp\.com", base + "/window", url)
        assert url.startswith(base), "測試不可以連到外面"
        return real(url, **kw)

    setup.Request = request
    setup.HERE = Path(os.environ["FAKE_HOME"]) / "server"  # 固定的小目錄，不受真的後端程式改動影響
    setup.time.sleep = lambda s: None
    if os.environ.get("FAKE_CRASH"):
        setup.fingerprint = lambda: {}["secret " + GOOD]
    sys.exit(setup.main(argv))


# ================================================================ 測試


class World:
    def __init__(self):
        self.home = Path(tempfile.mkdtemp(prefix="kokugo-setup-"))
        (self.home / "bin").mkdir()
        stub = self.home / "bin" / "gcloud"
        stub.write_text(f'#!/bin/sh\nexec "{sys.executable}" -SEB "{ME.parent}/fake_gcloud.py" "$@"\n')
        stub.chmod(0o755)
        for name in ("main.mjs", "lib/a.mjs", "test/t.mjs", "DESIGN.md"):
            (self.home / "server" / name).parent.mkdir(parents=True, exist_ok=True)
            (self.home / "server" / name).write_text("1")
        self.owner, self.leaky, self.openai, self.claude, self.models = False, False, [], [], ALL
        self.fb = {"added": False, "tos": True, "apps": [], "sites": [], "on": False, "auto": True, "hand": 0, "asked": 0, "busy": 0,
                   "domains": ["localhost", PROJECT + ".firebaseapp.com"], "calls": []}
        self.auto = {"只准這個 Google 帳戶登入網站": ""}  # 每次都會問的，測試不用逐個寫
        self.save({
            "account": ACCOUNT, "projects": {PROJECT: setup.NUMBER, "other": "999"}, "current": PROJECT, "billing": True, "apis": [],
            "sa": [], "db": None, "buckets": {}, "taken": [], "secrets": {}, "iam": [], "lag": 2, "service": None,
            "builds": 0, "broken": False, "walled": False, "fail": [], "hang": "",
        })
        handler = type("Handler", (Web,), {"world": self})
        self.web = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.web.serve_forever, daemon=True).start()

    def close(self):
        self.web.shutdown()
        self.web.server_close()
        shutil.rmtree(self.home)

    def by_passkey(self):
        """Firebase 開不到，使用者選擇暫時不設定 Google 登入。"""
        self.fb["auto"] = False
        self.auto["想暫時不設定 Google 登入"] = "n"

    def state(self):
        for _ in range(50):
            try:
                return json.loads((self.home / "state.json").read_text())
            except ValueError:
                time.sleep(0.01)
        raise RuntimeError("state")

    def save(self, state):
        (self.home / "state.json").write_text(json.dumps(state))

    def change(self, **kw):
        self.save(self.state() | kw)

    def calls(self, start=""):
        path = self.home / "calls.jsonl"
        rows = [json.loads(r) for r in path.read_text().splitlines()] if path.exists() else []
        return [r for r in rows if " ".join(r["argv"]).startswith(start)]

    def play(self, args=(), answers=(), kill_when=None, env=None):
        """answers：（等待的文字, 回答）。回傳（結束碼, 畫面）。"""
        fd, tty = os.openpty()
        fcntl.ioctl(tty, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 100, 0, 0))
        clear = ("DEVSHELL_PROJECT_ID", "https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY")
        job = subprocess.Popen(
            [sys.executable, "-B", str(ME), "--as-setup", *args], stdin=tty, stdout=tty, stderr=tty, start_new_session=True,
            env={k: v for k, v in os.environ.items() if k not in clear} | {
                "PATH": f"{self.home}/bin:/usr/bin:/bin", "HOME": str(self.home), "FAKE_HOME": str(self.home),
                "FAKE_WEB": f"http://127.0.0.1:{self.web.server_port}"} | (env or {}))
        os.close(tty)
        raw, at, todo, end = b"", 0, list(answers), time.time() + 40
        try:
            while True:
                if time.time() > end:
                    raise AssertionError("逾時：\n" + raw.decode("utf-8", "replace"))
                if kill_when and kill_when.exists():
                    break  # 關掉終端，系統會像斷線一樣送出 SIGHUP
                if select.select([fd], [], [], 0.05)[0]:
                    try:
                        raw += os.read(fd, 65536)
                    except OSError:
                        break
                out = raw.decode("utf-8", "replace")
                say = todo[0][1] if todo and todo[0][0] in out[at:] else next((v for k, v in self.auto.items() if k in out[at:] and out.endswith("> ")), None)
                if say is not None:
                    if todo and todo[0][0] in out[at:]:
                        todo.pop(0)
                    at = len(out)
                    time.sleep(0.05)
                    os.write(fd, (say + "\n").encode())
        finally:
            os.close(fd)
            try:
                code = job.wait(5)
            except subprocess.TimeoutExpired:
                job.kill()
                code = job.wait()
        out = raw.decode("utf-8", "replace")
        if kill_when:
            assert code == -1, f"應該被斷線訊號結束，而不是 {code}\n{out}"
            return None, out
        assert not todo, f"未問到：{todo}\n{out}"
        return code, out


GO, PASTE = ("輸入 y 繼續", "y"), "OpenAI 金鑰（不會顯示）"
MUTATE = re.compile(r"\b(create|update|deploy|enable|add|add-iam-policy-binding|disable|delete|destroy)\b")
SEEN = {}  # 所有測試用過的指令，最後交給真的 gcloud 核對


class SetupTest(unittest.TestCase):
    def setUp(self):
        self.w = World()

    def tearDown(self):
        # 每個測試都查：金鑰和設定碼從不落在命令列、檔案；程式從不刪除資料。
        for call in self.w.calls():
            line = " ".join(call["argv"])
            SEEN[re.sub(r"=\S+|\d+", "", line)] = call["argv"]
            self.assertNotRegex(line, r" (delete|destroy|remove-iam-policy-binding)\b")
        for path in self.w.home.rglob("*"):
            if path.is_file():
                text = path.read_bytes()
                for secret in (GOOD, NEXT, ANT, PERSONAL, GOOD[8:20], ANT[13:25], PERSONAL[11:23], "#setup-"):
                    self.assertNotIn(secret.encode(), text, path)
        self.w.close()

    def play(self, args=(), answers=(), ok=True, **kw):
        code, out = self.w.play(args, answers, **kw)
        self.assertNotIn("Traceback", out)
        self.assertNotIn(GOOD, out)
        self.assertNotIn(GOOD[8:20], out)
        self.assertNotIn(NEXT, out)
        self.assertNotIn(ANT[13:25], out)
        self.assertNotIn(PERSONAL[11:23], out)
        self.assertNotIn("owner@example.com", out)
        self.assertNotIn("ya29.", out)
        self.assertNotIn("GOCSPX", out)
        if code is not None:
            self.assertEqual(code, 0 if ok else 1, out)
        return out

    def install(self, owner=True):
        out = self.play(answers=[GO, (PASTE, GOOD)])
        self.w.owner = owner
        return out

    def link(self, out):
        code = re.search(re.escape(setup.PAGE) + r"#setup-([\w-]{43})\r?\n", out)
        self.assertTrue(code, out)
        env = self.w.state()["service"]["env"]
        self.assertEqual(hashlib.sha256(code[1].encode()).hexdigest(), env["SETUP_HASH"])
        self.assertAlmostEqual(int(env["SETUP_UNTIL"]), time.time() + 3600, delta=60)
        self.assertNotIn(code[1], json.dumps(self.w.calls()) + json.dumps(self.w.state()))
        return code[1]

    def test_first_install(self):
        out = self.install(owner=False)
        self.assertNotIn("#setup-", out)
        for text in ("只准這個 Google 帳戶登入網站：" + ACCOUNT, "Google 登入已開啟", f"按「用 Google 帳戶登入」，選 {ACCOUNT}", setup.PAGE + "#login","支援地區名單目前沒有香港", setup.COUNTRIES, "0 至 3 美元", "後端回應正常，版本 9.9",
                     "其他網站的要求會被拒絕", "未登入的要求會被拒絕", "教學和批改：可用"):
            self.assertIn(text, out)
        self.assertNotIn("告訴維護者", out)
        s = self.w.state()
        self.assertEqual(s["db"], {"type": "FIRESTORE_NATIVE", "locationId": "asia-northeast1"})
        self.assertEqual(list(s["buckets"]), ["kokugo-ai-" + setup.NUMBER])
        self.assertIn("--public-access-prevention", s["buckets"]["kokugo-ai-" + setup.NUMBER])
        self.assertEqual(s["secrets"], {setup.KEY: ["ENABLED"], setup.SALT: ["ENABLED"]})
        self.assertCountEqual(s["iam"], [
            [PROJECT, "kokugo-ai", "roles/datastore.user",
             f"expression=resource.name=='projects/{PROJECT}/databases/kokugo',title=kokugo-ai-database-only"],
            [PROJECT, "kokugo-ai-build", "roles/run.builder", "None"],
            [setup.KEY, "kokugo-ai", "roles/secretmanager.secretAccessor", "None"],
            [setup.SALT, "kokugo-ai", "roles/secretmanager.secretAccessor", "None"],
            ["gs://kokugo-ai-" + setup.NUMBER, "kokugo-ai", "roles/storage.objectAdmin", ""],
        ])
        adds = self.w.calls("secrets versions add")
        self.assertEqual([a["data"] == hashlib.sha256(GOOD.encode()).hexdigest() for a in adds], [True, False])
        env = s["service"]["env"]
        self.assertEqual({k: env[k] for k in ("STORE", "FIRESTORE_DB", "BUCKET", "ORIGIN", "RP_ID")}, {
            "STORE": "firestore", "FIRESTORE_DB": "kokugo", "BUCKET": "kokugo-ai-" + setup.NUMBER,
            "ORIGIN": "https://heymian-dotcom.github.io", "RP_ID": "heymian-dotcom.github.io"})
        self.assertEqual({k: env[k] for k in setup.LOGIN}, {
            "OWNER_EMAIL": ACCOUNT, "FIREBASE_PROJECT": PROJECT, "FIREBASE_KEY": "AIza-fake-web-key-0000000000", "FIREBASE_DOMAIN": PROJECT + ".firebaseapp.com"})
        self.assertNotIn("SETUP_HASH", env)
        self.assertEqual(self.w.fb["domains"], ["localhost", PROJECT + ".firebaseapp.com", "heymian-dotcom.github.io"])
        self.assertEqual((len(self.w.fb["apps"]), len(self.w.fb["sites"])), (1, 1))
        self.assertEqual(s["service"]["pins"], {"OPENAI_API_KEY": setup.KEY + ":1", "SERVER_SECRET": setup.SALT + ":1"})
        deploy = self.w.calls("run deploy")[0]["argv"]
        for flag in ("--allow-unauthenticated", "--min=0", "--max=2", "--cpu=1", "--memory=1Gi", "--concurrency=40",
                     "--timeout=3600", "--no-cpu-throttling", "--region=asia-northeast1"):
            self.assertIn(flag, deploy)

    def test_decline_changes_nothing(self):
        out = self.play(answers=[("輸入 y 繼續", "")], ok=False)
        self.assertIn("沒有再做任何改動", out)
        self.assertFalse([c for c in self.w.calls() if MUTATE.search(" ".join(c["argv"]))])

    def test_update_keeps_login_and_data(self):
        self.install()
        before, count = self.w.state(), len(self.w.calls())
        (self.w.home / "server/DESIGN.md").write_text("2")  # 文件和測試的改動不用重新建置
        (self.w.home / "server/test/t.mjs").write_text("2")
        # 全形數字也要認得
        out = self.play(answers=[("輸入數字", "１")])
        self.assertIn("程式沒有改動", out)
        self.assertIn("金鑰和學習記錄沒有改動", out)
        self.assertNotIn("Google 帳戶登入網站", out)  # 設定過就不再問
        self.assertNotIn("#setup-", out)
        self.assertEqual(self.w.state(), before)
        lines = [" ".join(c["argv"]) for c in self.w.calls()[count:]]
        self.assertFalse([x for x in lines if re.search(r"\b(create|deploy|add|SETUP_HASH)\b(?!-iam)", x)], lines)

        (self.w.home / "server/lib/a.mjs").write_text("2")
        s = self.w.state()
        s["service"]["env"]["LIMIT_USD"] = "50"
        self.w.save(s)
        self.play(["--update"])
        after = self.w.state()
        self.assertEqual(after["builds"], 2)
        self.assertEqual(after["service"]["env"], s["service"]["env"])
        self.assertEqual(after["secrets"], before["secrets"])

    def test_move_from_passkey_to_google(self):
        """現有的安裝：更新一次就多了 Google 登入，兩條金鑰、資料和程式以外的東西都不變。"""
        self.w.by_passkey()
        self.link(self.install())
        self.play(["--claude"], [("（不會顯示）", PERSONAL)])
        before = self.w.state()
        self.assertIn("SETUP_HASH", before["service"]["env"])
        self.w.fb["auto"] = True
        (self.w.home / "server/lib/a.mjs").write_text("2")
        out = self.play(["--update"])
        self.assertIn(f"按「用 Google 帳戶登入」，選 {ACCOUNT}", out)
        self.assertNotIn(PASTE, out)
        after = self.w.state()
        self.assertEqual((after["secrets"], after["service"]["pins"], after["buckets"], after["db"]), (before["secrets"], before["service"]["pins"], before["buckets"], before["db"]))
        self.assertEqual(after["service"]["env"]["OWNER_EMAIL"], ACCOUNT)
        self.assertNotIn("SETUP_HASH", after["service"]["env"])
        self.assertNotIn("SETUP_UNTIL", after["service"]["env"])
        self.assertIn("登入：Google 帳戶", self.play(["--status"]))
        self.assertIn("沒有設定連結", self.play(["--reset"], ok=False))
        self.assertEqual(self.w.state(), after)

    def test_change_google_account(self):
        self.install()
        before = self.w.state()
        out = self.play(answers=[("輸入數字", "3"), ("只准這個 Google 帳戶", "not an email"), ("不像電郵", "Me.Too@Example.org")])
        self.assertIn("選 me.too@example.org", out)
        after = self.w.state()
        self.assertEqual(after["service"]["env"], before["service"]["env"] | {"OWNER_EMAIL": "me.too@example.org"})
        self.assertEqual((after["builds"], len(self.w.fb["apps"]), len(self.w.fb["domains"])), (1, 1, 3))

    def test_google_steps_by_hand(self):
        """自動開不到的兩步：接受條款、開 Google 登入。說明怎樣按，做好就接着做。"""
        self.w.fb |= {"tos": False, "auto": False, "hand": 3, "busy": 2}
        job = threading.Timer(2, lambda: self.w.fb.update(added=True))
        job.start()
        press = ("想暫時不設定 Google 登入", "")
        self.w.auto["想暫時不設定 Google 登入"] = ""
        out = self.play(answers=[GO, press, (PASTE, GOOD)])
        for text in ("接受 Firebase 的條款", "forceCheckTos", f"project/{PROJECT}/authentication/providers", "（電郵）", "Google 登入已開啟"):
            self.assertIn(text, out)
        self.assertEqual(self.w.state()["service"]["env"]["OWNER_EMAIL"], ACCOUNT)

    def test_google_skipped(self):
        self.install()
        before = self.w.state()
        self.w.fb["on"] = False
        self.w.by_passkey()
        self.assertIn("現有的登入方法沒有改動", self.play(["--google"], ok=False))
        self.assertEqual(self.w.state(), before)

    def test_unknown_google_account(self):
        self.w.change(account="(unset)")
        self.w.auto.clear()
        out = self.play(answers=[GO, ("輸入 Google 帳戶的電郵", ""), ("不像電郵", ACCOUNT), (PASTE, GOOD)])
        self.assertIn("Google 登入已開啟", out)

    def test_expired_link_is_reissued_without_rebuilding(self):
        self.w.by_passkey()
        first = self.link(self.install(owner=False))
        self.assertNotEqual(first, self.link(self.play(answers=[("輸入數字", "1")])))
        self.assertEqual(self.w.state()["builds"], 1)

    def test_no_billing(self):
        self.w.change(billing=False)
        out = self.play(ok=False)
        self.assertIn("未連結帳單帳戶", out)
        self.assertIn("billing/linkedaccount?project=" + PROJECT, out)
        self.assertFalse([c for c in self.w.calls() if MUTATE.search(" ".join(c["argv"]))])

    def test_permission_denied(self):
        self.w.change(fail=[{"cmd": "services enable", "times": 9, "err":
                             "PERMISSION_DENIED: Permission denied to enable service, account owner@example.com"}])
        out = self.play(answers=[GO], ok=False)
        self.assertIn("權限不足", out)
        self.assertIn("擁有者", out)
        self.assertIn("（電郵）", out)
        self.assertEqual(len(self.w.calls("services enable")), 1)

    def test_not_signed_in(self):
        self.w.change(fail=[{"cmd": "projects describe", "times": 9, "err":
                             "You do not currently have an active account selected."}])
        self.assertIn("授權 Cloud Shell", self.play(ok=False))

    def test_bad_keys(self):
        self.w.openai = [
            (401, {"code": "invalid_api_key"}),
            (403, {"code": "unsupported_country_region_territory", "message": "Country, region, or territory not supported"}),
            (429, {"code": "credit_balance_exhausted", "type": "insufficient_quota"}),
        ]
        out = self.play(answers=[
            GO, (PASTE, "hello"), ("不像 OpenAI 金鑰", GOOD), ("不接受這條金鑰", GOOD),
            ("仍然儲存", "n"), (PASTE, GOOD), ("仍然儲存", "y")])
        self.assertIn("地區不受支援", out)
        self.assertIn("餘額或用量上限已用完", out)
        self.assertEqual(self.w.state()["secrets"][setup.KEY], ["ENABLED"])

    def test_key_pasted_too_early_is_never_shown(self):
        # 等候期間貼上：不顯示、不當作答案，也不會流到下一個問題。play() 會核對畫面沒有金鑰。
        out = self.play(answers=[GO, ("啟用需要的 Google Cloud 服務", GOOD), (PASTE, GOOD)], env={"FAKE_ENABLE": "1.5"})
        self.assertIn("金鑰已存入 Secret Manager", out)
        self.assertNotIn("這不像 OpenAI 金鑰", out)

    def test_key_in_a_visible_question_is_wiped(self):
        code, out = self.w.play((), [(GO[0], NEXT), ("請回答剛才的問題", "y"), (PASTE, GOOD)])
        self.assertEqual(code, 0, out)
        self.assertNotIn(NEXT, out.split("\x1b[2J")[-1])
        self.assertIn("當這條金鑰已經外洩", out)

    def test_key_pasted_twice(self):
        out = self.play(answers=[GO, (PASTE, GOOD * 2)])
        self.assertIn("金鑰有效", out)
        self.assertEqual(self.w.bearer, "Bearer " + GOOD)

    def test_terminal_is_restored(self):
        fd, tty = os.openpty()
        for stop in (setup.Stop("x"), KeyboardInterrupt(), ValueError("x"), None):
            with os.fdopen(os.dup(tty)) as stdin, mock.patch.object(setup, "go", side_effect=stop), mock.patch.object(sys, "stdin", stdin):
                setup.main([])
            self.assertTrue(termios.tcgetattr(tty)[3] & termios.ECHO, stop)
        os.close(fd)
        os.close(tty)

    def test_missing_models_are_listed(self):
        self.w.models = [m for m in ALL if not m.startswith(("gpt-image", "gpt-6.3"))]
        out = self.install()
        self.assertIn("教學和批改：名單上沒有 gpt-6.3-astra", out)
        self.assertIn("圖像：名單上沒有 gpt-image-2.6-sunburst、gpt-image-2.6-flare", out)

    def test_resume_after_disconnect(self):
        self.w.change(hang="run deploy")
        self.play(answers=[GO, (PASTE, GOOD)], kill_when=self.w.home / "hanging")
        self.assertIsNone(self.w.state()["service"])
        self.w.change(hang="")
        count = len(self.w.calls())
        out = self.play(answers=[GO, ("直接按 Enter 沿用", "")])
        self.assertIn("全部完成", out)
        self.assertNotIn(PASTE, out)
        lines = [" ".join(c["argv"]) for c in self.w.calls()[count:]]
        self.assertFalse([x for x in lines if re.search(r" create | versions add ", x)], lines)
        self.assertEqual(self.w.state()["secrets"], {setup.KEY: ["ENABLED"], setup.SALT: ["ENABLED"]})

    def test_resume_from_every_step(self):
        """逐一在每種改動指令上失敗一次；重跑都要能完成，而且不會重複建立。"""
        steps = ["services enable", "secrets create", "secrets versions add", "iam service-accounts create",
                 "firestore databases create", "storage buckets create", "projects add-iam", "secrets add-iam",
                 "storage buckets add-iam", "run deploy", "run services update"]

        def one(cmd):
            w = World()
            if cmd == "run services update":
                w.by_passkey()  # 發設定連結才有這一步
            try:
                w.change(fail=[{"cmd": cmd, "times": 2, "err": "INTERNAL: something odd"}])
                code, out = w.play((), [GO, (PASTE, GOOD)] if cmd not in steps[:1] else [GO])
                assert code == 1 and "沒有完成這一步" in out and "Traceback" not in out, out
                w.change(fail=[])
                state = w.state()
                have = state["secrets"].get(setup.KEY)
                if state["service"]:
                    answers = [("輸入數字", "1")]
                else:
                    answers = [GO, ("直接按 Enter 沿用", "") if have else (PASTE, GOOD)]
                code, out = w.play((), answers)
                assert code == 0 and ("#setup-" if cmd == "run services update" else "全部完成") in out, out
                state = w.state()
                assert state["secrets"] == {setup.KEY: ["ENABLED"], setup.SALT: ["ENABLED"]}, state
                assert len(state["buckets"]) == 1 and len(state["iam"]) == 5 and len(state["sa"]) == 2, state
            finally:
                w.close()

        with ThreadPoolExecutor(6) as pool:
            for cmd, job in [(c, pool.submit(one, c)) for c in steps]:
                with self.subTest(cmd):
                    job.result()

    def test_transient_errors_are_retried(self):
        self.w.by_passkey()
        self.w.change(fail=[
            {"cmd": "projects add-iam-policy-binding", "times": 2, "err": "ABORTED: There were concurrent policy changes."},
            {"cmd": "firestore databases describe", "times": 2, "err":
             "PERMISSION_DENIED: Cloud Firestore API has not been used in project x before or it is disabled."},
            {"cmd": "run deploy", "times": 1, "err": "PERMISSION_DENIED: Build failed because of missing permissions"}])
        out = self.install(owner=False)
        self.assertIn("一分鐘後自動再試一次", out)
        self.link(out)

    def test_build_and_start_failures(self):
        self.install()
        (self.w.home / "server/main.mjs").write_text("2")
        s = self.w.state()
        s["fail"] = [{"cmd": "run deploy", "times": 1, "err":
                      "Build failed; check build logs [https://console.cloud.google.com/cloud-build/builds/1?project=2]"}]
        self.w.save(s)
        out = self.play(["--update"], ok=False)
        self.assertIn("建置後端時出錯", out)
        self.assertIn("https://console.cloud.google.com/cloud-build/builds/1?project=2", out)
        self.assertIn("something in the log", out)
        self.w.change(broken=True)
        self.assertIn("啟動不了", self.play(["--update"], ok=False))
        self.assertIn("上次更新未完成", self.play(["--status"], ok=False))

    def test_reset(self):
        self.w.by_passkey()
        self.install()
        before, count = self.w.state(), len(self.w.calls())
        out = self.play(["--reset"], [GO])
        self.assertIn("學習記錄、聲音和圖像全部保留", out)
        self.assertIn("舊的 passkey", out)
        self.link(out)
        after = self.w.state()
        self.assertNotEqual(before["service"]["env"].pop("SETUP_HASH"), after["service"]["env"].pop("SETUP_HASH"))
        for s in (before, after):
            s["service"]["env"].pop("SETUP_UNTIL")
        self.assertEqual(before, after)
        changes = [c["argv"][:3] for c in self.w.calls()[count:] if MUTATE.search(" ".join(c["argv"]))]
        self.assertEqual(changes, [["run", "services", "update"]])

    def test_change_key(self):
        self.install()
        self.w.openai = [(401, {"code": "invalid_api_key"})]
        out = self.play(["--key"], [(PASTE, GOOD), ("不接受這條金鑰", NEXT)])
        self.assertIn("已換上新金鑰", out)
        s = self.w.state()
        self.assertEqual(s["secrets"][setup.KEY], ["DISABLED", "ENABLED"])
        self.assertEqual(s["secrets"][setup.SALT], ["ENABLED"])
        self.assertEqual(s["service"]["pins"]["OPENAI_API_KEY"], setup.KEY + ":2")
        self.assertEqual(self.w.calls("secrets versions add")[-1]["data"], hashlib.sha256(NEXT.encode()).hexdigest())
        # 新金鑰未通過檢查之前，舊的不會停用
        self.w.leaky = True
        self.play(["--key"], [(PASTE, GOOD)], ok=False)
        self.assertEqual(self.w.state()["secrets"][setup.KEY], ["DISABLED", "ENABLED", "ENABLED"])

    def test_claude_key(self):
        self.install()
        before, at = self.w.state(), "Claude 金鑰（不會顯示）"
        self.assertIn("Claude：未接上", self.play(["--status"]))
        # 選單第 6 項：貼錯種類會說明；程式有更新的話一次過建置；登入和資料不變
        (self.w.home / "server" / "main.mjs").write_text("2")
        out = self.play(answers=[
            ("輸入數字", "6"), (at, "sk-ant-oat01-" + "k" * 40),
            ("訂閱", "sk-ant-admin01-" + "a" * 40), ("管理用", GOOD),
            ("完整的 Claude Console", "sk-ant-usr-example...hidden"), ("清單的縮寫", PERSONAL),
        ])
        self.assertEqual(out.count("向 Claude 核對金鑰"), 1)
        self.assertIn("Claude 已經接上", out)
        self.assertEqual(self.w.xkey, PERSONAL)
        s = self.w.state()
        self.assertEqual(s["service"]["pins"], {**before["service"]["pins"], "ANTHROPIC_API_KEY": setup.CLAUDE_KEY + ":1"})
        self.assertEqual(s["service"]["env"], before["service"]["env"])
        self.assertEqual(s["builds"], before["builds"] + 1)
        self.assertEqual(self.w.calls("secrets versions add")[-1]["data"], hashlib.sha256(PERSONAL.encode()).hexdigest())
        # 再換一次：不用重新建置，舊的停用；之後更新仍然保留它
        out = self.play(["--claude"], [(at, ANT)])
        self.assertEqual(self.w.xkey, ANT)
        s = self.w.state()
        self.assertEqual(s["secrets"][setup.CLAUDE_KEY], ["DISABLED", "ENABLED"])
        self.assertEqual((s["service"]["pins"]["ANTHROPIC_API_KEY"], s["builds"]), (setup.CLAUDE_KEY + ":2", before["builds"] + 1))
        self.play(["--update"])
        self.assertEqual(self.w.state()["service"]["pins"], s["service"]["pins"])
        self.assertIn("已接上，金鑰第 2 版", self.play(["--status"]))
        # 在控制台停用了：更新時解除連結，不會令後端壞掉
        s["secrets"][setup.CLAUDE_KEY] = ["DISABLED", "DISABLED"]
        self.w.save(s)
        self.play(["--update"])
        self.assertNotIn("ANTHROPIC_API_KEY", self.w.state()["service"]["pins"])

    def test_claude_key_refused_changes_nothing(self):
        self.install()
        before = self.w.state()
        self.w.claude = [(401, "invalid x-api-key ")] * 5
        self.play(["--claude"], [("（不會顯示）", PERSONAL)] * 5, ok=False)
        self.assertEqual(self.w.state(), before)
        self.w.claude = [(403, "Request not allowed ")]
        self.play(["--claude"], [("（不會顯示）", ANT), ("仍然儲存", "y")])
        self.assertIn("ANTHROPIC_API_KEY", self.w.state()["service"]["pins"])

    def test_openai_question_refuses_a_claude_key(self):
        self.install()
        self.assertIn("這是 Claude 的金鑰", self.play(["--key"], [(PASTE, ANT), ("這是 Claude", PERSONAL), ("這是 Claude", NEXT)]))

    def test_status_is_read_only(self):
        self.install()
        before, count = self.w.state(), len(self.w.calls())
        out = self.play(["--status"])
        for text in ("程式：最新", "登入：Google 帳戶", "金鑰：第 1 版"):
            self.assertIn(text, out)
        self.assertEqual(self.w.state(), before)
        self.assertFalse([c for c in self.w.calls()[count:] if MUTATE.search(" ".join(c["argv"]))])

    def test_limit(self):
        self.install()
        self.play(["--limit", "50"])
        env = self.w.state()["service"]["env"]
        self.assertEqual(env["LIMIT_USD"], "50")
        self.assertAlmostEqual(int(env["LIMIT_AT"]), time.time(), delta=60)
        self.play(answers=[("輸入數字", "4"), ("每月 AI 費用上限", "US$ 80")])
        self.assertEqual(self.w.state()["service"]["env"]["LIMIT_USD"], "80")
        self.assertIn("1 至 5000", self.play(["--limit", "-1"], ok=False) + self.play(["--limit", "0"], ok=False))
        self.assertEqual(self.w.state()["service"]["env"]["LIMIT_USD"], "80")

    def test_picks_the_project_the_page_knows(self):
        self.w.by_passkey()
        self.w.change(current="other")
        out = self.install(owner=False)
        self.assertIn(f"網頁對應的專案是「{PROJECT}」", out)
        self.link(out)

    def test_other_project(self):
        self.w.by_passkey()
        self.w.change(projects={PROJECT: "111", "other": "999"}, current="other")
        out = self.play(answers=[("輸入數字", "1"), GO, (PASTE, GOOD)])
        self.assertIn(setup.NUMBER, out)
        self.assertIn("https://kokugo-ai-111.asia-northeast1.run.app", out)
        self.assertIn("告訴維護者", out)
        self.assertNotIn("#setup-", out)

    def test_squatted_bucket_name(self):
        self.w.change(taken=["kokugo-ai-" + setup.NUMBER])
        self.install()
        name, = self.w.state()["buckets"]
        self.assertRegex(name, r"^kokugo-ai-\d+-[a-f0-9]{6}$")
        self.play(["--update"])
        self.assertEqual(list(self.w.state()["buckets"]), [name])
        self.assertEqual(self.w.state()["service"]["env"]["BUCKET"], name)

    def test_google_blocks_public_access(self):
        self.w.by_passkey()
        self.w.change(walled=True)
        self.link(self.install(owner=False))
        self.assertTrue([c for c in self.w.calls("run services update") if "--no-invoker-iam-check" in c["argv"]])

    def test_unsafe_backend_is_reported(self):
        self.w.leaky = True
        out = self.play(answers=[GO, (PASTE, GOOD)], ok=False)
        self.assertIn("沒有拒絕來自其他網站的要求", out)
        self.assertNotIn("#setup-", out)

    def test_surprises_have_no_traceback(self):
        out = self.play(answers=[GO, (PASTE, GOOD)], ok=False, env={"FAKE_CRASH": "1"})
        self.assertIn("未預料的情況", out)
        self.assertIn("KeyError", out)
        self.assertIn("看不懂", self.play(["--wat"], ok=False))
        self.assertIn("--reset", self.play(["--help"]))


class PartsTest(unittest.TestCase):
    def test_clean_hides_private_text(self):
        text = setup.clean(f"a\n{GOOD} bad key sk-abc***wxyz\nme.x+y@example.co.jp and kokugo-ai@p.iam.gserviceaccount.com")
        self.assertNotIn("sk-", text)
        self.assertNotIn("example.co.jp", text)
        self.assertIn("kokugo-ai@p.iam.gserviceaccount.com", text)

    def test_key_verdicts(self):
        cases = (
            (401, "Incorrect API key provided", "bad", "不接受"), (401, "IP not authorized", "bad", "IP"),
            (403, "Country, region, or territory not supported", "unsure", "地區"),
            (403, "Missing scopes: api.model.read", "bad", "權限"),
            (429, "insufficient_quota", "unsure", "用完"), (429, "Rate limit reached", "unsure", "頻密"),
            (500, "server", "unsure", "連不上"), (0, "", "unsure", "連不上"),
        )
        for code, message, state, word in cases:
            with self.subTest(message), mock.patch.object(setup, "http", lambda *a, **k: (code, {}, {"error": {"message": message}})):
                got = setup.try_key(GOOD)
                self.assertEqual(got[0], state)
                self.assertIn(word, got[1])

    def test_hidden_refuses_to_echo(self):
        with mock.patch.object(setup.getpass, "getpass", lambda p: setup.warnings.warn("x", setup.getpass.GetPassWarning)):
            with self.assertRaises(setup.Stop):
                setup.hidden("")
        with mock.patch.object(setup.getpass, "getpass", lambda p: f"\x1b[200~{GOOD}\x1b[201~ "):
            self.assertEqual(setup.hidden(""), GOOD)

    def test_qr(self):
        # 這個指紋的圖像已用 zxing 讀回原文，並與 Python qrcode 套件逐格比對。
        grid = setup.qr(setup.PAGE + "#setup-" + "A" * 43)
        self.assertEqual(hashlib.sha256("".join(str(int(x)) for row in grid for x in row).encode()).hexdigest()[:16], "350cabf637e7454e")
        self.assertEqual(len(setup.PAGE + "#setup-" + "A" * 43), 93)
        self.assertIsNone(setup.qr("x" * 107))

    def test_no_private_details_in_files(self):
        for name in ("setup.py", "README.md"):
            text = (ME.parent.parent / name).read_text(encoding="utf-8")
            self.assertNotRegex(text, r"sk-[A-Za-z0-9]{8}|[\w.]+@(?:gmail|icloud|outlook)|/home/|/root/")


class ZGcloudFlags(unittest.TestCase):
    """最後才跑：把上面用過的每種指令交給真的 gcloud 分析參數，核對旗標沒有寫錯。

    這些是會改動雲端的指令，所以環境由零開始：不帶任何憑證或設定，網絡指向關閉的埠。
    分析成功後，gcloud 會因為未登入而停下，不會送出要求。
    """

    def test_real_parser_accepts_every_command(self):
        real = shutil.which("gcloud")
        if not real or not SEEN:
            self.skipTest("沒有真的 gcloud")
        with tempfile.TemporaryDirectory() as home:
            dead = "http://127.0.0.1:9"
            env = {"PATH": os.environ["PATH"], "HOME": home, "CLOUDSDK_CONFIG": home, "HTTPS_PROXY": dead, "HTTP_PROXY": dead,
                   "CLOUDSDK_CORE_DISABLE_PROMPTS": "1", "CLOUDSDK_CORE_CHECK_GCE_METADATA": "false"}

            def run(argv):
                r = subprocess.run([real, *argv], env=env, input=b"x", capture_output=True, timeout=50)
                return argv, r.returncode, r.stderr.decode()

            with ThreadPoolExecutor(8) as pool:
                for argv, code, err in pool.map(run, SEEN.values()):
                    with self.subTest(" ".join(argv[:3])):
                        if argv[0] == "config":
                            self.assertEqual(code, 0, err)
                        else:
                            self.assertIn("active account", err, f"{argv}\n{err[-800:]}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--as-setup"]:
        as_setup(sys.argv[2:])
    else:
        unittest.main()
