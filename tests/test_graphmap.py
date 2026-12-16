"""Unit tests for bridge/graphmap.py — graphify CLI integration.
Run: python -m pytest tests/test_graphmap.py -v"""

import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402

from bridge import aifeatures, browser, config, graphmap, project_config  # noqa: E402

_REAL_REPO_ON = graphmap.repo_on


@pytest.fixture(autouse=True)
def _graph_on(monkeypatch):
    """Everything below is about the graphify integration, not the AI-tab switch
    that gates it — pin it on so a bridge with the map switched off doesn't turn
    the suite red. The switch itself has its own tests at the bottom."""
    monkeypatch.setattr(aifeatures, "enabled", lambda k: True)
    # and each repo's own switch (SETTINGS ▸ Projects), tested at the bottom
    monkeypatch.setattr(graphmap, "repo_on", lambda cwd: True)


def _git(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _mkrepo(tmp_path, name="proj"):
    """A real git repo under BASE_PATH with one commit; returns its abs path."""
    d = os.path.join(config.BASE_PATH, f"{name}_{os.path.basename(str(tmp_path))}")
    os.makedirs(d, exist_ok=True)
    subprocess.run(["git", "init", "-q", d], check=True)
    _git(d, "config", "user.email", "t@example.com")
    _git(d, "config", "user.name", "Tester")
    with open(os.path.join(d, "a.py"), "w") as f:
        f.write("x = 1\n")
    _git(d, "add", "-A")
    _git(d, "commit", "-qm", "init")
    return d


def _head8(d):
    return subprocess.run(["git", "rev-parse", "--short=8", "HEAD"], cwd=d,
                          capture_output=True, text=True).stdout.strip()


def _write_graph(d, built_commit):
    out = os.path.join(d, graphmap.OUT_DIR)
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "graph.json"), "w") as f:
        json.dump({"built_at_commit": built_commit, "nodes": [], "links": []}, f)


def _fake_thread(spawned):
    """A threading.Thread stand-in recording its target and args, and that it started."""
    class FakeThread:
        def __init__(self, target=None, args=(), daemon=None):
            spawned["target"], spawned["args"] = target, args

        def start(self):
            spawned["started"] = True
    return FakeThread


# --- graphify_bin ------------------------------------------------------------

def test_bin_resolution_prefers_path_and_is_none_when_absent(monkeypatch):
    monkeypatch.setattr(graphmap.shutil, "which", lambda _: "/usr/bin/graphify")
    monkeypatch.setattr(graphmap, "_graphify_bin", None)
    assert graphmap.graphify_bin() == "/usr/bin/graphify"
    monkeypatch.setattr(graphmap.shutil, "which", lambda _: None)
    monkeypatch.setattr(graphmap.os, "access", lambda *_a, **_k: False)
    monkeypatch.setattr(graphmap, "_graphify_bin", None)
    assert graphmap.graphify_bin() is None


# --- graph_state -------------------------------------------------------------

def test_state_no_graph_fresh_stale_and_wrong_shape(tmp_path, monkeypatch):
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    d = _mkrepo(tmp_path)
    st = graphmap.graph_state(d)
    assert st["exists"] is False and st["built_commit"] is None
    assert st["available"] is True and st["building"] is False
    _write_graph(d, _head8(d))
    st = graphmap.graph_state(d)
    assert st["exists"] is True and st["stale"] is False
    assert st["built_commit"] == _head8(d)
    with open(os.path.join(d, "b.py"), "w") as f:
        f.write("y = 2\n")
    _git(d, "add", "-A")
    _git(d, "commit", "-qm", "more")
    assert graphmap.graph_state(d)["stale"] is True
    with open(os.path.join(d, graphmap.OUT_DIR, "graph.json"), "w") as f:
        json.dump([], f)
    st = graphmap.graph_state(d)
    assert st["built_commit"] is None and st["exists"] is True
    # No git and no graphify is harmless.
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: None)
    d = os.path.join(config.BASE_PATH, f"nogit_{os.path.basename(str(tmp_path))}")
    os.makedirs(d, exist_ok=True)
    assert graphmap.graph_state(d) == {"available": False, "exists": False, "built_commit": None,
                                       "built_at": None, "head": None, "stale": False, "building": False,
                                       "repo_on": True}


