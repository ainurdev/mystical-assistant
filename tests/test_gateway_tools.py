"""The Mystical tools beyond the basics (bridge/gateway_tools.py)."""
import base64
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time

import pytest

from bridge import (chat_search, config, experimental, gateway, gateway_tools as gt, profiles, project_config, runner,
                    store, timed_waits)

store.init()
CHAT = config.DASH_CHAT_ID
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


class FakeJob:
    def __init__(self, sid):
        self.id, self.store_session_id, self.chat_id = f"j{time.time_ns()}", sid, CHAT
        self.events, self.pending, self.tg_live = [], [], False
        self.status = "running"
        self.exited = threading.Event()

    def add(self, ev):
        self.events.append(ev)

    def add_pending(self, e):
        self.pending.append(e)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    monkeypatch.setattr(project_config, "_PATH", str(tmp_path / "pc.json"))
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path))
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "up"))
    monkeypatch.setattr(timed_waits, "_path", lambda: str(tmp_path / "tw.json"))
    monkeypatch.setattr(timed_waits, "_waits", {})
    monkeypatch.setattr(timed_waits, "_loaded", False)
    monkeypatch.setattr(timed_waits, "_ensure_thread", lambda: None)
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    experimental.set_enabled(True)


_template = []


def _repo(path):
    """A one-commit repo ignoring .env at `path`: a copy of one built once per process."""
    if not _template:
        src = os.path.join(tempfile.mkdtemp(), "repo")
        os.makedirs(src)
        subprocess.run(["git", "init", "-q", src], check=True)
        subprocess.run(["git", "-C", src, "config", "user.email", "t@t"], check=True)
        subprocess.run(["git", "-C", src, "config", "user.name", "t"], check=True)
        with open(os.path.join(src, ".gitignore"), "w") as f:
            f.write(".env\n")
        subprocess.run(["git", "-C", src, "add", "."], check=True)
        subprocess.run(["git", "-C", src, "commit", "-qm", "x"], check=True)
        _template.append(src)
    shutil.copytree(_template[0], str(path), symlinks=True)
    subprocess.run(["git", "-C", str(path), "update-index", "-q", "--refresh"], check=False)
    return path


def _session(tmp_path, agent="claude"):
    r = _repo(tmp_path / "proj")
    pid = profiles.create({"name": f"P{time.time_ns()}", "agent": agent})["id"] if agent != "claude" else None
    return store.create_session(CHAT, "/proj", cwd=str(r), profile_id=pid), r


def text(res):
    return res["content"][0]["text"]


# ---- what's listed ----------------------------------------------------------------

def test_rare_tools_stay_behind_find_tools_and_are_still_callable(tmp_path, monkeypatch):
    s, _ = _session(tmp_path)
    listed = gateway.tool_names(s)
    assert {"show_image", "run_checks", "drive_page", "find_tools"} <= listed
    assert not listed & {"search_chats", "request_secret", "wait_for"}
    tok = gateway.issue(s["id"])
    out, _ = gateway.handle(tok, "tools/call", {"name": "find_tools", "arguments": {"server": "mystical"}})
    assert "request_secret" in text(out) and "search_chats" in text(out)
    # Called directly or through call_tool, it runs.
    res, _ = gateway.handle(tok, "tools/call", {"name": "search_chats", "arguments": {"query": "zzzzz"}})
    assert text(res) == "Nothing matches."
    res, _ = gateway.handle(tok, "tools/call", {"name": "call_tool", "arguments": {"server": "mystical", "tool": "search_chats", "arguments": {"query": "zzzzz"}}})
    assert text(res) == "Nothing matches."
    # Claude has its own screenshot; an agent gets this one.
    res, _ = gateway.handle(tok, "tools/call", {"name": "screenshot", "arguments": {"url": "http://x"}})
    assert res.get("isError")
    out, _ = gateway.handle(tok, "tools/list", {})
    up_front = {t["name"] for t in out["tools"] if (t.get("_meta") or {}).get("anthropic/alwaysLoad")}
    assert up_front == {"run_checks", "drive_page"}         # only these load up front


# ---- figures ----------------------------------------------------------------------

