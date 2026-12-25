"""What the bridge's own handlers answer a phone about provider accounts.

    python3 -B contract/providers/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/providers/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes in one temp folder with an empty
HOME and invented accounts, and keeps the answers in answers.json; providers.check.ts holds the
client and the mock to them. An invented sign-in link, tokens and keys are there the whole time.
Whether an answer holds any of them is kept as yes or no (`tells`), for the two reads that are never
asked and for everything this part does ask, changes and refusals included. `first_read` shows what
the first read saves. `rests_on` holds what the review's words rest on, asked of the bridge's own
functions, with the start of a turn replaced by a note of the login it would go to.

Not real: the signature (the phone is let in by hand) and one login's last usage reading. Every
process and every connection raises, and is counted.
"""

import datetime
import io
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-providers-")
home = os.path.realpath(tmp.name)
for d in ("work/shop", "bin", "state", ".claude", ".mystical", "accounts/2", "accounts/3", "accounts/4"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=os.path.join(home, "work"),
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), GIT_LEVEL_FILE=os.path.join(home, "state", "git-level.json"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:INVENTED", DASH_TOKEN="invented", ALLOWED_CHAT_IDS="555",
    MYSTICAL_UX_DIR=os.path.join(home, "ux"), MCP_SERVERS="")
time.tzset()
KEY, LINK, TOKEN = "sk-INVENTED-KEY-ENDS-IN-WXYZ", "https://sign-in.invalid/oauth?state=INVENTED-STATE", "INVENTED-TOKEN"


def put(path, data):
    with open(os.path.join(home, path), "w", encoding="utf-8") as f:
        json.dump(data, f)


def who(email):
    return {"oauthAccount": {"emailAddress": email}}


token = {"claudeAiOauth": {"accessToken": TOKEN, "refreshToken": TOKEN, "expiresAt": 4102444800000, "subscriptionType": "max"}}
put(".claude.json", who("sam@one.invalid"))
put(".claude/.credentials.json", token)
put("accounts/2/.claude.json", who("work@one.invalid"))
put("accounts/2/.credentials.json", token)
put("accounts/3/.claude.json", who("work@two.invalid"))      # the same words before the @
put("accounts/3/.credentials.json", token)
put("accounts/4/.claude.json", who("old@one.invalid"))        # its sign-in is gone
put("accounts/accounts.json", {"2": {}, "3": {}, "4": {}})
put(".mystical/agent-accounts.json", {"accounts": [
    {"id": "a_key", "agent": "codex", "label": "build key", "kind": "key", "key": KEY},
    {"id": "a_home", "agent": "codex", "label": "second", "kind": "home"},
    {"id": "a_gem", "agent": "gemini", "label": "trial key", "kind": "key", "key": KEY}]})
for name in ("codex", "opencode"):                            # there, and never run
    with open(os.path.join(home, "bin", name), "w", encoding="utf-8") as f:
        f.write("#!/bin/false\n")
    os.chmod(os.path.join(home, "bin", name), 0o700)

went = []


def _nowhere(*_a, **_k):
    went.append("connection")
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    went.append("process")
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import accounts, acp_agents, config, ladder, node_peer, node_trust, profiles, queue_manager, runner, store, usage  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
acp_agents.remember_options("codex", None, [], None)          # as its last turn left it: signed in
acp_agents.remember_options("codex", "a_key", [], None)
real_cached, spent = usage.cached, accounts.credentials_path(3)
back = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=3)).isoformat()
usage.cached = lambda p=None: {"available": True, "seven_day": {"percent": 100, "resets_at": back}} if p == spent else real_cached(p)


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN, "Host": f"127.0.0.1:{config.DASH_PORT}", "Content-Length": str(len(body))}, box)
    if method == "GET":
        return h._get_api(u.path, parse_qs(u.query))
    h.rfile = io.BytesIO(body)
    h.do_POST()


class _Waiting:
    def url(self):
        return LINK


accounts._pending[5] = _Waiting()
log, texts = [], {"asked": "", "never": {}}


def holds(said):
    """What of the invented secrets is in an answer. A key's ends as acp_agents._mask cuts them."""
    return {"sign_in_link": "sign-in.invalid" in said or "INVENTED-STATE" in said, "part_of_a_key": "sk-" in said or KEY[-4:] in said,
            "a_token": TOKEN in said, "a_command": "app-server" in said or "npx" in said, "whole_email": ".invalid" in said}


def disk():
    """Everything saved: the database, and every other file."""
    import sqlite3
    db = os.path.join(home, "state", "bridge.db")
    c = sqlite3.connect(db)
    rows = list(c.iterdump())
    c.close()
    files = {}
    for at, _, names in os.walk(home):
        for n in names:
            if not n.startswith("bridge.db"):
                with open(os.path.join(at, n), "rb") as f:
                    files[os.path.join(at, n)] = f.read()
    return rows, files


def ask(name, method, sub, body=None, level="admin", kind="mine", keep=True):
    peer.update(level=level, kind=kind)
    box, raw = {}, json.dumps(body).encode() if body is not None else b""
    before = len(went)
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if keep:
        texts["asked"] += json.dumps(box.get("body"))
        log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box, "went_out": len(went) - before})
    return box


READ = "council/settings"
for lv in ("run", "work"):
    ask(f"{READ} at {lv}", "GET", READ, level=lv)
    ask(f"write at {lv}", "POST", "accounts", {"action": "disable", "slot": 2}, lv)