# --- explain -----------------------------------------------------------------

def test_explain(monkeypatch, tmp_path):
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: None)
    assert "not installed" in graphmap.explain(str(tmp_path), "x")
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    d = _mkrepo(tmp_path)
    assert "No graph yet" in graphmap.explain(d, "x")
    _write_graph(d, _head8(d))
    out = {"stdout": "A" * 5000}

    class FakeProc:
        returncode = 0
        stderr = ""

        @property
        def stdout(self):
            return out["stdout"]
    monkeypatch.setattr(graphmap.subprocess, "run", lambda *a, **k: FakeProc())
    got = graphmap.explain(d, "x")
    assert len(got) < 4000 and got.endswith("…(truncated)")
    # Never hands graphify an option. The dashboard's GET /local/graph/explain takes `q`
    # from any page that can reach localhost. graphify's explain reads argv[2] as the node
    # verbatim, so `--` would itself become the node; a query that looks like a flag is
    # refused instead, which holds under any future graphify parser too.
    calls = []
    out["stdout"] = "ok"
    monkeypatch.setattr(graphmap.subprocess, "run", lambda argv, **k: calls.append(argv) or FakeProc())
    assert graphmap.explain(d, "--graph=/etc/passwd") != "ok"
    assert graphmap.explain(d, "-h") != "ok"
    assert calls == []
    assert graphmap.explain(d, "Handler") == "ok"
    assert calls == [["/usr/bin/graphify", "explain", "Handler"]]


# --- update / exclude / refresh ---------------------------------------------

_real_subprocess_run = subprocess.run  # Save before any monkeypatching


def _fake_update_ok(d):
    """A subprocess.run stub that fabricates graphify's output artifact."""
    def run(cmd, cwd=None, **k):
        # Only intercept graphify commands; let git commands through to the real subprocess
        if cmd and "graphify" in str(cmd[0]):
            _write_graph(cwd, _head8(cwd))
            class P:
                returncode = 0
                stdout = "Code graph updated."
                stderr = ""
            return P()
        # For non-graphify commands (e.g., git), use the real subprocess
        return _real_subprocess_run(cmd, cwd=cwd, **k)
    return run


def test_update_builds_and_excludes_once_and_runs_local_only(tmp_path, monkeypatch):
    """No LLM backend (graphify picks one from any API key in the env, or falls back
    to `claude -p`) and no query log, on every graphify the bridge starts."""
    d = _mkrepo(tmp_path)
    monkeypatch.delenv("GRAPHIFY_BACKEND", raising=False)
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    envs = []
    fake = _fake_update_ok(d)
    monkeypatch.setattr(graphmap.subprocess, "run",
                        lambda cmd, **k: (envs.append(k.get("env")) if "graphify" in str(cmd[0]) else None) or fake(cmd, **k))
    ok, msg = graphmap.update(d)
    assert ok is True
    os.remove(os.path.join(d, graphmap.OUT_DIR, "graph.json"))  # force "first build" again
    graphmap.update(d)
    with open(os.path.join(d, ".git", "info", "exclude")) as f:
        assert f.read().count("graphify-out/") == 1
    graphmap.explain(d, "a")
    assert len(envs) >= 3
    for env in envs:
        assert env["GRAPHIFY_BACKEND"] == "none"
        assert env["GRAPHIFY_QUERY_LOG_DISABLE"] == "1"
        assert env["PATH"] == os.environ["PATH"]
    # The pack tells the agent to run `graphify explain` itself; that one inherits the session's env.
    from bridge import runner
    env = runner._run_env(None)
    assert env["GRAPHIFY_BACKEND"] == "none" and env["GRAPHIFY_QUERY_LOG_DISABLE"] == "1"
    monkeypatch.setenv("GRAPHIFY_BACKEND", "ollama")             # one you set is kept
    assert graphmap.local_only_env()["GRAPHIFY_BACKEND"] == "ollama"


def test_update_excludes_in_a_worktree(tmp_path, monkeypatch):
    """A worktree's .git is a file, not a dir; its ignores live in the repo's
    common info/exclude."""
    d = _mkrepo(tmp_path)
    wt = d + "-wt"
    _git(d, "worktree", "add", "--detach", wt)
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    monkeypatch.setattr(graphmap.subprocess, "run", _fake_update_ok(wt))
    ok, _ = graphmap.update(wt)
    assert ok is True
    st = _real_subprocess_run(["git", "-C", wt, "status", "--porcelain"], capture_output=True, text=True)
    assert "graphify-out" not in st.stdout