def test_show_image_requires_a_caption_copies_into_uploads_and_reaches_telegram_only_from_there(tmp_path, monkeypatch):
    from bridge import telegram, tgtopics
    sent = []
    monkeypatch.setattr(telegram, "send_photo", lambda chat, p, caption="", thread=None: sent.append((p, caption)))
    monkeypatch.setattr(tgtopics, "thread_for", lambda c, s: None)
    s, r = _session(tmp_path)
    job = FakeJob(s["id"])
    (r / "a.png").write_bytes(PNG)
    assert gt.call(s, job, "show_image", {"path": str(r / "a.png")}).get("isError")
    assert gt.call(s, job, "show_image", {"path": str(r / "nope.png"), "caption": "x"}).get("isError")
    (r / "x.svg").write_text("<svg/>")
    assert gt.call(s, job, "show_image", {"path": str(r / "x.svg"), "caption": "x"}).get("isError")
    assert not gt.call(s, job, "show_image", {"path": str(r / "a.png"), "caption": "The fix  works"}).get("isError")
    ev = job.events[-1]
    assert ev["type"] == "figure" and ev["kind"] == "shown" and ev["caption"] == "The fix works"
    assert ev["images"][0].startswith(str(tmp_path / "up")) and open(ev["images"][0], "rb").read() == PNG
    (r / "c.png").write_bytes(PNG)
    gt.call(s, job, "compare_images", {"before": str(r / "a.png"), "after": str(r / "c.png"), "caption": "Now aligned"})
    assert job.events[-1]["kind"] == "compare" and len(job.events[-1]["images"]) == 2   # both, in order
    assert not sent
    job.tg_live = True                       # the chat started on Telegram
    gt.call(s, job, "show_image", {"path": str(r / "a.png"), "caption": "y"})
    assert sent and sent[0][1] == "y"


def test_show_diff_puts_a_diff_on_the_turn_and_says_what_it_holds(tmp_path):
    s, _ = _session(tmp_path)
    job = FakeJob(s["id"])
    said = text(gt.call(s, job, "show_diff", {"title": "The retry fix", "path": "a.py", "language": "python",
                                             "old": "x = 1\ny = 2\n", "new": "x = 1\ny = 3\nz = 4\n",
                                             "comments": [{"at": "2:5", "text": "was 2"}]}))
    ev = job.events[-1]
    assert ev["type"] == "data" and ev["view"] == "diff" and ev["files"][0]["path"] == "a.py"
    assert "a diff, The retry fix: 1 file, +2 −1, 1 comment" in said and "[[view:" in said
    assert gt.call(s, job, "show_diff", {"title": "T"}).get("isError")
    assert "show_diff" in {t["name"] for t in gt.CORE_ALL}


# ---- checks -------------------------------------------------------------------------

PYTEST_OUT = """FAILED tests/a.py::one - boom
FAILED tests/b.py::two - boom
2 failed, 30 passed, 1 skipped in 1.2s
"""


def test_parse_pytest_and_others():
    got = gt.parse_output(PYTEST_OUT)
    assert (got["passed"], got["failed"], got["skipped"]) == (30, 2, 1)
    assert got["failures"] == ["tests/a.py::one", "tests/b.py::two"]
    assert gt.parse_output("Tests: 1 failed, 4 passed\n  FAIL src/x.test.ts\n")["failures"] == ["src/x.test.ts"]
    assert gt.parse_output("--- FAIL: TestX (0.1s)\n")["failures"] == ["TestX"]
    assert gt.parse_output("all good")["passed"] is None


def _counts(out):
    got = gt.parse_output(out)
    return got["passed"], got["failed"], got["skipped"]


def _node(passed, failed=0, cancelled=0, skipped=0, mark="ℹ"):
    rows = (("tests", passed + failed + cancelled + skipped), ("suites", 0), ("pass", passed), ("fail", failed),
            ("cancelled", cancelled), ("skipped", skipped), ("todo", 0), ("duration_ms", 466.97))
    return "".join(f"{mark} {k} {n}\n" for k, n in rows)


