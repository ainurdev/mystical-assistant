"""The desktop's own events, for the rows a phone makes of them.

    python3 -B contract/eventRows/real_events.py <a checkout at 89bc66d1>            compare
    python3 -B contract/eventRows/real_events.py <a checkout at 89bc66d1> --write    record

`samples.gen.ts` gets two things. SAMPLES: invented content that went through the bridge's own code
where that code can run alone (`made`), or was typed here in the shape of its literal (`typed`).
FIELDS: every field the source gives each event type, read from its dict literals, so a typed sample
can't have a field the desktop doesn't send.

No process, no connection, no chat: those raise. Everything lives in one temp folder with an empty HOME.
"""

import ast
import glob
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import types

args = [a for a in sys.argv[1:] if a != "--write"]
if not args:
    sys.exit("which checkout?")
root, here = os.path.abspath(args[0]), os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.TemporaryDirectory(prefix="mystical-events-")
home = os.path.realpath(tmp.name)
shop = os.path.join(home, "work", "shop")
for d in ("work/shop/docs", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=os.path.join(home, "work"),
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
time.tzset()


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import butler_activity, chatplan, gateway_tools, rules, runner, store  # noqa: E402

store.init()
made: dict = {}
typed: dict = {}


class Job:
    """As much of a turn as the code below touches: it keeps what is added."""

    def __init__(self):
        self.id, self.events, self.bg_tasks, self.bg_cmds, self.bash_cmds = "f1" * 16, [], {}, {}, {}

    def add(self, ev):
        self.events.append(ev)


def of(f) -> dict:
    job = Job()
    f(job)
    assert len(job.events) == 1, job.events
    return job.events[0]


# ── a plan ──────────────────────────────────────────────────────────────────
def plan(*rows):
    return {"steps": [{"id": f"s{i}", "title": t, "status": s, **more} for i, (t, s, more) in enumerate(rows, 1)]}


TITLES = ["Read how the basket adds up", "Round once, at the end", "Test the edge cases", "Check the receipt", "Write the note"]
first = plan(*[(t, "pending", {}) for t in TITLES])
later = plan((TITLES[0], "completed", {}), ("Round once, after the discount", "in_progress", {}),
             (TITLES[2], "pending", {"substeps": [{"title": "Empty", "status": "completed"}, {"title": "Free", "status": "pending"}]}),
             (TITLES[3], "skipped", {}), ("Tell the shop", "pending", {}))
later["steps"][4]["id"] = "s9"
made["plan"] = chatplan.event([], first)
made["plan_later"] = chatplan.event(first["steps"], later)


# ── checks: the process is a stand-in, the reading of its output is real ────
class Ended:
    """A process that is over."""


def checks(out: str, code: int, known=()):
    gateway_tools._read_checks = lambda _root: {"known": list(known)}
    gateway_tools._write_checks = lambda _root, _data: None
    gateway_tools._keep_log = lambda _cwd, cid, _out: f"/home/you/work/shop/.mystical/checks/{cid}.log"
    proc = Ended()
    proc.communicate, proc.returncode = lambda timeout=None: (out, ""), code
    ev = gateway_tools._run_checks_now({}, None, "python3 -m pytest tests/ -q", shop, False, shop, "chk-00000001", launch=lambda _start: proc)
    return {**ev, "ms": 42000}


BAD = ("FAILED tests/test_basket.py::test_total - assert 11.9 == 11.95\n"
       "FAILED tests/test_receipt.py::test_round\n2 failed, 118 passed, 3 skipped in 41.20s\n")
made["checks"] = checks("121 passed, 3 skipped in 40.02s\n", 0)
made["checks_failed"] = checks(BAD, 1, ["tests/test_receipt.py::test_round"])
made["checks_known"] = checks(BAD, 1, ["tests/test_receipt.py::test_round", "tests/test_basket.py::test_total"])
made["checks_code"] = checks("error: no such file\n", 2)

# ── a report ────────────────────────────────────────────────────────────────
REPORT = ("# Rounding in the basket\n\nThe total was rounded **for each line**.\n\n![before](shots/before.png)\n\n"
          "1. Add up first\n2. Round once\n\n<script>alert(1)</script>\n")
with open(os.path.join(shop, "docs", "rounding.md"), "w", encoding="utf-8") as f:
    f.write(REPORT)
gateway_tools.chat_images = types.SimpleNamespace(root_of=lambda _cwd: shop)
gateway_tools._cwd = lambda _s: shop
ask = {"path": "docs/rounding.md", "title": "Rounding in the basket", "summary": "Why the total was off by five cents, and what changed."}
made["report"] = of(lambda j: gateway_tools._report({"id": "a1" * 16, "origin": "dashboard"}, j, ask))
made["report_kept"] = of(lambda j: gateway_tools._report({"id": "a1" * 16, "origin": "node:laptop"}, j, ask))
made["offer"] = of(lambda j: gateway_tools._offer_review({}, j, {"title": "Review the rounding?", "detail": "Money, in four files.", "rounds": 2}))


# ── rules, and the Butler: both look for the turn that runs ─────────────────
def running(f) -> dict:
    job = Job()
    runner.live_job = lambda _sid: job
    f()
    assert len(job.events) == 1, job.events
    return job.events[0]


made["rule_blocked"] = running(lambda: rules._note({"id": "a"}, "protect_paths", "PreToolUse", "Edit", "blocked", "PRIVATE-PATH"))
made["rule_ask"] = running(lambda: rules._note({"id": "a"}, "destructive", "PreToolUse", "Bash", "ask", "PRIVATE-COMMAND"))
TASK = {"seq": 4, "title": "Rounding in the basket", "session": "b2" * 16, "project": "/shop"}


def butler(action, said="", **more):
    return {**running(lambda: butler_activity.note("b" * 32, action, TASK, said, **more)), "id": "a0000000001"}


CARD = {"questions": [{"header": "Basket", "question": "What should an empty basket show?"}]}
made["butler_started"] = butler("started", "Round once, at the end.\nThen run the tests.", after=3)
made["butler_held"] = butler("held", "Also check the receipt.")
made["butler_answered"] = butler("answered", by="butler", qa=butler_activity.answers(CARD, [{"header": "Basket", "labels": ["A short hint"], "notes": "One line"}]))
made["butler_failed"] = butler("failed", "Carry on.", what="message", error="That chat is archived.")


# ── what runs in the background, and a restart ──────────────────────────────
def background(end: str):
    job = Job()
    job.bash_cmds["u1"] = ("npm run build -- --watch",)
    runner._note_background(job, {"subtype": "task_started", "task_id": "bg1", "task_type": "local_bash", "tool_use_id": "u1", "description": "Build the shop"})
    if end == "expired":
        runner._drop_background(job, "expired")
    else:
        runner._note_background(job, {"subtype": "task_notification", "task_id": "bg1", "status": end, "summary": "Exit code 1"})
    return job.events


made["background"], made["background_failed"] = background("failed")
made["background_expired"] = background("expired")[1]


def declined(job):
    job.resume_state, job.close_stdin = "waiting", lambda: None
    runner._resume_declined(job)


made["resume"] = of(declined)

# ── typed here, in the shape of the source's own literals ───────────────────
HELPER = "c3" * 16
typed.update(
    retry={"type": "retry", "attempt": 1, "max": 10, "delay_ms": 2000, "error": "overloaded_error"},
    ratelimit={"type": "ratelimit", "status": "rejected", "error_code": None, "resets_at": 1798200000, "buy": None},
    switch={"type": "switch", "from": "Claude", "to": "Codex", "turns": 6, "whole": True},
    divider={"type": "divider", "text": "Mystical restarted. The run went on."},
    background_notify={"type": "background_set", "id": "bg1", "notify": True},
    background_cap={"type": "background_set", "cap": 1200},
    delegation={"type": "delegation", "session_id": HELPER, "name": "Rules", "brief": "Read every rule of the basket.\nList the ones that round.",
                "agent": "Codex", "profile": None, "write": False},
    merge={"type": "merge", "name": "Rules", "state": "merged", "session_id": HELPER},
    merge_conflict={"type": "merge", "name": "Rules", "state": "conflict"},
    figure={"type": "figure", "kind": "compare", "images": ["/up/f1/fig-1-before.png", "/up/f1/fig-1-after.png"], "caption": "The basket before and after", "ref": "v1"},
    design={"type": "design", "board": "basket", "title": "Empty basket", "pages": ["Hint", "Nothing"], "ref": "v2"},
    data={"type": "data", "view": "table", "title": "Costs by project", "caption": "November", "source": "ledger.csv", "as_of": "", "ref": "v3", "columns": [], "rows": []},
    browser={"type": "browser", "url": "https://shop.example/basket?ticket=abc123def456", "profile": "shop"},
    browser_mode={"type": "browser_mode", "mode": "native", "why": "The page needs a sign-in."},
    spinoffs={"type": "spinoffs", "card": "s1"},
    recommendations={"type": "recommendations", "card": "f1" * 16},
    computer={"type": "computer_state", "state": "driving", "apps": ["Numbers", "Notes"]},
    computer_stopped={"type": "computer_state", "state": "stopped", "by": "esc", "actions": 3},
    secret={"type": "secret_request", "request_id": "gw-000000000001", "name": "SHOP_TEST_KEY", "why": "The checkout test signs in with it."},
    secret_given={"type": "secret_answered", "request_id": "gw-000000000001", "given": True},
    proposal={"type": "permission", "request_id": "req-plan", "tool_name": "ExitPlanMode", "summary": "", "detail": "# Round once\n\n1. Add up the lines\n2. Round the total\n"},
)

# ── every field the source gives each type ──────────────────────────────────
fields: dict = {}
for path in sorted(glob.glob(os.path.join(root, "bridge", "*.py"))):
    with open(path, encoding="utf-8") as f:
        tree = ast.parse(f.read())
    for d in ast.walk(tree):
        if not isinstance(d, ast.Dict):
            continue
        keys = {k.value: v for k, v in zip(d.keys, d.values) if isinstance(k, ast.Constant)}
        t = keys.get("type")
        if isinstance(t, ast.Constant) and isinstance(t.value, str):
            fields.setdefault(t.value, set()).update(k for k in keys if isinstance(k, str))
# What those literals take in with ** or later: gateway._show_card, runner's retry and task, data_views' own body, a permission's detail.
CARD_OF = {"type", "request_id"}
MORE = {"retry": {"attempt", "max", "delay_ms", "error"}, "background": {"kind", "text", "command"}, "data": {"columns", "rows", "ref"},
        "permission": {"detail"}, "report": {"snapshot"}, "secret_request": {*CARD_OF, "name", "why"}, "secret_answered": {*CARD_OF, "given"}}
samples = {**made, **typed}
fields = {t: sorted(fields.get(t, set()) | MORE.get(t, set())) for t in sorted({e["type"] for e in samples.values()})}
fields["butler_activity"] = sorted({"type", *butler_activity.FIELDS})
for name, e in samples.items():
    extra = set(e) - set(fields[e["type"]])
    assert not extra, f"{name}: the desktop has no {sorted(extra)}"

out = ("/** Made by real_events.py from the desktop's own code at 89bc66d1. Invented content. DEVELOPMENT AND TESTS ONLY. */\n"
       "import type { RunEvent } from \"../../shared/node/wire.ts\";\n\nexport const SAMPLES = {\n"
       + "".join(f"  {k}: {json.dumps(v, ensure_ascii=False)},\n" for k, v in samples.items())
       + "} satisfies Record<string, RunEvent>;\n/** Those the bridge's own code made; the others were typed in its shape. */\n"
       f"export const MADE: readonly string[] = {json.dumps(list(made))};\nexport const FIELDS: Readonly<Record<string, readonly string[]>> = {{\n"
       + "".join(f"  {k}: {json.dumps(v)},\n" for k, v in fields.items()) + "};\n")
target = os.path.join(here, "samples.gen.ts")
if "--write" in sys.argv:
    with open(target, "w", encoding="utf-8") as f:
        f.write(out)
    print(f"recorded {len(made)} made and {len(typed)} typed events")
else:
    with open(target, encoding="utf-8") as f:
        if f.read() != out:
            sys.exit("samples.gen.ts isn't what this checkout makes")
    print(f"{len(made)} made and {len(typed)} typed events are as recorded")
