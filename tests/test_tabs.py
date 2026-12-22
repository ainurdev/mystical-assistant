"""bridge/tabs.py and its dashboard routes: the Main area's Tab strip is kept
whole on the version it was read at (a stale base gets a 409 and the current
strip), a malformed strip is refused and never reordered, and a tab whose
session is missing, another chat's, a Helper or hidden drops out on every read
and save, for good.

Socket-free via Handler.__new__ (the test_workspaces.py pattern); the file goes
in tmp_path and the sessions in conftest's pinned test DB.
Run: python -m pytest tests/test_tabs.py -v"""

import json

import pytest

from bridge import config, store, tabs
from bridge.dashboard import server as dash

CHAT = config.DASH_CHAT_ID


@pytest.fixture(autouse=True)
def path(tmp_path, monkeypatch):
    store.init()
    monkeypatch.setattr(tabs, "_PATH", str(tmp_path / "tabs.json"))
    return tmp_path / "tabs.json"


def _dash():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def dget():
    h, box = _dash()
    h._get_api("/local/tabs", {})
    return box


def dpost(body):
    h, box = _dash()
    h._post_api("/local/tabs", body)
    return box


def new(project="/tabs-test", chat=CHAT):
    return store.create_session(chat, project)["id"]


def tab(sid, pinned=False):
    return {"session": sid, "pinned": pinned}


def test_a_new_install_has_an_empty_strip_and_a_broken_file_reads_as_one(path):
    assert dget() == {"obj": {"version": 0, "tabs": []}, "code": 200}
    assert not path.exists(), "reading nothing writes nothing"
    path.write_text("{not json")
    assert dget()["obj"] == {"version": 0, "tabs": []}
    path.write_text(json.dumps({"version": 4, "tabs": "nope"}))
    assert dget()["obj"] == {"version": 4, "tabs": []}
    from bridge import move
    assert "tabs.json" not in move._STATE_FILES, "move doesn't carry the strip"


def test_a_saved_strip_reads_back_as_given_and_a_stale_save_gets_409_and_the_strip():
    ids = [new() for _ in range(5)]
    strip = [tab(ids[3], True), tab(ids[0], True), tab(ids[4]), tab(ids[1]), tab(ids[2])]
    got = dpost({"base": 0, "tabs": strip})
    assert got["code"] == 200 and got["obj"] == {"ok": True, "version": 1, "tabs": strip}, "never reordered"
    assert dget()["obj"] == {"version": 1, "tabs": strip}
    a, b = ids[:2]
    assert dpost({"base": 1, "tabs": [tab(a), tab(b)]})["obj"]["version"] == 2
    stale = dpost({"base": 1, "tabs": [tab(b)]})
    assert stale["code"] == 409
    assert stale["obj"]["version"] == 2 and stale["obj"]["tabs"] == [tab(a), tab(b)]
    assert dget()["obj"]["tabs"] == [tab(a), tab(b)], "the stale save changed nothing"


def test_a_malformed_strip_is_refused():
    a, b = new(), new()
    for bad in ("not a list", [{"session": "x"}], [{"session": 3, "pinned": False}],
                [{"session": "x", "pinned": "yes"}], ["x"],
                [tab(a), tab(a)],                                   # the same session twice
                [tab(a), tab(b, True)],                             # an unpinned before a pinned
                [tab(f"s{i}") for i in range(tabs.MAX_TABS + 1)],   # too many
                [tab("file:" + "x" * 5000)]):                       # an id has a ceiling
        got = dpost({"base": 0, "tabs": bad})
        assert got["code"] == 400 and got["obj"]["error"], bad
    assert dpost({"base": "0", "tabs": [tab(a)]})["code"] == 400, "a base that isn't a version"
    assert dget()["obj"] == {"version": 0, "tabs": []}


def test_a_tab_drops_out_on_a_read_when_its_session_leaves_for_good(path):
    for how in ("archived", "done", "deleted"):
        a, b = new(), new()
        v = dpost({"base": dget()["obj"]["version"], "tabs": [tab(a), tab(b)]})["obj"]["version"]
        if how == "archived":
            store.archive(a)
        elif how == "deleted":
            store.delete_session(a)
        else:
            store.set_lifecycle(a, how)
        assert dget()["obj"] == {"version": v, "tabs": [tab(b)]}, "pruning doesn't raise the version"
        assert json.loads(path.read_text())["tabs"] == [tab(b)], "the shortened list is written back"
        if how == "archived":
            store.archive(a, False)
            assert dget()["obj"]["tabs"] == [tab(b)], "an unarchived session doesn't get its tab back"


def test_a_save_drops_missing_other_chats_hidden_and_helper_sessions():
    a, gone, done = new(), new(), new()
    theirs = new(chat=CHAT + 1)
    helper = new()
    with store.closing(store._connect()) as c:
        c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (a, helper))
    store.set_lifecycle(done, "done")
    store.delete_session(gone)
    strip = [tab(a), tab(gone), tab(theirs), tab(helper), tab(done), tab("never-was")]
    got = dpost({"base": 0, "tabs": strip})
    assert got["obj"] == {"ok": True, "version": 1, "tabs": [tab(a)]}
    assert dget()["obj"] == {"version": 1, "tabs": [tab(a)]}
    member = store.create_member(store.get_session(a), name="h", cwd="/tmp", profile_id=None,
                                 permission_mode=None, member={"name": "h"})["id"]
    assert dpost({"base": 1, "tabs": [tab(member)]})["obj"]["tabs"] == [], "a helper alone never holds a tab"


