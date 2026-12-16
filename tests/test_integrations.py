"""bridge/integrations.py — which bundled plugins are installed, first-boot
adoption, and the door every plugin route passes on both servers.
Run: python -m pytest tests/test_integrations.py -v"""

import json
import os
import stat
import threading
from urllib.parse import parse_qs, urlparse

import pytest

from bridge import (config, envsettings, integrations, project_config, rivendell,
                    rivendell_instances, state)
from bridge.dashboard import server as dash
from bridge.miniapp import server as mini

IDS = ["rivendell", "design"]


@pytest.fixture
def fresh(monkeypatch, tmp_path):
    """A first boot with no plugins.json and nothing to adopt: a stranger's install."""
    path = tmp_path / "plugins.json"
    monkeypatch.setattr(integrations, "_path", lambda: str(path))
    monkeypatch.setattr(integrations, "_cache", None)
    monkeypatch.setattr(rivendell_instances, "raw_instances", lambda: [])
    monkeypatch.setattr(project_config, "design_link_count", lambda: 0)
    monkeypatch.setattr(rivendell, "reconfigure", lambda: None)
    monkeypatch.setattr(rivendell, "busy", lambda: False)
    return path


ADOPT = {
    "rivendell": (rivendell_instances, "raw_instances", lambda: [{"id": "production"}]),
    "design": (project_config, "design_link_count", lambda: 1),
}


def test_a_first_boot_adopts_what_the_machine_already_uses_once(fresh, monkeypatch):
    """A stranger's install gets nothing; a machine that already uses one gets it;
    adoption runs once, so a removal survives a restart; a corrupt file adopts again."""
    assert integrations.flags() == {"rivendell": False, "design": False}
    assert json.loads(fresh.read_text()) == {"rivendell": False, "design": False}
    assert stat.S_IMODE(os.stat(fresh).st_mode) == 0o600
    for pid in IDS:
        with monkeypatch.context() as m:
            fresh.unlink()
            m.setattr(integrations, "_cache", None)
            mod, name, fake = ADOPT[pid]
            m.setattr(mod, name, fake)
            assert integrations.flags() == {p: p == pid for p in IDS}, pid
    monkeypatch.setattr(rivendell_instances, "raw_instances", lambda: [{"id": "production"}])
    fresh.unlink()
    monkeypatch.setattr(integrations, "_cache", None)
    assert integrations.installed("rivendell")
    integrations.set_installed("rivendell", False)
    monkeypatch.setattr(integrations, "_cache", None)        # the next boot re-reads the file
    assert not integrations.installed("rivendell")
    fresh.write_text("{not json")
    monkeypatch.setattr(integrations, "_cache", None)
    monkeypatch.setattr(project_config, "design_link_count", lambda: 1)
    assert integrations.installed("design")


def test_install_and_remove_persist_and_unknown_ids_are_off(fresh):
    """An older install's plugins.json still names the removed Teamwork/Jira
    "trackers": it reads as not installed, and the file stays usable."""
    fresh.write_text(json.dumps({"rivendell": True, "trackers": True, "design": False}))
    assert integrations.flags() == {"rivendell": True, "design": False}
    assert integrations.installed("trackers") is False
    integrations.set_installed("design", True)
    assert integrations.installed("design") and integrations.installed("rivendell")
    assert json.loads(fresh.read_text())["design"] is True
    integrations.set_installed("design", False)
    assert integrations.installed("design") is False
    with pytest.raises(ValueError):
        integrations.set_installed("teleport", True)
    assert integrations.installed("teleport") is False


def test_rivendell_install_and_remove_reconcile_its_worker(fresh, monkeypatch):
    """reconfigure() asks installed(), which takes the lock: called inside it, an install
    hangs. Removing it mid-run is refused; while not installed its worker dials nothing."""
    seen = []

    def reconfigure():
        seen.append((integrations._lock.locked(), integrations._cache["rivendell"]))

    monkeypatch.setattr(rivendell, "reconfigure", reconfigure)
    inst = {"id": "p", "enable": True, "api_url": "http://r", "token": "t"}
    monkeypatch.setattr(rivendell_instances, "raw_instances", lambda: [inst])
    integrations.set_installed("rivendell", True)
    assert rivendell._desired() == {"p": inst}
    integrations.set_installed("rivendell", False)
    assert rivendell._desired() == {}
    assert seen == [(False, True), (False, False)]
    integrations.set_installed("rivendell", True)
    monkeypatch.setattr(rivendell, "busy", lambda: True)
    with pytest.raises(integrations.IntegrationError, match="in flight"):
        integrations.set_installed("rivendell", False)
    assert integrations.installed("rivendell")


