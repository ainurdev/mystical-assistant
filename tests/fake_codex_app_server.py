"""A scripted `codex app-server` for tests/test_codex_app.py (a script, not a test module).

Env FAKE_CODEX scripts it (JSON):
  models        model/list's data (default: two models, the first isDefault)
  signed_out    account/read says no account; account/login/start with an apiKey signs in
  resume_error  thread/resume answers this error message (e.g. "thread is archived")
  unarchive_ok  thread/unarchive then lets the resume through
  turn          steps for turn/start: {delta}, {reason}, {cmd, out, exit}, {file, diff},
                {approve: "command"|"file"|"permissions"} (waits for the reply, logs it),
                {sleep}, {wait_interrupt}, {wait_steer}, {usage}, {limits}, {plan}, {fail},
                {ask_input}, {compacted}, {reroute}, {mcp_starts}, {exit}
Messages received go to env FAKE_CODEX_LOG as JSON lines, the environ to LOG + ".env".
The argv goes to LOG + ".argv".
"""
import itertools
import json
import os
import sys
import threading
import time

S = json.loads(os.environ.get("FAKE_CODEX") or "{}")
LOG = os.environ.get("FAKE_CODEX_LOG")
cond = threading.Condition()
replies, flags = {}, {"interrupt": False, "signed_in": not S.get("signed_out"), "steer": [], "unarchived": False}
wlock, ids = threading.Lock(), itertools.count(1000)
THREAD, TURN = "thr-new", "turn-1"
if LOG:
    with open(LOG + ".env", "w") as f:
        json.dump(dict(os.environ), f)
    with open(LOG + ".argv", "w") as f:
        json.dump(sys.argv, f)
    if os.environ.get("CODEX_HOME"):
        with open(LOG + ".home", "w") as f:
            json.dump({"ls": sorted(os.listdir(os.environ["CODEX_HOME"])), "cwd": os.listdir("."),
                       "auth": os.path.realpath(os.path.join(os.environ["CODEX_HOME"], "auth.json"))}, f)


def send(**msg):
    with wlock:
        sys.stdout.write(json.dumps(msg) + "\n")
        sys.stdout.flush()


def note(method, params):
    send(method=method, params=params)


def ask(method, params):
    rid = next(ids)
    send(id=rid, method=method, params=params)
    with cond:
        cond.wait_for(lambda: rid in replies)
        return replies.pop(rid)


MODELS = S.get("models") or [
    {"id": "gpt-6.3-astra", "model": "gpt-6.3-astra", "displayName": "GPT-6.3-Astra", "hidden": False,
     "isDefault": False, "defaultReasoningEffort": "low",
     "supportedReasoningEfforts": [{"reasoningEffort": e} for e in ("low", "medium", "high", "xhigh", "max", "ultra")]},
    {"id": "gpt-6.2-sol", "model": "gpt-6.2-sol", "displayName": "GPT-6.2-Sol", "hidden": False,
     "isDefault": True, "defaultReasoningEffort": "medium",
     "supportedReasoningEfforts": [{"reasoningEffort": e} for e in ("low", "medium", "high")]},
    {"id": "gpt-secret", "model": "gpt-secret", "displayName": "Hidden", "hidden": True, "isDefault": False,
     "defaultReasoningEffort": "low", "supportedReasoningEfforts": []},
]


def item(kind, iid, **kw):
    return {"type": kind, "id": iid, **kw}


