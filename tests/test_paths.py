"""paths: the bundled skill pack rides every interactive run while SKILL PATHS
(the `router` AI switch) is on. Run: python -m pytest tests/test_paths.py -v"""

import os
import time

import pytest

from bridge import aifeatures, config, flowsettings, paths, runner, store

store.init()
SID = "11111111-2222-3333-4444-555555555555"


def _cmd(**kw):
    return runner._base_cmd("hi", 1, stream=True, interactive=True, claude_session_id=SID, **kw)


@pytest.fixture
def router_on(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "router")


@pytest.fixture
def router_off(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)


def test_base_cmd_adds_plugin_dir_only_when_router_on_and_not_skipped(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    cmd = _cmd()
    assert cmd[cmd.index("--plugin-dir") + 1] == paths.PACK_DIR
    assert "--plugin-dir" not in _cmd(skip_pack=True)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert "--plugin-dir" not in _cmd()


@pytest.fixture
def flows_on(monkeypatch):
    """FLOWS on, every other switch as it is: SetPath records nothing while FLOWS is off."""
    monkeypatch.setattr(paths, "on", lambda: True)


@pytest.fixture
def session_c1():
    s = store.create_session(1, "p")
    store.set_claude_session_id(s["id"], "c1")
    paths._pack_ok.clear()


@pytest.fixture
def rivendell_session_c2():
    s = store.create_session(1, "p", origin="rivendell:job")
    store.set_claude_session_id(s["id"], "c2")
    paths._pack_ok.clear()


def test_pack_rides_the_prompt_when_on_but_never_a_rivendell_job(router_on, session_c1, rivendell_session_c2, monkeypatch):
    assert paths.pack_text() in runner._compose_system_prompt(paths_pack=paths.pack_for("c1"))
    assert paths.pack_for("c2") == ""
    cmd = runner._base_cmd("hi", 1, stream=True, interactive=True, claude_session_id="c2")
    assert "--plugin-dir" not in cmd                 # nobody there to walk a path either
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert paths.pack_for("c1") == ""


@pytest.fixture
def state_dir():
    f = os.path.join(os.path.dirname(config.BRIDGE_DB), "flows.json")
    paths._cache.clear()
    if os.path.exists(f):
        os.remove(f)
    yield
    paths._cache.clear()


def test_step_done_walks_the_stations(state_dir):
    paths.set_path("s1", "build", "new feature", "claude")
    assert paths.step_done("s1", "t1") == "spec"
    paths.set_path("s2", "build", "small", "claude")
    assert paths.step_done("s2", "t1", choice="here") == "build-here"
    assert paths.get("s2")["path"] == "build-here" and paths.get("s2")["done"] == ["grill"]
    paths.set_path("s3", "fix", "crash", "rule")            # PONYTAIL is on by default: REVIEW follows
    assert paths.step_done("s3", "t1") == "review" and paths.step_done("s3", "t1") == "review"   # same turn: one step
    assert paths.get("s3")["done"] == ["diagnose"]
    paths.set_path("s4", "build-here", "x", "rule")     # grill, build here, review, retro, audit
    for i in range(4):
        paths.step_done("s4", f"t{i}")
    assert paths.step_done("s4", "t9") is None and paths.step_done("s4", "t9") is None
    assert paths.get("s4")["next"] is None and paths.get("s4")["done"][-1] == "audit"


def test_a_replaced_flow_is_kept_stopped_where_it_was(state_dir):
    paths.set_path("s1", "fix", "crash", "rule")
    paths.set_auto("s1", False)
    paths._cache.clear()                                            # flows.json keeps it across a restart
    g = paths.get("s1")
    assert g["path"] == "fix" and g["auto"] is False and g["at"] > 0
    paths.step_done("s1", "t1")                                     # DIAGNOSE done: REVIEW is next
    at = paths.get("s1")["at"]
    paths.set_path("s1", "refactor", "mess", "claude")
    g = paths.get("s1")
    assert g["path"] == "refactor" and g["done"] == [] and g["next"] is None
    paths._cache.clear()                                            # kept across a restart
    [p] = paths.past("s1")
    assert (p["path"], p["by"], p["why"], p["at"], p["done"], p["stopped"]) == ("fix", "rule", "crash", at, ["diagnose"], "review")
    assert p["end"] >= at and paths.get("s1")["path"] == "refactor"
    assert [st[0] for st in p["stations"]] == ["diagnose", "review", "retro"]   # its steps, as they stood


def test_a_finished_flow_keeps_when_it_ended(state_dir, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(paths.time, "time", lambda: clock[0])
    paths.set_path("s1", "ask", "why", "you")
    clock[0] = 1060
    paths.step_done("s1", "t1")                                     # ASK's one step: the flow is done
    assert paths.get("s1")["end"] == 1060
    clock[0] = 5000
    paths.set_path("s1", "fix", "crash", "you")
    [p] = paths.past("s1")
    assert (p["at"], p["end"], p["done"], p["stopped"]) == (1000, 1060, ["answer"], None)
    assert paths.get("s1")["end"] is None


def test_a_refused_runs_restore_takes_its_flow_back_out_of_the_past(state_dir):
    paths.set_path("s1", "fix", "crash", "rule")
    snap = paths.get("s1")
    paths.set_path("s1", "one", "merge x", "rule", skill="merge")
    paths.restore("s1", snap)
    assert paths.get("s1")["path"] == "fix" and paths.past("s1") == []


def test_one_path_uses_its_skill_short_named(state_dir):
    paths.set_path("s1", "one", "dig", "claude", skill="research")
    assert paths.step_done("s1", "t1") is None
    assert paths.get("s1")["skill"] == "research" and paths.get("s1")["done"] == ["research"]
    paths.set_path("s2", "one", "review", "claude", skill="mattpocock-skills:code-review")
    assert paths.get("s2")["skill"] == "code-review"
    with pytest.raises(ValueError):
        paths.set_path("s3", "nope", "", "claude")


# --- SetPath / StepDone: the tools and the bridge routes ---------------------

def _list_tools():
    from bridge import goal_mcp
    out = goal_mcp._handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})  # noqa: SLF001
    return out["result"]["tools"]


@pytest.fixture
def flow_session(state_dir, monkeypatch):
    from bridge.dashboard import server as dash
    monkeypatch.setattr(dash, "_chat", lambda: 1)
    s = store.create_session(1, "p")
    store.set_claude_session_id(s["id"], "cf1")
    store.start_turn(s["id"], "t-" + s["id"], "hi", None)
    return s["id"]


@pytest.fixture
def server(flow_session):
    from bridge.dashboard import server as dash
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)   # noqa: SLF001

    class S:
        def post(self, path, body):
            h._post_api(path, body)  # noqa: SLF001
            return dict(box)

        def get(self, path, qs):
            h._get_api(path, qs)  # noqa: SLF001
            return dict(box)
    return S()


@pytest.fixture
def rivendell_origin(monkeypatch):
    s = store.create_session(1, "p", origin="rivendell:job")
    store.set_claude_session_id(s["id"], "c-rv")
    monkeypatch.setenv("MYSTICAL_CLAUDE_SESSION_ID", "c-rv")


def test_path_tools_listed_only_when_on_and_never_for_rivendell(router_on, session_c1, rivendell_origin, monkeypatch):
    assert "SetPath" not in {t["name"] for t in _list_tools()}       # MYSTICAL_CLAUDE_SESSION_ID: the rivendell job
    monkeypatch.setenv("MYSTICAL_CLAUDE_SESSION_ID", "c1")
    assert {"SetPath", "StepDone"} <= {t["name"] for t in _list_tools()}
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert "SetPath" not in {t["name"] for t in _list_tools()}


def test_set_path_and_step_done_routes(server, flow_session, flows_on):
    r = server.post("/local/flow/done", {"claude_session_id": "cf1"})
    assert r["obj"] == {"text": "No path is running in this session."} and paths.get(flow_session) is None
    # an HTTP error reaches Claude as "Could not reach the bridge"; the reason must get through
    assert server.post("/local/flow/set", {"claude_session_id": "cf1", "path": "nope", "why": "x"}) == \
        {"obj": {"text": "Path not recorded: unknown path 'nope'."}, "code": 200}
    assert server.post("/local/flow/set", {"claude_session_id": "cf1", "path": "one", "why": "x"})["obj"] == \
        {"text": "Path not recorded: path 'one' needs a skill."}
    assert paths.get(flow_session) is None
    assert server.post("/local/flow/set", {"claude_session_id": "cf1", "path": "bug", "why": "x"})["obj"] == \
        {"text": "Path recorded: fix."}                               # the old names still land
    assert server.post("/local/flow/set", {"claude_session_id": "cf1", "path": "build", "why": "new"})["obj"] == \
        {"text": "Path recorded: build."}
    r = server.get("/local/flow", {"session": [flow_session]})["obj"]          # the flows before this one too
    assert r["flow"]["path"] == "build" and [p["path"] for p in r["past"]] == ["fix"]
    a = server.post("/local/flow/done", {"claude_session_id": "cf1"})
    b = server.post("/local/flow/done", {"claude_session_id": "cf1"})
    assert paths.get(flow_session)["next"]["station"] == "spec"
    assert a["obj"]["text"].startswith("Step done. Next: spec,") and "already marked done" in b["obj"]["text"]
    assert a["obj"]["text"].startswith("Step done. Next: spec")
    assert server.post("/local/flow/auto", {"session": flow_session, "on": False})["obj"] == {"ok": True}
    assert paths.get(flow_session)["auto"] is False
    assert server.post("/local/flow/auto", {"session": "zzz", "on": True})["code"] == 404


