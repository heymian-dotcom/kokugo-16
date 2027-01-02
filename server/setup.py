#!/usr/bin/env python3
"""AI 老師後端的安裝和管理程式，在 Google Cloud Shell 執行。只用 Python 標準庫。

每一步都先查再做，所以中途斷線後，重新執行同一行指令就會接着做。
OpenAI 和 Claude 的金鑰只在記憶體內停留，經 stdin 交給 Secret Manager，不會寫入檔案或命令列。
"""

import argparse
import getpass
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import termios
import time
import unicodedata
import warnings
from http.client import HTTPException
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

HERE = Path(__file__).resolve().parent
SITE = "https://heymian-dotcom.github.io"
PAGE = SITE + "/kokugo-16/"
NUMBER = "280226917634"  # 網頁的 js/cloud-config.js 寫死了這個專案的網址
REGION = "asia-northeast1"
NAME = "kokugo-ai"
BUILDER = "kokugo-ai-build"
DB = "kokugo"
KEY = "kokugo-ai-openai"
CLAUDE_KEY = "kokugo-ai-anthropic"  # 可選；沒有它，全部功能由 GPT 做
SALT = "kokugo-ai-secret"
OPENAI = "https://api.openai.com"
ANTHROPIC = "https://api.anthropic.com"
CLAUDE = "claude-opus-5-6"
CLAUDE_KEYS = "https://platform.claude.com/settings/keys"
COUNTRIES = "https://developers.openai.com/api/docs/supported-countries"
CONSOLE = "https://console.cloud.google.com/"
FIREBASE = "https://firebase.googleapis.com/"
IDENTITY = "https://identitytoolkit.googleapis.com/v2/"
HOSTING = "https://firebasehosting.googleapis.com/v1beta1/"
FIREBASE_SITE = "https://console.firebase.google.com/"
LOGIN = ("OWNER_EMAIL", "FIREBASE_PROJECT", "FIREBASE_KEY", "FIREBASE_DOMAIN")  # 後端開 Google 登入要的四項，都不是秘密
APIS = (
    "cloudresourcemanager", "iam", "run", "cloudbuild", "artifactregistry",
    "firestore", "storage", "secretmanager", "logging", "firebase", "firebasehosting", "identitytoolkit",
)
# DESIGN.md 和網頁會用到的模型；缺了哪個，後端會改用同組其他模型。
MODELS = (
    ("教學和批改", ("gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna")),
    ("朗讀", ("gpt-realtime-2.1", "gpt-realtime-2.1-mini", "gpt-audio-1.5")),
    ("聽寫", ("gpt-transcribe",)),
    ("即時語音課", ("gpt-live-1.2", "gpt-live-1.1")),
    ("圖像", ("gpt-image-2.6-sunburst", "gpt-image-2.6-flare")),
)
URL = f"https://{NAME}-{NUMBER}.{REGION}.run.app"
USAGE = """不加任何參數就會出現選單。可用的參數：
  --update        更新到最新版本，登入和資料不變
  --key           更換 OpenAI 金鑰
  --claude        加入或更換 Claude 金鑰，同時更新後端
  --google        設定 Google 登入，或者換另一個 Google 帳戶
  --reset         重新設定 passkey 登入（只在沒有用 Google 登入時）
  --limit 美元    更改每月 AI 費用上限
  --status        檢查狀態，不作改動
  --project ID    指定 Google Cloud 專案"""
AGAIN = "處理好之後，重新貼上同一行指令，就會由這裏接着做。"
ENV = dict(os.environ, CLOUDSDK_CORE_DISABLE_PROMPTS="1", CLOUDSDK_CORE_LOG_HTTP="false")


class Stop(Exception):
    """已經用中文說明了原因和下一步的停止。"""

    def __init__(self, text, kind=""):
        super().__init__(text)
        self.kind = kind


def say(text=""):
    print(text, flush=True)


def echo(on):
    """只在提問的一刻顯示鍵盤輸入。等候時關掉並丟棄輸入，心急提早貼上的金鑰就不會顯示，也不會流到下一個問題或 shell。"""
    try:
        fd = sys.stdin.fileno()
        mode = termios.tcgetattr(fd)
        mode[3] = mode[3] | termios.ECHO if on else mode[3] & ~termios.ECHO
        termios.tcsetattr(fd, termios.TCSAFLUSH, mode)
    except (OSError, ValueError, termios.error):
        pass  # 不是終端，沒有東西會顯示


def ask(prompt):
    while True:
        echo(True)
        try:
            text = input(prompt)
        finally:
            echo(False)
        if not re.search(r"sk-[\w-]{16}", text):
            # 中文和日文鍵盤可能打出全形的 ｙ 或 １。
            return unicodedata.normalize("NFKC", text).strip().lower()
        say("\x1b[3J\x1b[2J\x1b[H金鑰貼錯了位置，剛才顯示了在畫面上，所以已經清除畫面。")
        say("為安全起見，請當這條金鑰已經外洩：到 https://platform.openai.com/api-keys 刪除它，再建立新的。")
        say("Claude 金鑰的話，到 " + CLAUDE_KEYS)
        say("金鑰只可以貼在寫着「金鑰（不會顯示）：」那一行的後面。現在請回答剛才的問題。\n")


def confirm(prompt):
    if ask(prompt + "輸入 y 繼續，其他鍵離開 > ") != "y":
        raise Stop("你選擇了離開，沒有再做任何改動。")


# ---------------------------------------------------------------- gcloud

GONE = r"NOT_FOUND|not found|does not exist|Cannot find service|Unknown service account"
OFF = r"SERVICE_DISABLED|has not been used in project|API \[\S+\] not enabled|it is disabled"
BUSY = (
    r"concurrent policy changes|\bABORTED\b|\bUNAVAILABLE\b|\b50[234]\b|DEADLINE_EXCEEDED|timed out|"
    r"[Cc]onnection (?:reset|refused|aborted)|Temporary failure|Network is unreachable|Unable to find the server"
)
REASONS = (
    ("policy", r"constraints/|[Oo]rg(?:anization)? ?[Pp]olicy",
     "所屬機構的政策不容許這一步。請改用個人 Google 帳戶的專案，或者請機構管理員處理。"),
    ("login", r"active account|[Rr]eauth|UNAUTHENTICATED|invalid_grant|obtain new credentials|[Ii]nvalid [Cc]redentials",
     "Cloud Shell 還未獲得授權。畫面出現「授權 Cloud Shell」時請按「授權」。"),
    ("billing", r"BILLING_DISABLED|[Bb]illing (?:account|must|to be|is)|enable billing",
     "專案未連結有效的帳單帳戶。"),
    ("off", OFF, "需要的 Google Cloud 服務還未啟用好。通常等一兩分鐘就可以。"),
    ("denied", r"PERMISSION_DENIED|[Pp]ermission|[Ff]orbidden|\b403\b",
     "Google 拒絕了這一步，因為目前登入的帳戶權限不足。請確認右上角登入的是這個專案「擁有者」的 Google 帳戶。"),
    ("quota", r"RESOURCE_EXHAUSTED|[Qq]uota", "Google Cloud 的配額用完了。請稍後再試，或者在控制台查看配額。"),
    ("network", BUSY, "Google Cloud 暫時沒有回應，可能是網絡或服務繁忙。請過幾分鐘再試。"),
)