def test_counts_come_from_summary_lines_never_from_what_a_check_prints():
    printed = ('ok - vitest: its Tests line — got ["tests 1 failed, 12 passed err"]\n'
               "ok - line: 9 test runs: 8 passed · 1 build\nTEST tests/a.py::test_x[echo 1 failed; false]\n")
    assert _counts(printed) == (None, None, None)
    # The run this came from: dashboard check && Mini App check && pytest, all green.
    green = printed + _node(252) + printed + _node(38) + "13 passed in 0.41s\n" + printed
    assert _counts(green) == (303, None, None) and gt.parse_output(green)["failures"] == []


def test_node_test_counts_and_names():
    out = ("✔ fine (2.4ms)\n\x1b[31m✖ breaks (here) \x1b[90m(0.68ms)\x1b[39m\x1b[39m\n﹣ later (0.05ms) # SKIP\n"
           "✖ todo one (12.2ms) # TODO\n▶ group\n  ✖ inner bad (1.2ms)\n" + _node(2, 2, 1, 1) +
           "\n✖ failing tests:\n\ntest at a.test.mjs:3:1\n✖ breaks (here) (0.68ms)\n  AssertionError: 1 == 2\n")
    assert _counts(out) == (2, 3, 1)            # one that was cancelled fails the run too
    assert gt.parse_output(out)["failures"] == ["breaks (here)", "inner bad"]
    tap = "not ok 2 - breaks (here)\nnot ok 4 - todo one # TODO\n    not ok 1 - inner bad\n" + _node(2, 2, mark="#")
    assert _counts(tap) == (2, 2, None) and gt.parse_output(tap)["failures"] == ["breaks (here)", "inner bad"]
    # Its details come after the summary, however long they are.
    assert _counts(_node(5, 1) + "x" * 30000)[:2] == (5, 1)


@pytest.mark.parametrize("out,want", [
    ("==== 1 failed, 2 passed, 3 skipped, 4 deselected, 1 xfailed, 2 warnings in 63.2s (0:01:03) ====\n", (2, 1, 3)),
    ("1 passed, 2 errors in 0.5s\n", (1, None, None)),
    ("\x1b[2m Test Files \x1b[22m \x1b[31m1 failed\x1b[39m | \x1b[32m9 passed\x1b[39m (10)\n"
     "\x1b[2m      Tests \x1b[22m \x1b[31m2 failed\x1b[39m | \x1b[32m40 passed\x1b[39m | 3 skipped (45)\n", (40, 2, 3)),
    ("Test Suites: 1 failed, 9 passed, 10 total\nTests:       2 failed, 40 passed, 42 total\n"
     "Snapshots:   7 failed, 8 passed, 15 total\n", (40, 2, None)),
    ("  1 failed\n    [chromium] › a.spec.ts:3:1 › x\n  2 skipped\n  30 passed (4.1s)\n", (30, 1, 2)),      # Playwright
    ("test result: ok. 5 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s\n"
     "test result: FAILED. 3 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n", (8, 1, 1)),
])
def test_each_runners_summary(out, want):
    assert _counts(out) == want


def test_a_failures_name_leaves_out_how_long_it_took():
    """A time in the name would make a known failure look new on the next run."""
    assert gt.parse_output("--- FAIL: TestX (0.10s)\n    x_test.go:5: boom\nFAIL\nFAIL\texample/pkg\t0.215s\nFAIL\n"
                           )["failures"] == ["TestX", "example/pkg"]
    assert gt.parse_output(" FAIL  src/x.test.ts > adds up\n   × adds up 12ms\n")["failures"] == [
        "adds up", "src/x.test.ts > adds up"]


def _script(r, body):
    (r / "t.sh").write_text(body)
    return f"sh {r / 't.sh'}"


