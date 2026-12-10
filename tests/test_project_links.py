"""What the PROJECT pane links back to a chat: the board a chat made, the view saved from it, the
views it drew (saved or not), and the tasks it added. Things made before any of this was kept show
no chat at all."""
import json
import os
import subprocess

import pytest

from bridge import config, design_board as db, experimental, multi_api, saved_views as sv, store, worklist

PAGE = "<!doctype html><html><body><h1>Hi</h1></body></html>"
VIEW = {"type": "data", "view": "table", "title": "Coverage", "columns": [], "rows": [], "totals": {}}
CHART = {"type": "data", "view": "chart", "title": "Bundle size", "kind": "bar", "x": [], "series": []}


@pytest.fixture
def repo(tmp_path, monkeypatch):
    root = tmp_path / "proj"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path))
    store.init()
    return str(root.resolve())


@pytest.fixture
def on(tmp_path, monkeypatch):
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    experimental.set_enabled(True)


def _chat(repo, title="Sidebar panes"):
    s = store.create_session(config.DASH_CHAT_ID, "/proj", cwd=repo)
    store.rename(s["id"], title)
    return s["id"]


def test_a_board_knows_the_chat_that_made_it_and_says_its_title(repo):
    sid = _chat(repo)
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]}, sid)
    b = db.listed(repo)[0]["boards"][0]
    assert b["session"] == sid and b["chat"] == "Sidebar panes"
    # another chat adding a page doesn't claim it
    other = _chat(repo, "Other")
    db.put(repo, repo, {"board": "home", "title": "", "pages": [{"name": "B", "html": PAGE}]}, other)
    assert db.listed(repo)[0]["boards"][0]["session"] == sid


def test_an_older_board_shows_no_chat_and_a_gone_chat_shows_none(repo):
    db.put(repo, repo, {"title": "Old", "pages": [{"name": "A", "html": PAGE}]})
    gone = _chat(repo)
    db.put(repo, repo, {"title": "Gone", "pages": [{"name": "A", "html": PAGE}]}, gone)
    store.delete_session(gone)
    boards = {b["id"]: b for b in db.listed(repo)[0]["boards"]}
    assert "session" not in boards["old"] and "chat" not in boards["old"]
    assert boards["gone"]["session"] == gone and boards["gone"]["chat"] is None


def test_an_address_opened_from_a_chat_links_back_to_it(repo, on, monkeypatch):
    from bridge import design_proxy
    monkeypatch.setattr(design_proxy, "check", lambda u: str(u))
    sid = _chat(repo)
    out, code = multi_api.post("chat/design-url", {"session_id": sid, "url": "http://127.0.0.1:5173/"}, config.DASH_CHAT_ID)
    assert code == 200
    assert db.listed(repo)[0]["boards"][0]["session"] == sid


def test_a_saved_view_knows_its_chat_and_the_file_stays_the_event(repo):
    sid = _chat(repo)
    out, _ = sv.save(repo, VIEW, sid)
    raw = json.load(open(os.path.join(repo, ".mystical", "views", f"{out['id']}.json")))
    assert raw["saved_from"] == sid and raw["title"] == "Coverage"
    v = sv.listed(repo)[0]["views"][0]
    assert v["session"] == sid and v["chat"] == "Sidebar panes" and "saved_from" not in v["view"]
    # an older one, and a view that claims a chat in its own JSON, say none
    sv.save(repo, {**VIEW, "title": "Old", "saved_from": "forged"})
    old = next(x for x in sv.listed(repo)[0]["views"] if x["view"]["title"] == "Old")
    assert "session" not in old and "chat" not in old


def test_the_route_saves_from_the_chat_you_see(repo, on):
    sid = _chat(repo)
    out, code = multi_api.post("chat/view-save", {"session_id": sid, "view": VIEW}, config.DASH_CHAT_ID)
    assert code == 200
    got = multi_api.get("saved-views", {"session": [sid]}, config.DASH_CHAT_ID)[0]["views"][0]
    assert got["id"] == out["id"] and got["session"] == sid and got["chat"] == "Sidebar panes"


def test_a_chat_lists_every_view_it_drew_saved_or_not(repo, on):
    sid = _chat(repo)
    store.start_turn(sid, f"{sid}:t1", "draw", None)
    store.append_event(sid, f"{sid}:t1", {"type": "text", "text": "hi"})
    store.append_event(sid, f"{sid}:t1", {**VIEW, "ref": "v1"})
    store.append_event(sid, f"{sid}:t1", {**CHART, "ref": "v2"})
    store.append_event(sid, f"{sid}:t1", {"type": "data", "view": "nope", "title": "x"})
    kept, _ = sv.save(repo, {**VIEW, "ref": "v1"}, sid)
    out, code = multi_api.post("chat/views", {"session_id": sid}, config.DASH_CHAT_ID)
    assert code == 200
    views = out["views"]
    assert [v["view"]["title"] for v in views] == ["Coverage", "Bundle size"]
    assert views[0]["saved"] == kept["id"] and views[1]["saved"] == ""
    assert views[0]["seq"] < views[1]["seq"] and views[0]["turn"] == f"{sid}:t1"
    # the same view saved from another chat doesn't count as saved here
    other = _chat(repo, "Other")
    assert sv.drawn(repo, other)[0]["views"] == []
    assert multi_api.post("chat/views", {"session_id": sid}, 999999)[1] == 404


def test_a_task_remembers_the_chat_it_was_added_from(repo):
    sid = _chat(repo)
    worklist.add(repo, [{"title": "Mine"}], sid)
    worklist.add(repo, [{"title": "Nobody's"}])
    items = {i["title"]: i for i in worklist.view(repo)["items"]}
    assert items["Mine"]["added_in"] == sid and "added_in" not in items["Nobody's"]