def _fake_update_calls(d, writes_html):
    """Stub graphify: records subcommands; `update` writes graph.json (and
    graph.html only when `writes_html`), `export html` writes graph.html."""
    calls = []

    def run(cmd, cwd=None, **k):
        if cmd and "graphify" in str(cmd[0]):
            sub = list(cmd[1:])
            calls.append(sub)
            html = os.path.join(cwd, graphmap.OUT_DIR, "graph.html")
            if sub[:1] == ["update"]:
                _write_graph(cwd, _head8(cwd))
                if writes_html:
                    open(html, "w").close()
            elif sub[:2] == ["export", "html"]:
                open(html, "w").close()

            class P:
                returncode = 0
                stdout = stderr = ""
            return P()
        return _real_subprocess_run(cmd, cwd=cwd, **k)

    return calls, run


def test_update_renders_viz_when_graphify_skipped_it(tmp_path, monkeypatch):
    """Above graphify's 5000-node viz cap `update` writes no graph.html, so the
    MAP tab iframes a 404. update() must fall back to `export html`, and leave one
    graphify wrote alone."""
    d = _mkrepo(tmp_path)
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    calls, run = _fake_update_calls(d, writes_html=False)
    monkeypatch.setattr(graphmap.subprocess, "run", run)
    ok, _msg = graphmap.update(d)
    assert ok is True
    assert calls == [["update", "."], ["export", "html"]]
    assert os.path.isfile(os.path.join(d, graphmap.OUT_DIR, "graph.html"))
    calls, run = _fake_update_calls(d, writes_html=True)
    monkeypatch.setattr(graphmap.subprocess, "run", run)
    graphmap.update(d)
    assert calls == [["update", "."]]


def test_update_without_binary_while_building_or_failing(tmp_path, monkeypatch):
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: None)
    ok, msg = graphmap.update(str(tmp_path))
    assert ok is False and "not installed" in msg
    d = _mkrepo(tmp_path)
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    lock = graphmap._lock_for(d)
    lock.acquire()          # simulate an in-flight build
    try:
        ok, msg = graphmap.update(d)
        assert ok is False and msg == "already building"
    finally:
        lock.release()

    class P:
        returncode = 2
        stdout = ""
        stderr = "boom"
    monkeypatch.setattr(graphmap.subprocess, "run", lambda *a, **k: P())
    ok, msg = graphmap.update(d)
    assert ok is False and "boom" in msg


def test_refresh_async_and_update_async(tmp_path, monkeypatch):
    """Not a repo or no cwd: nothing spawns. The first turn in a mapped-never project
    builds the graph (full-build timeout); one with a graph refreshes it."""
    plain = str(tmp_path / "plain")
    os.makedirs(plain)
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    spawned = {}
    monkeypatch.setattr(graphmap.threading, "Thread", _fake_thread(spawned))
    graphmap.refresh_async(plain)
    graphmap.refresh_async(None)
    assert spawned == {}
    d = _mkrepo(tmp_path)
    graphmap.refresh_async(d)
    assert spawned.get("started") and spawned["args"] == (d, graphmap.BUILD_TIMEOUT)
    spawned.clear()
    _write_graph(d, _head8(d))
    graphmap.refresh_async(d)
    assert spawned.get("started") and spawned["args"] == (d, graphmap.REFRESH_TIMEOUT)
    spawned.clear()
    st = graphmap.update_async(d, 42)
    assert spawned == {"target": graphmap.update, "args": (d, 42), "started": True}
    assert set(st) == {"available", "exists", "built_commit", "built_at", "head",
                       "stale", "building", "repo_on"}
    assert st["building"] is True   # forced True so a poller doesn't render stale graph


# --- graph_pack ----------------------------------------------------------------