def test_step_done_carries_the_feature_branchs_name(server, flow_session, flows_on, monkeypatch):
    from bridge import goal_mcp
    sent = []
    monkeypatch.setenv("MYSTICAL_CLAUDE_SESSION_ID", "cf1")
    monkeypatch.setattr(goal_mcp, "_bridge", lambda path, body, what, timeout=15: sent.append((path, body)) or "ok")
    assert "branch" in next(t for t in _list_tools() if t["name"] == "StepDone")["inputSchema"]["properties"]
    goal_mcp._call("StepDone", {"choice": "here", "branch": "fix/NRA-61-login-redirect"})   # noqa: SLF001
    assert sent == [("/local/flow/done", {"choice": "here", "branch": "fix/NRA-61-login-redirect"})]
    server.post("/local/flow/set", {"claude_session_id": "cf1", "path": "build", "why": "new"})
    r = server.post("/local/flow/done", {"claude_session_id": "cf1", **sent[0][1]})
    assert r["obj"]["text"].startswith("Step done. Next: build-here")
    assert paths.get(flow_session)["branch"] == "fix/NRA-61-login-redirect"


def test_the_latest_branch_name_wins_and_an_unusable_one_changes_nothing(state_dir):
    paths.set_path("s1", "build", "new", "claude")
    paths.step_done("s1", "t1", choice="tickets", branch="feature/Globe prototype")
    assert paths.get("s1")["branch"] == "feat/globe-prototype"
    paths.step_done("s1", "t1", branch="feat/globe")        # the same turn again: no step moves, the name does
    assert paths.get("s1")["branch"] == "feat/globe" and paths.get("s1")["done"] == ["grill"]
    paths.step_done("s1", "t2", branch="///")
    assert paths.get("s1")["branch"] == "feat/globe"
    paths._cache.clear()                                     # a restart: flows.json kept it
    assert paths.get("s1")["branch"] == "feat/globe"
    paths.set_path("s1", "fix", "crash", "claude")           # another flow in the session names its own
    assert paths.get("s1")["branch"] is None


# --- the next step starts by itself -------------------------------------------

from types import SimpleNamespace  # noqa: E402


@pytest.fixture
def fake_queue(monkeypatch):
    from bridge import queue_manager
    q = SimpleNamespace(items=[])
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.items.append(dict(kw, sid=sid)))
    return q


@pytest.fixture
def nextstep_on(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep"))


@pytest.fixture
def fix_no_review(state_dir):
    """FIX as diagnose › retro: its REVIEW chip off."""
    flowsettings.change({"flow": "fix", "key": "step", "step": "review", "value": False})


def _job(sid, turn="t1", **kw):
    return SimpleNamespace(**{"store_session_id": sid, "id": turn, "status": "done", "interrupted": False,
                              "runtime": None, "chat_id": 1, "result": "", "texts": [], **kw})


@pytest.fixture
def flow_job(state_dir, nextstep_on):
    paths.set_path("f1", "build", "new", "claude")
    return _job("f1")


@pytest.fixture
def flow_job_with_next(flow_job):
    paths.step_done("f1", "t1")
    return flow_job


@pytest.fixture
def flow_job_with_next_at_160k(flow_job_with_next, monkeypatch):
    monkeypatch.setattr(store, "get_session", lambda sid: {"ctx_tokens": 160_000, "chat_id": 1})
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "smartzone"))
    return flow_job_with_next


def test_grill_step_done_enqueues_to_spec(router_on, nextstep_on, fake_queue, flow_job):
    paths.step_done(flow_job.store_session_id, flow_job.id)
    assert paths.continue_after_turn(flow_job) is True
    assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:to-spec"
    assert fake_queue.items[-1]["surface"] == "flow"


def test_the_next_step_starts_only_after_a_clean_turn_that_recorded_it(fake_queue, flow_job, monkeypatch):
    assert paths.continue_after_turn(_job("nopath")) is False
    assert paths.continue_after_turn(flow_job) is False                    # no StepDone yet
    paths.step_done("f1", "t1")
    for turn, kw in (("t2", {}), ("t1", {"interrupted": True}), ("t1", {"status": "error"})):   # an earlier turn, a stopped one, a failed one
        assert paths.continue_after_turn(_job("f1", turn, **kw)) is False, (turn, kw)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "nextstep")   # SKILL PATHS off
    assert paths.continue_after_turn(flow_job) is False
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep"))
    paths.set_auto("f1", False)
    assert paths.continue_after_turn(flow_job) is False and not fake_queue.items


def test_nextstep_off_no_enqueue(fake_queue, flow_job_with_next, monkeypatch):
    flowsettings.change({"flow": "build", "key": "next", "value": False})   # BUILD's NEXT on HOLD
    assert paths.continue_after_turn(flow_job_with_next) is False


def test_build_station_is_left_to_the_user(fake_queue, nextstep_on):
    paths.set_path("f2", "build", "x", "claude")
    for t in ("a", "b", "c"):
        paths.step_done("f2", t)           # grill, spec, tickets done; build is next
    assert paths.continue_after_turn(_job("f2", "c")) is False and not fake_queue.items


def test_build_station_starts_tickets_when_on(fake_queue, state_dir, monkeypatch):
    from bridge import tickets
    calls = []
    monkeypatch.setattr(tickets, "start_build", lambda sid: calls.append(sid) or "")
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns"))
    paths.set_path("f5", "build", "x", "claude")
    for t in ("a", "b", "c"):
        paths.step_done("f5", t)           # build is next
    assert paths.continue_after_turn(_job("f5", "c")) is True and calls == ["f5"] and not fake_queue.items
    monkeypatch.setattr(tickets, "start_build", lambda sid: "cycle: #01 → #02 → #01")
    assert paths._start("f5", "build") is False  # noqa: SLF001
    # mark_done marks once and starts nothing
    paths.set_path("f6", "build", "x", "claude")
    paths.mark_done("f6", "build")
    paths.mark_done("f6", "build")
    assert paths.get("f6")["done"] == ["build"] and not fake_queue.items
    paths.mark_done("nopath", "build")
    assert paths.get("nopath") is None


def test_compact_first_from_the_smart_zone_on_as_in_route(fake_queue, flow_job_with_next_at_160k, monkeypatch):
    from bridge import route
    monkeypatch.setattr(store, "get_session", lambda sid: {"ctx_tokens": route.SMART_ZONE, "chat_id": 1})
    paths.continue_after_turn(flow_job_with_next_at_160k)
    assert fake_queue.items[0]["prompt"].startswith("/compact ")
    assert fake_queue.items[1]["prompt"] == "/mattpocock-skills:to-spec"


# --- C1: a typed or auto-picked command joins mid-path, or replaces a stale path ---

def _turn(sid, prompt):
    """A turn of `sid` sent as `prompt`, as start_streaming_job records it and tells paths."""
    t = "t-" + os.urandom(4).hex()
    store.start_turn(sid, t, prompt, None)
    paths.on_turn_start(sid, prompt)
    return t


@pytest.fixture
def sess(state_dir, monkeypatch):
    # A session with no folder: its FIX REVIEW reads git in the process's cwd, the checkout
    # running the tests, so a branch with commits ahead of master found a diff there and
    # the council ran. Nothing to read is what these tests mean; council_fake replaces it.
    from bridge import council

    def nothing(*a, **k):
        raise ValueError("nothing")
    monkeypatch.setattr(council, "start", nothing)
    return store.create_session(1, "p")["id"]


def test_a_typed_tdd_or_implement_is_a_one_step_path(sess, fake_queue, nextstep_on):
    other = store.create_session(1, "p")["id"]
    for sid, cmd, skill in ((sess, "tdd the parser", "tdd"),
                            (other, "implement .mystical/tickets/x/01-a.md", "implement")):
        t = _turn(sid, "/mattpocock-skills:" + cmd)
        assert (paths.get(sid)["path"], paths.get(sid)["skill"]) == ("one", skill)
        assert paths.step_done(sid, t) is None
        assert paths.continue_after_turn(_job(sid, t)) is False and not fake_queue.items