def test_plugin_origins_follow_the_install(fresh):
    """A teammate's run on this device is listed with the plugins' sessions, and
    only while Rivendell, which brings device runs, is installed."""
    assert not integrations.is_plugin_origin("rivendell:production")
    assert not integrations.is_plugin_origin("device-run:production")
    integrations.set_installed("rivendell", True)
    assert integrations.is_plugin_origin("rivendell:production")
    assert integrations.is_plugin_origin("rivendell")
    assert integrations.is_plugin_origin("device-run:production")
    assert not integrations.is_plugin_origin("dashboard")
    assert not integrations.is_plugin_origin(None)


def test_every_plugin_route_has_an_owner():
    owner = integrations.route_owner
    assert owner("/local/rivendell") == owner("/local/rivendell/queue") == "rivendell"
    assert owner("/local/design/prompt") == "design"
    assert owner("/local/rivendellx") is None
    assert owner("/local/sessions") is None


def test_state_summarises_only_what_is_installed(fresh, monkeypatch):
    """The Integrations page is the one place to install or remove: one bad store
    must not take it down, nor turn a REMOVE that worked into a 500."""
    monkeypatch.setattr(project_config, "design_link_count", lambda: 1)
    integrations.set_installed("design", True)
    rows = {r["id"]: r for r in integrations.state()}
    assert set(rows["design"]) == {"id", "label", "blurb", "needs", "installed", "summary"}
    assert (rows["design"]["installed"], rows["design"]["summary"]) == (True, "1 repo linked")
    assert (rows["rivendell"]["installed"], rows["rivendell"]["summary"]) == (False, "")
    monkeypatch.setattr(rivendell_instances, "instances", lambda: [{"enable": True}, {"enable": False}])
    monkeypatch.setattr(project_config, "design_link_count", lambda: 3)
    integrations.set_installed("rivendell", True)
    assert {r["id"]: r["summary"] for r in integrations.state()} == {
        "rivendell": "2 instances · 1 on", "design": "3 repos linked"}

    def boom():
        raise OSError("disk gone")

    monkeypatch.setattr(project_config, "design_link_count", boom)
    rows = integrations.state()
    assert [r["id"] for r in rows] == IDS
    assert {r["id"]: r["summary"] for r in rows}["design"] == ""


def test_design_link_count_counts_linked_entries(monkeypatch, tmp_path):
    monkeypatch.setattr(project_config, "_PATH", str(tmp_path / "project_config.json"))
    project_config.set_design_project("/app", "aaaa-1")
    project_config.set_design_project("/web", "bbbb-2", "main")
    project_config.set_run_cmd("/api", "npm run dev")
    assert project_config.design_link_count() == 2


