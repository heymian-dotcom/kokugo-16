"""假的 gcloud，供 test_setup.py 使用。狀態存在 $FAKE_HOME/state.json，用過的指令記在 calls.jsonl。

只記下經 stdin 傳入內容的雜湊，這樣測試可以搜查整個目錄，確定金鑰沒有落在任何檔案。
"""

import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path


def main(argv):
    home = Path(os.environ["FAKE_HOME"])
    path = home / "state.json"
    state = json.loads(path.read_text())
    words = [a for a in argv if not a.startswith("--")]
    flags = dict((a.split("=", 1) + [""])[:2] for a in argv if a.startswith("--"))
    data = sys.stdin.buffer.read() if "--data-file" in flags else b""
    with open(home / "calls.jsonl", "a") as log:
        log.write(json.dumps({"argv": argv, "data": hashlib.sha256(data).hexdigest() if data else ""}) + "\n")
    line = " ".join(words)
    project = flags.get("--project", "")

    def done(value=None, quiet=False):
        path.write_text(json.dumps(state))
        if not quiet:
            print(json.dumps(value if value is not None else {}))
        sys.exit(0)

    def fail(text):
        path.write_text(json.dumps(state))
        name = ".".join(w for w in words[:3] if re.fullmatch(r"[a-z-]+", w))
        sys.exit(f"ERROR: (gcloud.{name}) {text}")

    for rule in state["fail"]:
        if line.startswith(rule["cmd"]) and rule["times"]:
            rule["times"] -= 1
            fail(rule["err"])
    if state["hang"] and line.startswith(state["hang"]):
        (home / "hanging").touch()
        path.write_text(json.dumps(state))
        time.sleep(60)

    if line == "config get-value project":
        print(state["current"] or "(unset)")
        sys.exit(0)
    if line == "config get-value account":
        print(state["account"])
        sys.exit(0)
    if line == "auth print-access-token":
        print("ya29.fake-token")
        sys.exit(0)
    if line.startswith("projects describe"):
        for pid, number in state["projects"].items():
            if words[2] in (pid, number):
                done({"projectId": pid, "projectNumber": number, "lifecycleState": "ACTIVE", "name": "Study"})
        fail("[owner@example.com] does not have permission to access projects instance "
             f"[{words[2]}] (or it may not exist): The caller does not have permission")
    if line == "projects list":
        done([{"projectId": p, "projectNumber": n, "lifecycleState": "ACTIVE", "name": "Study"}
              for p, n in state["projects"].items()])
    if line.startswith("billing projects describe"):
        done({"billingEnabled": state["billing"]})
    if line.startswith("services enable"):
        if not state["billing"]:
            fail("FAILED_PRECONDITION: Billing account for project is not found. Billing must be enabled.")
        state["apis"] = sorted({*state["apis"], *words[2:]})
        time.sleep(float(os.environ.get("FAKE_ENABLE", 0)))  # 真的要等約一分鐘；測試「等候期間貼上」時才等
        done(quiet=True)

    api = {"run": "run", "secrets": "secretmanager", "firestore": "firestore", "iam": "iam"}.get(words[0])
    if api and api + ".googleapis.com" not in state["apis"]:
        fail(f"PERMISSION_DENIED: {api} API has not been used in project {project} before or it is disabled. "
             "reason: SERVICE_DISABLED")
    sa = [n + f"@{project}.iam.gserviceaccount.com" for n in state["sa"]]

    if line.startswith("iam service-accounts describe"):
        done({"email": words[3]}) if words[3] in sa else fail("NOT_FOUND: Unknown service account")
    if line.startswith("iam service-accounts create"):
        if words[3] in state["sa"]:
            fail("Resource in projects [x] is the subject of a conflict: Service account already exists.")
        state["sa"].append(words[3])
        done()
    if line == "firestore databases describe":
        done(state["db"]) if state["db"] else fail("NOT_FOUND: Project 'x' or database 'kokugo' does not exist.")
    if line == "firestore databases create":
        state["db"] = {"type": "FIRESTORE_NATIVE", "locationId": flags["--location"]}
        done()
    if line == "storage buckets list":
        done([{"name": n, "location": "ASIA-NORTHEAST1"} for n in state["buckets"]])
    if line.startswith("storage buckets create"):
        name = words[3][5:]
        if name in state["taken"]:
            fail(f"HTTPError 409: The requested bucket name is not available: {name}")
        state["buckets"][name] = sorted(flags)
        done()
    if line.startswith("storage buckets update"):
        done() if words[3][5:] in state["buckets"] else fail("not found: 404")
    if line.startswith("secrets create"):
        if words[2] in state["secrets"]:
            fail("ALREADY_EXISTS: Secret already exists")
        state["secrets"][words[2]] = []
        done()
    if line.startswith("secrets versions"):
        name = flags.get("--secret") or words[3]
        if name not in state["secrets"]:
            fail(f"NOT_FOUND: Secret [projects/1/secrets/{name}] not found.")
        rows = state["secrets"][name]
        if words[2] == "add":
            rows.append("ENABLED")
            done({"name": f"projects/1/secrets/{name}/versions/{len(rows)}"})
        if words[2] == "list":
            done([{"name": f"projects/1/secrets/{name}/versions/{i}", "state": s} for i, s in enumerate(rows, 1)])
        if words[2] == "disable":
            rows[int(words[3]) - 1] = "DISABLED"
            done()
    if "add-iam-policy-binding" in words:
        member = flags["--member"].removeprefix("serviceAccount:")
        if member not in sa or state["lag"]:
            state["lag"] = max(0, state["lag"] - 1)
            fail(f"INVALID_ARGUMENT: Service account {member} does not exist.")
        grant = [words[-1], member.split("@")[0], flags["--role"], flags.get("--condition", "")]
        if grant not in state["iam"]:
            state["iam"].append(grant)
        done({"bindings": []})

    if line.startswith("run services describe"):
        svc = state["service"]
        if not svc:
            fail("Cannot find service [kokugo-ai]")
        env = [{"name": k, "value": v} for k, v in svc["env"].items()]
        for k, v in svc["pins"].items():
            name, key = v.split(":")
            env.append({"name": k, "valueFrom": {"secretKeyRef": {"name": name, "key": key}}})
        number = state["projects"][project]
        done({
            "metadata": {"labels": svc["labels"], "annotations": {"run.googleapis.com/urls": json.dumps(
                [f"https://kokugo-ai-{number}.asia-northeast1.run.app", "https://kokugo-ai-abc123-an.a.run.app"])}},
            "spec": {"template": {"spec": {"serviceAccountName": svc["actor"], "containers": [{"env": env}]}}},
            "status": {"url": "https://kokugo-ai-abc123-an.a.run.app",
                       "conditions": [{"type": "Ready", "status": "True" if svc["works"] else "False"}]},
        })
    if line.startswith(("run deploy", "run services update")):
        pairs = lambda k: dict(p.split("=", 1) for p in flags.get(k, "").split(",") if p)  # noqa: E731
        if words[1] == "deploy":
            grants = {(t, who, role) for t, who, role, _ in state["iam"]}
            for need in (("kokugo-ai-openai", "kokugo-ai", "roles/secretmanager.secretAccessor"),
                         ("kokugo-ai-secret", "kokugo-ai", "roles/secretmanager.secretAccessor"),
                         (project, "kokugo-ai-build", "roles/run.builder"),
                         (project, "kokugo-ai", "roles/datastore.user")):
                if need not in grants:
                    fail(f"missing grant {need}")
            if "kokugo-ai-anthropic" in flags.get("--update-secrets", "") and ("kokugo-ai-anthropic", "kokugo-ai", "roles/secretmanager.secretAccessor") not in grants:
                fail("Permission denied on secret")
            state["service"] = state["service"] or {"env": {}, "pins": {}, "labels": {}, "works": True}
            state["service"]["actor"] = flags["--service-account"]
            state["service"]["works"] = not state["broken"]
            state["builds"] += 1
        svc = state["service"] or fail("Cannot find service")
        svc["env"] |= pairs("--update-env-vars")
        for gone in filter(None, flags.get("--remove-env-vars", "").split(",")):
            svc["env"].pop(gone, None)
        svc["pins"] |= pairs("--update-secrets")
        for gone in filter(None, flags.get("--remove-secrets", "").split(",")):
            svc["pins"].pop(gone, None)
        svc["labels"] |= pairs("--update-labels")
        for pin in svc["pins"].values():
            name, key = pin.split(":")
            if state["secrets"][name][int(key) - 1] != "ENABLED":
                fail("Permission denied on secret")
        if "--no-invoker-iam-check" in flags:
            state["walled"] = False
        done()
    if line.startswith("logging read"):
        print("error: something in the log\nowner@example.com did it")
        sys.exit(0)
    fail(f"假 gcloud 不認得：{line}")


if __name__ == "__main__":
    main(sys.argv[1:])