untouched = store.get_setting("council") is None              # also after the refusals above
ask(f"{READ} at admin", "GET", READ)
saved = json.loads(store.get_setting("council") or "null")
as_saved = disk()
ask("read again", "GET", READ)
first_read = {"nothing saved before it": untouched, "saves": saved, "the next read saves nothing": disk() == as_saved}
on_2 = profiles.create({"name": "On two", "account": "2"})["id"]
on_4 = profiles.create({"name": "On four", "account": "4"})["id"]
went_to = []
runner.start_streaming_job = lambda **k: went_to.append([k["account_slot"], k["runtime"]])


def queued(agent):
    """Where a queued prompt set to this login by hand goes: the login it names, or None for its chat's own."""
    queue_manager._default_run_fn(SimpleNamespace(**dict.fromkeys(
        ("chat_id", "prompt", "images", "project", "run_job_id", "model", "effort", "permission_mode", "session_id", "flow",
         "flow_by", "bold", "sent_by", "sent_why", "style", "created")), agent=agent))
    return went_to[-1]


def after_reset(pid):
    """Where a chat parked on login 2 goes on when the limit resets (limits.py takes the first of these)."""
    return profiles.resume_login({"id": "x", "profile_id": pid}, 2, "claude:2")[0]


def by_default():
    """The profile of a new chat where nobody picked a default: its login."""
    return (profiles.get(profiles.default_profile()) or {}).get("account")
ask("a guest with everything", "GET", READ, kind="guest")
runs_on_2 = {"agent": "claude", "account": "2", "profile_id": None, "model": None}
rests = {"refused while on": bool(profiles.refusal(runs_on_2, 555)), "a cut turn while on": ladder.same_agent("claude:2")[0],
         "a queued prompt while on": queued("claude:2")[0], "a new chat by default while on": by_default()}
ask("off", "POST", "accounts", {"action": "disable", "slot": 2})
ask("read after off", "GET", READ)
rests.update({"refused while off": bool(profiles.refusal(runs_on_2, 555)), "a cut turn while off": ladder.same_agent("claude:2")[0],
              "a queued prompt while off": queued("claude:2")[0], "a new chat by default while off": by_default(),
              "a parked chat while off": after_reset(on_2), "a parked chat without a profile while off": after_reset(None),
              "a parked chat moved to login 4 while off": after_reset(on_4),
              "a limit may move to it while off": accounts.pick(exclude=(1, 3, 4)) == 2, "its sign-in stays": usage.has_token(accounts.credentials_path(2)),
              "logins share the chats": "projects" in accounts.SHARED})
ask("off again", "POST", "accounts", {"action": "disable", "slot": 2})
ask("on", "POST", "accounts", {"action": "enable", "slot": 2})
ask("read after on", "GET", READ)
rests["a limit may move to it while on"] = accounts.pick(exclude=(1, 3, 4)) == 2
ask("the machine's own login", "POST", "accounts", {"action": "disable", "slot": 1})
ask("no such login", "POST", "accounts", {"action": "disable", "slot": 9})
ask("a number as text", "POST", "accounts", {"action": "disable", "slot": "2"})

# Whether anything a phone may read shows these. If not, there is no "before" to review.
before = ask("", "GET", READ, keep=False)["body"]
ask("", "POST", "accounts", {"action": "auto_switch", "slot": 2, "on": False}, keep=False)
ask("", "POST", "accounts", {"action": "order", "slots": [3, 2, 1, 4]}, keep=False)
ask("", "POST", "policy/default", {"policy": "auto"}, keep=False)
unseen = ask("", "GET", READ, keep=False)["body"] == before


# Another account signed in where login 2 was, with the same words before the @: as RE-LOGIN there, or a removal and a
# new login that takes the free number. And one with a name given to it. Nothing the phone reads may be thought to show it.
was = before["accounts"]
put("accounts/2/.claude.json", who("work@somebody-else.invalid"))
swapped = {"the same words before the @": ask("", "GET", READ, keep=False)["body"]["accounts"] == was}
put("accounts/2/.claude.json", who("somebody@else.invalid"))
swapped["other words before the @"] = ask("", "GET", READ, keep=False)["body"]["accounts"] == was
reg = accounts._load()
reg["2"]["alias"] = "work"
accounts._save(reg)
swapped["a given name, any email"] = ask("", "GET", READ, keep=False)["body"]["accounts"] == was
tells = {"everything this part asks": holds(texts["asked"])}
for sub in ("accounts", "acp/agents"):
    n = len(went)
    tells[sub] = {**holds(json.dumps(ask("", "GET", sub, keep=False)["body"])), "tries_to_reach_out": len(went) > n}
agents = {p["id"]: {"machine_login": not p["key_required"], "separate_login": bool(p["home_env"]) and not p["key_required"],
                    "api_key": bool(p["key_env"]), "sign_in_from_dashboard": bool(p.get("login_cmd"))} for p in acp_agents.PRESETS}

text = json.dumps(log, ensure_ascii=False)
assert re.search(r"back at \w{3} \d\d:\d\d", text), "the spent login's words changed"
got = json.loads(re.sub(r"back at \w{3} \d\d:\d\d", "back at Fri 14:30", text).replace(home, "/home/you"))
extra = {"tells": tells, "first_read": first_read, "a_swapped_account_looks_the_same": swapped, "switching_is_unseen": unseen, "agents": agents, "rests_on": rests}
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/providers/real_answers.py from the bridge\'s own handlers. Do not edit.",\n')
        f.writelines(f"{json.dumps(k)}: {json.dumps(v)},\n" for k, v in extra.items())
        f.write('"answers": [\n' + ",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, b in zip(want["answers"], got) if a != b] + [k for k, v in extra.items() if want[k] != v]
    assert not off and len(want["answers"]) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
