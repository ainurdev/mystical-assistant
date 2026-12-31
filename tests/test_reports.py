"""Reports (bridge/reports.py): which installs send a crash, what one carries,
and what it never carries. Each case is one bridge start in its own process
(tests/reports_child.py), sending to a fake Sentry receiver here.
"""

import gzip
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from bridge import config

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
    # The slow call is counted and sends nothing yet: all four are crashes.
    assert "bridge call: GET /local/slow/:id" in out["slow"]
    assert len(receiver.events) == 4, [_name(ev) or ev["exception"]["values"][-1]["value"] for ev in receiver.events]
    raw = b"".join(receiver.raw).decode()
    assert "second line" not in raw
    _no_leaks(receiver)


# --- how much, and never in the way ------------------------------------------------------

def test_no_more_than_20_crashes_a_day(receiver):
    out = _start(["dash21"], receiver.dsn, distinct=True)
    assert out["codes"] == [500] * 21
    assert len(receiver.events) == 20


def test_a_crash_goes_once_a_day_and_leaves_room_for_the_others(monkeypatch, tmp_path):
    """launchd starts a crashed bridge again after 5 s: counted in memory, or in the database that
    crashed it, one night of that is a month of reports. And sent every hour, one crash that kept
    coming back took all 20 of the day: every other one was dropped (2026-12-31)."""
    from bridge import reports, store

    def broken(*a):
        raise sqlite3.DatabaseError("database disk image is malformed")
    monkeypatch.setattr(store, "_connect", broken)
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    monkeypatch.setattr(reports, "_team", {"name": "mahzi"})
    clock = types.SimpleNamespace(time=lambda: 1_000_000.0)
    monkeypatch.setattr(reports, "time", clock)

    def crash(value="port in use", arrives=True):
        ev = reports._before_send({"message": value}, None)
        if ev and arrives:
            reports._arrived(ev)
        return ev is not None

    def hours(arrives):
        sent = []
        for quarter in range(72 * 4):                        # nothing is kept in memory: each is a new start
            clock.time = lambda: clock.start + quarter * 900
            sent += [quarter / 4] if crash(arrives=arrives) else []
        clock.start = clock.time() + 86400
        return sent
    clock.start = 1_000_000.0
    assert hours(arrives=True) == [0, 24, 48]
    # No network, a refusal, an answer that came too late, a bridge that ended first: nobody has confirmed
    # it, so it isn't lost for the day, and it isn't sent at every start either.
    assert hours(arrives=False) == list(range(72))
    refused = "claude exited 1\nAPI Error: 400 {request_id: req_011CXaaaa%d}"
    assert crash(refused % 1) and not crash(refused % 2)     # the same words under another id
    assert crash("claude exited 137") and crash("claude exited 143")
    tmp_path.chmod(0o500)
    assert not crash("the disk is full")                     # one that can't be counted would go at every start
    tmp_path.chmod(0o700)
    assert crash("the disk is full")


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

def _name(ev):
    return ev.get("logentry", {}).get("formatted") or ev.get("logentry", {}).get("message") or ev.get("message")


@pytest.fixture
def tally(monkeypatch, tmp_path):
    """The slow spots of a bridge in this process: `sent` holds its reports, `at(hours)` sets the clock."""
    from bridge import reports, selfupdate
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    sent, start = [], time.time()
    monkeypatch.setattr(reports, "_sdk", types.SimpleNamespace(capture_event=sent.append))
    monkeypatch.setattr(selfupdate, "BOOT_HEAD", RELEASE)
    now = types.SimpleNamespace(time=lambda: start, monotonic=time.monotonic)
    monkeypatch.setattr(reports, "time", now)
    return types.SimpleNamespace(sent=sent, at=lambda hours: setattr(now, "time", lambda: start + hours * 3600))


def _call(ms, path="/local/sessions", status=200):
    from bridge import reports
    reports.bridge_call("GET", path, status, ms / 1000)


def test_slow_spots_go_as_one_report_every_six_hours(tally):
    """One report per slow spot used up the month's 5,000 in three days (2026-12-24 to 27: 5,032
    of 5,039), and Sentry dropped every crash after that. The tally waits in a file, so a
    restart neither loses it nor sends it early."""
    from bridge import reports
    _call(700)
    _call(400)                                          # under the limit
    tally.at(5.9)
    _call(1900, status=500)
    _call(800, "/local/butler?session=7f3a9c01")
    assert tally.sent == []
    tally.at(6.1)
    _call(600, "/local/live")                           # the first after six hours sends what came before it
    [ev] = tally.sent
    assert ev["message"] == "slow spots: bridge" and ev["fingerprint"] == ["slow spots: bridge"]
    assert ev["level"] == "warning"
    assert ev["contexts"]["slow"] == {"hours": 6.1, "names": 2, "spots": [
        'bridge call: GET /local/sessions @0123456: 2 times, worst 1900 ms, average 1300 ms {"status": 500}',
        'bridge call: GET /local/butler @0123456: 1 time, worst 800 ms, average 800 ms {"status": 200}']}
    tally.at(12)
    _call(650)
    assert len(tally.sent) == 1                         # and it starts the next six
    reports._arrived(ev)
    tally.at(12.2)
    _call(650)
    assert _spots(tally.sent[1]) == ["GET /local/sessions @0123456", "GET /local/live @0123456"]
    tally.at(18.4)                                      # that one never arrived: it goes along with the next, no sooner
    _call(650, "/local/later")
    assert _spots(tally.sent[2]) == ["GET /local/sessions @0123456", "GET /local/live @0123456"]
    assert "2 times" in tally.sent[2]["contexts"]["slow"]["spots"][0] and len(tally.sent) == 3


