"""Reports (bridge/reports.py): which installs send a crash, what one carries,
and what it never carries. Each case is one bridge start in its own process
(tests/reports_child.py), sending to a fake Sentry receiver here.
"""

import gzip
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
TEAM = {"name": "mahzi", "api_url": "https://api.rivendell.ainurhq.cloud", "token": "riv-PLANTED-token-123456"}
RELEASE = "0123456789abcdef0123456789abcdef01234567"
PLANT = {
    "local": "PLANTED-local-variable",
    "log": "PLANTED log line",
    "prompt": "fix the login page\nPLANTED second line of the prompt",
    "message": " | ".join([
        "dash test-dash-token", "bot https://api.telegram.org/bot12345:TESTTOKEN/getMe",
        "raw 12345:TESTTOKEN", "key sk-ant-oat01-PLANTEDabcdef1234567890",
        "gh ghp_PLANTEDaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "riv riv-PLANTED-token-123456",
        "Authorization: Bearer PLANTEDbearer.abc", "url https://example.com/cb?code=PLANTEDquery",
    ]),
}
_LEAKS = ("PLANTED", "test-dash-token", "TESTTOKEN")


class _Receiver:
    """Sentry's envelope endpoint, or one that never answers (hang)."""

    def __init__(self, hang=False):
        self.raw, self.events, self.hang, self.gate = [], [], hang, threading.Event()
        me = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                self.send_response(404)
                self.end_headers()

            def do_POST(self):
                if me.hang:
                    me.gate.wait(30)
                    return
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                enc = self.headers.get("Content-Encoding")
                if enc == "gzip":
                    body = gzip.decompress(body)
                elif enc == "br":   # sentry_sdk picks brotli wherever the module is installed
                    import brotli
                    body = brotli.decompress(body)
                me.raw.append(body)
                lines = body.decode().split("\n")
                for head, payload in zip(lines[1::2], lines[2::2]):
                    if json.loads(head).get("type") == "event":
                        me.events.append(json.loads(payload))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"{}")

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        self.dsn = f"http://publickey@127.0.0.1:{self.srv.server_address[1]}/1"

    def close(self):
        self.gate.set()
        self.srv.shutdown()


@pytest.fixture
def receiver():
    r = _Receiver()
    yield r
    r.close()


def _start(steps, dsn, instances=(TEAM,), python=sys.executable, env=None, **case):
    case.update(steps=steps, dsn=dsn, instances=list(instances), release=RELEASE, plant=PLANT)
    p = subprocess.run([python, os.path.join(HERE, "reports_child.py"), json.dumps(case)],
                       capture_output=True, text=True, timeout=90, env={**os.environ, **(env or {})})
    assert p.returncode == 0, p.stderr[-3000:]
    return json.loads(p.stdout.strip().splitlines()[-1])


def _no_leaks(receiver):
    raw = b"".join(receiver.raw).decode()
    assert not [s for s in _LEAKS if s in raw], raw[:4000]


# --- who sends -------------------------------------------------------------------

def test_anything_but_a_team_install_sends_nothing_and_never_loads_the_sdk(receiver):
    """No connection, a disabled one, another Rivendell, an opt-out, an empty DSN: each its own start.
    The first also runs a slow route: an off install times nothing either."""
    for instances, env, dsn in [((), {}, receiver.dsn),
                                (({**TEAM, "enable": False},), {}, receiver.dsn),
                                (({**TEAM, "api_url": "https://rivendell.example.com"},), {}, receiver.dsn),
                                ((TEAM,), {"MYSTICAL_SENTRY": "0"}, receiver.dsn),
                                ((TEAM,), {}, "")]:
        steps = ["status", "dash", "thread"] + (["GET /local/sessions", "GET /local/slow/7f3a9c01?sleep=0.6"] if not instances else [])
        out = _start(steps, dsn, instances, env=env)
        assert out["codes"] == [500]
        assert out["status"] == {"on": False}
        assert not out["booted"] and not out["sentry_imported"] and not out["vendor_on_path"], (instances, env, dsn)
    time.sleep(0.3)
    assert receiver.raw == []