def _write_rich_graph(d):
    """Two communities; file `big.py` has the highest degree (3 links)."""
    out = os.path.join(d, graphmap.OUT_DIR)
    os.makedirs(out, exist_ok=True)
    nodes = [
        {"id": "big", "label": "big.py", "community": 0,
         "metadata": {"kind": "file"}},
        {"id": "fn1", "label": "fn1()", "community": 0, "metadata": {"kind": "function"}},
        {"id": "fn2", "label": "fn2()", "community": 0, "metadata": {"kind": "function"}},
        {"id": "small", "label": "small.py", "community": 1,
         "metadata": {"kind": "file"}},
    ]
    links = [
        {"source": "big", "target": "fn1", "relation": "contains"},
        {"source": "big", "target": "fn2", "relation": "contains"},
        {"source": "small", "target": "big", "relation": "imports_from"},
    ]
    with open(os.path.join(out, "graph.json"), "w") as f:
        json.dump({"built_at_commit": "deadbeef", "nodes": nodes, "links": links}, f)
    with open(os.path.join(out, ".graphify_labels.json"), "w") as f:
        json.dump({"0": "core engine", "1": "helpers"}, f)


def test_graph_pack(tmp_path):
    assert graphmap.graph_pack(str(tmp_path)) == ""
    assert graphmap.graph_pack(None) == ""
    d = _mkrepo(tmp_path)
    _write_rich_graph(d)
    pack = graphmap.graph_pack(d)
    assert pack.startswith("# Project map")
    assert "core engine" in pack and "big.py" in pack
    assert "deadbeef" not in pack          # no commit hashes in the prompt
    assert graphmap.graph_pack(d) is pack  # byte-stable and memoized: the same object
    graph = os.path.join(d, graphmap.OUT_DIR, "graph.json")
    nodes = [{"id": f"n{i}", "label": "x" * 200, "community": i,
              "metadata": {"kind": "file"}} for i in range(60)]
    with open(graph, "w") as f:
        json.dump({"built_at_commit": "c", "nodes": nodes, "links": []}, f)
    graphmap._pack_cache.clear()
    pack = graphmap.graph_pack(d)
    assert pack != "" and (len(pack) + 3) // 4 <= graphmap.PACK_TOKEN_BUDGET
    # Corrupt or wrong-shaped JSON is an empty pack, never an error.
    for bad in ("{nope", "[]", json.dumps({"nodes": [{"id": "a", "community": 0, "metadata": "oops"}], "links": []}),
                json.dumps({"nodes": ["just-a-string"], "links": []})):
        with open(graph, "w") as f:
            f.write(bad)
        graphmap._pack_cache.clear()
        assert graphmap.graph_pack(d) == "", bad
        assert graphmap.graph_pack(d) == "", bad          # repeat: served from cache


# --- the AI-tab switch --------------------------------------------------------
# Off means off, not just hidden: nothing builds, refreshes, explains or lands in
# a system prompt.

def test_switched_off_means_off(tmp_path, monkeypatch):
    d = _mkrepo(tmp_path)
    _write_rich_graph(d)
    assert graphmap.graph_pack(d)          # sanity: on, there is something to inject
    monkeypatch.setattr(graphmap, "_graphify_bin", "/usr/bin/graphify")
    monkeypatch.setattr(aifeatures, "enabled", lambda k: k != "graph")
    assert graphmap.graph_state(d)["available"] is False   # reads HEAD with git, so before the run guard
    monkeypatch.setattr(graphmap.subprocess, "run",
                        lambda *a, **k: pytest.fail("graphify ran while switched off"))
    monkeypatch.setattr(graphmap.threading, "Thread",
                        lambda *a, **k: pytest.fail("refresh spawned while switched off"))
    ok, msg = graphmap.update(d)
    assert ok is False and msg == graphmap.OFF_MSG
    assert graphmap.explain(d, "anything") == graphmap.OFF_MSG
    graphmap.refresh_async(d)
    graphmap._pack_cache.clear()           # the on-answer was just memoized
    assert graphmap.graph_pack(d) == ""


# ── each repo's own switch (SETTINGS ▸ Projects ▸ Project map) ──────────────

def test_repo_switch_defaults_to_whether_the_repo_has_a_map_and_a_worktree_follows_it(tmp_path, monkeypatch):
    monkeypatch.setattr(graphmap, "repo_on", _REAL_REPO_ON)
    d = _mkrepo(tmp_path)
    wt = d + "-wt"
    _git(d, "worktree", "add", "-q", "-b", "feat", wt)
    assert graphmap.repo_on(d) is False and graphmap.repo_on(wt) is False   # never mapped: off until you turn it on
    assert project_config.set_map(browser.rel(d), True) is True
    assert graphmap.repo_on(d) is True and graphmap.repo_on(wt) is True
    d2 = _mkrepo(tmp_path, "mapped")
    _write_rich_graph(d2)
    assert graphmap.repo_on(d2) is True        # mapped under the machine-wide switch: keeps it


