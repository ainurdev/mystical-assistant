"""The Mystical tools beyond the basics (bridge/gateway_tools.py)."""
import base64
import glob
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
    res, _ = gateway.handle(tok, "tools/call", {"name": "call_tool", "arguments": {"server": "mystical", "name": "wait_for"}})
    assert res["isError"] and "server, tool and arguments" in text(res)      # not "isn't available"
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


with open(os.path.join(os.path.dirname(__file__), "fixtures", "check_logs.json"), encoding="utf-8") as _f:
    LOGS = json.load(_f)


@pytest.mark.parametrize("log", LOGS, ids=lambda log: log["name"])
def test_counts_come_from_every_runners_summary(log):
    """The same logs hold the dashboard's reader (bashkind.check.ts)."""
    out = log["out"] + "x" * log.get("pad", 0)      # one long line: a pattern that backtracks hangs here
    assert _counts(out) == (log["passed"], log["failed"], log["skipped"])
    assert gt.parse_output(out)["failures"] == []


def test_node_test_counts_and_names():
    out = ("✔ fine (2.4ms)\n\x1b[31m✖ breaks (here) \x1b[90m(0.68ms)\x1b[39m\x1b[39m\n﹣ later (0.05ms) # SKIP\n"
           "✖ todo one (12.2ms) # TODO\n▶ group\n  ✖ inner bad (1.2ms)\n" + _node(2, 2, 1, 1) +
           "\n✖ failing tests:\n\ntest at a.test.mjs:3:1\n✖ breaks (here) (0.68ms)\n  AssertionError: 1 == 2\n")
    assert _counts(out) == (2, 3, 1)            # one that was cancelled fails the run too
    assert gt.parse_output(out)["failures"] == ["breaks (here)", "inner bad"]
    tap = "not ok 2 - breaks (here)\nnot ok 4 - todo one # TODO\n    not ok 1 - inner bad\n" + _node(2, 2, mark="#")
    assert _counts(tap) == (2, 2, None) and gt.parse_output(tap)["failures"] == ["breaks (here)", "inner bad"]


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
    monkeypatch.setattr(gt, "_files_now", lambda cwd: None)      # git may take longer than that 0.1 s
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


def _changed(tmp_path, monkeypatch, command, prepare=lambda r: None):
    """What a check of `command` says, and its event. `prepare` gets the project before it runs."""
    s, r = _session(tmp_path)
    (r / "a.py").write_text("x = 1\n")
    (r / "old name.py").write_text("")
    subprocess.run(["git", "-C", str(r), "add", "a.py", "old name.py"], check=True)
    prepare(r)
    job = FakeJob(s["id"])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    return text(gt.call(s, job, "run_checks", {"command": command})), job.events[-1]


def test_a_check_names_the_files_that_changed_while_it_ran(tmp_path, monkeypatch):
    out, ev = _changed(tmp_path, monkeypatch, "echo y >> a.py; rm 'old name.py'; echo z > né.py; echo 3 passed")
    assert ev["changed"] == ["a.py", "né.py", "old name.py"] and ev["ok"] is True
    assert "3 files changed while it ran: a.py, né.py, old name.py." in out
    assert "may not describe the current files" in out


def test_a_change_outside_the_chats_subfolder_counts_too(tmp_path, monkeypatch):
    s, r = _session(tmp_path)
    (r / "web").mkdir()
    (r / "a.py").write_text("")
    s = store.create_session(CHAT, "/web", cwd=str(r / "web"))
    job = FakeJob(s["id"])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    assert "1 file changed while it ran: a.py." in text(gt.call(s, job, "run_checks", {"command": "echo y >> ../a.py"}))


def test_many_changed_files_are_counted_not_listed(tmp_path, monkeypatch):
    out, ev = _changed(tmp_path, monkeypatch, "for i in 10 11 12 13 14 15 16 17 18 19 20 21; do echo > n$i.py; done")
    assert "12 files changed while it ran: n10.py," in out and "n19.py and 2 more." in out and "n20.py" not in out
    assert ev["changed_n"] == 12


@pytest.mark.parametrize("command", ["echo 3 passed", "echo KEY=2 > .env; echo 3 passed"])
def test_an_untouched_tree_or_an_ignored_file_is_no_change(tmp_path, monkeypatch, command):
    out, ev = _changed(tmp_path, monkeypatch, command, lambda r: (r / ".env").write_text("KEY=1\n"))
    assert "3 passed" in out and "while it ran" not in out and ev["changed"] == []


def test_a_folder_without_git_or_a_broken_look_says_nothing(tmp_path, monkeypatch):
    out, ev = _changed(tmp_path, monkeypatch, "echo y >> a.py; echo 3 passed", lambda r: shutil.rmtree(r / ".git"))
    assert "3 passed" in out and "while it ran" not in out and ev["changed"] == []

    def boom(*a, **k):
        raise ValueError("no")
    monkeypatch.setattr(gt.git, "_run", boom)
    out, ev = _changed(tmp_path / "again", monkeypatch, "echo y >> a.py; echo 3 passed")
    assert "3 passed" in out and "while it ran" not in out and ev["ok"] is True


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
    if not glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*")):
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
        {"eval": "setTimeout(() => document.body.append('Late'), 700) && 1"}, {"wait_for": "/late/i"},
        {"eval": "document.body.innerText.includes('Late') ? 'it waited' : 'too early'"}, {"click": "Press me"}, {"eval": "document.title"}, {"click": "Not there"}, {"shot": "after"}]})
    srv.shutdown()
    t = text(res)
    assert "kaput" in t and "boom" in t and "404" in t and 'clicked "Press me"' in t and '"clicked"' in t
    assert "nothing on the page matches" in t
    assert "it waited" in t and "never showed" not in t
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