def test_an_sdk_that_fails_to_start_leaves_the_bridge_up_with_reports_off(receiver, tmp_path):
    (tmp_path / "sentry_sdk").mkdir()
    (tmp_path / "sentry_sdk" / "__init__.py").write_text("raise ImportError('a bad vendor refresh')\n")
    out = _start(["status", "dash"], receiver.dsn, vendor=str(tmp_path))
    assert out["codes"] == [500] and out["status"] == {"on": False} and not out["vendor_on_path"]
    assert receiver.raw == []


# --- what a crash carries -----------------------------------------------------------

def test_crashes_from_a_route_the_mini_app_a_thread_and_a_turn_are_sent_once_and_scrubbed(receiver, tmp_path):
    cli = tmp_path / "claude"
    cli.write_text("#!/bin/sh\nsleep 0.2\necho 'Segfault in the CLI: last words' >&2\nexit 3\n")
    cli.chmod(0o755)
    out = _start(["status", "crumbs", "dash2", "mini", "thread", "blank", SLOW, "turn"], receiver.dsn,
                 outgoing=receiver.base + "/PLANTED-outgoing", claude_bin=str(cli))
    assert out["codes"] == [500, 500] and out["mini"] == 500
    assert out["handler_errors"] == 0                     # a blank request line is refused without a crash
    assert out["status"] == {"on": True, "dsn": receiver.dsn, "user": "mahzi",
                             "os": "macos" if sys.platform == "darwin" else out["status"]["os"]}
    for ev in receiver.events:
        assert ev["user"] == {"username": "mahzi"} and ev["release"] == RELEASE and ev["tags"]["side"] == "bridge"
    dash = [ev for ev in receiver.events if ev["tags"].get("route") == "GET /local/boom/:id"]
    assert len(dash) == 1                                 # the same crash twice in a minute sends one
    ev = dash[0]
    assert ev["tags"]["os"] == out["status"]["os"]
    frames = ev["exception"]["values"][-1]["stacktrace"]["frames"]
    assert frames[-1]["abs_path"] == os.path.join(HERE, "reports_child.py")   # full paths stay
    assert not ev.get("breadcrumbs") and not any("vars" in f for f in frames)
    [mini] = [ev for ev in receiver.events if ev["tags"].get("route") == "GET /boom/:id"]
    assert mini["tags"]["surface"] == "miniapp"
    values = [v["value"] for ev in receiver.events for v in (ev.get("exception") or {}).get("values", [])[-1:]]
    assert values.count("a bridge thread died") == 1
    # A turn that ends crashed sends its error and only the prompt's first line.
    assert out["turn_status"] == "error"
    [turn_ev] = [ev for ev in receiver.events if "turn" in (ev.get("contexts") or {})]
    assert "Segfault in the CLI" in _name(turn_ev)
    turn = turn_ev["contexts"]["turn"]
    assert turn["prompt"] == "fix the login page"
    assert turn["session"] == out["session"] and turn["project"] == "p-crash"
    assert turn["model"] == "claude-test-model" and turn["account"] == "default"
    # A busy machine adds slow spots of its own (any request here can take over 0.5 s); SLOW is one every time.
    slow = _slow_spots(receiver)
    assert "bridge call: GET /local/slow/:id" in [_name(ev) for ev in slow]
    crashes = [ev for ev in receiver.events if ev not in slow]
    assert len(crashes) == 4, [_name(ev) or ev["exception"]["values"][-1]["value"] for ev in crashes]
    raw = b"".join(receiver.raw).decode()
    assert "second line" not in raw
    _no_leaks(receiver)


# --- how much, and never in the way ------------------------------------------------------

def test_no_more_than_100_reports_an_hour(receiver):
    out = _start(["dash101"], receiver.dsn, distinct=True)
    assert out["codes"] == [500] * 101
    assert len(receiver.events) == 100


def _python310():
    found = shutil.which("python3.10")
    if not found and shutil.which("uv"):
        p = subprocess.run(["uv", "python", "find", "3.10"], capture_output=True, text=True)
        found = p.stdout.strip() if p.returncode == 0 else None
    return found


def test_the_vendored_sdk_imports_and_sends_under_python_3_10(receiver):
    py = _python310()
    if not py:
        pytest.skip("no Python 3.10 here")
    out = _start([], receiver.dsn, python=py, sdk_only=True)
    assert out == {"booted": True, "python": [3, 10]}
    [ev] = receiver.events
    assert ev["exception"]["values"][-1]["value"] == "sent from an older Python"