def test_checks_compare_with_the_known_failures(tmp_path, monkeypatch):
    s, r = _session(tmp_path)
    job = FakeJob(s["id"])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    assert "can't tell" in text(gt.call(s, job, "run_checks", {}))      # no command yet: says so
    cmd = _script(r, f"cat <<'X'\n{PYTEST_OUT}X\nexit 1\n")
    out = text(gt.call(s, job, "run_checks", {"command": cmd}))
    assert "New failures" in out and "tests/a.py::one" in out
    assert job.events[-1]["type"] == "checks" and job.events[-1]["ok"] is False
    assert job.events[-1]["new"] == ["tests/a.py::one", "tests/b.py::two"]
    gt.call(s, job, "run_checks", {"command": cmd, "baseline": True})
    out = text(gt.call(s, job, "run_checks", {}))    # remembered
    assert "already known" in out and job.events[-1]["ok"] is True and job.events[-1]["new"] == []
    assert job.events[-1]["passed"] == 30
    # A new one on top of the known ones is what fails it.
    cmd2 = _script(r, f"cat <<'X'\nFAILED tests/c.py::three - x\n{PYTEST_OUT}X\nexit 1\n")
    gt.call(s, job, "run_checks", {"command": cmd2})
    assert job.events[-1]["new"] == ["tests/c.py::three"] and job.events[-1]["ok"] is False


def test_a_slow_check_reports_back_as_a_message(tmp_path, monkeypatch):
    from bridge import channel
    monkeypatch.setattr(gt, "_MCP_S", 0.1)
    s, r = _session(tmp_path, agent="claude")
    job = FakeJob(s["id"])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    got = []
    monkeypatch.setattr(channel, "_reach", lambda c, t, text, sent_by: got.append((text, sent_by)) or True)
    out = text(gt.call(s, job, "run_checks", {"command": "sleep 0.6; echo 3 passed"}))
    assert "still running" in out
    end = time.time() + 5
    while time.time() < end and not got:
        time.sleep(0.05)
    assert got and "3 passed" in got[0][0] and got[0][0].startswith("⧖") and got[0][1] == "mystical:checks-passed"


def test_a_worktree_session_gets_a_log_it_can_open(tmp_path, monkeypatch):
    r = _repo(tmp_path / "proj")
    wt = tmp_path / "wt"
    subprocess.run(["git", "-C", str(r), "worktree", "add", "-q", str(wt)], check=True)
    s = store.create_session(CHAT, "/wt", cwd=str(wt))
    job = FakeJob(s["id"])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    monkeypatch.chdir(wt)  # the session resolves the reported path from its own folder
    out = text(gt.call(s, job, "run_checks", {"command": "echo from-the-worktree; echo 1 passed"}))
    log = out.split("Full output: ")[1].split("\n")[0]
    assert os.path.isfile(log) and "from-the-worktree" in open(log).read()
    assert not (r / ".mystical" / "checks-last.log").exists()  # another worktree's log stays its own


# ---- report, memory ---------------------------------------------------------------

def test_report_is_a_card_for_a_project_file_only(tmp_path):
    s, r = _session(tmp_path)
    job = FakeJob(s["id"])
    (r / ".mystical").mkdir()
    (r / ".mystical" / "r.md").write_text("# Hi")
    assert not gt.call(s, job, "show_report", {"path": ".mystical/r.md", "title": "Review"}).get("isError")
    assert job.events[-1]["type"] == "report" and job.events[-1]["path"] == ".mystical/r.md"
    assert gt.call(s, job, "show_report", {"path": "/etc/hostname", "title": "x"}).get("isError")


def test_search_and_read_chat(tmp_path):
    s, _ = _session(tmp_path)
    other = store.create_session(CHAT, "/proj", cwd=str(tmp_path))
    store.rename(other["id"], "Old work")
    store.start_turn(other["id"], f"t{time.time_ns()}", "why do we use postgres here", [])
    tid = store.latest_turn_id(other["id"])
    store.append_event(other["id"], tid, {"type": "result", "result": "Because of the JSONB columns."})
    found = chat_search.search(CHAT, "jsonb", exclude=s["id"])
    assert found and found[0]["session_id"] == other["id"] and "JSONB" in found[0]["snippet"]
    assert "Old work" in text(gt.call(s, None, "search_chats", {"query": "postgres"}))
    assert "JSONB" in text(gt.call(s, None, "read_chat", {"id": other["id"][:12]}))
    assert [h["turn"] for h in chat_search.in_chat(other["id"], "postgres")] == [tid]
    assert chat_search.in_chat(other["id"], "x") == []      # too short
    assert chat_search.search(CHAT, "100%_x") == []         # LIKE's wildcards are literal
    # read_chat shows each turn's mode, model and cards: why a session asked lives only
    # in the bridge's events, the CLI transcript keeps no cards.
    other = store.create_session(CHAT, "/proj", cwd=str(tmp_path))
    store.start_turn(other["id"], f"t{time.time_ns()}", "can you check sentry?", [],
                     model="claude-sonnet-5-5", permission_mode="plan")
    tid = store.latest_turn_id(other["id"])
    store.append_event(other["id"], tid, {"type": "permission", "tool_name": "Bash", "summary": "curl sentry.io/api"})
    store.append_event(other["id"], tid, {"type": "question", "questions": [{"question": "Push it?"}]})
    out = text(gt.call(s, None, "read_chat", {"id": other["id"][:12]}))
    assert "- ran with mode plan, model claude-sonnet-5-5" in out
    assert "- asked to allow Bash: curl sentry.io/api" in out and "- asked: Push it?" in out