def test_repo_switch_off_stops_the_build_the_refresh_and_the_pack(tmp_path, monkeypatch):
    monkeypatch.setattr(graphmap, "repo_on", _REAL_REPO_ON)
    d = _mkrepo(tmp_path)
    _write_rich_graph(d)
    project_config.set_map(browser.rel(d), False)
    st = graphmap.graph_state(d)
    assert st["repo_on"] is False and st["available"] is False
    assert graphmap.blocked_reason(d) == graphmap.OFF_REPO_MSG
    monkeypatch.setattr(graphmap, "_graphify_bin", "/usr/bin/graphify")
    monkeypatch.setattr(graphmap.subprocess, "run",
                        lambda *a, **k: pytest.fail("graphify ran while the repo is off"))
    monkeypatch.setattr(graphmap.threading, "Thread",
                        lambda *a, **k: pytest.fail("refresh spawned while the repo is off"))
    ok, msg = graphmap.update(d)
    assert ok is False and msg == graphmap.OFF_REPO_MSG
    assert graphmap.explain(d, "anything") == graphmap.OFF_REPO_MSG
    graphmap.refresh_async(d)
    graphmap._pack_cache.clear()
    assert graphmap.graph_pack(d) == ""


# --- install (the Install button that stands in for a switch graphify is missing behind) ---

@pytest.fixture
def _installer(monkeypatch):
    """No graphify until the fake installer runs."""
    box = {"argv": None, "rc": 0, "err": "", "tools": {"uv"}, "here": False}

    def which(name):
        if name == "graphify":
            return "/x/bin/graphify" if box["here"] else None
        return f"/x/bin/{name}" if name in box["tools"] else None

    def run(argv, **kw):
        box["argv"] = argv
        box["here"] = box["rc"] == 0
        return subprocess.CompletedProcess(argv, box["rc"], "", box["err"])

    monkeypatch.setattr(graphmap.shutil, "which", which)
    monkeypatch.setattr(graphmap.os, "access", lambda *_a, **_k: False)
    monkeypatch.setattr(graphmap, "_graphify_bin", None)
    monkeypatch.setattr(graphmap, "_install", {})
    monkeypatch.setattr(graphmap.subprocess, "run", run)
    return box


def test_install_runs_uv_at_the_pin_or_falls_back_to_pipx(_installer):
    assert graphmap.install_state() == {"installed": False}
    graphmap._install_worker()
    assert _installer["argv"] == ["/x/bin/uv", "tool", "install", "--force", graphmap.GRAPHIFY_PIN]
    assert graphmap.install_state() == {"installed": True}
    _installer.update(tools={"pipx"}, here=False)
    graphmap._graphify_bin = None
    graphmap._install_worker()
    assert _installer["argv"] == ["/x/bin/pipx", "install", "--force", graphmap.GRAPHIFY_PIN]
    assert graphmap.install_state() == {"installed": True}


def test_install_without_uv_or_pipx_or_failing_says_why(_installer):
    _installer["tools"] = set()
    graphmap._install_worker()
    st = graphmap.install_state()
    assert st["state"] == "error" and "uv or pipx" in st["error"] and not st["installed"]
    assert _installer["argv"] is None
    _installer["tools"] = {"uv"}
    _installer["rc"], _installer["err"] = 2, "resolving...\nerror: no network"
    graphmap._install_worker()
    assert graphmap.install_state() == {"installed": False, "state": "error",
                                        "error": "uv couldn't install graphify: error: no network"}


def test_install_a_second_press_joins_the_running_one(_installer, monkeypatch):
    started = []
    monkeypatch.setattr(graphmap.threading, "Thread",
                        lambda target, daemon: type("T", (), {"start": lambda s: started.append(target)})())
    assert graphmap.install_async()["state"] == "running"
    assert graphmap.install_async()["state"] == "running"
    assert started == [graphmap._install_worker]
