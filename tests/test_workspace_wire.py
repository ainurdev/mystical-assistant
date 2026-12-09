"""Every session says its workspace (bridge/workspaces.resolve), so the dashboard
filters on the bridge's answer; a folder ruled Hidden leaves the Mini App's
project and session lists too, unless a project in it was placed by hand.
Run: python -m pytest tests/test_workspace_wire.py -q"""

import io
import os
import uuid

import pytest

from bridge import config, store, workspaces
from bridge.dashboard import server as dash
from bridge.miniapp import server as mini

store.init()
CHAT = config.DASH_CHAT_ID
WORK = {"id": "w-work1", "name": "Work", "image": None}


@pytest.fixture(autouse=True)
def ws_file(tmp_path, monkeypatch):
    monkeypatch.setattr(workspaces, "_PATH", str(tmp_path / "workspaces.json"))


def _project():
    rel = f"/wire-{uuid.uuid4().hex[:8]}"
    os.makedirs(os.path.join(config.BASE_PATH, rel.lstrip("/"), ".git"), exist_ok=True)   # a repo: listed
    sid = store.create_session(CHAT, rel, origin="dashboard")
    sid = sid["id"] if isinstance(sid, dict) else sid
    return rel, sid


def _mini(method, *args):
    h = mini.Handler.__new__(mini.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj)
    getattr(h, method)(*args)
    return box["obj"]


def _dash_ws(rel):
    return {b["id"]: b.get("workspace") for b in dash._sessions_payload(CHAT, rel)["sessions"]}


def test_sessions_carry_their_workspace():
    rel, sid = _project()
    assert _dash_ws(rel)[sid] == "default", "no rule: DEFAULT"
    folder = os.path.join(config.BASE_PATH, rel.lstrip("/"))
    workspaces.save([WORK], {}, folders=[{"path": folder, "ws": "w-work1"}])
    assert _dash_ws(rel)[sid] == "w-work1", "a rule over its folder places it"


def test_hidden_rows_leave_the_mini_app():
    rel, sid = _project()
    folder = os.path.join(config.BASE_PATH, rel.lstrip("/"))
    workspaces.save([WORK], {}, folders=[{"path": folder, "ws": "hidden"}])
    assert _dash_ws(rel)[sid] == "hidden", "the dashboard is told, and hides it itself"
    ids = [s["id"] for s in _mini("_api_sessions_list", CHAT, {"project": [rel]})["sessions"]]
    assert sid not in ids
    assert rel not in _mini("_api_projects", {})["projects"]

    workspaces.save([WORK], {rel: "w-work1"})          # placed by hand: back, rule and all
    ids = [s["id"] for s in _mini("_api_sessions_list", CHAT, {"project": [rel]})["sessions"]]
    assert sid in ids and rel in _mini("_api_projects", {})["projects"]
