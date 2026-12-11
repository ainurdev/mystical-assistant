"""Implementation runs as agent sessions: the bridge reports its session to a
Rivendell that says "agent-sessions", runs a continuation on in the session the
claim names (an approved plan's build, a review round from the pull request's
page), and posts a plan-first run's plan without watching any pull request."""
from bridge import config, rivendell, store  # conftest pins the env


class _Job:
    def __init__(self, sid="s-new"):
        self.status, self.result, self.texts, self.error_msg = "done", "the answer", [], None
        self.store_session_id = sid


def _worker(features=("agent-sessions",)):
    w = rivendell.Worker({"id": "t1", "name": "test", "enable": True, "api_url": "http://api",
                          "token": "rvd_t", "ws_url": "", "model": "opus", "workdir": "",
                          "review_timeout": 3600, "impl_timeout": 10800, "ci_wait": 60})
    w.features = frozenset(features)
    return w


def _run(monkeypatch, w, claim, sessions=(), busy=()):
    """Run one implementation with `claim` as Rivendell's answer. -> what it did."""
    did = {"starts": [], "api": [], "results": [], "after": []}
    monkeypatch.setattr(w, "_claim", lambda kind, rid: {"repositoryFullName": "acme/app", **claim})
    monkeypatch.setattr(w, "_find_checkout", lambda slug: "/repo")
    monkeypatch.setattr(w, "_track", lambda *a, **k: None)
    monkeypatch.setattr(w, "_untrack", lambda rid: None)
    monkeypatch.setattr(store, "get_session", lambda sid: {"id": sid} if sid in sessions else None)

    def start(prompt, workdir, **kw):
        did["starts"].append((prompt, kw))
        return None if kw.get("session_id") in busy else _Job(kw.get("session_id") or "s-new")

    monkeypatch.setattr(w, "_start_run", start)
    monkeypatch.setattr(w, "_wait_job", lambda job, timeout: (True, "the answer"))
    monkeypatch.setattr(w, "_after_implementation",
                        lambda sid, *a: did["after"].append(sid) or (True, "the answer", {"fixRounds": 0}))
    monkeypatch.setattr(w, "_api", lambda path, payload=None, headers=None, method=None:
                        did["api"].append((method, path, payload)) or {})
    monkeypatch.setattr(w, "_post_result", lambda kind, rid, ok, text, **kw: did["results"].append((ok, text, kw)))
    w._run_implementation("r1", "acme/app")
    return did


def test_it_reports_the_session_a_run_starts_in(monkeypatch):
    did = _run(monkeypatch, _worker(), {"prompt": "Build it.", "fixRounds": 2})
    assert did["api"] == [("PUT", "/plugin/implementation-requests/r1/session",
                           {"sessionId": "s-new", "url": f"http://127.0.0.1:{config.DASH_PORT}/?s=s-new"})]
    assert "goldfish review" in did["starts"][0][0]


def test_a_rivendell_that_did_not_say_agent_sessions_is_told_nothing(monkeypatch):
    did = _run(monkeypatch, _worker(features=()), {"prompt": "Build it.", "fixRounds": 2})
    assert did["api"] == []
    assert did["results"][0][0] is True


def test_a_continuation_runs_on_in_the_session_it_names(monkeypatch):
    did = _run(monkeypatch, _worker(), {"prompt": "Build the approved plan.", "resumeSessionId": "s-7", "fixRounds": 2},
               sessions={"s-7"})
    prompt, kw = did["starts"][0]
    assert kw["session_id"] == "s-7"
    assert "goldfish review" not in prompt          # the task was reviewed when the session began
    assert did["after"] == ["s-7"]                  # its pull request is watched as usual
    assert did["api"][0][2]["sessionId"] == "s-7"


def test_a_session_this_machine_no_longer_has_starts_fresh(monkeypatch):
    did = _run(monkeypatch, _worker(), {"prompt": "Build the approved plan.", "resumeSessionId": "gone", "fixRounds": 2})
    assert "session_id" not in did["starts"][0][1]
    assert "goldfish review" in did["starts"][0][0]


def test_a_busy_session_falls_back_to_a_fresh_one(monkeypatch):
    did = _run(monkeypatch, _worker(), {"prompt": "Fix these.", "resumeSessionId": "s-7", "reviewRound": True,
                                        "fixRounds": 2}, sessions={"s-7"}, busy={"s-7"})
    assert [kw.get("session_id") for _, kw in did["starts"]] == ["s-7", None]
    assert "goldfish review" not in did["starts"][1][0]   # a review round needs none
    assert did["results"][0][0] is True


def test_a_plan_first_run_posts_its_plan_and_watches_no_pull_request(monkeypatch):
    did = _run(monkeypatch, _worker(), {"prompt": "Plan it. PLAN FIRST.", "planOnly": True, "fixRounds": 2})
    assert did["after"] == []
    assert did["results"] == [(True, "the answer", {})]
