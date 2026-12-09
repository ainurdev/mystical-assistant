"""bridge/tabs.py and its dashboard routes: the Main area's Tab strip is kept
whole on the version it was read at (a stale base gets a 409 and the current
strip), a malformed strip is refused and never reordered, and a tab whose
session is missing, another chat's, a Helper or hidden drops out on every read
and save, for good.

Socket-free via Handler.__new__ (the test_workspaces.py pattern); the file goes
in tmp_path and the sessions in conftest's pinned test DB.
Run: python -m pytest tests/test_tabs.py -v"""

import io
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


def test_a_new_install_has_an_empty_strip_at_version_0(path):
    assert dget() == {"obj": {"version": 0, "tabs": []}, "code": 200}
    assert not path.exists(), "reading nothing writes nothing"


def test_a_saved_strip_reads_back_in_order_with_its_pins():
    a, b, c = new(), new(), new()
    strip = [tab(b, True), tab(c), tab(a)]
    got = dpost({"base": 0, "tabs": strip})
    assert got["code"] == 200 and got["obj"] == {"ok": True, "version": 1, "tabs": strip}
    assert dget()["obj"] == {"version": 1, "tabs": strip}


def test_a_save_on_the_current_version_raises_it_and_a_stale_one_gets_409_and_the_strip():
    a, b = new(), new()
    assert dpost({"base": 0, "tabs": [tab(a)]})["obj"]["version"] == 1
    assert dpost({"base": 1, "tabs": [tab(a), tab(b)]})["obj"]["version"] == 2
    stale = dpost({"base": 1, "tabs": [tab(b)]})
    assert stale["code"] == 409
    assert stale["obj"]["version"] == 2 and stale["obj"]["tabs"] == [tab(a), tab(b)]
    assert dget()["obj"]["tabs"] == [tab(a), tab(b)], "the stale save changed nothing"


@pytest.mark.parametrize("bad", [
    "not a list",
    [{"session": "x"}],                                   # no pinned
    [{"session": 3, "pinned": False}],                    # session not a string
    [{"session": "x", "pinned": "yes"}],                  # pinned not a bool
    ["x"],
])
def test_a_bad_shape_is_refused(bad):
    got = dpost({"base": 0, "tabs": bad})
    assert got["code"] == 400 and got["obj"]["error"]


def test_the_same_session_twice_an_unpinned_before_a_pinned_or_too_many_is_refused():
    a, b = new(), new()
    assert dpost({"base": 0, "tabs": [tab(a), tab(a)]})["code"] == 400
    assert dpost({"base": 0, "tabs": [tab(a), tab(b, True)]})["code"] == 400
    many = [tab(f"s{i}") for i in range(tabs.MAX_TABS + 1)]
    assert dpost({"base": 0, "tabs": many})["code"] == 400
    assert dpost({"base": "0", "tabs": [tab(a)]})["code"] == 400, "a base that isn't a version"
    assert dget()["obj"] == {"version": 0, "tabs": []}


def test_the_bridge_never_reorders_what_it_is_given():
    ids = [new() for _ in range(5)]
    strip = [tab(ids[3], True), tab(ids[0], True), tab(ids[4]), tab(ids[1]), tab(ids[2])]
    assert dpost({"base": 0, "tabs": strip})["obj"]["tabs"] == strip



@pytest.mark.parametrize("how", ["archived", "done", "abandoned", "backlog", "deleted"])
def test_a_tab_drops_out_on_a_read_when_its_session_leaves(how, path):
    a, b = new(), new()
    dpost({"base": 0, "tabs": [tab(a), tab(b)]})
    if how == "archived":
        store.archive(a)
    elif how == "deleted":
        store.delete_session(a)
    else:
        store.set_lifecycle(a, how)
    assert dget()["obj"] == {"version": 1, "tabs": [tab(b)]}, "pruning doesn't raise the version"
    assert json.loads(path.read_text())["tabs"] == [tab(b)], "the shortened list is written back"


def test_an_unarchived_session_does_not_get_its_tab_back():
    a, b = new(), new()
    dpost({"base": 0, "tabs": [tab(a), tab(b)]})
    store.archive(a)
    dget()
    store.archive(a, False)
    assert dget()["obj"]["tabs"] == [tab(b)]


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


def test_a_broken_file_reads_as_an_empty_strip(path):
    path.write_text("{not json")
    assert dget()["obj"] == {"version": 0, "tabs": []}
    path.write_text(json.dumps({"version": 4, "tabs": "nope"}))
    assert dget()["obj"] == {"version": 4, "tabs": []}


def test_move_does_not_carry_the_strip():
    from bridge import move
    assert "tabs.json" not in move._STATE_FILES