# --- slow spots ----------------------------------------------------------------------

def _slow_spots(receiver):
    return [ev for ev in receiver.events if ev["tags"].get("kind") == "slow spot"]


def _name(ev):
    return ev.get("logentry", {}).get("formatted") or ev.get("logentry", {}).get("message") or ev.get("message")


def test_a_long_poll_an_agents_tool_call_and_a_server_start_are_untimed(monkeypatch):
    # In this process, off the rule itself: the child can slow only GET routes of the page.
    from bridge import reports
    sent = []
    monkeypatch.setattr(reports, "_sdk", object())
    monkeypatch.setattr(reports, "_slow", lambda name, *a, **k: sent.append(name))
    for method, path in [("GET", "/local/runs/0123456789abcdef?wait=25"), ("POST", "/local/gateway"),
                         ("POST", "/local/server"), ("POST", "/local/git/worktree/remove"),
                         ("POST", "/local/git/worktree"), ("POST", "/local/computer/app"),
                         ("GET", "/local/complete/symbols?project=/x"), ("GET", "/local/runs")]:
        reports.bridge_call(method, path, 200, 30.0)
    # The list of runs waits on nothing. The composer's symbol scan is no wait either: a regex
    # over every source file on the bridge's own CPU (232 of its 246 ms here), which slows the
    # calls beside it; 8 of its 13 reports sat in the same seconds as other slow calls.
    assert sent == ["bridge call: GET /local/complete/symbols", "bridge call: GET /local/runs"]


def test_gh_rivendell_and_the_weather_service_are_waits_outside_the_bridge(monkeypatch):
    import types
    import urllib.request
    from bridge import github, reports, rivendell, weather

    def run(*a, **k):
        time.sleep(0.05)
        return types.SimpleNamespace(returncode=0, stdout="", stderr="")

    class Answer:
        def __enter__(self):
            time.sleep(0.05)
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b"{}"

    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **k: Answer())
    reports.take_outside()
    github._run("git", "status")
    assert reports.take_outside() == 0                        # git is the bridge's own work
    github._run("gh", "pr", "view")
    assert reports.take_outside() >= 0.05
    weather._get_json("https://weather.test/now")
    assert reports.take_outside() >= 0.05
    rivendell.Worker._api(types.SimpleNamespace(api_url="https://rivendell.test", token="t"), "/plugin/x")
    assert reports.take_outside() >= 0.05


def _cli(tmp_path, wait):
    cli = tmp_path / "claude"
    cli.write_text("#!/bin/sh\n"
                   f"sleep {wait}\n"
                   """echo '{"type":"system","subtype":"init"}'\n"""
                   """echo '{"type":"result","subtype":"success","result":"ok","num_turns":1}'\n""")
    cli.chmod(0o755)
    return str(cli)


SLOW = "GET /local/slow/7f3a9c01?sleep=0.6"