def _spots(ev):
    return [s.split(": ")[1] for s in ev["contexts"]["slow"]["spots"]]


def test_each_line_names_the_build_it_was_slow_in(tally, monkeypatch):
    """What a fix is judged by. An update sends nothing early: a day of them would send one each."""
    from bridge import selfupdate
    _call(700)
    monkeypatch.setattr(selfupdate, "BOOT_HEAD", "f" * 40)
    _call(900)
    assert tally.sent == []
    tally.at(7)
    _call(900)
    assert _spots(tally.sent[0]) == ["GET /local/sessions @fffffff", "GET /local/sessions @0123456"]


def test_the_20_that_took_the_most_time_are_named(tally):
    for i in range(30):
        _call(600 + i, f"/local/route{chr(97 + i % 26)}{'x' * (i // 26)}")
    tally.at(7)
    _call(600)
    slow = tally.sent[0]["contexts"]["slow"]
    assert slow["names"] == 30 and len(slow["spots"]) == 20
    assert "worst 629 ms" in slow["spots"][0] and "worst 610 ms" in slow["spots"][-1]


def test_a_full_disk_sends_no_tally_and_breaks_no_request(tally, monkeypatch, tmp_path, capsys):
    _call(700)
    tally.at(7)
    tmp_path.chmod(0o500)
    _call(700)
    _call(700)
    assert tally.sent == []                             # or each slow call would send the same tally again
    assert "a slow spot wasn't counted" in capsys.readouterr().err
    tmp_path.chmod(0o700)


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
    assert receiver.events == [] and up["sent_on"] == []      # counted: six hours' go as one report
    spots = up["slow"]                                        # name: how many, the worst and the sum in ms, the worst one's detail
    calls = {n: s for n, s in spots.items() if n.startswith("bridge call:") and "/local/sessions" not in n}
    # A busy machine can take these over the limit; what is counted then fits what the caller waited, less the wait outside.
    for name, i, outside in [("fast", 4, 0), ("waits/:id", 8, 700), ("after/:id", 10, 0)]:
        if spot := calls.pop(f"bridge call: GET /local/{name}", None):
            assert 500 <= spot[1] <= up["calls"][i][1] * 1000 - outside + 10, name
    # streamed and long calls aren't counted
    assert sorted(calls) == ["bridge call: GET /local/both/:id", "bridge call: GET /local/slow/:id"]
    n, worst, total, detail = calls["bridge call: GET /local/slow/:id"]
    assert n == 2 and worst >= 600 and total >= 1200 and detail == {"status": 200}
    # The 0.4 s outside left out of what the caller waited, however slow the machine made the rest.
    assert 600 <= calls["bridge call: GET /local/both/:id"][1] <= up["calls"][9][1] * 1000 - 390
    # Each bridge start counts its start-up, with four phases.
    phases = spots["start-up: bridge"][3]["phases"]
    assert list(phases) == ["imports", "store", "servers listening", "first session list"]
    assert phases["imports"] <= phases["store"] <= phases["servers listening"] <= phases["first session list"]
    # A turn slow to start names what it waited on.
    n, worst, _, detail = spots["turn start"]
    assert n == 1 and worst >= 2200 and detail == {"waited_on": "starting Claude"}
    # And once they are due they go, stamped and scrubbed as a crash is, by the SDK's own thread.
    due = _start(["GET /local/slow/7f3a9c01?sleep=0.6", "GET /local/slow/9b2e4d07?sleep=0.6"], receiver.dsn, tally_every=0)
    [ev] = receiver.events
    assert _name(ev) == "slow spots: bridge" and ev["level"] == "warning" and ev["release"] == RELEASE
    assert ev["tags"]["side"] == "bridge" and ev["user"] == {"username": "mahzi"}
    assert ev["contexts"]["slow"]["spots"][0].startswith("bridge call: GET /local/slow/:id @0123456: 1 time, worst ")
    _no_leaks(receiver)
    assert due["flushed_on"] == [] and due["sent_on"] == ["sentry-sdk.BackgroundWorker"]
    for down in ("refusing", "hanging"):
        r = _Receiver(hang=down == "hanging")
        if down == "refusing":
            r.close()                       # nothing listens on that port now
        try:
            # The session list first, as up's did: it warms what a turn's start waits on (4.4 s cold, 2.2 warm).
            out = _start(["GET /local/sessions", "dash", SLOW, "turn"], r.dsn, flush=False, claude_bin=cli, tally_every=0)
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


def test_a_turn_quick_to_start_is_no_slow_spot(receiver, tmp_path):
    """A busy machine can take 2 s to start even this one. What is counted then must fit inside the
    whole turn as the child timed it: a wrong limit or a wrong measurement doesn't."""
    out = _start(["turn"], receiver.dsn, claude_bin=_cli(tmp_path, 0))
    assert out["turn_status"] == "done" and receiver.events == []
    for name, spot in out["slow"].items():
        assert name == "turn start"
        # 100 ms: the two times come from different clocks
        assert 2000 <= spot[1] <= out["turn_took"] * 1000 + 100