def test_file_doc_and_split_tabs_are_kept_as_given():
    a, b = new(), new()
    f, d = 'file:["/tabs-test","main","src/app.py"]', 'doc:["s1","path:docs/adr/0001.md"]'
    more = ['inspect:["s1","t1","a.py","/fix","fix/a","",""]',
            'commit:["/tabs-test","","97e6f315"]', 'design:["s1","b1"]', 'view:["s1","v1"]', 'image:["/local/attachment?path=a.png",""]']
    strip = [tab(f, True), tab(a), tab(d), *map(tab, more)]
    got = dpost({"base": 0, "tabs": strip})
    assert got["code"] == 200 and got["obj"]["tabs"] == strip
    assert dget()["obj"]["tabs"] == strip
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.5],
            "kids": [{"t": "leaf", "id": a}, {"t": "split", "dir": "col", "sizes": [1, 0],
                                              "kids": [{"t": "leaf", "id": b}, {"t": "leaf", "id": 'file:["/p","","a.py"]', "folded": True}]}]}
    tree["kids"][1]["kids"][1].update(tabs=['file:["/p","","a.py"]', more[0]], dock="files")
    got = dpost({"base": 1, "tabs": [{**tab(a), "split": tree}]})
    assert got["code"] == 200 and got["obj"]["tabs"][0]["split"] == tree
    assert dget()["obj"]["tabs"][0]["split"] == tree
    t1, t2 = "term:[\"\",\"aaaaaa01\"]", "term:[\"\",\"bbbbbb02\"]"       # a terminals pane
    tree = {"t": "split", "dir": "col", "sizes": [0.65, 0.35],
            "kids": [{"t": "leaf", "id": a}, {"t": "leaf", "id": t2, "tabs": [t1, t2], "dock": "terminals"}]}
    dpost({"base": 2, "tabs": [{**tab(a), "split": tree}]})
    assert dget()["obj"]["tabs"][0]["split"] == tree


def test_a_broken_split_or_pane_of_tabs_is_refused():
    a = new()
    pane = lambda leaf: {"t": "split", "dir": "row", "sizes": [0.5, 0.5], "kids": [{"t": "leaf", "id": a}, leaf]}  # noqa: E731
    for bad in ({"t": "split", "dir": "row", "sizes": [1], "kids": [{"t": "leaf", "id": a}]},
                {"t": "leaf"}, {"t": "split", "dir": "diag", "sizes": [1, 1], "kids": [{"t": "leaf", "id": a}] * 2}, "x",
                pane({"t": "leaf", "id": "x", "tabs": ["y"]}),      # what it shows isn't among its tabs
                pane({"t": "leaf", "id": "x", "tabs": []}),
                pane({"t": "leaf", "id": "x", "tabs": ["x", 3]}),
                pane({"t": "leaf", "id": "x", "dock": "sideways"})):
        assert dpost({"base": 0, "tabs": [{**tab(a), "split": bad}]})["code"] == 400, bad


def test_a_split_outlives_the_sessions_that_leave_it():
    # A split outlives the session it was named for; a helper sits in its own session's split.
    a, b = new(), new()
    helper = store.create_member(store.get_session(a), name="h", cwd="/tmp", profile_id=None,
                                 permission_mode=None, member={"name": "h"})["id"]
    f = 'file:["/p","","a.py"]'
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.25, 0.25],
            "kids": [{"t": "leaf", "id": a}, {"t": "leaf", "id": f}, {"t": "leaf", "id": helper}]}
    dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a), "split": tree}, tab(b)]})
    assert dget()["obj"]["tabs"][0]["split"] == tree, "a helper sits in its own session's split"
    store.archive(a)
    # The session leaves, and its helper with it: the file is what's left, and names the tab.
    assert dget()["obj"]["tabs"] == [{"session": f, "pinned": False}, tab(b)]
    # A split keeps its other panes and shares out the gone one's space.
    a, b, c = new(), new(), new()
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.5],
            "kids": [{"t": "leaf", "id": a},
                     {"t": "split", "dir": "col", "sizes": [0.5, 0.5], "kids": [{"t": "leaf", "id": b}, {"t": "leaf", "id": c}]}]}
    dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a, True), "split": tree}]})
    store.archive(b)
    assert dget()["obj"]["tabs"] == [{"session": a, "pinned": True, "split": {
        "t": "split", "dir": "row", "sizes": [0.5, 0.5], "kids": [{"t": "leaf", "id": a}, {"t": "leaf", "id": c}]}}]
    store.archive(a)
    assert dget()["obj"]["tabs"] == [{"session": c, "pinned": True}], "one pane left: a plain tab"
    # A pane with tabs is kept, and its gone tab shows the next.
    a, b, c = new(), new(), new()
    fa, fb = 'file:["/p","","a.py"]', 'file:["/p","","b.py"]'
    files = {"t": "leaf", "id": b, "tabs": [fa, b, c, fb], "dock": "files"}
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.5], "kids": [{"t": "leaf", "id": a}, files]}
    dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a), "split": tree}]})
    assert dget()["obj"]["tabs"][0]["split"] == tree
    store.archive(b)       # the tab it showed goes: the next one still there shows
    got = dget()["obj"]["tabs"][0]["split"]["kids"][1]
    assert got == {"t": "leaf", "id": c, "tabs": [fa, c, fb], "dock": "files"}
    store.archive(c)
    store.archive(a)       # one pane left, holding two files: still a split
    assert dget()["obj"]["tabs"] == [{"session": fa, "pinned": False,
                                      "split": {"t": "leaf", "id": fb, "tabs": [fa, fb], "dock": "files"}}]