def test_a_typed_command_replaces_a_stale_path(sess, fake_queue, nextstep_on, fix_no_review):
    paths.set_path(sess, "build", "new", "claude")
    paths.step_done(sess, "t0")                          # grill done; stuck at SPEC
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    assert paths.get(sess)["path"] == "fix" and paths.get(sess)["done"] == []
    assert paths.step_done(sess, t) == "retro"
    assert paths.continue_after_turn(_job(sess, t)) is True
    assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"


def test_a_typed_flow_command_joins_its_path_and_to_spec_joins_build_at_spec(sess, nextstep_on):
    paths.on_turn_start("s9", "/mattpocock-skills:diagnosing-bugs the crash")
    f = paths.get("s9")
    assert f["path"] == "fix" and f["by"] == "rule"
    paths.on_turn_start("s9", "/mattpocock-skills:retro")
    assert (paths.get("s9")["path"], paths.get("s9")["skill"]) == ("one", "retro")   # not bug's next station
    paths.on_turn_start("s8", "fix the typo")
    assert paths.get("s8") is None
    _turn(sess, "/mattpocock-skills:to-spec")
    f = paths.get(sess)
    assert (f["path"], f["done"]) == ("build", ["grill"])
    assert paths.path_for_command("to-tickets") == ("build", "tickets")
    assert paths.path_for_command("research") == ("one", "research")
    assert paths.path_for_command("improve-codebase-architecture") == ("refactor", "improve")
    assert paths.path_for_command("tdd") == paths.path_for_command("implement")[:1] + ("tdd",) == ("one", "tdd")


def test_the_next_station_or_wait_what_typed_keeps_the_path(sess, nextstep_on):
    paths.set_path(sess, "build", "new", "claude")
    paths.step_done(sess, "t0")
    before = paths.get(sess)
    _turn(sess, "/mattpocock-skills:to-spec")
    assert paths.get(sess) == before
    _turn(sess, "/mattpocock-skills:wait-what what?")      # route.py offers it inside any step
    assert paths.get(sess) == before


def test_step_done_marks_the_station_its_turn_named(sess, nextstep_on):
    paths.set_path(sess, "build", "new", "claude")
    t = "t-spec"
    store.start_turn(sess, t, "/mattpocock-skills:to-spec", None)   # SKILL PATHS came on mid-turn: no join
    assert paths.step_done(sess, t) == "tickets"
    assert paths.get(sess)["done"] == ["grill", "spec"]


def test_no_join_or_flow_while_paths_are_off(sess, router_off):
    _turn(sess, "/mattpocock-skills:tdd x")
    assert paths.get(sess) is None
    assert paths.start_flow(sess, "build", "you", "add it") == "add it" and paths.get(sess) is None   # a queued flow goes as typed


def test_a_waiting_session_queues_nothing_and_a_flow_step_wins_over_an_active_goal(fake_queue, flow_job_with_next,
                                                                                    monkeypatch):
    from bridge import goals, waits
    monkeypatch.setattr(goals, "continue_after_turn",
                        lambda job, effort=None: fake_queue.items.append({"prompt": "goal"}) or True)
    assert runner._continue_after_turn(flow_job_with_next) is True    # noqa: SLF001
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:to-spec"]
    # Waiting runs second: its advance() moves f1 on, which the step above needs at spec.
    fake_queue.items.clear()
    monkeypatch.setattr(waits, "waiting", lambda sid: True)
    assert paths.continue_after_turn(flow_job_with_next) is False
    assert paths.advance("f1", "spec") is False and not fake_queue.items


def test_build_here_failure_enqueues_nothing_and_tells_the_user(fake_queue, nextstep_on, state_dir, monkeypatch):
    from bridge import flowbranch, runner
    sent = []
    monkeypatch.setattr(store, "get_session", lambda sid: {"cwd": "/p", "chat_id": 1, "title": "T", "project": "p"})
    monkeypatch.setattr(flowbranch, "flow_files", lambda sid, since, src: ["/p/G.md"])
    monkeypatch.setattr(flowbranch, "ensure_feature_branch", lambda s, slug, prefix: ("feat/t", "/wt"))
    def boom(*a, **k):
        raise flowbranch.FlowBranchError("pop conflict")
    monkeypatch.setattr(flowbranch, "carry_and_commit", boom)
    monkeypatch.setattr(runner, "_notify", lambda chat, text, *a, **k: sent.append((chat, text)))
    paths.set_path("b2", "build-here", "new", "claude")
    paths.step_done("b2", "t1")
    assert paths.continue_after_turn(_job("b2")) is False
    assert not fake_queue.items and "pop conflict" in sent[0][1] and "feat/t" in sent[0][1]


# --- "No path" on Esc: /local/run prefixes the prompt ---------------------------

def _run_prompt(monkeypatch, body):
    from types import SimpleNamespace

    from bridge import relevance
    from bridge.dashboard import server as dash
    seen = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat, prompt, *a, **kw: seen.append(prompt) or SimpleNamespace(id="j", store_session_id=SID))
    monkeypatch.setattr(relevance, "gate", lambda *a, **k: None)
    h = dash.Handler.__new__(dash.Handler)
    h._json = lambda obj, code=200: None
    h._run(555, {"session_id": SID, **body})
    return seen[0]


def test_no_path_prefix(monkeypatch):
    assert _run_prompt(monkeypatch, {"prompt": "add a digest", "no_path": True}) == "No path for this message.\n\nadd a digest"
    assert _run_prompt(monkeypatch, {"prompt": "add a digest"}) == "add a digest"
    assert _run_prompt(monkeypatch, {"prompt": "add a digest", "no_path": "yes"}) == "add a digest"
    assert _run_prompt(monkeypatch, {"prompt": "", "images": ["x"], "no_path": True}) == ""   # images only: stays empty
    assert _run_prompt(monkeypatch, {"prompt": "/compact keep it", "no_path": True}) == "/compact keep it"


# --- I1: a resume of the recording turn, or releasing AUTO, starts the pending step ---

def _end(sid, t, status="done"):
    """Turn t ended `status`; the job its end hands on."""
    store.finish_turn(t, status, 0, 1)
    job = _job(sid, t)
    job.status = status
    return job


def _turn_end(job):
    """A turn's end as the runner runs it: its own step ends before the queue moves, then what follows."""
    paths.end_turn_step(job)
    return paths.continue_after_turn(job)


def test_a_resumed_turn_starts_the_step_its_cut_turn_recorded(sess, fake_queue, nextstep_on, fix_no_review):
    from bridge import runner as r
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    _end(sess, t, "error")                              # cut by an error after StepDone
    n1 = _turn(sess, r.RESUME_NUDGE)
    _end(sess, n1, "error")                             # the resume dies too
    n2 = _turn(sess, r.RESUME_NUDGE)
    assert paths.step_done(sess, n2) == "retro" and paths.get(sess)["done"] == ["diagnose"]   # a repeat moves nothing
    job = _end(sess, n2)
    assert paths.continue_after_turn(job) is True
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]
    assert paths.continue_after_turn(job) is False and len(fake_queue.items) == 1   # once per step


def test_a_typed_turn_after_the_recording_one_starts_nothing(sess, fake_queue, nextstep_on, fix_no_review):
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    _end(sess, t, "error")
    u = _turn(sess, "what did you find?")
    assert paths.continue_after_turn(_end(sess, u)) is False and not fake_queue.items


