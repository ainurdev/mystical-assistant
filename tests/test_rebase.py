"""Tests for bridge/rebase.py.

Project keys are rewritten through their real folders when BASE_PATH moves.
These tests use their own tmp_path folders for old/new bases and patch
rebase._STATE so JSON state files stay isolated.
"""

import json
import os
import uuid

import pytest

from bridge import config, rebase, store

CHAT = config.DASH_CHAT_ID


def _uniq(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


@pytest.fixture(autouse=True)
def _own_state(tmp_path, monkeypatch):
    """run() re-keys every row and rewrites the state files: keep it to this test's.
    The DB is shared by every test in a worker, so only keys listed in `mine` move."""
    state = tmp_path / "state"
    state.mkdir()
    monkeypatch.setattr(rebase, "_STATE", str(state))
    mine: set = set()
    real = store.remap_projects
    monkeypatch.setattr(store, "remap_projects", lambda fix: real(lambda k: fix(k) if k in mine else k))
    store.init()
    return mine


def test_keys_follow_their_folder(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "Ainur" / "mystical-assistant").mkdir(parents=True)
    (home / "Work" / "Khadang").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(home))

    old = str(home / "Ainur")
    new = str(home)

    assert rebase.remap("/mystical-assistant", old, new) == "/Ainur/mystical-assistant"
    assert rebase.remap("~/Work/Khadang", old, new) == "/Work/Khadang"
    assert rebase.remap("~", old, new) == "/"
    assert rebase.remap("/", old, new) == "/Ainur"
    assert rebase.remap("rivendell:jobs", old, new) == "rivendell:jobs"


def test_narrowing_the_base(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "Ainur" / "x").mkdir(parents=True)
    (home / "Work" / "y").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(home))

    old = str(home)
    new = str(home / "Ainur")

    assert rebase.remap("/Ainur/x", old, new) == "/x"
    assert rebase.remap("/Work/y", old, new) == "~/Work/y"


def test_chat_folder_moves_with_the_base(tmp_path):
    home = tmp_path / "home"
    old = str(home / "Ainur")
    new = str(home)
    src_chat = os.path.join(old, ".mystical-chats", "general-chat")
    dst_chat = os.path.join(new, ".mystical-chats", "general-chat")

    os.makedirs(src_chat, exist_ok=True)
    rebase.run(old, new)
    assert not os.path.exists(os.path.dirname(src_chat))
    assert os.path.isdir(dst_chat)
    assert rebase.remap("/.mystical-chats/general-chat", old, new) == "/.mystical-chats/general-chat"

    # When the destination already has a chat folder, the old one is left alone.
    old2 = str(tmp_path / "old2")
    new2 = str(tmp_path / "new2")
    src2 = os.path.join(old2, ".mystical-chats", "general-chat")
    dst2 = os.path.join(new2, ".mystical-chats")
    os.makedirs(src2, exist_ok=True)
    os.makedirs(dst2, exist_ok=True)
    rebase.run(old2, new2)
    assert os.path.isdir(src2)
    assert os.path.isdir(dst2)


def test_run_rewrites_rows_and_files(tmp_path, monkeypatch, _own_state):
    state = rebase._STATE

    home = tmp_path / "home"
    old = str(home / "Ainur")
    new = str(home)
    monkeypatch.setenv("HOME", str(home))

    name = _uniq("mystical-assistant")
    project_old = "/" + name
    project_new = "/Ainur/" + name

    proj = _uniq("proj-x")
    proj_old = "/" + proj
    proj_new = "/Ainur/" + proj

    with open(os.path.join(state, "project_config.json"), "w", encoding="utf-8") as f:
        json.dump({proj_old: {"foo": "bar"}}, f)
    with open(os.path.join(state, "workspaces.json"), "w", encoding="utf-8") as f:
        json.dump(
            {"assign": {proj_old: "w-1"}, "folders": [{"path": "~/Work", "ws": "w-1"}]},
            f,
        )
    with open(os.path.join(state, "project_marks.json"), "w", encoding="utf-8") as f:
        json.dump({"style": {"undo": {proj_old: None}}}, f)
    with open(os.path.join(state, "sessions_list.json"), "w", encoding="utf-8") as f:
        json.dump({"items": []}, f)

    sess = store.create_session(CHAT, project_old, origin="dashboard")
    _own_state.add(project_old)

    result = rebase.run(old, new)

    row = store.get_session(sess["id"])
    assert row["project"] == project_new

    with open(os.path.join(state, "project_config.json"), encoding="utf-8") as f:
        assert list(json.load(f).keys()) == [proj_new]

    with open(os.path.join(state, "workspaces.json"), encoding="utf-8") as f:
        ws = json.load(f)
        assert list(ws["assign"].keys()) == [proj_new]
        assert ws["folders"] == [{"path": "~/Work", "ws": "w-1"}]

    with open(os.path.join(state, "project_marks.json"), encoding="utf-8") as f:
        assert list(json.load(f)["style"]["undo"].keys()) == [proj_new]

    assert not os.path.exists(os.path.join(state, "sessions_list.json"))
    assert result["old"] == old
    assert result["new"] == new
    assert result["sessions"] >= 1


def test_boot_records_and_only_runs_on_a_change(tmp_path, monkeypatch):

    base1 = str(tmp_path / "base1")
    base2 = str(tmp_path / "base2")
    os.makedirs(base1, exist_ok=True)
    os.makedirs(base2, exist_ok=True)

    store.set_setting(rebase.KEY, None)

    monkeypatch.setattr(rebase.config, "BASE_PATH", base1)
    assert rebase.boot() is None
    assert store.get_setting(rebase.KEY) == os.path.realpath(base1)

    assert rebase.boot() is None

    monkeypatch.setattr(rebase.config, "BASE_PATH", base2)
    result = rebase.boot()
    assert isinstance(result, dict)
    assert result["old"] == os.path.realpath(base1)
    assert result["new"] == os.path.realpath(base2)
    store.set_setting(rebase.KEY, None)      # leave the shared DB as it was