def test_message_chat_queues_a_tagged_turn_in_another_chat_only(tmp_path, monkeypatch):
    from bridge import queue_manager
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append((sid, kw["prompt"], kw["surface"])))
    s, _ = _session(tmp_path)
    store.rename(s["id"], "Retro")
    s = store.get_session(s["id"])
    other = store.create_session(CHAT, "/proj", cwd=str(tmp_path))
    store.rename(other["id"], "#03 Tick and Post")
    out = text(gt.call(s, None, "message_chat", {"id": other["id"][:12], "text": "Run the suite in the foreground."}))
    assert out == 'Queued in "#03 Tick and Post": it runs as that chat\'s next turn.'
    assert q == [(other["id"], '[from the chat "Retro"] Run the suite in the foreground.', "carry-on")]
    assert gt.call(s, None, "message_chat", {"id": s["id"][:12], "text": "x"}).get("isError")      # not itself
    assert gt.call(s, None, "message_chat", {"id": other["id"][:12], "text": " "}).get("isError")
    stranger = store.create_session(CHAT + 1, "/proj", cwd=str(tmp_path))
    assert gt.call(s, None, "message_chat", {"id": stranger["id"][:12], "text": "x"}).get("isError")
    assert len(q) == 1


# ---- waits -------------------------------------------------------------------------

def test_wait_for_time_wakes_and_a_prompt_cancels(tmp_path, monkeypatch):
    from bridge import queue_manager
    s, _ = _session(tmp_path)
    got = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **k: got.append((sid, k["prompt"])))
    assert "Waiting for" in text(gt.call(s, None, "wait_for", {"kind": "time", "seconds": 1, "then": "check it"}))
    timed_waits._tick()
    assert not got
    timed_waits._waits[s["id"]]["at"] = time.time() - 1
    timed_waits._tick()
    assert got and got[0][0] == s["id"] and "check it" in got[0][1] and got[0][1].startswith("⧖")
    assert timed_waits.pending(s["id"]) is None
    gt.call(s, None, "wait_for", {"kind": "time", "seconds": 5, "then": "x"})
    timed_waits.drop(s["id"])
    assert timed_waits.pending(s["id"]) is None
    for a in ({"kind": "pr", "pr": "; rm -rf /", "then": "x"}, {"kind": "port", "port": 99999, "then": "x"},
              {"kind": "time", "seconds": 10**9, "then": "x"}, {"kind": "nope", "then": "x"},
              {"kind": "time", "seconds": 5}):
        assert "Waiting for" not in text(gt.call(s, None, "wait_for", a)), a


def test_wait_for_port():
    import socket
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen()
    port = srv.getsockname()[1]
    w = {"kind": "port", "port": port, "since": time.time()}
    assert "answering" in timed_waits._done(w)
    srv.close()
    assert timed_waits._done(w) is None


# ---- secrets -----------------------------------------------------------------------