def clean(text, lines=6):
    """原始訊息可以幫助維護者找原因，但先去掉電郵和任何像金鑰的字串。"""
    text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
    text = re.sub(r"\bsk-[\w*-]{6,}|\bya29\.[\w.-]+", "（已隱藏）", text)
    text = re.sub(r"[\w.+-]+@(?![\w.-]*gserviceaccount\.com)[\w-]+\.[\w.-]+", "（電郵）", text)
    rows = [r.strip()[:300] for r in text.splitlines() if r.strip(" .\t")]
    return "\n".join("  | " + r for r in rows[-lines:])


def gcloud(args, data=None, note=None):
    """執行一次。note 是長工序的名稱，每半分鐘報一次，免得畫面像停住了。"""
    if not shutil.which("gcloud"):
        raise Stop("找不到 gcloud。請在 Google Cloud Shell 執行：https://shell.cloud.google.com/")
    job = subprocess.Popen(
        ["gcloud", *args], env=ENV, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
    begin = time.time()
    while True:
        try:
            out, err = job.communicate(data, timeout=30)
            return job.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")
        except subprocess.TimeoutExpired:
            data = None  # 已交給子程序，重試時不可再傳
            if note:
                spent = int(time.time() - begin)
                say(f"    {note}仍在進行，已經 {spent // 60} 分 {spent % 60:02} 秒。請不要關閉這個畫面。")
        except KeyboardInterrupt:
            job.terminate()
            raise


def failure(what, err):
    for kind, pattern, text in REASONS:
        if re.search(pattern, err):
            break
    else:
        kind, text = "", "Google Cloud 沒有完成這一步。"
    return Stop(f"{what}。\n{text}{AGAIN}\n原始訊息（需要協助時可以轉交維護者）：\n{clean(err)}", kind)


class Cloud:
    def __init__(self, project="", number=""):
        self.project = project
        self.number = number
        self.actor = f"{NAME}@{project}.iam.gserviceaccount.com"
        self.builder = f"{BUILDER}@{project}.iam.gserviceaccount.com"
        self.enabled = False  # 啟用 API 之後，「未啟用」只是未生效，值得等
        self.fresh = False  # 今次才建立權限，生效可能要一兩分鐘

    def g(self, *args, what, miss=None, there=False, wait="", data=None, note=None):
        """miss：不存在時的回傳值。there：已存在當作成功。wait：額外值得重試的錯誤。"""
        full = [*args, "--quiet", "--format=json"]
        if self.project:
            full.append("--project=" + self.project)
        for pause in (5, 10, 15, 20, 30, None):
            code, out, err = gcloud(full, data, note)
            if code == 0:
                try:
                    return json.loads(out) if out.strip() else {}
                except ValueError:
                    return {}
            if there and re.search(r"ALREADY_EXISTS|already exists|HTTPError 409", err):
                return {}
            off = re.search(OFF, err)
            again = re.search(BUSY, err) or (off and self.enabled) or (wait and re.search(wait, err))
            if not again and miss is not None and (off or re.search(GONE, err)):
                return miss
            if not again or pause is None:
                raise failure(what, err)
            time.sleep(pause)

    # ------------------------------------------------------------ 專案

    def look(self, project):
        try:
            row = Cloud().g("projects", "describe", project, what="讀不到專案")
        except Stop as e:
            if e.kind in ("login", "network"):
                raise
            return None
        return row if row.get("lifecycleState", "ACTIVE") == "ACTIVE" else None

    def choose(self, wanted=None):
        """先用目前專案；不是網頁所認的那一個，就試試帳戶內有沒有。"""
        if wanted:
            row = self.look(wanted)
            if not row:
                raise Stop(f"讀不到專案「{wanted}」。請核對專案 ID，並確認登入的 Google 帳戶。")
            return self.use(row)
        now = gcloud(["config", "get-value", "project", "--quiet"])[1].strip()
        now = now if now != "(unset)" else ""
        row = next(filter(None, (self.look(p) for p in (now, os.environ.get("DEVSHELL_PROJECT_ID")) if p)), None)
        if row and str(row.get("projectNumber")) == NUMBER:
            return self.use(row)
        match = self.look(NUMBER)
        if match:
            say(f"網頁對應的專案是「{match['projectId']}」，已自動選用。")
            return self.use(match)
        rows = Cloud().g("projects", "list", what="讀不到專案名單")
        rows = [r for r in rows if r.get("lifecycleState", "ACTIVE") == "ACTIVE"]
        if not rows:
            raise Stop(
                "這個 Google 帳戶沒有任何專案。請核對登入的帳戶，或者先建立專案並連結帳單帳戶：\n"
                + CONSOLE + "projectcreate\n" + AGAIN
            )
        say(f"網頁對應的專案編號是 {NUMBER}，這個 Google 帳戶看不到它。")
        say("如果那個專案屬於另一個 Google 帳戶，請先離開，由右上角切換帳戶。或者選用以下專案：")
        for i, r in enumerate(rows, 1):
            say(f"  {i}　{r['projectId']}（{r.get('name', '')}）{'　← 目前' if row and r['projectId'] == row['projectId'] else ''}")
        answer = ask("輸入數字，直接按 Enter 離開 > ")
        if not answer.isdigit() or not 1 <= int(answer) <= len(rows):
            raise Stop("沒有選擇專案，沒有做任何改動。")
        return self.use(rows[int(answer) - 1])

    def use(self, row):
        self.__init__(row["projectId"], str(row.get("projectNumber", "")))
        say(f"專案：{self.project}（編號 {self.number}）")
        return self

    def billing(self):
        link = CONSOLE + "billing/linkedaccount?project=" + self.project
        try:
            row = self.g("billing", "projects", "describe", self.project, what="查不到帳單狀態")
        except Stop as e:
            if e.kind == "login":
                raise
            # 有些帳戶無權查帳單，但仍然可以安裝；真的沒有帳單，下一步啟用服務時會停下。
            say("未能自動核對帳單。請自行確認專案已連結帳單帳戶：" + link)
            return
        if row.get("billingEnabled") is not True:
            raise Stop(f"專案未連結帳單帳戶。請打開以下連結，選擇帳單帳戶：\n{link}\n{AGAIN}", "billing")
        say("帳單：已連結")

    # ------------------------------------------------------------ 現況

    def service(self):
        row = self.g("run", "services", "describe", NAME, "--region=" + REGION, what="讀不到現有服務", miss={})
        if not row:
            return None
        meta, spec, status = (row.get(k) or {} for k in ("metadata", "spec", "status"))
        spec = (spec.get("template") or {}).get("spec") or {}
        if spec.get("serviceAccountName") != self.actor:
            raise Stop(f"專案內已有另一個名為 {NAME} 的服務，不是由這個程式建立。為免影響它，已停止。")
        env = (spec.get("containers") or [{}])[0].get("env") or []
        refs = {e["name"]: (e.get("valueFrom") or {}).get("secretKeyRef") or {} for e in env}
        try:
            urls = json.loads((meta.get("annotations") or {}).get("run.googleapis.com/urls") or "[]")
        except ValueError:
            urls = []
        # Google 會給兩個網址，網頁寫死的是帶專案編號的那一個。
        url = f"https://{NAME}-{self.number}.{REGION}.run.app"
        if urls and url not in urls:
            url = status.get("url") or urls[0]
        ready = next((c for c in status.get("conditions") or [] if c.get("type") == "Ready"), {})
        return SimpleNamespace(
            url=url,
            works=ready.get("status") == "True",
            source=(meta.get("labels") or {}).get("source", ""),
            env={e["name"]: e.get("value") or "" for e in env},
            key=str(refs.get("OPENAI_API_KEY", {}).get("key", "")),
            claude=str(refs.get("ANTHROPIC_API_KEY", {}).get("key", "")),
            salt=str(refs.get("SERVER_SECRET", {}).get("key", "")),
        )

    def versions(self, secret):
        """啟用中的版本編號，新的在前。secret 不存在就回 None。"""
        rows = self.g("secrets", "versions", "list", secret, what="讀不到 Secret Manager", miss=False)
        if rows is False:
            return None
        live = [int(r["name"].rsplit("/", 1)[1]) for r in rows or [] if r.get("state", "").upper() == "ENABLED"]
        return sorted(live, reverse=True)

    # ------------------------------------------------------------ 建立資源

    def enable(self):
        say("啟用需要的 Google Cloud 服務（第一次約需一分鐘）")
        self.g("services", "enable", *(a + ".googleapis.com" for a in APIS), what="未能啟用 Google Cloud 服務",
               note="啟用服務")
        self.enabled = True

    def put_secret(self, secret, value):
        """value 只經 stdin 傳入，不會出現在命令列、檔案或歷史記錄。"""
        if self.versions(secret) is None:
            self.g("secrets", "create", secret, "--replication-policy=user-managed", "--locations=" + REGION,
                   "--labels=app=kokugo", what="未能建立保管金鑰的位置", there=True)
        self.g("secrets", "versions", "add", secret, "--data-file=-", data=value.encode(),
               what="未能把內容存入 Secret Manager", wait=GONE)

    def bucket(self):
        """只認本專案名下的 bucket：名稱全球共用，別人可以搶先用同名的來騙取資料。"""
        base = f"{NAME}-{self.number}"
        rows = self.g("storage", "buckets", "list", what="讀不到 Cloud Storage", miss=[])
        mine = sorted((r for r in rows if re.fullmatch(base + r"(-[a-f0-9]{6})?", r.get("name", ""))),
                      key=lambda r: len(r["name"]))
        guard = ("--uniform-bucket-level-access", "--public-access-prevention")
        if mine:
            name = mine[0]["name"]
            if (mine[0].get("location") or REGION).lower() != REGION:
                raise Stop(f"儲存空間 {name} 不在東京，不是由這個程式建立。請告訴維護者。")
            self.g("storage", "buckets", "update", "gs://" + name, *guard, what="未能更新儲存空間的設定")
            return name
        for name in (base, f"{base}-{secrets.token_hex(3)}"):
            try:
                self.g("storage", "buckets", "create", "gs://" + name, "--location=" + REGION, *guard,
                       what="未能建立儲存空間")
                return name
            except Stop as e:
                if "you already own it" in str(e):
                    return name
                if not re.search(r"\b409\b|already exists|not available", str(e)):
                    raise
        raise Stop("儲存空間的名稱已被佔用。" + AGAIN)

    def prepare(self):
        """資料庫、儲存空間、服務帳戶和最小權限。全部可以重複執行。"""
        say("準備服務帳戶、資料庫和儲存空間")
        for name, mail, title in ((NAME, self.actor, "Kokugo AI"), (BUILDER, self.builder, "Kokugo AI build")):
            row = self.g("iam", "service-accounts", "describe", mail, what="讀不到服務帳戶", miss=False)
            if not row:
                self.fresh = True
                self.g("iam", "service-accounts", "create", name, "--display-name=" + title,
                       what="未能建立服務帳戶", there=True)
            elif row.get("disabled"):
                raise Stop(f"服務帳戶 {mail} 已被停用。請在控制台重新啟用：\n{CONSOLE}iam-admin/serviceaccounts?project={self.project}\n{AGAIN}")
        row = self.g("firestore", "databases", "describe", "--database=" + DB, what="讀不到資料庫", miss=False)
        if not row:
            self.g("firestore", "databases", "create", "--database=" + DB, "--location=" + REGION,
                   "--type=firestore-native", "--delete-protection", what="未能建立資料庫", there=True,
                   note="建立資料庫")
        elif row.get("type") != "FIRESTORE_NATIVE" or row.get("locationId") != REGION:
            raise Stop(f"資料庫 {DB} 已存在，但類型或地區不同。為免影響原有資料，已停止。請告訴維護者。")
        bucket = self.bucket()
        salt = self.versions(SALT)
        if not salt:
            if self.g("secrets", "versions", "list", SALT, what="讀不到 Secret Manager", miss=[]):
                # 換掉它會令現有密碼失效，所以不可以自動重造。
                raise Stop(f"伺服器秘密 {SALT} 被停用了。請在控制台重新啟用最新版本：\n{CONSOLE}security/secret-manager/secret/{SALT}/versions?project={self.project}\n{AGAIN}")
            self.put_secret(SALT, secrets.token_urlsafe(32))

        say("設定權限（只限這個服務需要的）")
        run, build = "--member=serviceAccount:" + self.actor, "--member=serviceAccount:" + self.builder
        only = f"expression=resource.name=='projects/{self.project}/databases/{DB}',title=kokugo-ai-database-only"
        rules = [
            ("projects", self.project, run, "roles/datastore.user", "--condition=" + only),
            ("projects", self.project, build, "roles/run.builder", "--condition=None"),
            ("secrets", KEY, run, "roles/secretmanager.secretAccessor", "--condition=None"),
            ("secrets", SALT, run, "roles/secretmanager.secretAccessor", "--condition=None"),
            ("storage buckets", "gs://" + bucket, run, "roles/storage.objectAdmin"),
        ]
        if self.versions(CLAUDE_KEY):
            rules.append(("secrets", CLAUDE_KEY, run, "roles/secretmanager.secretAccessor", "--condition=None"))
        for kind, target, member, role, *more in rules:
            # 剛建立的服務帳戶要過一會才找得到。
            self.g(*kind.split(), "add-iam-policy-binding", target, member, "--role=" + role, *more,
                   what=f"未能設定權限 {role}", wait=GONE)
        return bucket

    # ------------------------------------------------------------ Google 登入

    def rest(self, method, url, body=None, *, what, miss=None):
        """Firebase 沒有 gcloud 指令，所以用同一個登入直接呼叫官方接口。miss：不存在時的回傳值。"""
        for pause in (3, 5, 10, 15, 20, None):
            code, out, err = gcloud(["auth", "print-access-token", "--quiet"])
            if code:
                raise failure(what, err)
            code, _, reply = http(url, body, method, Authorization="Bearer " + out.strip(), X_Goog_User_Project=self.project)
            if code == 200:
                return reply or {}
            if code == 404 and miss is not None:
                return miss
            error = json.dumps((reply or {}).get("error") or f"HTTP {code}", ensure_ascii=False)
            if "Tos Not Accepted" in error:
                raise Stop("未接受 Firebase 的條款", "tos")
            if pause is None or not (code in (0, 429) or code >= 500 or "ABORTED" in error or (re.search(OFF, error) and self.enabled)):
                raise failure(what, error)
            time.sleep(pause)

    def wait(self, job, what, ver="v1beta1"):
        """等 Firebase 的長工序完成。"""
        for turn in range(60):
            if job.get("done") or not job.get("name"):
                if job.get("error"):
                    raise failure(what, json.dumps(job["error"], ensure_ascii=False))
                return job.get("response") or {}
            time.sleep(min(1 + turn, 5))
            job = self.rest("GET", FIREBASE + ver + "/" + job["name"], what=what)
        raise Stop(f"{what}：等了太久。{AGAIN}")

    def by_hand(self, problem, link, steps, test):
        """自動做不到的一步，請使用者在 Firebase 的網頁按。回傳有沒有做好。"""
        say(f"\n{problem}\n  1. 用同一個 Google 帳戶打開：{link}\n  2. {steps}")
        while True:
            if ask("  做好之後，回來按 Enter；想暫時不設定 Google 登入，輸入 n > ") == "n":
                return False
            if test():
                return True
            say("  還未見到。如果剛剛才按，等十幾秒再試。")

    def google(self, now, change=False):
        """開 Firebase Authentication 的 Google 登入。回傳後端要的環境變數；使用者選擇不設定就是空的。"""
        have = {k: now.env.get(k, "") for k in LOGIN} if now else {}
        if have and all(have.values()) and not change:
            return have
        say("\n設定 Google 登入。以後打開網站，按一下「用 Google 帳戶登入」就可以，不用設定碼、passkey 和密碼。")
        me = gcloud(["config", "get-value", "account", "--quiet"])[1].strip().lower()
        me = me if "@" in me else ""
        while True:
            mail = ask("只准這個 Google 帳戶登入網站：" + (f"{me}\n直接按 Enter 確定，或者輸入另一個 Google 帳戶的電郵 > " if me else "\n輸入 Google 帳戶的電郵 > ")) or me
            if re.fullmatch(r"[^\s@,]+@[^\s@,]+\.[^\s@,]+", mail):
                break
            say("這不像電郵地址，請再輸入一次。")

        say("    開啟 Firebase（第一次約需一分鐘）")
        home = f"projects/{self.project}"

        def added():
            try:
                return bool(self.rest("GET", FIREBASE + "v1beta1/" + home, what="讀不到 Firebase 專案", miss={}))
            except Stop as e:
                if e.kind == "denied":  # 未加入 Firebase 的專案，有時回 403 而不是 404
                    return False
                raise

        if not added():
            try:
                self.wait(self.rest("POST", f"{FIREBASE}v1beta1/{home}:addFirebase", {}, what="未能開啟 Firebase"), "未能開啟 Firebase")
            except Stop as e:
                if e.kind == "login" or not added() and not self.by_hand(
                        "Google 要你先在網頁接受 Firebase 的條款，並把 Firebase 加到這個專案。" if e.kind == "tos" else f"未能自動開啟 Firebase。\n{e}",
                        FIREBASE_SITE + "?forceCheckTos=true", f"按「建立專案」，選「將 Firebase 新增至 Google Cloud 專案」，選 {self.project}，一直按到完成（不用開 Google Analytics）。", added):
                    if e.kind == "login":
                        raise
                    return {}
        apps = self.rest("GET", f"{FIREBASE}v1beta1/{home}/webApps?pageSize=100", what="讀不到 Firebase 的應用程式").get("apps") or []
        app = next((a for a in apps if a.get("displayName") == "Kokugo 16"), None) or self.wait(self.rest(
            "POST", f"{FIREBASE}v1beta1/{home}/webApps", {"displayName": "Kokugo 16"}, what="未能登記網頁"), "未能登記網頁")
        web = self.rest("GET", f"{FIREBASE}v1beta1/{home}/webApps/{app['appId']}/config", what="讀不到 Firebase 的網頁設定")

        # Google 登入的視窗放在 專案.firebaseapp.com，那是 Firebase Hosting 的預設網站。
        if not self.rest("GET", f"{HOSTING}{home}/sites", what="讀不到 Firebase Hosting", miss={}).get("sites"):
            try:
                self.rest("POST", f"{HOSTING}{home}/sites?siteId={self.project}", {}, what="未能建立登入用的網址")
            except Stop as e:
                if e.kind == "login":
                    raise  # 其他情況照做下去，後面會核對登入視窗打不打得開

        def on():
            return self.rest("GET", IDENTITY + home + "/defaultSupportedIdpConfigs/google.com", what="讀不到登入設定", miss={}).get("enabled") is True

        if not on():
            say("    開啟 Google 登入")
            problem = "未能自動開啟 Google 登入，要你在網頁按幾下。"
            try:
                self.wait(self.rest("POST", FIREBASE + "v1alpha/firebase:provisionFirebaseApp", {
                    "parent": home, "appNamespace": app["appId"], "webInput": {},
                    "firebaseAuthInput": {"googleSigninProviderMode": "PROVIDER_ENABLED", "googleSigninProviderConfig": {
                        "publicDisplayName": "Kokugo 16", "customerSupportEmail": me or mail}},
                }, what="未能開啟 Google 登入"), "未能開啟 Google 登入", ver="v1alpha")
            except Stop as e:
                if e.kind == "login":
                    raise
                problem += f"\n{e}"
            if not on() and not self.by_hand(problem, f"{FIREBASE_SITE}project/{self.project}/authentication/providers",
                                             "有「開始使用」就先按它。選「Google」，打開「啟用」，支援電郵選你自己，按「儲存」。", on):
                return {}
        rule = self.rest("GET", IDENTITY + home + "/config", what="讀不到登入設定")
        allowed, host = rule.get("authorizedDomains") or [], SITE.split("//")[1]
        if host not in allowed:
            self.rest("PATCH", IDENTITY + home + "/config?updateMask=authorizedDomains", {"authorizedDomains": [*allowed, host]},
                      what="未能准許網站使用 Google 登入")
        for turn in range(12):
            if http(f"https://{web['authDomain']}/__/auth/handler")[0] == 200:
                break
            time.sleep(min(3 + turn * 2, 15))
        else:
            say(f"    注意：{web['authDomain']} 還未開通，可能要等幾分鐘，登入視窗才打得開。")
        say("    Google 登入已開啟")
        return dict(zip(LOGIN, (mail, self.project, web["apiKey"], web["authDomain"])))

    # ------------------------------------------------------------ 部署

    def update(self, *args, what, note=None):
        self.g("run", "services", "update", NAME, "--region=" + REGION, *args, what=what, note=note)

    def deploy(self, bucket, login=None):
        """login：Google 登入的環境變數。不給就不改動登入方法。"""
        now, source = self.service(), fingerprint()
        claude = (self.versions(CLAUDE_KEY) or [""])[0]
        extra = lambda v: f",ANTHROPIC_API_KEY={CLAUDE_KEY}:{v}" if v else ""  # noqa: E731
        pins = f"OPENAI_API_KEY={KEY}:{self.versions(KEY)[0]},SERVER_SECRET={SALT}:{self.versions(SALT)[0]}{extra(claude)}"
        # 在控制台停用了 Claude 金鑰的話，要同時解除連結，否則新版本啟動不了。
        put = ["--update-secrets=" + pins, *(["--remove-secrets=ANTHROPIC_API_KEY"] if now and now.claude and not claude else [])]
        env = f"STORE=firestore,FIRESTORE_DB={DB},BUCKET={bucket},ORIGIN={SITE},RP_ID={SITE.split('//')[1]}"
        extras = ["--update-env-vars=" + env + "".join(f",{k}={v}" for k, v in (login or {}).items())]
        gone = [k for k in ("SETUP_HASH", "SETUP_UNTIL") if login and now and k in now.env]  # 有 Google 登入，舊的設定碼就作廢
        if gone:
            extras.append("--remove-env-vars=" + ",".join(gone))
        if now and now.works and now.source == source:
            say("後端程式沒有改動，不用重新建置")
            fresh = pins != f"OPENAI_API_KEY={KEY}:{now.key},SERVER_SECRET={SALT}:{now.salt}{extra(now.claude)}"
            if fresh or gone or any(now.env.get(k) != v for k, v in (login or {}).items()):
                self.update(*put, *extras, what="未能更新設定", note="更新")
            return self.service()
        say("建置和部署後端（約需 3 至 6 分鐘）")
        args = (
            "run", "deploy", NAME, "--source=" + str(HERE), "--region=" + REGION,
            "--allow-unauthenticated",  # 登入由後端自己核實；瀏覽器要先能連到它
            "--min=0", "--max=2", "--cpu=1", "--memory=1Gi", "--concurrency=40", "--timeout=3600",
            "--no-cpu-throttling",  # 回應完結後還要記帳和結束逾時的語音課
            "--service-account=" + self.actor,
            f"--build-service-account=projects/{self.project}/serviceAccounts/{self.builder}",
            *extras, *put, "--update-labels=app=kokugo,source=" + source,
        )
        full = [*args, "--quiet", "--format=json", "--project=" + self.project]
        for last in (False, True) if self.fresh else (True,):
            code, _, err = gcloud(full, note="建置")
            if code == 0:
                break
            if last:
                raise self.broken(err)
            say("    未成功。剛建立的權限可能還未生效，一分鐘後自動再試一次。")
            time.sleep(60)
        now = self.service()
        if not now or not now.works:
            raise self.broken("")
        return now

    def logs(self, query):
        """盡力而為：查不到日誌也不影響原有的錯誤說明。"""
        code, out, _ = gcloud(["logging", "read", query, "--limit=12", "--freshness=1h", "--quiet",
                               "--format=value(textPayload,jsonPayload.message)", "--project=" + self.project])
        return "\n".join(reversed(out.splitlines())) if code == 0 else ""

    def broken(self, err):
        link = re.findall(r"https://console\.cloud\.google\.com/[^\s\]]+", err)
        link = "\n詳細記錄：" + link[-1] if link else ""
        if re.search(r"[Bb]uild failed|BUILD_FAILURE|build step", err):
            log = self.logs('resource.type="build"')
            return Stop(f"建置後端時出錯，現有版本（如有）不受影響。請把以下訊息告訴維護者。{link}\n{clean(err + chr(10) + log, 14)}")
        if "ermission denied on secret" in err:
            return Stop("後端還未能讀取金鑰，因為剛設定的權限未生效。請等兩分鐘，重新貼上同一行指令。")
        if not err or re.search(r"failed to start|not ready|HealthCheck|PORT=", err):
            log = self.logs(f'resource.type="cloud_run_revision" AND resource.labels.service_name="{NAME}" AND severity>=WARNING')
            return Stop(f"後端已建置，但啟動不了，現有版本（如有）不受影響。請把以下訊息告訴維護者。{link}\n{clean(err + chr(10) + log, 14)}")
        return failure("未能部署後端", err)

    # ------------------------------------------------------------ 檢查

    def check(self, now):
        """不收費，也不需要登入。回傳後端的公開狀態：ready 是有沒有擁有者，google 是有沒有 Google 登入。"""
        say("檢查後端")
        opened = False
        for turn in range(12):
            code, head, body = http(now.url + "/v1/status", Origin=SITE)
            if code == 200 and body and body.get("ok") is True:
                break
            if code == 403 and body is None and turn >= 3 and not opened:
                # 沒有 JSON 的 403 來自 Google：機構政策可能不准 allUsers，改用另一種公開方法。
                opened = True
                self.update("--no-invoker-iam-check", what="未能開放網頁連線", note="更新")
            time.sleep(min(3 + turn * 2, 15))
        else:
            hint = {
                0: "連不上後端。可能是網絡問題。",
                403: "Google 擋住了網頁的連線。所屬機構的政策可能不准公開服務，請改用個人帳戶的專案。",
            }.get(code, f"後端回應不正常（代碼 {code}）。可能是資料庫權限還未生效，請等五分鐘。")
            raise Stop(f"{hint}{AGAIN}\n網址：{now.url}")
        say(f"    後端回應正常，版本 {body.get('version', '')}")
        state = {"ready": body.get("ready") is True, "google": bool(body.get("google"))}
        code, head, body = http(now.url + "/v1/me", Origin="https://example.invalid")
        if code != 403 or head.get("Access-Control-Allow-Origin"):
            raise Stop(f"檢查不通過：後端沒有拒絕來自其他網站的要求（代碼 {code}）。請先不要使用，並告訴維護者。")
        say("    其他網站的要求會被拒絕")
        code, head, body = http(now.url + "/v1/me", Origin=SITE)
        if code != 401 or (body or {}).get("error", {}).get("code") != "login_required":
            raise Stop(f"檢查不通過：後端沒有要求登入（代碼 {code}）。請先不要使用，並告訴維護者。")
        say("    未登入的要求會被拒絕")
        return state

    def invite(self, now):
        """發出一次性設定碼。雲端只有它的雜湊和到期時間。"""
        if now.url != URL:
            # 網頁只會連到寫死的網址，這時發出連結也用不到。
            say("\n後端已經準備好，但網頁還未連到它，所以暫時不能登入。請把以下網址告訴維護者：")
            say(now.url)
            say("維護者改好網頁設定之後，重新貼上同一行指令，就會得到登入設定連結。")
            return
        code = secrets.token_urlsafe(32)
        digest = hashlib.sha256(code.encode()).hexdigest()
        say("產生一次性設定連結")
        self.update(f"--update-env-vars=SETUP_HASH={digest},SETUP_UNTIL={int(time.time()) + 3600}",
                    what="未能產生設定連結", note="更新")
        for turn in range(8):
            if http(now.url + "/v1/setup/options", {"code": code}, Origin=SITE)[0] == 200:
                break
            time.sleep(3 + turn)
        else:
            say("    注意：後端暫時未接受這個設定碼。如果連結不能用，請重新貼上同一行指令。")
        link = f"{PAGE}#setup-{code}"
        say("\n最後一步：設定登入方法")
        say("用你日常使用的手機掃描 QR code，或者打開以下連結。連結 1 小時內有效，只可用一次，請不要轉發。\n")
        code = draw(qr(link))
        if code:
            say(code)
        say(link + "\n")
        say("打開後，按指示建立 passkey（Face ID 或指紋）和密碼。連結過期的話，重新貼上同一行指令就會有新的。")


def fingerprint():
    """部署內容的指紋。只涵蓋 Docker 建置實際用到的檔案，相同就不用再建置。"""
    total = hashlib.sha256()
    for path in sorted(HERE.rglob("*")):
        name = path.relative_to(HERE).as_posix()
        if path.is_file() and (name in ("Dockerfile", "package.json", "package-lock.json", "main.mjs") or name.startswith("lib/")):
            total.update(name.encode() + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return total.hexdigest()[:20]


# ---------------------------------------------------------------- 網絡


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def http(url, post=None, method=None, **headers):
    """回傳（代碼, 標頭, JSON 或 None）。連不上是 0。"""
    data = None if post is None else json.dumps(post).encode()
    headers = {k.replace("_", "-"): v for k, v in headers.items()} | ({"Content-Type": "application/json"} if data else {})
    try:
        try:
            reply = build_opener(NoRedirect()).open(Request(url, data=data, headers=headers, method=method), timeout=25)
        except HTTPError as e:
            reply = e
        with reply:
            code, head, raw = reply.status, reply.headers, reply.read(4_000_000)
    except (OSError, ValueError, HTTPException):
        return 0, {}, None
    try:
        body = json.loads(raw)
    except ValueError:
        body = None
    return code, head, body if isinstance(body, dict) else None


def try_key(key):
    """直接問 OpenAI 有哪些模型，不收費。回傳（ok／bad／unsure, 說明, 模型）。

    絕不顯示 OpenAI 的原文：401 的訊息會帶有部分金鑰。
    """
    code, _, body = http(OPENAI + "/v1/models", Authorization="Bearer " + key)
    error = (body or {}).get("error") or {}
    detail = f"{error.get('code')} {error.get('type')} {error.get('message')}".lower()
    if code == 200:
        return "ok", "", {m.get("id") for m in (body or {}).get("data", [])}
    if code == 401 and "ip" in re.split(r"[^a-z]+", detail) and "authorized" in detail:
        return "bad", "這條金鑰設了 IP 限制，雲端伺服器不能使用。請在 OpenAI 移除限制，或者建立另一條。", ()
    if code == 401:
        return "bad", "OpenAI 不接受這條金鑰。可能貼漏了字，或者金鑰已被刪除。請重新複製，或者建立新的：\nhttps://platform.openai.com/api-keys", ()
    if code == 403 and re.search(r"country|region|territory", detail):
        return "unsure", f"OpenAI 表示這部 Cloud Shell 所在的地區不受支援，所以未能核對金鑰。支援地區名單：\n{COUNTRIES}", ()
    if code == 403:
        return "bad", "這條金鑰的權限不足。請在 OpenAI 建立 Permissions 為 All 的金鑰：\nhttps://platform.openai.com/api-keys", ()
    if code == 429 and re.search(r"quota|credit|spend|usage_limit|billing", detail):
        return "unsure", "OpenAI 帳戶的餘額或用量上限已用完。金鑰可以先存起來，但要處理好才能使用 AI：\nhttps://platform.openai.com/settings/organization/billing", ()
    if code == 429:
        return "unsure", "OpenAI 表示要求太頻密，暫時未能核對金鑰。", ()
    return "unsure", f"暫時連不上 OpenAI（代碼 {code}），未能核對金鑰。", ()


def report_models(have):
    missing = False
    for title, wanted in MODELS:
        lack = [m for m in wanted if m not in have]
        missing = missing or bool(lack)
        say(f"    {title}：" + ("可用" if not lack else "名單上沒有 " + "、".join(lack)))
    if missing:
        say("    名單上沒有的模型，後端會改用同類的其他模型；整類都沒有，那項功能就用不到。")
        say("    可以在 OpenAI 核實機構，或者在專案設定開放模型：https://platform.openai.com/settings/organization/general")


def hidden(prompt):
    with warnings.catch_warnings():
        # 遮不住輸入時 getpass 只會警告，然後照樣顯示；寧可停下。
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            text = getpass.getpass(prompt)
        except getpass.GetPassWarning:
            raise Stop("這個畫面不能隱藏輸入，為免洩漏金鑰，已停止。請直接在 Cloud Shell 的終端執行。") from None
    return re.sub(r"\x1b\[20[01]~|\s", "", text)


def try_claude(key):
    """直接問 Anthropic 這條金鑰看不看得到要用的模型，不收費。同樣不顯示原文。"""
    code, _, body = http(f"{ANTHROPIC}/v1/models/{CLAUDE}", x_api_key=key, anthropic_version="2023-06-01")
    error = (body or {}).get("error") or {}
    detail = f"{error.get('type')} {error.get('message')}".lower()
    if code == 200:
        return "ok", "", ()
    if code == 401:
        return "bad", f"Anthropic 不接受這條金鑰。可能貼漏了字，或者金鑰已被刪除。請重新複製，或者建立新的：\n{CLAUDE_KEYS}", ()
    if code == 404:
        return "unsure", "金鑰有效，但帳戶看不到 Claude Opus 5.6。如果機構設定了不保留資料，要改成保留 30 天才可以用。", ()
    if code == 403 and re.search(r"country|region|territory|location|request not allowed", detail):
        return "unsure", "Anthropic 沒有接受這部 Cloud Shell 的連線，可能是地區限制，所以未能核對金鑰。支援地區名單：\nhttps://www.anthropic.com/supported-countries", ()
    if code == 403:
        return "bad", f"這條金鑰的權限不足。請建立另一條：\n{CLAUDE_KEYS}", ()
    if code == 429:
        return "unsure", "Anthropic 表示要求太頻密，暫時未能核對金鑰。", ()
    return "unsure", f"暫時連不上 Anthropic（代碼 {code}），未能核對金鑰。", ()


def paste(name, link, wrong, test, good):
    """在不顯示輸入的情況下讀一條金鑰，核對過才回傳。wrong(key)：不像這種金鑰的原因，像就回空字串。"""
    say(f"還沒有金鑰的話，在這裏建立：{link}")
    for _ in range(5):
        key = hidden(f"{name} 金鑰（不會顯示）：")
        key = re.sub(r"^(sk-.{16,}?)\1+$", r"\1", key)  # 畫面沒有反應，很多人會貼兩次
        bad = wrong(key)
        if bad:
            say(bad)
            continue
        say(f"向 {name} 核對金鑰（不收費）")
        state, text, have = test(key)
        if state == "ok":
            say("    金鑰有效（這一步查不到帳戶餘額）")
            good(have)
            return key
        say(text)
        if state == "unsure" and ask("仍然儲存這條金鑰並繼續？輸入 y 繼續，其他鍵重新輸入 > ") == "y":
            return key
    raise Stop(f"試了五次都未成功。請先到 {link} 核對金鑰。" + AGAIN)


def new_key():
    def wrong(key):
        if key.startswith("sk-ant-"):
            return "這是 Claude 的金鑰，不是 OpenAI 的。請到 OpenAI 複製，再貼一次。"
        return "" if re.fullmatch(r"sk-[\x21-\x7e]{16,400}", key) else "這不像 OpenAI 金鑰，它應該以 sk- 開頭。請重新複製整條再貼一次。"

    say("\n請貼上 OpenAI 金鑰（sk- 開頭），然後按 Enter。畫面不會顯示任何字，這是正常的。")
    return paste("OpenAI", "https://platform.openai.com/api-keys", wrong, try_key, report_models)


def new_claude():
    def wrong(key):
        if key.startswith("sk-ant-oat"):
            return "這是 Claude 訂閱（Pro 或 Max）的登入憑證，不是 API 金鑰，這裏不能用。請到上面的網址建立 API 金鑰。"
        if key.startswith("sk-ant-admin"):
            return "這是管理用的金鑰，權力太大，而且不能用來對話。請到上面的網址建立普通的 API 金鑰。"
        if "..." in key or "…" in key:
            return "這是金鑰清單的縮寫。請用建立時保存的完整金鑰，沒有保留的話可在 Claude Console 建立新金鑰。"
        # 個人金鑰與舊式工作區金鑰都要交給 Anthropic 核對，前綴只用來避免貼錯。
        if not re.fullmatch(r"sk-ant-(?:usr-|api)[\x21-\x7e]{16,400}", key):
            return "請確認貼上的是完整的 Claude Console API 金鑰（支援 sk-ant-usr- 或 sk-ant-api 開頭）。"
        return ""

    say("\n請貼上 Claude Console 的完整 API 金鑰（sk-ant-usr- 或 sk-ant-api 開頭），然後按 Enter。畫面不會顯示任何字，這是正常的。")
    say("Claude 的月費訂閱（Pro、Max）和 API 是分開的：這裏要用 API 金鑰，並且在 Claude Console 有餘額。")
    return paste("Claude", CLAUDE_KEYS, wrong, try_claude, lambda _: say("    Claude Opus 5.6：可用"))


# ---------------------------------------------------------------- QR code


def qr(text):
    """版本 5、糾錯等級 L、位元組模式（最多 106 個位元組）。回傳 37×37 的 0／1；太長回 None。"""
    raw, size = text.encode(), 37
    if len(raw) > 106:
        return None
    bits = f"0100{len(raw):08b}" + "".join(f"{b:08b}" for b in raw) + "0000"
    data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    data += [236, 17] * 54
    data = data[:108]

    # Reed–Solomon，26 個糾錯碼字，GF(256)，多項式 0x11D
    power = [1]
    for _ in range(254):
        power.append(power[-1] * 2 ^ (0x11D if power[-1] > 127 else 0))
    place = {v: i for i, v in enumerate(power)}

    def mul(a, b):
        return power[(place[a] + place[b]) % 255] if a and b else 0

    gen = [1]
    for i in range(26):
        gen = [a ^ mul(b, power[i]) for a, b in zip([*gen, 0], [0, *gen])]
    rest = data + [0] * 26
    for i in range(108):
        lead = rest[i]
        for j, c in enumerate(gen):
            rest[i + j] ^= mul(c, lead)
    stream = "".join(f"{b:08b}" for b in data + rest[108:]) + "0" * 7

    fixed = {}  # (行, 列) → 0／1：定位、校正、時序和格式資訊
    for top, left in ((0, 0), (0, size - 7), (size - 7, 0)):
        for r in range(-1, 8):
            for c in range(-1, 8):
                if 0 <= top + r < size and 0 <= left + c < size:
                    fixed[top + r, left + c] = int(max(abs(r - 3), abs(c - 3)) in (0, 1, 3))
    for r in range(-2, 3):
        for c in range(-2, 3):
            fixed[30 + r, 30 + c] = int(max(abs(r), abs(c)) != 1)
    for i in range(8, size - 8):
        fixed[6, i] = fixed[i, 6] = 1 - i % 2

    def build(mask):
        grid = dict(fixed)
        word = (1 << 3 | mask) << 10
        for i in range(14, 9, -1):
            word ^= (0x537 << i - 10) if word >> i & 1 else 0
        word = ((1 << 3 | mask) << 10 | word) ^ 0x5412
        first = [(8, c) for c in (0, 1, 2, 3, 4, 5, 7, 8)] + [(r, 8) for r in (7, 5, 4, 3, 2, 1, 0)]
        second = [(size - 1 - i, 8) for i in range(7)] + [(8, size - 8 + i) for i in range(8)]
        for i in range(15):
            grid[first[i]] = grid[second[i]] = word >> 14 - i & 1
        grid[size - 8, 8] = 1
        flip = (
            lambda r, c: (r + c) % 2, lambda r, c: r % 2, lambda r, c: c % 3, lambda r, c: (r + c) % 3,
            lambda r, c: (r // 2 + c // 3) % 2, lambda r, c: r * c % 2 + r * c % 3,
            lambda r, c: (r * c % 2 + r * c % 3) % 2, lambda r, c: ((r + c) % 2 + r * c % 3) % 2,
        )[mask]
        at, up = iter(stream), True
        for right in (*range(size - 1, 6, -2), 5, 3, 1):
            for r in range(size - 1, -1, -1) if up else range(size):
                for c in (right, right - 1):
                    if (r, c) not in grid:
                        grid[r, c] = int(next(at)) ^ (flip(r, c) == 0)
            up = not up
        return [[grid[r, c] for c in range(size)] for r in range(size)]

    def penalty(grid):  # 只取影響最大的兩項：長條和同色方塊
        lines = ["".join(map(str, row)) for row in (*grid, *zip(*grid))]
        runs = sum(len(m) - 2 for line in lines for m in re.findall(r"0{5,}|1{5,}", line))
        blocks = sum(grid[r][c] == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]
                     for r in range(size - 1) for c in range(size - 1))
        return runs + 3 * blocks + 40 * sum(line.count("10111010000") + line.count("00001011101") for line in lines)

    return min(map(build, range(8)), key=penalty)


def draw(grid):
    """用半格字符畫在終端，明確指定黑白，深色背景也掃得到。畫面太窄就不畫。"""
    if not grid or not sys.stdout.isatty() or shutil.get_terminal_size().columns < len(grid) + 8:
        return ""
    wide = len(grid) + 8
    rows = [[0] * wide] * 4 + [[0] * 4 + row + [0] * 4 for row in grid] + [[0] * wide] * 5
    tone = (231, 16)
    return "\n".join(
        "".join(f"\x1b[38;5;{tone[a]};48;5;{tone[b]}m▀" for a, b in zip(rows[i], rows[i + 1])) + "\x1b[0m"
        for i in range(0, len(rows) - 1, 2)
    )


# ---------------------------------------------------------------- 流程


def plan(cloud, unfinished):
    say(f"""
{'上次安裝未完成，會接着做。' if unfinished else ''}這個程式會在 Google Cloud 專案「{cloud.project}」（東京）建立：
  ・Cloud Run 服務 {NAME}　　AI 老師的後端
  ・Firestore 資料庫 {DB}　　登入資料和學習記錄
  ・Cloud Storage 儲存空間　　聲音、圖像和作業相片
  ・Secret Manager 兩項　　　 OpenAI 金鑰和伺服器秘密（之後可以再加 Claude 金鑰）
  ・兩個專用服務帳戶　　　　　只有運行和建置所需的權限
  ・Firebase 登入　　　　　　　用你的 Google 帳戶登入，只准你一個人

費用（估計，以帳單為準）
  ・Google Cloud：一個人日常使用，每月約 0 至 3 美元。沒有人使用時會自動停下。
  ・OpenAI：按用量收費，與 ChatGPT 訂閱分開。後端預設每月到 200 美元就停用 AI，可以更改。

使用地區
  ・OpenAI 的支援地區名單目前沒有香港。官方說明：在名單以外的地方使用或提供服務，
    帳戶可能被封鎖或暫停。名單：{COUNTRIES}""".rstrip())
    if cloud.number != NUMBER:
        say(f"""
注意：網頁對應的專案編號是 {NUMBER}，這個專案是 {cloud.number}。
  可以照樣安裝，但完成後要把後端網址告訴維護者，改好網頁設定才可以登入。""")
    say()
    confirm("")


def install(cloud, now):
    """首次安裝、接續安裝和更新都走這裏。"""
    cloud.enable()
    login = cloud.google(now)
    have = cloud.versions(KEY)
    if have and not (now and now.works):
        say(f"\n已經存有 OpenAI 金鑰（第 {have[0]} 版）。")
        if ask("直接按 Enter 沿用，輸入 n 換一條 > ") == "n":
            have = None
    if not have:
        cloud.put_secret(KEY, new_key())
        say("金鑰已存入 Secret Manager。之後約 5 至 10 分鐘不用再輸入，請讓這個畫面開着。\n")
    before = {k: now.env.get(k) for k in login} if now else {}
    now = cloud.deploy(cloud.prepare(), login)
    finish(cloud, now, login, before == login)


def finish(cloud, now, login, same=True):
    state = cloud.check(now)
    if login:
        if not state["google"]:
            raise Stop("後端未開啟 Google 登入。" + AGAIN)
        say("\n全部完成。金鑰和學習記錄沒有改動。" if same else
            f"\n全部完成。打開網站，按「用 Google 帳戶登入」，選 {login['OWNER_EMAIL']}。金鑰和學習記錄沒有改動。")
        say(PAGE if same else PAGE + "#login")
        if now.url != URL:
            say("\n網頁還未連到這個後端，所以暫時不能登入。請把以下網址告訴維護者：\n" + now.url)
    elif state["ready"]:
        say("\n全部完成。登入方法和學習記錄沒有改動。\n" + PAGE)
    else:
        cloud.invite(now)


def change_google(cloud, now):
    cloud.billing()
    cloud.enable()
    login = cloud.google(now, change=True)
    if not login:
        raise Stop("Google 登入未設定，現有的登入方法沒有改動。")
    finish(cloud, cloud.deploy(cloud.prepare(), login), login, False)


def change_key(cloud, now):
    key = new_key()
    cloud.enabled = True
    cloud.put_secret(KEY, key)
    keep = cloud.versions(KEY)[0]
    cloud.update(f"--update-secrets=OPENAI_API_KEY={KEY}:{keep}", what="未能換上新金鑰", note="更新")
    cloud.check(now)
    for old in cloud.versions(KEY):
        if old != keep:
            cloud.g("secrets", "versions", "disable", str(old), "--secret=" + KEY, what="未能停用舊金鑰")
    say("\n已換上新金鑰，雲端的舊金鑰已停用。請記得到 OpenAI 刪除舊金鑰：https://platform.openai.com/api-keys")


def change_claude(cloud, now):
    """加入或更換 Claude 金鑰。舊版本的後端不認得它，所以順便更新到最新版本。"""
    cloud.billing()
    key = new_claude()
    cloud.enable()
    cloud.put_secret(CLAUDE_KEY, key)
    say("金鑰已存入 Secret Manager。之後不用再輸入，請讓這個畫面開着。\n")
    keep = cloud.versions(CLAUDE_KEY)[0]
    now = cloud.deploy(cloud.prepare())
    if not cloud.check(now)["ready"] and not now.env.get("OWNER_EMAIL"):
        cloud.invite(now)
    old = [v for v in cloud.versions(CLAUDE_KEY) if v != keep]
    for v in old:
        cloud.g("secrets", "versions", "disable", str(v), "--secret=" + CLAUDE_KEY, what="未能停用舊金鑰")
    say("\nClaude 已經接上。打開網頁的「自我測試」，試一試「第二位老師 Claude」。\n" + PAGE + "#aitest")
    if old:
        say("雲端的舊金鑰已停用。請記得到 Claude Console 刪除舊金鑰：" + CLAUDE_KEYS)


def reset(cloud, now):
    if now.env.get("OWNER_EMAIL"):
        raise Stop("現在用 Google 帳戶登入，沒有設定連結。要換帳戶，請用 --google；懷疑有人登入過，在網站的「登入與安全」登出所有裝置。")
    say("\n重新設定登入")
    say("  ・會發出一條新的設定連結。完成新設定的一刻，舊的 passkey、舊密碼和所有裝置的登入都會移除。")
    say("  ・學習記錄、聲音和圖像全部保留。")
    say("  ・未完成新設定之前，舊的登入方法仍然有效。")
    confirm("")
    cloud.check(now)
    cloud.invite(now)


def limit(cloud, amount=None):
    if amount is None:
        amount = ask("每月 AI 費用上限（美元，1 至 5000）> ").lstrip("us$ ").replace(",", "")
    if not re.fullmatch(r"\d{1,4}(\.\d{1,2})?", str(amount)) or not 1 <= float(amount) <= 5000:
        raise Stop("上限要是 1 至 5000 之間的數字，例如 50。沒有做任何改動。")
    cloud.update(f"--update-env-vars=LIMIT_USD={amount},LIMIT_AT={int(time.time())}", what="未能更改上限", note="更新")
    say(f"\n每月上限已改為 {amount} 美元。這是後端的估算，實際收費以 OpenAI 和 Claude 的帳單為準。")
    say("建議同時在 OpenAI 設定每月硬上限：https://platform.openai.com/settings/organization/limits")


def status(cloud, now):
    say(f"\n網址：{now.url}" + ("" if now.url == URL else "（網頁還未連到這裏，請告訴維護者）"))
    say(f"金鑰：第 {now.key or '？'} 版")
    say("Claude：" + (f"已接上，金鑰第 {now.claude} 版" if now.claude else "未接上，可以選「加入或更換 Claude 金鑰」"))
    say(f"程式：{'最新' if now.source == fingerprint() else '有新版本，可以選「更新」'}")
    if now.env.get("LIMIT_USD"):
        say(f"部署時設定的每月上限：{now.env['LIMIT_USD']} 美元（網頁上較後更改的優先）")
    state = cloud.check(now)
    say("登入：" + ("Google 帳戶" if state["google"] else "passkey 和密碼，可以選「設定 Google 登入」" if state["ready"] else "未設定，請選「設定 Google 登入」"))


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Stop("看不懂這個指令。" + USAGE)


def go(argv):
    parser = Parser(add_help=False, allow_abbrev=False)
    parser.add_argument("--help", action="store_true")
    parser.add_argument("--project")
    only = parser.add_mutually_exclusive_group()
    for name in ("--update", "--key", "--claude", "--google", "--reset", "--status"):
        only.add_argument(name, action="store_true")
    only.add_argument("--limit")
    args = parser.parse_args(argv)
    if args.help:
        return say(USAGE)

    say("國語十六年　AI 老師後端\n")
    cloud = Cloud().choose(args.project)
    now = cloud.service()
    if not now or not now.works:
        if args.key or args.claude or args.google or args.reset or args.limit or args.status:
            raise Stop("後端還未安裝，或者上次更新未完成。請先不加參數執行一次。")
        cloud.billing()
        plan(cloud, bool(now))
        return install(cloud, now)
    pick = next((k for k in ("update", "key", "claude", "google", "reset", "limit", "status") if getattr(args, k)), None)
    if not pick:
        say("""已經安裝。請選擇：
  1　更新到最新版本
  2　更換 OpenAI 金鑰
  3　設定 Google 登入，或者換另一個 Google 帳戶
  4　更改每月費用上限
  5　檢查狀態
  6　加入或更換 Claude 金鑰（同時更新後端）
  0　離開""")
        pick = dict(zip("123456", ("update", "key", "google", "limit", "status", "claude"))).get(ask("輸入數字 > "))
        if not pick:
            raise Stop("已離開，沒有做任何改動。")
    if pick == "update":
        cloud.billing()
        install(cloud, now)
    elif pick == "limit":
        limit(cloud, args.limit)
    else:
        {"key": change_key, "claude": change_claude, "google": change_google, "reset": reset, "status": status}[pick](cloud, now)


def main(argv=None):
    echo(False)
    try:
        go(argv)
        return 0
    except Stop as e:
        say(f"\n{e}")
    except (KeyboardInterrupt, EOFError):
        say("\n已中止。已完成的步驟會保留，重新貼上同一行指令就會接着做。")
    except Exception as e:  # 不顯示內容，只留下能找到位置的線索
        spot = e.__traceback__
        while spot.tb_next:
            spot = spot.tb_next
        say(f"\n程式遇到未預料的情況。請把這一句告訴維護者：{type(e).__name__}，"
            f"{Path(spot.tb_frame.f_code.co_filename).name} 第 {spot.tb_lineno} 行。重新貼上同一行指令可以再試。")
    finally:
        echo(True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