def test_releasing_auto_starts_the_pending_step_at_a_turns_end(sess, fake_queue, nextstep_on):
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    paths.set_auto(sess, False)
    assert paths.continue_after_turn(_end(sess, t)) is False and not fake_queue.items
    paths.set_auto(sess, True)
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]
    paths.set_auto(sess, False)
    paths.set_auto(sess, True)
    assert len(fake_queue.items) == 1
    # released mid-turn, it starts when that turn ends
    fake_queue.items.clear()
    mid = store.create_session(1, "p")["id"]
    t = _turn(mid, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(mid, t)
    paths.set_auto(mid, False)
    paths.continue_after_turn(_end(mid, t))
    u = _turn(mid, "and the logs?")                     # running
    paths.set_auto(mid, True)
    assert not fake_queue.items                         # never in the middle of a turn
    assert paths.continue_after_turn(_end(mid, u)) is True and len(fake_queue.items) == 1


def test_every_resume_nudge_starts_with_the_resume_mark():
    from bridge import ladder, limits, recovery
    from bridge import runner as r
    for text in (recovery.CONTINUED, recovery.NUDGE, limits.NUDGE, limits.SERVER_NUDGE, r.RESUME_NUDGE,
                 r.TIMEOUT_NUDGE, r.ECHO_NUDGE, r.AUTH_NUDGE, r.AGENT_AUTH_NUDGE, ladder.ACCOUNT_NUDGE):
        assert text.startswith(paths._RESUME), text   # noqa: SLF001


def test_merge_is_done_even_while_auto_is_held(fake_queue, nextstep_on, state_dir):
    paths.set_path("f3", "build", "x", "claude")
    for t in ("a", "b", "c", "d"):
        paths.step_done("f3", t)           # through build
    assert paths.advance("f3", "merge") is True
    assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"
    fake_queue.items.clear()
    paths.set_path("f7", "build", "x", "claude")
    for t in ("a", "b", "c", "d"):
        paths.step_done("f7", t)           # through build
    paths.set_auto("f7", False)
    assert paths.advance("f7", "merge") is False and not fake_queue.items
    f = paths.get("f7")
    assert f["done"][-1] == "merge" and f["next"]["station"] == "retro"
    paths.set_auto("f7", True)              # released: RETRO starts now
    assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"


# --- I10: no auto step commits to the default branch ------------------------------

import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402


def _git(cwd, *a):
    return subprocess.run(["git", "-C", cwd, *a], capture_output=True, text=True, check=True).stdout.strip()


_templates = {}


def _repo_copy(dst, build):
    """`dst` as a copy of the repo `build(path)` makes, built once per process: a copytree
    is a few ms, the git runs that build it several times that. Each copy has its own
    path, so nothing keyed by a repo's checkout (audits, caches) is shared between tests."""
    if build not in _templates:
        src = os.path.join(tempfile.mkdtemp(), "repo")
        os.makedirs(src)
        build(src)
        _templates[build] = src
    shutil.copytree(_templates[build], dst, symlinks=True)
    return dst


def _build_proj(main):
    for a in (("init", "-q", "-b", "master"), ("config", "user.email", "t@t"), ("config", "user.name", "t")):
        _git(main, *a)
    with open(os.path.join(main, "README.md"), "w") as f:
        f.write("x\n")
    _git(main, "add", "-A")
    _git(main, "commit", "-qm", "init")


@pytest.fixture
def repo_session(tmp_path, monkeypatch, state_dir):
    """A session titled "My Feature" in a repo's main checkout, on master."""
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path / "base"))
    main = _repo_copy(str(tmp_path / "proj"), _build_proj)
    sid = store.create_session(1, "proj", cwd=main)["id"]
    store.rename(sid, "My Feature")
    return sid, main


def _commit(cwd, name):
    with open(os.path.join(cwd, name), "w") as f:
        f.write(name)
    _git(cwd, "add", "-A"); _git(cwd, "commit", "-qm", name)


def _wrote(sid, t, path):
    with open(path, "w") as f:
        f.write("flow")
    store.append_event(sid, t, {"type": "tool", "name": "Write", "summary": path})


def test_build_here_moves_the_session_into_its_feature_worktree(repo_session, fake_queue, nextstep_on):
    sid, main = repo_session
    master = _git(main, "rev-parse", "master")
    t = _turn(sid, "/mattpocock-skills:grill-with-docs add X")
    _wrote(sid, t, os.path.join(main, "GLOSSARY.md"))
    paths.step_done(sid, t, choice="here")
    assert paths.continue_after_turn(_end(sid, t)) is True
    cwd = store.get_session(sid)["cwd"]
    assert cwd != main and _git(cwd, "rev-parse", "--abbrev-ref", "HEAD") == "feat/my-feature"
    assert _git(cwd, "log", "-1", "--format=%s") == "docs: decisions from the my-feature flow"
    assert _git(main, "rev-parse", "master") == master
    assert fake_queue.items[-1]["prompt"] == \
        f"/mattpocock-skills:implement Work in {cwd} on branch feat/my-feature, and commit there."


def test_build_here_builds_on_the_branch_the_agent_named_or_the_repaired_title(repo_session, fake_queue, nextstep_on):
    sid, main = repo_session
    t = _turn(sid, "/mattpocock-skills:grill-with-docs add X")
    _wrote(sid, t, os.path.join(main, "GLOSSARY.md"))
    paths.step_done(sid, t, choice="here", branch="fix/NRA-61-login-redirect")
    assert paths.continue_after_turn(_end(sid, t)) is True
    cwd = store.get_session(sid)["cwd"]
    assert _git(cwd, "rev-parse", "--abbrev-ref", "HEAD") == "fix/NRA-61-login-redirect"
    assert os.path.basename(cwd) == "fix-NRA-61-login-redirect"
    assert _git(cwd, "log", "-1", "--format=%s") == "docs: decisions from the NRA-61-login-redirect flow"
    other = store.create_session(1, "proj", cwd=main)["id"]
    store.rename(other, "Design-First Update Modal Redesign")
    t = _turn(other, "/mattpocock-skills:grill-with-docs add Y")
    paths.step_done(other, t, choice="here")                 # no name given: the title, repaired
    assert paths.continue_after_turn(_end(other, t)) is True
    assert _git(store.get_session(other)["cwd"], "rev-parse", "--abbrev-ref", "HEAD") == "feat/update-modal-redesign"


@pytest.fixture
def nested_session(repo_session, monkeypatch):
    """The chat's folder is a repo with one commit; the code is in a repo inside it."""
    from bridge import runner
    sid, main = repo_session
    code = _repo_copy(os.path.join(main, "code"), _build_proj)
    with open(os.path.join(code, "app.py"), "w") as f:
        f.write("app\n")
    _git(code, "add", "-A")
    _git(code, "commit", "-qm", "app")
    told = []
    monkeypatch.setattr(runner, "_notify", lambda chat, text, *a, **k: told.append(text))
    return sid, main, code, told


def test_build_here_builds_in_the_nested_repo_the_flow_wrote_in(nested_session, fake_queue, nextstep_on):
    sid, main, code, _ = nested_session
    t = _turn(sid, "/mattpocock-skills:grill-with-docs add X")
    _wrote(sid, t, os.path.join(code, "GLOSSARY.md"))
    paths.step_done(sid, t, choice="here", branch="feat/x")
    assert paths.continue_after_turn(_end(sid, t)) is True
    cwd = store.get_session(sid)["cwd"]
    assert os.path.isfile(os.path.join(cwd, "app.py")) and os.path.isfile(os.path.join(cwd, "GLOSSARY.md"))
    assert "feat/x" in _git(code, "branch") and "feat/x" not in _git(main, "branch")
    assert _git(code, "status", "--porcelain") == ""         # carried, not copied


def test_build_here_asks_which_repo_when_a_nested_one_may_hold_the_code(nested_session, server, fake_queue, nextstep_on,
                                                                        flows_on):
    """2026-12-29: a design flow wrote only its drafts, and its build got an empty worktree of the outer repo."""
    sid, main, code, told = nested_session
    monkey_csid = "cn1"
    store.set_claude_session_id(sid, monkey_csid)
    done = lambda **kw: server.post("/local/flow/done", {"claude_session_id": monkey_csid, **kw})["obj"]["text"]  # noqa: E731
    t = _turn(sid, "/mattpocock-skills:grill-with-docs add X")
    _wrote(sid, t, os.path.join(main, "GLOSSARY.md"))        # the grill's own file says nothing about the code
    said = done(choice="here", branch="feat/x")
    assert "StepDone again" in said and "code" in said       # told while its turn still runs
    assert paths.continue_after_turn(_end(sid, t)) is False  # it named none: nothing is made
    assert store.get_session(sid)["cwd"] == main and not fake_queue.items and "code" in told[-1]
    assert "feat/x" not in _git(main, "branch") + _git(code, "branch")

    t = _turn(sid, "the one in code")                        # the user says which: the waiting build starts, once
    assert "nope" in done(repo="nope")
    assert "build-here" in done(repo="code")
    assert paths.get(sid)["done"] == ["grill"]
    assert paths.continue_after_turn(_end(sid, t)) is True
    cwd = store.get_session(sid)["cwd"]
    assert os.path.isfile(os.path.join(cwd, "app.py")) and _git(cwd, "rev-parse", "--abbrev-ref", "HEAD") == "feat/x"
    assert "feat/x" not in _git(main, "branch") and os.path.isfile(os.path.join(main, "GLOSSARY.md"))


# --- the FLOW chip: REVIEW and AUDIT steps, per-session overrides, skipping ----------
# (.mystical/design-drafts/flow-chip/SPEC.md; the chip is Composer's, the overrides are flows.json's)

import json  # noqa: E402


@pytest.fixture
def pony_on(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ponytail", "mergereview"))   # REVIEW seeds on, as on an untouched install


def _stations(sid):
    return [s[0] for s in paths.get(sid)["stations"]]


def test_review_follows_its_chip_and_audit_follows_ponytail(state_dir, pony_on, monkeypatch):
    for path, want in (("build-here", "grill build-here review retro audit"),
                       ("design-here", "grill design build-here review retro"),
                       ("fix", "diagnose review retro"),
                       ("build", "grill spec tickets build merge retro audit"),
                       ("refactor", "improve tickets build merge retro audit")):
        paths.set_path("s1", path, "x", "rule")
        assert " ".join(_stations("s1")) == want, path
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "mergereview"))   # PONYTAIL off
    paths.set_path("s1", "build-here", "x", "rule")
    assert _stations("s1") == ["grill", "build-here", "review", "retro"]   # REVIEW is the council's: no AUDIT only
    flowsettings.change({"flow": "build", "key": "step", "step": "review", "value": False})
    assert _stations("s1") == ["grill", "build-here", "retro"]             # its chip off: no REVIEW