def test_a_secret_goes_to_env_and_never_into_the_events(tmp_path, monkeypatch):
    s, r = _session(tmp_path, agent="claude")
    job = FakeJob(s["id"])
    done = {}

    def answer():
        while not job.pending:
            time.sleep(0.01)
        entry = job.pending[-1]
        gateway.answer_card(job, entry, [{"value": "sk-very-secret"}])
    threading.Thread(target=answer, daemon=True).start()
    res = gt.call(s, job, "request_secret", {"name": "MY_KEY", "why": "for the API"})
    done["text"] = text(res)
    assert "saved in .env" in done["text"] and "sk-very-secret" not in done["text"]
    assert 'MY_KEY="sk-very-secret"' in (r / ".env").read_text()
    assert oct((r / ".env").stat().st_mode)[-3:] == "600"
    assert "sk-very-secret" not in json.dumps(job.events) and "sk-very-secret" not in json.dumps(job.pending)
    assert {"secret_request", "secret_answered"} <= {e["type"] for e in job.events}
    assert next(e for e in job.events if e["type"] == "secret_answered")["given"] is True


def test_a_refused_secret_doesnt_read_as_saved(tmp_path):
    s, r = _session(tmp_path)
    (r / ".gitignore").write_text("")
    job = FakeJob(s["id"])

    def answer():
        while not job.pending:
            time.sleep(0.01)
        gateway.answer_card(job, job.pending[-1], [{"value": "x"}])
    threading.Thread(target=answer, daemon=True).start()
    res = gt.call(s, job, "request_secret", {"name": "MY_KEY", "why": "y"})
    assert "isn't ignored" in text(res) and not (r / ".env").exists()
    assert next(e for e in job.events if e["type"] == "secret_answered")["given"] is False


def test_secret_replaces_and_refuses(tmp_path):
    r = _repo(tmp_path / "p2")
    assert gt.write_secret(str(r), "A_KEY", "one") is None
    (r / ".env").write_text('A_KEY="old"\nB=2\nexport A_KEY=older\n')
    assert gt.write_secret(str(r), "A_KEY", 'ne"w') is None
    body = (r / ".env").read_text()
    assert body.count("A_KEY") == 1 and 'A_KEY="ne\\"w"' in body and "B=2" in body
    assert "one line" in gt.write_secret(str(r), "A_KEY", "a\nEVIL=1")
    assert "valid" in gt.write_secret(str(r), "lower; rm", "x")
    (r / ".gitignore").write_text("")
    assert "isn't ignored" in gt.write_secret(str(r), "A_KEY", "x")


# ---- drive_page --------------------------------------------------------------------

def test_drive_page_clicks_and_reports_errors(tmp_path):
    if not os.path.isdir(os.path.expanduser("~/.cache/ms-playwright")):
        pytest.skip("no headless chrome")
    import http.server
    page = (b"<!doctype html><title>t</title><button onclick=\"document.title='clicked';"
            b"console.error('boom');throw new Error('kaput')\">Press me</button><img src='/missing.png'>")

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            code = 200 if self.path == "/" else 404
            self.send_response(code)
            self.end_headers()
            self.wfile.write(page if code == 200 else b"")

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    s, _ = _session(tmp_path)
    res = gt.call(s, None, "drive_page", {"url": f"http://127.0.0.1:{srv.server_port}/", "steps": [
        {"click": "Press me"}, {"eval": "document.title"}, {"click": "Not there"}, {"shot": "after"}]})
    srv.shutdown()
    t = text(res)
    assert "kaput" in t and "boom" in t and "404" in t and 'clicked "Press me"' in t and '"clicked"' in t
    assert "nothing on the page matches" in t
    assert any(b["type"] == "image" for b in res["content"])
    assert gt.call(s, None, "drive_page", {"url": "file:///etc/passwd"}).get("isError")


# ---- browser (bridge/design_browser.py) -------------------------------------------------------

def test_browser_is_listed_and_refuses_what_it_cant_do(tmp_path, monkeypatch):
    from bridge import design_browser
    monkeypatch.setattr(design_browser, "_views", {})
    s, _ = _session(tmp_path)
    assert "browser" in gateway.tool_names(s)
    assert gt.call(s, None, "browser", {"action": "dance"}).get("isError")
    res = gt.call(s, None, "browser", {"action": "mode", "mode": "native", "why": "CORS"})
    assert "native" in text(res) and "storage is separate" in text(res)
    job = FakeJob(s["id"])
    gt.call(s, job, "browser", {"action": "mode", "mode": "stream", "why": "back"})
    assert job.events[-1] == {"type": "browser_mode", "mode": "stream", "why": "back"}