def test_a_file_or_doc_tab_is_kept_beside_sessions_and_never_pruned_as_one():
    a = new()
    f, d = 'file:["/tabs-test","main","src/app.py"]', 'doc:["s1","path:docs/adr/0001.md"]'
    more = ['commit:["/tabs-test","","97e6f315"]', 'design:["s1","b1"]', 'view:["s1","v1"]', 'image:["/local/attachment?path=a.png",""]']
    strip = [tab(f, True), tab(a), tab(d), *map(tab, more)]
    got = dpost({"base": 0, "tabs": strip})
    assert got["code"] == 200 and got["obj"]["tabs"] == strip
    assert dget()["obj"]["tabs"] == strip
    assert dpost({"base": 1, "tabs": [tab("file:" + "x" * 5000)]})["code"] == 400      # an id has a ceiling


def test_a_tab_keeps_its_split_and_a_broken_one_is_refused():
    a, b = new(), new()
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.5],
            "kids": [{"t": "leaf", "id": a}, {"t": "split", "dir": "col", "sizes": [1, 0],
                                              "kids": [{"t": "leaf", "id": b}, {"t": "leaf", "id": 'file:["/p","","a.py"]', "folded": True}]}]}
    base = dget()["obj"]["version"]
    got = dpost({"base": base, "tabs": [{**tab(a), "split": tree}]})
    assert got["code"] == 200 and got["obj"]["tabs"][0]["split"] == tree
    assert dget()["obj"]["tabs"][0]["split"] == tree
    base = dget()["obj"]["version"]
    for bad in ({"t": "split", "dir": "row", "sizes": [1], "kids": [{"t": "leaf", "id": a}]},
                {"t": "leaf"}, {"t": "split", "dir": "diag", "sizes": [1, 1], "kids": [{"t": "leaf", "id": a}] * 2}, "x"):
        assert dpost({"base": base, "tabs": [{**tab(a), "split": bad}]})["code"] == 400, bad


def test_a_split_outlives_the_session_it_was_named_for():
    a, b = new(), new()
    helper = store.create_member(store.get_session(a), name="h", cwd="/tmp", profile_id=None,
                                 permission_mode=None, member={"name": "h"})["id"]
    f = 'file:["/p","","a.py"]'
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.25, 0.25],
            "kids": [{"t": "leaf", "id": a}, {"t": "leaf", "id": f}, {"t": "leaf", "id": helper}]}
    dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a), "split": tree}, tab(b)]})
    assert dget()["obj"]["tabs"][0]["split"] == tree, "a helper sits in its own session's split"
    store.archive(a)
    got = dget()["obj"]["tabs"]
    # The session leaves, and its helper with it: the file is what's left, and names the tab.
    assert got == [{"session": f, "pinned": False}, tab(b)]


def test_a_split_keeps_its_other_panes_and_shares_out_the_gone_ones_space():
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


def test_a_helper_alone_never_holds_a_tab():
    a = new()
    helper = store.create_member(store.get_session(a), name="h", cwd="/tmp", profile_id=None,
                                 permission_mode=None, member={"name": "h"})["id"]
    got = dpost({"base": dget()["obj"]["version"], "tabs": [tab(helper)]})
    assert got["obj"]["tabs"] == []


def test_a_pane_with_tabs_is_kept_and_its_gone_tab_shows_the_next():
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


@pytest.mark.parametrize("leaf", [
    {"t": "leaf", "id": "x", "tabs": ["y"]},              # what it shows isn't among its tabs
    {"t": "leaf", "id": "x", "tabs": []},
    {"t": "leaf", "id": "x", "tabs": ["x", 3]},
    {"t": "leaf", "id": "x", "dock": "sideways"},
])
def test_a_broken_pane_of_tabs_is_refused(leaf):
    a = new()
    tree = {"t": "split", "dir": "row", "sizes": [0.5, 0.5], "kids": [{"t": "leaf", "id": a}, leaf]}
    got = dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a), "split": tree}]})
    assert got["code"] == 400


def test_a_terminals_pane_is_kept():
    a = new()
    t1, t2 = "term:[\"\",\"aaaaaa01\"]", "term:[\"\",\"bbbbbb02\"]"
    tree = {"t": "split", "dir": "col", "sizes": [0.65, 0.35],
            "kids": [{"t": "leaf", "id": a}, {"t": "leaf", "id": t2, "tabs": [t1, t2], "dock": "terminals"}]}
    dpost({"base": dget()["obj"]["version"], "tabs": [{**tab(a), "split": tree}]})
    assert dget()["obj"]["tabs"][0]["split"] == tree