@pytest.fixture
def council_fake(monkeypatch):
    """The council as REVIEW reaches it: who sits, what start() was given, and the chat lines."""
    from bridge import council, tickets
    box = SimpleNamespace(started=[], said=[], raise_=None,
                          seats={"claude:1": dict(council._seat("on"), agent="claude", label="")})   # noqa: SLF001
    monkeypatch.setattr(council, "settings", lambda: dict(council.DEFAULTS))
    monkeypatch.setattr(council, "seats_for", lambda session, st: box.seats)

    def start(session, cwd, base="", since=0):
        if box.raise_:
            raise ValueError(box.raise_)
        box.started.append((session["id"], cwd, base))
        box.since = since
    monkeypatch.setattr(council, "start", start)
    monkeypatch.setattr(runner, "_notify", lambda chat, text, *a, **k: box.said.append(text))
    box.passed = tickets.council_passed
    return box


def test_review_here_is_the_council_on_the_sessions_checkout_and_base(repo_session, fake_queue, council_fake, monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "mergereview"))   # PONYTAIL off
    sid, main = repo_session
    _git(main, "checkout", "-qb", "release/x")                 # level with master: only the record tells them apart
    flowsettings.change({"flow": "build", "key": "step", "step": "grill", "value": False})
    t = _turn(sid, paths.start_flow(sid, "build", "you", "add a digest"))
    cwd = store.get_session(sid)["cwd"]
    assert paths.get(sid)["base"] == "release/x"                # recorded beside the branch
    assert paths.step_done(sid, t) == "review"
    assert paths.continue_after_turn(_end(sid, t)) is True
    assert council_fake.started == [(sid, cwd, "release/x")] and not fake_queue.items   # no /ponytail-review turn
    council_fake.passed(sid)                                    # the council passed
    assert paths.get(sid)["done"][-1] == "review" and fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"


def test_review_here_reads_this_build_when_the_folder_had_no_branch_out(repo_session, fake_queue, council_fake, monkeypatch):
    """Rivendell, 2026-12-30: the folder stood on a commit an old merged branch had ended on, and the council read
    everything since that branch: 47 files, 1 of them among the build's 14."""
    from bridge import council
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "mergereview"))   # PONYTAIL off
    sid, main = repo_session

    _git(main, "branch", "fix/old")
    _commit(main, "theirs")
    _git(main, "checkout", "-q", "--detach", "fix/old")
    flowsettings.change({"flow": "build", "key": "step", "step": "grill", "value": False})
    t = _turn(sid, paths.start_flow(sid, "build", "you", "add a digest"))
    assert paths.get(sid)["base"] == "master"
    cwd = store.get_session(sid)["cwd"]
    _commit(cwd, "mine")
    assert paths.step_done(sid, t) == "review" and paths.continue_after_turn(_end(sid, t)) is True
    assert council_fake.started == [(sid, cwd, "master")] and council_fake.since == paths.get(sid)["at"]
    assert [s for _, s in council.material(cwd, "master")["commits"]] == ["mine"]


@pytest.mark.parametrize("own", (["mine", "mine too"], []))
def test_review_here_reads_a_build_that_is_on_its_base_already(repo_session, fake_queue, council_fake, monkeypatch, own):
    """It went live from the build, as you asked, so nothing is left since the base. The council still reads what the
    build made, without what the branch held or took in before; a build that made nothing leaves nothing to read."""
    from bridge import council
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "mergereview"))   # PONYTAIL off
    sid, main = repo_session
    _git(main, "switch", "-qc", "feat/my-feature")              # the branch of an earlier flow, live too
    monkeypatch.setenv("GIT_COMMITTER_DATE", f"{int(time.time()) - 3600} +0000")
    _commit(main, "earlier")
    _git(main, "switch", "-q", "master"); _git(main, "merge", "-q", "--ff-only", "feat/my-feature")
    flowsettings.change({"flow": "build", "key": "step", "step": "grill", "value": False})
    t = _turn(sid, paths.start_flow(sid, "build", "you", "add a digest"))
    cwd = store.get_session(sid)["cwd"]
    monkeypatch.setenv("GIT_COMMITTER_DATE", f"{int(time.time()) - 60} +0000")
    _commit(main, "theirs")
    monkeypatch.delenv("GIT_COMMITTER_DATE")
    _git(cwd, "merge", "-q", "--ff-only", "master")
    for name in own:
        _commit(cwd, name)
    _git(main, "merge", "-q", "--ff-only", _git(cwd, "rev-parse", "HEAD"))
    assert paths.step_done(sid, t) == "review" and paths.continue_after_turn(_end(sid, t)) is True
    m = council.material(cwd, council_fake.started[-1][2], since=council_fake.since)
    assert [s for _, s in m["commits"]] == own[::-1] if own else m is None
    assert council.material(cwd, "master") is None              # not told since when: the base as it stands


def test_review_with_nothing_to_read_or_no_reviewer_is_passed_over_with_a_line(sess, fake_queue, council_fake,
                                                                             nextstep_on):
    for why in ("nothing", "no reviewer"):
        if why == "nothing":
            sid, council_fake.raise_ = sess, "nothing"
        else:
            sid, council_fake.raise_, council_fake.seats = store.create_session(1, "p")["id"], None, {}
        council_fake.said.clear()
        t = _turn(sid, "/mattpocock-skills:diagnosing-bugs the crash")
        assert paths.step_done(sid, t) == "review"
        assert paths.continue_after_turn(_end(sid, t)) is True
        assert not council_fake.started and paths.get(sid)["done"] == ["diagnose", "review"]
        assert len(council_fake.said) == 1 and council_fake.said[0].startswith("REVIEW passed over: ")
        assert (why == "nothing") == ("nothing to read" in council_fake.said[0])
        assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"


def test_review_found_mid_turn_waits_for_the_next_turn_end(sess, fake_queue, council_fake, nextstep_on):
    council_fake.raise_ = "running"
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    assert paths.continue_after_turn(_end(sess, t)) is False
    assert paths.get(sess)["next"]["started"] is False and not council_fake.said
    council_fake.raise_ = None
    other = _turn(sess, "and this")                             # the turn that held it ends
    assert paths.continue_after_turn(_end(sess, other)) is True
    assert [c[0] for c in council_fake.started] == [sess]
    council_fake.passed(sess)
    assert paths.get(sess)["done"] == ["diagnose", "review"]


def test_a_step_runs_in_the_worktree_its_agent_moved_into_unless_it_is_gone(tmp_path, state_dir, fake_queue,
                                                                             council_fake, nextstep_on):
    main, wt = str(tmp_path / "main"), str(tmp_path / "wt")
    os.makedirs(main)
    os.makedirs(wt)
    for work, home in ((wt, wt), (str(tmp_path / "removed"), main)):
        fake_queue.items.clear()
        sid = store.create_session(1, "p", cwd=main)["id"]
        store.set_work_cwd(sid, work)                   # the diagnose turn cd'd into a worktree
        t = _turn(sid, "/mattpocock-skills:diagnosing-bugs the crash")
        paths.step_done(sid, t)
        assert paths.continue_after_turn(_end(sid, t)) is True
        council_fake.passed(sid)
        assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"
        s = store.get_session(sid)
        assert s["cwd"] == home and (home != wt or s["work_cwd"] is None)  # the retro loads the branch's CLAUDE.md
    assert council_fake.started[0][1] == wt              # REVIEW, the council, reads the worktree


def test_skip_on_a_here_review_waits_for_its_council(sess, fake_queue, council_fake, nextstep_on):
    from bridge import tickets
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    paths.continue_after_turn(_end(sess, t))
    store.set_council(sess, {"status": "fixing"})              # its council is at work in this session
    assert tickets.skip_review(sess) is False
    store.set_council(sess, {"status": "stopped"})
    assert tickets.skip_review(sess) is True
    assert paths.get(sess)["done"] == ["diagnose", "review"] and fake_queue.items[-1]["prompt"] == "/mattpocock-skills:retro"


def test_a_council_that_stops_leaves_review_open_and_a_typed_review_ends_nothing(sess, fake_queue, council_fake,
                                                                                 nextstep_on):
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    paths.continue_after_turn(_end(sess, t))                    # the council runs; it stops: nothing calls passed
    r = _turn(sess, "/ponytail-review")
    assert _turn_end(_end(sess, r)) is False
    assert paths.get(sess)["done"] == ["diagnose"] and paths.get(sess)["next"]["station"] == "review"
    assert len(council_fake.started) == 1                       # a started REVIEW isn't started again


