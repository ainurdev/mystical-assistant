"""The board's Preview design button: which task has which published design (bridge/butler_designs.py)."""
import json
import os
import shutil
import subprocess
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, butler_designs, design_board, gateway_tools, multi_api, store
from tests.test_butler import CHAT, _no_tasks_left, b, runs, world  # noqa: F401 — fixtures

PAGE = "<!doctype html><html><body><h1>Hi</h1></body></html>"


@pytest.fixture
def two(b):  # noqa: F811
    """Two running tasks: #1 will design, #2 won't."""
    butler.add(b.s, [{"title": "Design the site"}, {"title": "Fix the login"}])
    ids = [t["session"] for t in butler.tasks(b.s["id"])]
    yield SimpleNamespace(b=b, ids=ids)
    with closing(store._connect()) as c:      # the test DB is shared: another test's board would count a helper left here
        c.execute("DELETE FROM sessions WHERE parent_session IN (?,?)", ids)
        c.commit()


def _call(sid, tool, args):
    """The real tool, journaling its events on the chat as a turn does."""
    turn = f"t-{os.urandom(4).hex()}"
    store.start_turn(sid, turn, "go", None)
    job = SimpleNamespace(events=[], id=turn, add=lambda ev: store.append_event(sid, turn, ev))
    out = gateway_tools.call(store.get_session(sid), job, tool, args)
    assert not out.get("isError"), out
    return out


def _show(sid, title, *names, **kw):
    return _call(sid, "show_design", {"title": title, "pages": [{"name": n, "html": PAGE} for n in names], **kw})


def _rows(two):
    return butler.view(store.get_session(two.b.s["id"]))["tasks"]


def test_a_published_design_is_on_its_own_tasks_row_and_opens_with_its_board_and_chat(two):
    assert all("designs" not in r for r in _rows(two))
    _show(two.ids[0], "Home page", "Calm", "Bold")
    one, other = _rows(two)
    d = one["designs"][0]
    assert (d["board"], d["session"], d["title"], d["pages"]) == ("home-page", two.ids[0], "Home page", 2)
    assert "designs" not in other and "/" not in json.dumps(one["designs"])       # no paths go out
    # What the button sends is what the design view takes.
    got, code = multi_api.post("chat/design", {"session_id": d["session"], "board": d["board"]}, CHAT)
    assert code == 200 and got["html"] == PAGE


def test_an_updated_board_shows_once_and_the_newest_comes_first(two):
    _show(two.ids[0], "First", "A")
    _show(two.ids[0], "Second", "A")
    assert [d["board"] for d in _rows(two)[0]["designs"]] == ["second", "first"]
    _show(two.ids[0], "First, again", "B", board="first")
    assert [(d["board"], d["title"], d["pages"]) for d in _rows(two)[0]["designs"]] == [
        ("first", "First, again", 2), ("second", "Second", 1)]


def test_a_finished_task_keeps_its_design_and_a_kept_row_gets_a_new_one(two):
    _show(two.ids[0], "Home", "A")
    butler.update(two.b.s, "1", "done")
    assert [d["board"] for d in _rows(two)[0]["designs"]] == ["home"]             # its row is kept from here on
    _show(two.ids[0], "Later", "A")
    assert [d["board"] for d in _rows(two)[0]["designs"]] == ["later", "home"]


def test_the_chats_browser_and_pictures_are_no_design(two):
    sid = two.ids[0]
    turn = "t-browser"
    store.start_turn(sid, turn, "go", None)
    # What the browser tool journals (gateway_tools._browser), and what drive_page and a picture do.
    store.append_event(sid, turn, {"type": "design", "board": f"browser-{sid[:8]}", "title": "Browser", "pages": ["Browser"]})
    store.append_event(sid, turn, {"type": "tool", "id": "x", "name": "mcp__mystical__drive_page", "summary": "http://127.0.0.1:1/a.html"})
    store.append_event(sid, turn, {"type": "figure", "kind": "shown", "images": ["/tmp/a.png"]})
    for bad in ({"type": "design"}, {"type": "design", "board": "../../etc", "title": "x"}, {"type": "design", "board": 3}):
        store.append_event(sid, turn, bad)
    assert all("designs" not in r for r in _rows(two))
    _show(sid, "Browser settings", "A")                                          # named like it, but published
    assert [d["board"] for d in _rows(two)[0]["designs"]] == ["browser-settings"]


