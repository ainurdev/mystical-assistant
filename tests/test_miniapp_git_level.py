"""The Mini App's GIT row reads and sets the same levels the dashboard's session
popover does (bridge/gitlevel.py), for the phone's own chats only, and never this
machine's level."""

from bridge import store
from bridge.miniapp import server as mini

store.init()


def _handler():
    h = mini.Handler.__new__(mini.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def _call(chat_id, sid, body=None):
    h, box = _handler()
    h._api_git_level(chat_id, sid, body)
    return box["code"], box["obj"]


def test_the_phone_sets_this_chats_level_and_then_the_projects(monkeypatch, tmp_path):
    monkeypatch.setenv("GIT_LEVEL_FILE", str(tmp_path / "git-level.json"))
    s = store.create_session(555, "/proj/app")
    code, got = _call(555, s["id"])
    assert code == 200 and got["level"] == "ask" and got["source"] == "default"
    code, got = _call(555, s["id"], {"scope": "chat", "level": "push"})
    assert code == 200 and (got["level"], got["source"], got["chat"]) == ("push", "chat", "push")
    code, got = _call(555, s["id"], {"scope": "project", "level": "commit"})
    assert got["project"] == "commit" and got["project_key"] == "/proj/app"
    code, got = _call(555, s["id"], {"scope": "chat", "level": None})
    assert (got["level"], got["source"]) == ("commit", "project"), "dropping the chat's pick follows the project"


def test_only_the_phones_own_chats_and_never_the_machine(monkeypatch, tmp_path):
    monkeypatch.setenv("GIT_LEVEL_FILE", str(tmp_path / "git-level.json"))
    s = store.create_session(555, "/proj/app")
    assert _call(777, s["id"])[0] == 404, "another chat's session"
    assert _call(555, "nope")[0] == 404
    assert _call(555, s["id"], {"scope": "machine", "level": "push"})[0] == 400
    assert _call(555, s["id"], {"scope": "chat", "level": "yolo"})[0] == 400