def test_audit_runs_last(sess, fake_queue, pony_on):
    paths.set_path(sess, "build-here", "x", "rule", done=["grill", "build-here", "review"])
    t = _turn(sess, "/mattpocock-skills:retro")
    assert paths.step_done(sess, t) == "audit"
    paths.continue_after_turn(_end(sess, t))
    assert fake_queue.items[-1]["prompt"] == "/ponytail-audit"
    a = _turn(sess, "/ponytail-audit")
    assert _turn_end(_end(sess, a)) is False   # the last step: nothing after it
    assert paths.get(sess)["done"][-1] == "audit" and paths.get(sess)["next"] is None


def test_a_session_override_wins_over_the_switch(sess, fake_queue, monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "router")   # AUTO NEXT STEPS off
    t = _turn(sess, "/mattpocock-skills:diagnosing-bugs the crash")
    paths.step_done(sess, t)
    assert paths.get(sess)["auto"] is False and paths.get(sess)["overrides"] == {}
    paths.set_option(sess, "nextstep", True)                                # this session only
    assert paths.get(sess)["auto"] is True and paths.get(sess)["overrides"] == {"nextstep": True}
    assert paths.continue_after_turn(_end(sess, t)) is True


def test_overrides_outlive_a_new_path_and_reset_follows_settings_again(sess, nextstep_on):
    paths.set_path(sess, "fix", "x", "rule")
    with pytest.raises(ValueError):
        paths.set_option(sess, "ponytail", True)                # only the three switches can be set here
    paths.set_option(sess, "autopick", False)
    paths.set_option(sess, "smartzone", False)
    paths.set_auto(sess, False)
    assert paths.get(sess)["overrides"] == {"autopick": False, "smartzone": False, "nextstep": False}
    paths.set_option(sess, "smartzone", None)
    paths.set_path(sess, "build", "y", "claude")
    assert paths.get(sess)["overrides"] == {"autopick": False, "nextstep": False} and paths.get(sess)["auto"] is False
    paths.reset(sess)
    assert paths.get(sess)["overrides"] == {} and paths.get(sess)["auto"] is True


def test_a_smart_zone_override_skips_the_compact(fake_queue, flow_job_with_next_at_160k):
    paths.set_option("f1", "smartzone", False)
    paths.continue_after_turn(flow_job_with_next_at_160k)
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:to-spec"]


def test_skip_to_marks_the_steps_between_skipped_and_starts_the_target(sess, fake_queue, pony_on):
    paths.set_path(sess, "build-here", "x", "rule", done=["grill", "build-here"])
    assert paths.skip_to(sess, "retro") == ""
    f = paths.get(sess)
    assert f["done"] == ["grill", "build-here", "review"] and f["skipped"] == ["review"]
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]
    end = store.create_session(1, "p")["id"]
    paths.set_path(end, "build-here", "x", "rule", done=["grill", "build-here", "review", "retro"])
    assert paths.skip_to(end, "") == ""                         # to the end: the path completes
    f = paths.get(end)
    assert f["next"] is None and f["skipped"] == ["audit"] and len(fake_queue.items) == 1
    fix = store.create_session(1, "p")["id"]
    paths.set_path(fix, "fix", "x", "rule", done=["diagnose"])
    assert paths.skip_to(fix, "diagnose") and paths.skip_to(fix, "nope")    # a done or unknown step: refused
    assert paths.skip_to("nopath", "") and paths.get(fix)["skipped"] == []


def test_a_skip_while_held_waits_for_the_release(sess, fake_queue, pony_on):
    paths.set_path(sess, "fix", "x", "rule", done=["diagnose"])
    paths.set_auto(sess, False)
    assert paths.skip_to(sess, "retro") == ""
    assert paths.get(sess)["next"]["station"] == "retro" and not fake_queue.items
    paths.set_auto(sess, True)
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]


def test_a_skip_mid_turn_spares_the_running_step_and_waits_for_its_end(sess, fake_queue, pony_on):
    paths.set_path(sess, "build-here", "x", "rule", done=["grill"])
    t = _turn(sess, "/mattpocock-skills:implement the thing")      # BUILD HERE runs
    assert paths.skip_to(sess, "retro") == ""
    assert paths.get(sess)["skipped"] == ["review"] and not fake_queue.items
    assert paths.step_done(sess, t) == "retro"
    assert paths.continue_after_turn(_end(sess, t)) is True
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]


def test_settings_and_step_routes(server, flow_session, monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "ponytail"))
    paths.set_path(flow_session, "fix", "x", "claude")
    r = server.post("/local/flow/settings", {"session": flow_session, "key": "autopick", "on": False})
    assert r["code"] == 200 and r["obj"]["flow"]["overrides"] == {"autopick": False}
    assert server.post("/local/flow/settings", {"session": flow_session, "reset": True})["obj"]["flow"]["overrides"] == {}
    assert server.post("/local/flow/settings", {"session": flow_session, "key": "ponytail", "on": True})["code"] == 400
    assert server.post("/local/flow/settings", {"session": "zzz", "reset": True})["code"] == 404
    r = server.post("/local/flow/step", {"session": flow_session, "to": "retro"})   # DIAGNOSE's turn runs
    assert r["code"] == 200 and r["obj"]["flow"]["skipped"] == ["review"]
    assert server.post("/local/flow/step", {"session": flow_session, "to": "nope"})["code"] == 400
    assert server.post("/local/flow/step", {"session": "zzz", "to": ""})["code"] == 404


def test_route_reads_the_session_overrides(server, flow_session, monkeypatch):
    from bridge import commands, route
    seen = {}
    monkeypatch.setattr(route, "pick", lambda text, **kw: seen.update(kw) or None)
    monkeypatch.setattr(commands, "available", lambda root: [])
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "autopick", "smartzone"))
    paths.set_path(flow_session, "fix", "x", "claude")
    paths.set_option(flow_session, "autopick", False)
    server.post("/local/route", {"session": flow_session, "text": "", "prompts": []})
    assert seen["off"] == frozenset({"autopick"})
    paths.reset(flow_session)
    paths.set_option(flow_session, "smartzone", False)
    server.post("/local/route", {"session": flow_session, "text": "", "prompts": []})
    assert seen["off"] == frozenset({"smartzone"})
    # route hears the pending step
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "ponytail"))
    paths.set_path(flow_session, "build-here", "x", "claude", done=["grill", "build-here", "review"])
    paths.step_done(flow_session, "t-" + flow_session)                  # RETRO done: AUDIT waits
    server.post("/local/route", {"session": flow_session, "text": "", "prompts": []})
    assert seen["flow_next"] == ("ponytail-audit", "")


# --- REVIEW after MERGE -----------------------------------------------------------

_BUILT = ["grill", "spec", "tickets", "build"]


def _steps(sid):
    return [st[0] for st in paths.stations(sid)]


def _switches(monkeypatch, *on):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in on)
    _reseed()


def _reseed():
    """Flow settings read afresh from the switches, as on an install that never set them."""
    flowsettings._cache.clear()   # noqa: SLF001
    if os.path.exists(flowsettings._file()):   # noqa: SLF001
        os.remove(flowsettings._file())   # noqa: SLF001


def test_review_follows_merge_only_with_tickets_and_its_own_switch_on(state_dir, monkeypatch):
    paths.set_path("f1", "build", "new", "claude")
    _switches(monkeypatch, "router", "ticketruns", "mergereview")
    assert _steps("f1") == _BUILT + ["merge", "review", "retro"]
    for on in (("router", "ticketruns"), ("router", "mergereview")):    # its own switch off, then TICKETS off
        _switches(monkeypatch, *on)
        assert _steps("f1") == _BUILT + ["merge", "retro"], on
    # the paths that merge nothing have REVIEW whatever TICKETS says (it is off here)
    paths.set_path("h", "build-here", "new", "claude")
    paths.set_path("b", "fix", "broken", "claude")
    assert _steps("h") == ["grill", "build-here", "review", "retro"] and _steps("b") == ["diagnose", "review", "retro"]


def test_merge_ending_settles_whether_review_follows(state_dir, monkeypatch):
    """The switches say until MERGE ends, and what the flow recorded says after: a flow
    past MERGE from before the step, or with it off, never grows one, and one that
    reached REVIEW keeps it when the switch goes off."""
    _switches(monkeypatch, "router", "ticketruns", "mergereview")
    paths.set_path("old", "build", "x", "claude", done=_BUILT + ["merge"])     # MERGE ended before the step existed
    assert _steps("old")[-2:] == ["merge", "retro"]
    paths.set_path("new", "build", "x", "claude", done=_BUILT)
    assert paths.advance("new", "merge") is False                                 # AUTO NEXT STEPS is off: nothing starts
    assert paths.get("new")["next"]["station"] == "review"
    _switches(monkeypatch, "router", "ticketruns")
    assert _steps("new")[-3:] == ["merge", "review", "retro"]                     # reached: it stays
    paths.set_path("off", "build", "x", "claude", done=_BUILT)
    paths.advance("off", "merge")
    assert paths.get("off")["next"]["station"] == "retro" and "review" not in _steps("off")
    _switches(monkeypatch, "router", "ticketruns", "mergereview")
    assert "review" not in _steps("off")                                          # passed over: it stays out