def test_a_deleted_board_has_no_button(two):
    _show(two.ids[0], "Home", "A")
    d = _rows(two)[0]["designs"][0]
    multi_api.post("chat/design-delete", {"session_id": d["session"], "board": d["board"]}, CHAT)
    assert "designs" not in _rows(two)[0]


def test_a_helpers_design_and_an_earlier_attempts_count_for_the_task(two):
    main = store.get_session(two.ids[0])
    helper = store.create_member(main, name="designer", cwd=main["cwd"], profile_id=None, permission_mode="plan",
                                 member={"name": "designer"})
    _show(helper["id"], "By a helper", "A")
    d = _rows(two)[0]["designs"][0]
    assert (d["board"], d["session"]) == ("by-a-helper", two.ids[0])              # the chat you see, not the helper
    butler.update(two.b.s, "1", "failed")
    butler.update(two.b.s, "1", "queued")                                        # run again: a new session
    t = butler.find(two.b.s["id"], "1")
    assert t["session"] != two.ids[0]
    assert [x["session"] for x in _rows(two)[0]["designs"]] == [two.ids[0]]


def test_a_design_still_opens_once_its_worktree_is_gone(two, tmp_path):
    sid, shop = two.ids[0], two.b.world.shop
    tree = str(tmp_path / "wt")
    subprocess.run(["git", "-C", shop, "worktree", "add", "-q", "-b", "feat/x", tree], check=True)
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET cwd=? WHERE id=?", (tree, sid))
        c.commit()
    _show(sid, "Home", "A")
    shutil.rmtree(tree)
    butler_designs._roots.clear()
    d = _rows(two)[0]["designs"][0]
    got, code = multi_api.post("chat/design", {"session_id": d["session"], "board": d["board"]}, CHAT)
    assert code == 200 and got["html"] == PAGE


def test_reading_the_board_marks_nothing_read(two):
    from bridge import butler_updates
    _show(two.ids[0], "Home", "A")
    before = butler_updates.summary(two.b.s["id"])["unread"]
    _rows(two)
    with closing(store._connect()) as c:
        assert not c.execute("SELECT count(*) FROM butler_seen WHERE butler=?", (two.b.s["id"],)).fetchone()[0]
    assert before and butler_updates.summary(two.b.s["id"])["unread"] == before


def _far_world(monkeypatch, level="admin"):
    from bridge import node_trust
    monkeypatch.setattr(node_trust, "remote", lambda n: {"id": n, "name": {"n1": "arda", "n2": "attic"}[n], "level": level}
                        if n in ("n1", "n2") else None)


def _runs_on(sid, node, there, origin=None):
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET node=?, origin=COALESCE(?,origin) WHERE id=?",
                  (json.dumps({"id": node, "project": {}, "remote": {node: there} if node else {}}), origin, sid))
        c.commit()


def _far_design(sid, node, board="home", **ev):
    """What a turn followed on `node` leaves here (node_run): its event, and the turn's runtime."""
    turn = f"t-{os.urandom(4).hex()}"
    store.start_turn(sid, turn, "go", None, runtime=f"node:{node}")
    store.append_event(sid, turn, {"type": "design", "board": board, "title": "Home", "pages": ["A"], **ev})


def _where(d):
    return {k: d[k] for k in ("away", "node", "there") if k in d}


def test_a_task_that_runs_on_a_paired_machine_opens_there_by_its_id_there(two, monkeypatch):
    _far_world(monkeypatch)
    sid = two.ids[0]
    _show(sid, "Home", "A")                       # a board here of the same name, made here
    _runs_on(sid, "n1", "r1")
    _far_design(sid, "n1")
    [d] = _rows(two)[0]["designs"]
    assert _where(d) == {"away": "arda", "node": "n1", "there": "r1"} and d["session"] == sid


@pytest.mark.parametrize("level", ["run", "work"])
def test_below_admin_it_is_only_named(two, monkeypatch, level):
    from bridge import node_peer
    _far_world(monkeypatch, level)
    _runs_on(two.ids[0], "n1", "r1")
    _far_design(two.ids[0], "n1")
    assert _where(_rows(two)[0]["designs"][0]) == {"away": "arda"}
    assert not node_peer.allowed(level, "POST", "chat/design") and node_peer.allowed("admin", "POST", "chat/design")