def test_slow_spots_and_a_dead_receiver_never_slowing_a_request_or_a_turn(receiver, tmp_path):
    """One start, receiver up, times everything; two more, its receiver refusing then hanging,
    must be no slower. A wait outside the bridge (gh, Rivendell, the weather service, a login's
    meter through the CLI) leaves the request's time: about 110 of the reports of 2026-11-25
    and 26 were such reads, as slow as the network."""
    cli = _cli(tmp_path, 2.2)
    up = _start(["GET /local/sessions", "GET /local/sessions", SLOW, "GET /local/slow/9b2e4d07?sleep=0.6",
                 "GET /local/fast?sleep=0", "GET /local/stream/session/abc123def?sleep=0.7",
                 "GET /local/graph/explain?sleep=0.7", "GET /local/storage?sleep=0.7",
                 "GET /local/waits/7f3a9c01?outside=0.7", "GET /local/both/7f3a9c01?outside=0.4&sleep=0.6",
                 "GET /local/after/7f3a9c01?sleep=0.3", "turn"], receiver.dsn, claude_bin=cli)
    assert {c for c, _ in up["calls"][2:]} == {200} and up["turn_status"] == "done"
    spots = _slow_spots(receiver)
    calls = {_name(ev): ev for ev in spots if _name(ev).startswith("bridge call:") and "/local/sessions" not in _name(ev)}
    # A busy machine can take these over the limit; a report of that fits what the caller waited, less the wait outside.
    for name, i, outside in [("fast", 4, 0), ("waits/:id", 8, 700), ("after/:id", 10, 0)]:
        if ev := calls.pop(f"bridge call: GET /local/{name}", None):
            assert 500 <= ev["contexts"]["slow"]["ms"] <= up["calls"][i][1] * 1000 - outside + 10, name
    # one per slow name in ten minutes; streamed and long calls send nothing
    assert sorted(calls) == ["bridge call: GET /local/both/:id", "bridge call: GET /local/slow/:id"]
    assert [_name(ev) for ev in spots].count("bridge call: GET /local/slow/:id") == 1
    ev = calls["bridge call: GET /local/slow/:id"]
    assert ev["level"] == "warning" and ev["contexts"]["slow"]["status"] == 200
    assert ev["contexts"]["slow"]["ms"] >= 600
    assert ev["tags"]["side"] == "bridge" and ev["user"] == {"username": "mahzi"}
    # The 0.4 s outside left out of what the caller waited, however slow the machine made the rest.
    assert 600 <= calls["bridge call: GET /local/both/:id"]["contexts"]["slow"]["ms"] <= up["calls"][9][1] * 1000 - 390
    # Each bridge start sends its start-up, with four phases (a busy machine adds a bridge call).
    [ev] = [e for e in spots if _name(e) == "start-up: bridge"]
    phases = ev["contexts"]["slow"]["phases"]
    assert list(phases) == ["imports", "store", "servers listening", "first session list"]
    assert phases["imports"] <= phases["store"] <= phases["servers listening"] <= phases["first session list"]
    # A turn slow to start sends turn start, naming what it waited on.
    [ev] = [e for e in spots if _name(e) == "turn start"]
    slow = ev["contexts"]["slow"]
    assert slow["waited_on"] == "starting Claude" and slow["ms"] >= 2200
    assert slow["session"] == up["session"] and slow["project"] == "p-crash"
    assert slow["prompt"] == "fix the login page"
    _no_leaks(receiver)
    assert up["flushed_on"] == [] and up["sent_on"] == ["sentry-sdk.BackgroundWorker"]
    for down in ("refusing", "hanging"):
        r = _Receiver(hang=down == "hanging")
        if down == "refusing":
            r.close()                       # nothing listens on that port now
        try:
            # The session list first, as up's did: it warms what a turn's start waits on (4.4 s cold, 2.2 warm).
            out = _start(["GET /local/sessions", "dash", SLOW, "turn"], r.dsn, flush=False, claude_bin=cli)
        finally:
            r.close()
        assert out["booted"] and out["codes"] == [500] and out["slowest"] < 10, down      # the hanging one holds on for 30 s
        assert out["turn_status"] == "done"
        assert out["calls"][1][1] < up["calls"][2][1] + 10, down
        # No request or turn sent a report itself or waited for one: only the SDK's own thread did.
        assert out["flushed_on"] == [] and set(out["sent_on"]) <= {"sentry-sdk.BackgroundWorker"}, down


def test_a_start_never_reads_the_developers_own_claude_transcripts():
    """reports_child imports conftest: its first session list scanned the real ~/.claude/projects
    (929 transcripts, 2.9 s on 2026-12-18) and timed out its 10 s GET under load."""
    from bridge import machine, transcript_jsonl
    real = os.path.expanduser("~/.claude")
    assert not transcript_jsonl.PROJECTS_DIR.startswith(real)
    assert not machine.PROJECTS_DIR.startswith(real)


def test_a_turn_quick_to_start_sends_nothing(receiver, tmp_path):
    """A busy machine can take 2 s to start even this one. A report of that must fit inside the whole
    turn as the child timed it: a wrong limit or a wrong measurement doesn't."""
    out = _start(["turn"], receiver.dsn, claude_bin=_cli(tmp_path, 0))
    assert out["turn_status"] == "done"
    for ev in receiver.events:
        assert _name(ev) == "turn start"
        # 100 ms: the two times come from different clocks
        assert 2000 <= ev["contexts"]["slow"]["ms"] <= out["turn_took"] * 1000 + 100