def call(method, path, body=None):
    """One request through the right server's route table, minus the socket."""
    mod = mini if path.startswith("/api/") else dash
    h = mod.Handler.__new__(mod.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    if mod is mini:
        h._auth = lambda: config.DASH_CHAT_ID
        h._read_json = lambda: body or {}
        h.path = path
        h.do_GET() if method == "GET" else h.do_POST()
    elif method == "GET":
        u = urlparse(path)
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(path, body or {})
    return box


ROUTES = {
    "rivendell": [("GET", "/local/rivendell"), ("GET", "/local/rivendell/queue"),
                  ("GET", "/local/rivendell/tasks"), ("GET", "/local/rivendell/task"),
                  ("GET", "/local/rivendell/todolist"), ("POST", "/local/rivendell"),
                  ("POST", "/local/rivendell/queue"), ("POST", "/local/rivendell/implement"),
                  ("POST", "/local/rivendell/again"), ("POST", "/local/rivendell/test")],
    "design": [("GET", "/local/design/prompt")],
}


def test_a_plugin_that_is_not_installed_does_not_exist(fresh):
    for pid in IDS:
        for method, path in ROUTES[pid]:
            assert call(method, path) == {"obj": {"error": "not installed"}, "code": 404}, (method, path)
        spec = next(p for p in integrations.PLUGINS if p["id"] == pid)
        assert not any(integrations.is_plugin_origin(o) for o in spec["origins"])
        assert not {s["key"] for s in envsettings.state()} & set(spec["env_keys"])
    integrations.set_installed("rivendell", True)                  # installed, its env keys list
    assert {"FFMPEG_BIN", "WHISPER_BIN", "WHISPER_MODEL"} <= {s["key"] for s in envsettings.state()}


def test_the_integrations_route_lists_installs_removes_and_refuses(fresh):
    box = call("GET", "/local/integrations")
    assert box["code"] == 200 and [p["id"] for p in box["obj"]["plugins"]] == IDS
    box = call("POST", "/local/integrations", {"id": "design", "action": "install"})
    assert box["code"] == 200 and box["obj"]["ok"] is True
    assert {p["id"]: p["installed"] for p in box["obj"]["plugins"]}["design"] is True
    assert call("GET", "/local/design/prompt?kind=link")["code"] == 200
    call("POST", "/local/integrations", {"id": "design", "action": "remove"})
    assert call("GET", "/local/design/prompt?kind=link")["code"] == 404
    assert call("POST", "/local/integrations", {"id": "teleport", "action": "install"})["code"] == 400
    assert call("POST", "/local/integrations", {"id": "design", "action": "explode"})["code"] == 400


def test_removing_rivendell_while_a_run_still_claims_answers_409(monkeypatch):
    """Installed by conftest. running() lists a run only once it has claimed and
    prepared (a video's download and whisper take minutes), but accept() counts it
    at once: a REMOVE in between would stop the worker, and the run dies when it starts."""
    w = rivendell.Worker({"id": "t1", "name": "test", "enable": True,
                          "api_url": "http://r", "token": "t"})
    monkeypatch.setitem(rivendell._workers, w.id, w)
    claiming, release = threading.Event(), threading.Event()

    def held(kind_path, request_id):    # the claim's HTTP call, still out
        claiming.set()
        release.wait(10)
        return None                     # refused: the run ends, posting nothing

    monkeypatch.setattr(w, "_claim", held)
    try:
        assert w.accept(w._enqueue("review", "r1", "acme/app")) and claiming.wait(5)
        assert rivendell.running() == [] and w._active_runs == 1
        box = call("POST", "/local/integrations", {"id": "rivendell", "action": "remove"})
        assert box["code"] == 409 and "in flight" in box["obj"]["error"]
        assert integrations.installed("rivendell") and not w._stop.is_set()
    finally:
        release.set()
        w.stop()


def test_the_miniapp_state_carries_the_flags(fresh, monkeypatch):
    monkeypatch.setattr(mini.models, "get_models", lambda: [])
    monkeypatch.setattr(state, "project_dir", lambda chat_id: config.BASE_PATH)
    integrations.set_installed("design", True)
    assert call("GET", "/api/state")["obj"]["plugins"] == {"rivendell": False, "design": True}


def test_the_rivendell_route_reports_the_video_tools_and_an_edit_keeps_the_ws_url(
        monkeypatch, tmp_path):
    """Installed by conftest. REPLACE TOKEN sends no ws_url: the stored one stays; "" clears it."""
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    monkeypatch.setattr(config, "RIVENDELL_API_URL", "")
    monkeypatch.setattr(config, "RIVENDELL_TOKEN", "")
    monkeypatch.setattr(rivendell, "reconfigure", lambda: None)
    monkeypatch.setattr(rivendell, "status", lambda: {})
    tools = {"ffmpeg": True, "whisper": False, "model": True}
    monkeypatch.setattr(dash.rivendell_video, "tools", lambda: tools)

    def post(**more):       # the saved instance; a refused save has none, so a miss fails loudly
        body = {"name": "p", "api_url": "http://x", "token": "rvd_new", **more}
        return call("POST", "/local/rivendell", body)["obj"]["instance"]

    iid = post(op="add", ws_url="wss://x/agent")["id"]
    assert post(op="update", id=iid)["ws_url"] == "wss://x/agent"
    assert rivendell_instances.raw_instances()[0]["ws_url"] == "wss://x/agent"
    assert len(post(op="update", id=iid, ws_url="wss://x/" + "a" * 500)["ws_url"]) == 400
    assert post(op="update", id=iid, ws_url="")["ws_url"] == ""
    got = call("GET", "/local/rivendell")["obj"]
    assert got["video"] == tools and [i["id"] for i in got["instances"]] == [iid]