def test_a_design_stays_where_its_turn_ran_when_the_chat_moves(two, monkeypatch):
    from bridge import node_trust
    _far_world(monkeypatch)
    sid = two.ids[0]
    _runs_on(sid, "n1", "r1")
    _far_design(sid, "n1", "there")
    _runs_on(sid, "", "")                         # back here: the view would look here for it
    assert _where(_rows(two)[0]["designs"][0]) == {"away": "arda"}
    _runs_on(sid, "n2", "r2")
    assert _where(_rows(two)[0]["designs"][0]) == {"away": "arda"}
    _runs_on(sid, "", "")
    _show(sid, "Made here", "A")
    assert _where(_rows(two)[0]["designs"][0]) == {}
    _runs_on(sid, "n1", "r1")                     # and the other way round
    assert _where(_rows(two)[0]["designs"][0]) == {"away": node_trust.read()["name"]}


def test_a_board_of_addresses_there_is_only_named(two, monkeypatch):
    _far_world(monkeypatch)
    # The event says so, as the machine that made it knows.
    _call(two.ids[1], "show_design", {"title": "App", "pages": [{"name": "App", "url": "http://localhost:5173/"}]})
    [d] = _rows(two)[1]["designs"]
    assert d["live"] and _where(d) == {}          # here it opens, as before
    _runs_on(two.ids[0], "n1", "r1")
    _far_design(two.ids[0], "n1", live=True)
    assert _where(_rows(two)[0]["designs"][0]) == {"away": "arda"}


def test_a_butler_that_lives_there_opens_its_tasks_designs_there(two, monkeypatch):
    from bridge import node_client
    _far_world(monkeypatch)
    listed, own = two.ids                         # one is that machine's chat, listed here; the other is ours
    _runs_on(listed, "n1", listed, "mirror:n1")
    d = {"board": "b", "title": "B", "pages": 1, "at": 1}
    sent = {"butler": {"id": "r"}, "tasks": [
        {"id": "t1", "designs": [{**d, "session": listed}]},
        {"id": "t2", "designs": [{**d, "session": "not-listed-here"}]},
        {"id": "t3", "designs": [{**d, "session": own}]},
        {"id": "t4", "designs": [{**d, "session": listed, "live": True}]},
        {"id": "t5", "designs": [{**d, "session": listed, "away": "attic", "node": "n2", "there": "x"}]},
        {"id": "t6", "designs": [{**d, "session": listed, "node": "n2", "there": "x"}]},
        {"id": "t7"}]}
    monkeypatch.setattr(node_client, "api", lambda *a, **k: json.loads(json.dumps(sent)))
    got, code = butler._forward({"id": listed, "origin": "mirror:n1"}, "GET", "butler?session=x")
    where = {t["id"]: _where(t["designs"][0]) for t in got["tasks"] if "designs" in t}
    opens = {"away": "arda", "node": "n1", "there": listed}
    assert code == 200 and where == {"t1": opens, "t2": {"away": "arda"}, "t3": {"away": "arda"}, "t4": {"away": "arda"},
                                     "t5": {"away": "attic"}, "t6": opens}
    assert got["tasks"][6] == {"id": "t7"}        # one from before designs sends none


def test_a_full_board_asks_the_journal_once(b, monkeypatch):  # noqa: F811
    s = b.s
    now = time.time()
    with closing(store._connect()) as c:
        for n in range(200):
            c.execute("INSERT INTO butler_tasks(id,butler,seq,title,project,state,session,created,updated) "
                      "VALUES(?,?,?,?,?,?,?,?,?)", (f"{s['id'][:8]}-{n}", s["id"], n + 1, "t", "/shop", "done", f"gone-{n}", now, now))
        c.commit()
    asked = []
    real = store._connect

    def connect():
        c = real()
        c.set_trace_callback(asked.append)
        return c
    monkeypatch.setattr(store, "_connect", connect)
    monkeypatch.setattr(design_board, "load", lambda *a: pytest.fail("no design, no file read"))
    assert butler_designs.of_board(s["id"]) == {}
    assert len([q for q in asked if "events" in q]) == 1
    with closing(real()) as c:
        plan = " ".join(r[3] for r in c.execute("EXPLAIN QUERY PLAN " + butler_designs._QUERY, (s["id"], s["id"])))
    assert "ix_butler_output" in plan and "SCAN e " not in plan and "SCAN h " not in plan, plan