def test_review_done_goes_on_to_retro(state_dir, fake_queue, monkeypatch):
    _switches(monkeypatch, "router", "nextstep", "ticketruns", "mergereview")
    for sid in ("f1", "f2"):
        paths.set_path(sid, "build", "x", "claude", done=_BUILT + ["merge"])
        paths._cache[sid]["next"] = {"station": "review", "turn_id": "", "started": True}
    assert paths.advance("f1", "review") is True
    assert [i["prompt"] for i in fake_queue.items] == ["/mattpocock-skills:retro"]
    assert paths.get("f1")["done"][-2:] == ["merge", "review"]
    # The way on when the council stopped and you accept the work as it is: tell the
    # flow's session to go on, and its StepDone ends REVIEW.
    assert paths.step_done("f2", "t-go-on") == "retro"
    assert paths.get("f2")["done"][-2:] == ["merge", "review"]


# --- the six flows (flow-gear #01) ------------------------------------------

@pytest.mark.parametrize("choice, path, then", [(None, "design", "spec"), ("here", "design-here", "build-here")])
def test_design_goes_grill_design_build(router_on, nextstep_on, fake_queue, state_dir, choice, path, then):
    paths.set_path("d1", "design", "a new screen", "claude")
    assert paths.step_done("d1", "t1", choice=choice) == "design"
    assert paths.continue_after_turn(_job("d1", "t1")) is True
    assert fake_queue.items[-1]["prompt"] == paths.DESIGN_TEXT       # /design-first, told not to build
    assert paths.step_done("d1", "t2") == then                       # Approve: StepDone starts the build
    assert paths.get("d1")["path"] == path and paths.get("d1")["done"] == ["grill", "design"]
    if then == "spec":
        assert paths.continue_after_turn(_job("d1", "t2")) is True
        assert fake_queue.items[-1]["prompt"] == "/mattpocock-skills:to-spec"


def test_a_one_step_flow_ends_at_its_turns_clean_end(state_dir, nextstep_on, fake_queue):
    flow, step = "ask", "answer"
    paths.set_path("o1", flow, "you picked it", "rule")
    failed, stopped = _job("o1", "t1"), _job("o1", "t2")
    failed.status, stopped.interrupted = "error", True
    assert _turn_end(failed) is False and _turn_end(stopped) is False
    assert paths.get("o1")["done"] == []                               # a stopped or failed turn leaves it open
    _turn_end(_job("o1", "t3"))
    f = paths.get("o1")
    assert f["done"] == [step] and f["next"] is None and not fake_queue.items


def test_old_records_carry_on_under_the_new_names(state_dir, nextstep_on):
    old = {"skill": None, "by": "rule", "why": "x", "at": 1, "skipped": [], "last": "t1",
           "overrides": {"nextstep": False}}
    recs = {"a": dict(old, path="feature", done=["grill"], next={"station": "spec", "turn_id": "t1", "started": False}),
            "b": dict(old, path="feature-here", done=["grill"], next={"station": "build-here", "turn_id": "t1"}),
            "c": dict(old, path="bug", done=["diagnose"], next={"station": "review", "turn_id": "t1"}),
            "d": dict(old, path="refactor", done=[], next=None)}
    # a flow from before overrides: held (auto False) stays held
    pre = {"path": "fix", "skill": None, "by": "rule", "why": "x", "at": 1, "done": [], "next": None, "last": None}
    with open(paths._file(), "w") as f:   # noqa: SLF001
        json.dump({**recs, "on": dict(pre, auto=True), "held": dict(pre, auto=False)}, f)
    paths._cache.clear()
    assert paths.get("on")["overrides"] == {} and paths.get("on")["auto"] is True
    assert paths.get("held")["overrides"] == {"nextstep": False} and paths.get("held")["auto"] is False
    got = {k: paths.get(k) for k in recs}
    assert {k: g["path"] for k, g in got.items()} == {"a": "build", "b": "build-here", "c": "fix", "d": "refactor"}
    assert all(got[k]["done"] == recs[k]["done"] and got[k]["next"] == recs[k]["next"]
               and got[k]["overrides"] == {"nextstep": False} for k in recs)
    assert paths.step_done("a", "t2") == "tickets"                     # and it carries on
    assert paths.set_path("s1", "feature-here", "x", "rule")["path"] == "build-here"   # set_path takes them too


# --- ticket 02: the flow a send names starts at its turn ----------------------

def test_a_tapped_flow_records_it_and_puts_its_first_step_in_front(sess, router_on):
    guessed = store.create_session(1, "p")["id"]
    paths.start_flow(guessed, "fix", "guess", "the list jumps")
    assert (paths.get(guessed)["by"], paths.get(guessed)["why"]) == ("guess", "the box guessed FIX")
    assert paths.start_flow(sess, "refactor", "you", "x y") == "/mattpocock-skills:improve-codebase-architecture x y"
    f = paths.get(sess)
    assert (f["path"], f["by"], f["why"]) == ("refactor", "you", "you picked REFACTOR")
    t = _turn(sess, "/mattpocock-skills:improve-codebase-architecture x y")   # the turn joins the recorded flow, not a new one
    assert paths.get(sess)["path"] == "refactor" and paths.get(sess)["by"] == "you"
    assert paths.step_done(sess, t) is not None


def test_ship_goes_behind_the_no_path_line_and_ends_with_the_turn(sess, nextstep_on, fake_queue):
    flow, step = "ship", "ship"
    prompt = paths.start_flow(sess, flow, "you", "merge this")
    assert prompt == paths.NO_PATH + "merge this"
    t = _turn(sess, prompt)
    assert paths.get(sess)["path"] == flow
    _turn_end(_job(sess, t))
    assert paths.get(sess)["done"] == [step] and not fake_queue.items


def test_a_flow_queued_behind_a_turn_step_finds_it_finished(sess, nextstep_on, fake_queue):
    """The runner ends a turn's own step before the queue starts the prompt behind it, which may
    start another flow: that flow's step is never taken for the turn before it."""
    job = _end(sess, _turn(sess, paths.start_flow(sess, "ask", "you", "why")))
    paths.end_turn_step(job)                                              # the runner, before the queue moves
    _turn(sess, paths.start_flow(sess, "ship", "guess", "merge it"))      # the prompt queued behind it
    assert paths.continue_after_turn(job) is False                        # then the ASK turn's after-turn
    [ask] = paths.past(sess)
    assert (ask["done"], ask["stopped"]) == (["answer"], None)
    f = paths.get(sess)
    assert (f["path"], f["done"], f["end"]) == ("ship", [], None)


def test_another_flow_replaces_the_running_one_the_same_keeps_it(sess, nextstep_on):
    paths.start_flow(sess, "build", "you", "add a digest")
    paths.step_done(sess, _turn(sess, "/mattpocock-skills:grill-with-docs add a digest"))
    before = paths.get(sess)
    assert paths.start_flow(sess, "build", "guess", "and the footer") == "and the footer"
    assert paths.get(sess) == before                               # nothing recorded
    assert paths.start_flow(sess, "fix", "you", "it crashes") == "/mattpocock-skills:diagnosing-bugs it crashes"
    f = paths.get(sess)
    assert (f["path"], f["done"], f["by"]) == ("fix", [], "you")


def test_a_finished_flow_tapped_again_starts_over_and_a_replaced_one_stays_put(sess, nextstep_on, fake_queue):
    paths.start_flow(sess, "ask", "you", "why")
    _turn_end(_job(sess, _turn(sess, paths.NO_PATH + "why")))
    assert paths.start_flow(sess, "ask", "you", "and how") == paths.NO_PATH + "and how"
    assert paths.get(sess)["done"] == []
    # a replaced flow's ticket set no longer moves it
    other = store.create_session(1, "p")["id"]
    paths.start_flow(other, "build", "you", "big thing")
    at = paths.get(other)["at"]                                    # what the set keeps as flow_at
    paths.start_flow(other, "fix", "you", "it crashes")            # the same second: `at` still moves
    assert paths.get(other)["at"] != at
    paths.mark_done(other, "build", at)
    assert paths.advance(other, "merge", at) is False and paths.get(other)["done"] == []


def _send(monkeypatch, body, agent="claude"):
    """POST /local/run with the run faked: (answer, code, the run's kwargs or None)."""
    from bridge import profiles, relevance
    from bridge.dashboard import server as dash
    seen, box = [], {}
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat, prompt, *a, **kw: seen.append(dict(kw, prompt=prompt))
                        or SimpleNamespace(id="j", store_session_id=SID))
    monkeypatch.setattr(relevance, "gate", lambda *a, **k: None)
    monkeypatch.setattr(profiles, "agent_for", lambda *a, **k: agent)
    h = dash.Handler.__new__(dash.Handler)
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)   # noqa: SLF001
    h._run(555, {"session_id": SID, **body})
    return box["obj"], box["code"], (seen[0] if seen else None)