def run_turn(tid):
    note("turn/started", {"threadId": tid, "turn": {"id": TURN, "items": [], "status": "inProgress"}})
    status, error = "completed", None
    for i, st in enumerate(S.get("turn") or [{"delta": "done"}]):
        if flags["interrupt"]:
            status = "interrupted"
            break
        if "delta" in st:
            note("item/agentMessage/delta", {"threadId": tid, "turnId": TURN, "itemId": "m1", "delta": st["delta"]})
        elif "reason" in st:
            note("item/reasoning/summaryTextDelta", {"threadId": tid, "turnId": TURN, "itemId": "r1", "delta": st["reason"]})
        elif "cmd" in st:
            it = item("commandExecution", f"c{i}", command=st["cmd"], cwd="/w", status="inProgress",
                      aggregatedOutput=None, exitCode=None)
            note("item/started", {"threadId": tid, "turnId": TURN, "item": it})
            note("item/completed", {"threadId": tid, "turnId": TURN, "item": {
                **it, "status": "completed" if not st.get("exit") else "failed", "aggregatedOutput": st.get("out", ""),
                "exitCode": st.get("exit", 0), "durationMs": 5}})
        elif "file" in st:
            it = item("fileChange", f"f{i}", changes=[{"path": st["file"], "kind": {"type": "update", "move_path": None},
                                                         "diff": st.get("diff", "@@ -1 +1 @@\n-a\n+b")}], status="inProgress")
            note("item/started", {"threadId": tid, "turnId": TURN, "item": it})
            note("item/completed", {"threadId": tid, "turnId": TURN, "item": {**it, "status": "completed"}})
        elif "mcp" in st:
            it = item("mcpToolCall", f"x{i}", server="mystical", tool=st["mcp"], status="inProgress", arguments={"a": 1})
            note("item/started", {"threadId": tid, "turnId": TURN, "item": it})
            note("item/completed", {"threadId": tid, "turnId": TURN, "item": {
                **it, "status": "completed", "result": {"content": [{"type": "text", "text": "ok\nfine"}]}}})
        elif "approve" in st:
            method = {"command": "item/commandExecution/requestApproval", "file": "item/fileChange/requestApproval",
                      "permissions": "item/permissions/requestApproval"}[st["approve"]]
            params = {"threadId": tid, "turnId": TURN, "itemId": f"a{i}", "command": "git push",
                      "cwd": "/w", "reason": "needs ok", "permissions": {"network": {"enabled": True}, "fileSystem": None},
                      **(st.get("params") or {})}
            got = ask(method, params)
            with open(LOG + ".answers", "a") as f:
                f.write(json.dumps(got) + "\n")
        elif "mcp_approve" in st:
            # Codex's MCP tool approval: an elicitation whose _meta names the tool.
            got = ask("mcpServer/elicitation/request", {
                "threadId": tid, "turnId": TURN, "serverName": st["mcp_approve"], "environmentId": None,
                "mode": "form", "message": f"Allow {st['mcp_approve']} to run chat_plan?",
                "requestedSchema": {"type": "object", "properties": {}},
                "_meta": {"codex_approval_kind": "mcp_tool_call", "tool_name": "chat_plan",
                          "tool_params": {"action": "set"}, "persist": ["session", "always"]}})
            with open(LOG + ".answers", "a") as f:
                f.write(json.dumps(got) + "\n")
        elif "ask_input" in st:
            got = ask("item/tool/requestUserInput", {"threadId": tid, "turnId": TURN, "itemId": "q",
                                                     "questions": [], "isBlocking": True, "autoResolutionMs": None})
            with open(LOG + ".answers", "a") as f:
                f.write(json.dumps(got) + "\n")
        elif "unknown_request" in st:
            got = ask("thread/something/new", {})
            with open(LOG + ".answers", "a") as f:
                f.write(json.dumps(got) + "\n")
        elif "mcp_starts" in st:
            note("mcpServer/startupStatus/updated", {"name": st["mcp_starts"], "status": "starting", "error": None})
        elif "sleep" in st:
            time.sleep(st["sleep"])
        elif "wait_interrupt" in st:
            with cond:
                cond.wait_for(lambda: flags["interrupt"], timeout=st["wait_interrupt"])
        elif "wait_steer" in st:
            with cond:
                cond.wait_for(lambda: flags["steer"], timeout=st["wait_steer"])
            if flags["steer"]:
                note("item/agentMessage/delta", {"threadId": tid, "turnId": TURN, "itemId": "m2",
                                                 "delta": "steered:" + flags["steer"][0]})
        elif "usage" in st:
            note("thread/tokenUsage/updated", {"threadId": tid, "turnId": TURN, "tokenUsage": {
                "total": st.get("total") or {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
                "last": st.get("last") or {"inputTokens": st["usage"], "outputTokens": 10, "totalTokens": st["usage"] + 10},
                "modelContextWindow": 400000}})
        elif "limits" in st:
            note("account/rateLimits/updated", {"rateLimits": st["limits"]})
        elif "plan" in st:
            note("turn/plan/updated", {"threadId": tid, "turnId": TURN, "plan": st["plan"]})
        elif "compacted" in st:
            note("thread/compacted", {"threadId": tid, "turnId": TURN})
        elif "other_thread" in st:
            note("item/agentMessage/delta", {"threadId": "thr-sub", "turnId": "t9", "itemId": "z", "delta": "NOT MINE"})
        elif "fail" in st:
            status, error = "failed", {"message": st["fail"]}
            break
        elif "reroute" in st:
            note("model/rerouted", {"threadId": tid, "turnId": TURN, "toModel": st["reroute"]})
        elif "exit" in st:
            os._exit(st["exit"])
    if flags["interrupt"]:
        status = "interrupted"
    note("turn/completed", {"threadId": tid, "turn": {"id": TURN, "items": [], "status": status, "error": error}})


def handle(msg):
    method, mid, p = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if method == "initialize":
        return {"userAgent": "fake/0.177.4", "codexHome": S.get("home") or os.environ.get("CODEX_HOME") or "/x"}
    if method == "account/read":
        return {"account": {"type": "chatgpt"} if flags["signed_in"] else None, "requiresOpenaiAuth": True,
                "userId": None}
    if method == "account/login/start":
        if p.get("type") == "apiKey" and p.get("apiKey"):
            flags["signed_in"] = True
            return {"type": "apiKey"}
        raise ValueError("bad login")
    if method == "hooks/list":
        # The -c hooks on our own command line, untrusted until config/value/write says so.
        import tomllib
        out, args = [], sys.argv[1:]
        for i, a in enumerate(args):
            if a == "-c" and i + 1 < len(args) and args[i + 1].startswith("hooks."):
                key, value = args[i + 1].split("=", 1)
                event = key.split(".", 1)[1]
                for g, group in enumerate(tomllib.loads("v = " + value)["v"]):
                    for h, hook in enumerate(group["hooks"]):
                        k = f"/<session-flags>/config.toml:{event}:{g}:{h}"
                        out.append({"key": k, "source": "sessionFlags", "command": hook["command"],
                                    "currentHash": f"sha256:{abs(hash(hook['command']))}",
                                    "trustStatus": "trusted" if k in flags.get("trusted", ()) else "untrusted"})
        return {"data": [{"cwd": "/x", "hooks": out}]}
    if method == "config/value/write":
        flags.setdefault("trusted", set()).add(p["keyPath"].split('"')[1])
        return {"status": "ok"}
    if method == "model/list":
        return {"data": MODELS, "nextCursor": None}
    if method == "thread/start":
        # As the real one: the instruction files it read. "sources": null leaves the field out.
        own = os.path.join(os.environ.get("CODEX_HOME") or "/x", "AGENTS.md")
        said = S.get("sources", [own] if os.path.exists(own) else [])
        return {"thread": {"id": THREAD}, "model": p.get("model") or "gpt-6.2-sol",
                **({} if said is None else {"instructionSources": said})}
    if method == "thread/resume":
        if S.get("resume_error") and not (S.get("unarchive_ok") and flags["unarchived"]):
            raise RuntimeError(S["resume_error"])
        return {"thread": {"id": p["threadId"]}}
    if method == "thread/unarchive":
        flags["unarchived"] = True
        return {}
    if method == "turn/start":
        threading.Thread(target=run_turn, args=(p["threadId"],), daemon=True).start()
        return {"turn": {"id": TURN, "items": [], "status": "inProgress"}}
    if method == "thread/compact/start":
        def go():
            time.sleep(0.05)
            note("turn/started", {"threadId": p["threadId"], "turn": {"id": "turn-c", "items": [], "status": "inProgress"}})
            note("thread/compacted", {"threadId": p["threadId"], "turnId": "turn-c"})
            note("turn/completed", {"threadId": p["threadId"], "turn": {"id": "turn-c", "items": [], "status": "completed"}})
        threading.Thread(target=go, daemon=True).start()
        return {}
    if method == "turn/steer":
        with cond:
            flags["steer"].append(p["input"][0]["text"])
            cond.notify_all()
        return {"turnId": TURN}
    if method == "turn/interrupt":
        with cond:
            flags["interrupt"] = True
            cond.notify_all()
        return {}
    raise NotImplementedError(method)


def main():
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if LOG:
            with open(LOG, "a") as f:
                f.write(json.dumps(msg) + "\n")
        if "method" not in msg:                    # a reply to one of ours
            with cond:
                replies[msg["id"]] = msg.get("result", msg.get("error"))
                cond.notify_all()
            continue
        if "id" not in msg:
            continue                               # initialized and friends
        try:
            send(id=msg["id"], result=handle(msg))
        except NotImplementedError as e:
            send(id=msg["id"], error={"code": -32601, "message": f"unknown {e}"})
        except Exception as e:  # noqa: BLE001
            send(id=msg["id"], error={"code": -32600, "message": str(e)})


main()