def test_a_send_carries_its_flow_to_the_run(monkeypatch, router_on):
    _obj, code, run = _send(monkeypatch, {"prompt": "add a digest", "flow": "build", "by": "you"})
    assert code == 200 and (run["flow"], run["flow_by"], run["prompt"]) == ("build", "you", "add a digest")
    _obj, _code, run = _send(monkeypatch, {"prompt": "add a digest"})
    assert run["flow"] is None
    _obj, _code, run = _send(monkeypatch, {"prompt": "add it", "flow": "build", "by": "you", "no_path": True})
    assert run["prompt"] == "add it"                                  # a flow wins over the no-path flag


def test_the_bridge_refuses_a_flow_it_cant_take(monkeypatch, router_on):
    from bridge import flowsettings
    monkeypatch.setattr(flowsettings, "flow_on", lambda f: f != "fix")
    for body, agent, why in (({"prompt": "add it", "flow": "nope", "by": "you"}, "claude", "unknown flow"),
                             ({"prompt": "it crashes", "flow": "fix", "by": "you"}, "claude", "FIX is switched off"),
                             ({"prompt": "add it", "flow": "build", "by": "someone"}, "claude", "by"),
                             ({"prompt": "/compact add it", "flow": "build", "by": "you"}, "claude", "/"),
                             ({"prompt": "add it", "flow": "build", "by": "you"}, "kimi", "Claude")):
        obj, code, run = _send(monkeypatch, body, agent)
        assert code == 400 and why in obj["error"] and run is None, why
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    obj, code, run = _send(monkeypatch, {"prompt": "add it", "flow": "build", "by": "you"})
    assert code == 400 and "FLOWS is off" in obj["error"] and run is None


def test_a_queued_prompt_keeps_its_flow_until_it_runs(monkeypatch, router_on):
    from bridge import queue_manager
    from bridge.dashboard import server as dash
    got, box = [], {}
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: got.append(kw) or "q1")
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {})
    h = dash.Handler.__new__(dash.Handler)
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)   # noqa: SLF001
    h._queue("enqueue", 1, {"session_id": SID, "text": "add it", "flow": "fix", "by": "guess"})
    assert (got[0]["flow"], got[0]["flow_by"]) == ("fix", "guess")
    h._queue("enqueue", 1, {"session_id": SID, "text": "add it", "flow": "nope", "by": "guess"})
    assert box["code"] == 400 and len(got) == 1
    runs = []
    monkeypatch.setattr(runner, "start_streaming_job", lambda **kw: runs.append(kw))
    item = queue_manager.QueueItem(id="q", session_id=SID, chat_id=1, project=None, text="a", prompt="a", images=[],
                                   model=None, effort=None, permission_mode=None, width=0, sel=[], surface="dashboard",
                                   flow="fix", flow_by="guess")
    queue_manager._default_run_fn(item)                           # noqa: SLF001
    assert (runs[0]["flow"], runs[0]["flow_by"]) == ("fix", "guess")


def test_a_turn_sent_with_a_flow_starts_it(state_dir, router_on, monkeypatch):
    """The runner's half: start_streaming_job records the flow and runs the grill's command."""
    from bridge import state, titler
    seen = {}
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(titler, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_run_streaming", lambda job, prompt, *a: seen.update(prompt=prompt))
    s = store.create_session(555, "/flow-run", cwd=config.BASE_PATH)
    job = runner.start_streaming_job(555, "add a digest", [], project=config.BASE_PATH, session_id=s["id"],
                                     flow="build", flow_by="you")
    state.release_run(job.store_session_id)
    assert seen["prompt"].startswith("/mattpocock-skills:grill-with-docs add a digest")
    assert store.turn_prompt(job.id) == "/mattpocock-skills:grill-with-docs add a digest"
    assert (paths.get(s["id"])["path"], paths.get(s["id"])["by"]) == ("build", "you")


# AUDIT reuses an audit another chat made, in the last day, of a commit that holds this head.

def _build_one_commit(r):
    for a in (("init", "-q"), ("config", "user.email", "t@t"), ("config", "user.name", "t"),
              ("commit", "-q", "--allow-empty", "-m", "one")):
        _git(r, *a)


@pytest.fixture
def repo(tmp_path):
    return _repo_copy(str(tmp_path / "repo"), _build_one_commit)


def _with(job, **kw):
    return SimpleNamespace(**{**vars(job), **kw})


def _audit_turn(sid, repo, prompt="/ponytail-audit"):
    from bridge import git
    t = "t-" + os.urandom(4).hex()
    store.start_turn(sid, t, prompt, None, sha=git.head_sha(repo))
    return t


def _at_audit(repo):
    """A build-here flow in `repo` whose RETRO just ended: its AUDIT starts now."""
    s = store.create_session(1, "p", cwd=repo)["id"]
    paths.set_path(s, "build-here", "x", "rule", done=["grill", "build-here", "review"])
    t = _turn(s, "/mattpocock-skills:retro")
    paths.step_done(s, t)
    return s, _end(s, t)


def test_a_second_audit_an_hour_later_is_pointed_at_the_first(state_dir, fake_queue, pony_on, repo):
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    paths.end_turn_step(_with(_end(a, ta), result="Found 3.\nNot checked: jobs/"))
    report = paths._report(repo, ta, a)
    assert open(report, encoding="utf-8").read().strip().endswith("Not checked: jobs/")
    from contextlib import closing
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET started=started-3600 WHERE id=?", (ta,))
    b, job = _at_audit(repo)
    paths.continue_after_turn(job)
    p = fake_queue.items[-1]["prompt"]
    assert p.startswith("/ponytail-audit ") and a[:8] in p and report in p and "Not checked" in p


def test_an_audit_with_no_earlier_one_or_of_an_older_commit_gets_the_whole_repo_prompt(state_dir, fake_queue,
                                                                                         pony_on, repo):
    b, job = _at_audit(repo)
    paths.continue_after_turn(job)
    assert fake_queue.items[-1]["prompt"] == "/ponytail-audit"
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    paths.end_turn_step(_with(_end(a, ta), result="Found 3."))
    _git(repo, "commit", "-q", "--allow-empty", "-m", "two")
    b, job = _at_audit(repo)
    paths.continue_after_turn(job)
    assert fake_queue.items[-1]["prompt"] == "/ponytail-audit"   # this head has work it never read


def test_an_audit_still_running_is_waited_on_then_reused(state_dir, fake_queue, pony_on, repo):
    from bridge import waits
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    b, job = _at_audit(repo)
    assert paths.continue_after_turn(job) is False and not fake_queue.items
    assert waits.get(b)["on"] == a and paths.get(b)["next"]["started"] is False
    end = _with(_end(a, ta), result="Found 3.", elapsed=1)
    paths.end_turn_step(end)
    waits.target_ended(end)
    p = fake_queue.items[-1]["prompt"]
    assert fake_queue.items[-1]["sid"] == b and p.startswith("/ponytail-audit ") and a[:8] in p
    assert not waits.waiting(b)


def test_an_audit_that_fails_while_waited_on_leaves_the_whole_repo_audit(state_dir, fake_queue, pony_on, repo):
    from bridge import waits
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    b, job = _at_audit(repo)
    paths.continue_after_turn(job)
    waits.target_ended(_with(_end(a, ta, "error"), error_msg="boom"))
    assert fake_queue.items[-1] == {**fake_queue.items[-1], "sid": b, "prompt": "/ponytail-audit"}


def test_an_audit_carried_on_by_a_resume_is_still_waited_on(state_dir, fake_queue, pony_on, repo):
    from bridge import runner as r, waits
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    _end(a, ta, "error")                                 # a restart cut it
    store.start_turn(a, "t-nudge01", r.RESUME_NUDGE, None)
    b, job = _at_audit(repo)
    assert paths.continue_after_turn(job) is False and waits.get(b)["on"] == a


def test_an_audit_that_ended_before_its_wait_was_recorded_is_reused(state_dir, fake_queue, pony_on, repo, monkeypatch):
    from bridge import waits
    a = store.create_session(1, "p", cwd=repo)["id"]
    ta = _audit_turn(a, repo)
    add = waits.add_step

    def ends_first(*args):   # the audit ends between the lookup and the wait
        paths.end_turn_step(_with(_end(a, ta), result="Found 3."))
        add(*args)
    monkeypatch.setattr(waits, "add_step", ends_first)
    b, job = _at_audit(repo)
    assert paths.continue_after_turn(job) is True and a[:8] in fake_queue.items[-1]["prompt"]
    assert not waits.waiting(b)
