"""bridge/workspaces.py and its dashboard routes: DEFAULT is always there and
always first, a project lives in one workspace, deleting a workspace hands its
projects back to DEFAULT, and a picture is stored by its hash, refused when it
isn't one, and dropped once nothing wears it.

Socket-free via Handler.__new__ (the test_projectmarks_endpoint.py pattern).
Run: python -m pytest tests/test_workspaces.py -v"""

import base64
import io
import json
from urllib.parse import parse_qs, urlparse

import pytest

from bridge import workspaces
from bridge.dashboard import server as dash

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24
PNG2 = b"\x89PNG\r\n\x1a\n" + b"\x01" * 24
b64 = lambda b: base64.b64encode(b).decode()


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(workspaces, "_PATH", str(tmp_path / "workspaces.json"))
    return tmp_path / "workspaces.json"


def _dash():
    h = dash.Handler.__new__(dash.Handler)
    box = {"headers": {}}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h.send_response = lambda code: box.update(code=code)
    h.send_header = lambda k, v: box["headers"].update({k: v})
    h.end_headers = lambda: None
    h.wfile = io.BytesIO()
    box["wfile"] = h.wfile
    return h, box


def dget(path):
    h, box = _dash()
    u = urlparse(path)
    h._get_api(u.path, parse_qs(u.query))
    return box


def dpost(path, body):
    h, box = _dash()
    h._post_api(path, body)
    return box


PERSONAL = {"id": "w-pers1", "name": "Personal", "image": None}


def test_nothing_stored_is_one_default_workspace_and_no_assignments():
    assert workspaces.listing() == {
        "workspaces": [{"id": "default", "name": "Default", "image": None}], "assign": {},
        "folders": [], "snoozed": [], "declined": False, "last": "default", "display": "menu"}


def test_a_workspace_takes_projects_and_default_stays_first():
    got = workspaces.save([PERSONAL], {"/awesome": "w-pers1", "/finance": "w-pers1", "/x": "default"})
    assert [w["id"] for w in got["workspaces"]] == ["default", "w-pers1"]
    assert got["assign"] == {"/awesome": "w-pers1", "/finance": "w-pers1"}, "default means unassigned"
    assert workspaces.listing() == got


def test_default_can_be_renamed_but_not_dropped():
    got = workspaces.save([PERSONAL, {"id": "default", "name": "  Work  ", "image": None}], {})
    assert got["workspaces"][0] == {"id": "default", "name": "Work", "image": None}
    assert workspaces.save([PERSONAL], {})["workspaces"][0]["id"] == "default"


def test_deleting_a_workspace_hands_its_projects_back_to_default(store):
    workspaces.save([PERSONAL], {"/awesome": "w-pers1"})
    assert workspaces.save([], {"/awesome": "w-pers1"})["assign"] == {}
    # and a stale assignment left in the file never shows
    store.write_text(json.dumps({"workspaces": [], "assign": {"/a": "w-gone1"}}))
    assert workspaces.listing()["assign"] == {}


@pytest.mark.parametrize("bad, why", [
    ([{"id": "../x", "name": "a"}], "bad workspace id"),
    ([{"id": "w-pers1", "name": "  "}], "needs a name"),
    ([PERSONAL, PERSONAL], "twice"),
    ([{**PERSONAL, "image": "f" * 64 + ".png"}], "isn't stored"),
    ("nope", "must be a list"),
])
def test_bad_sets_are_refused(bad, why):
    with pytest.raises(ValueError, match=why):
        workspaces.save(bad, {})


def test_a_picture_is_stored_by_hash_served_and_dropped_when_unworn():
    got = workspaces.save([PERSONAL], {}, {"w-pers1": b64(PNG)})
    name = got["workspaces"][1]["image"]
    assert name.endswith(".png") and len(name) == 64 + 4
    assert workspaces.image(name) == (PNG, "image/png")

    # Kept by name on the next save; a new one replaces it and the old one goes.
    assert workspaces.save([{**PERSONAL, "image": name}], {})["workspaces"][1]["image"] == name
    new = workspaces.save([{**PERSONAL, "image": name}], {}, {"w-pers1": b64(PNG2)})["workspaces"][1]["image"]
    assert new != name and workspaces.image(name) is None

    with pytest.raises(ValueError, match="PNG, JPEG"):
        workspaces.save([PERSONAL], {}, {"w-pers1": b64(b"not a picture")})
    assert workspaces.image("../workspaces.json") is None


def test_routes_list_save_and_serve():
    assert dget("/local/workspaces")["obj"]["workspaces"][0]["id"] == "default"
    r = dpost("/local/workspaces", {"workspaces": [PERSONAL], "assign": {"/finance": "w-pers1"},
                                    "images": {"w-pers1": b64(PNG)}})
    assert r["code"] == 200 and r["obj"]["assign"] == {"/finance": "w-pers1"}
    pic = dget(f"/local/workspaces/image/{r['obj']['workspaces'][1]['image']}")
    assert pic["code"] == 200 and pic["wfile"].getvalue() == PNG
    assert dget("/local/workspaces/image/" + "0" * 64 + ".png")["code"] == 404
    assert dpost("/local/workspaces", {"workspaces": "x", "assign": {}})["code"] == 400


def test_the_last_pick_and_the_display_are_kept_and_checked():
    workspaces.save([PERSONAL], {})
    got = workspaces.set_prefs(last="w-pers1", display="row")
    assert (got["last"], got["display"]) == ("w-pers1", "row")
    # a save of the sets keeps them
    assert workspaces.save([PERSONAL], {"/a": "w-pers1"})["last"] == "w-pers1"
    with pytest.raises(ValueError, match="no such workspace"):
        workspaces.set_prefs(last="w-gone1")
    with pytest.raises(ValueError, match="display must be"):
        workspaces.set_prefs(display="grid")
    # the workspace picked last is deleted: windows open on Default
    assert workspaces.save([], {})["last"] == "default"


def test_prefs_route():
    workspaces.save([PERSONAL], {})
    r = dpost("/local/workspaces/prefs", {"last": "w-pers1"})
    assert r["code"] == 200 and r["obj"]["last"] == "w-pers1" and r["obj"]["display"] == "menu"
    assert dpost("/local/workspaces/prefs", {"display": "nope"})["code"] == 400


# --- folder rules: a repo outside your projects goes where its folder says ---

WORK = {"id": "w-work1", "name": "Work", "image": None}


def test_folder_rules_are_kept_in_order_and_normalised(monkeypatch):
    monkeypatch.setenv("HOME", "/Users/me")
    got = workspaces.save([WORK, PERSONAL], {}, folders=[
        {"path": "~/Work/", "ws": "w-work1"},
        {"path": "/Users/me/orca/workspaces/funder", "ws": "w-pers1"},
        {"path": " ~//orca/projects/ ", "ws": "w-pers1"},
        {"path": "~/Work/sandbox", "ws": "default"},   # carves a subfolder back out
    ])
    assert got["folders"] == [
        {"path": "~/Work", "ws": "w-work1"},
        {"path": "~/orca/workspaces/funder", "ws": "w-pers1"},
        {"path": "~/orca/projects", "ws": "w-pers1"},
        {"path": "~/Work/sandbox", "ws": "default"},
    ]
    assert workspaces.listing()["folders"] == got["folders"]


def test_a_rule_whose_workspace_is_deleted_goes_with_it():
    workspaces.save([WORK, PERSONAL], {}, folders=[{"path": "~/Work", "ws": "w-work1"},
                                                   {"path": "~/Personal", "ws": "w-pers1"}])
    assert workspaces.save([PERSONAL], {})["folders"] == [{"path": "~/Personal", "ws": "w-pers1"}], \
        "a save without folders keeps the rules it can"


@pytest.mark.parametrize("bad, why", [
    ([{"path": "Work", "ws": "w-work1"}], "must start with"),
    ([{"path": "/", "ws": "w-work1"}], "whole"),
    ([{"path": "~", "ws": "w-work1"}], "whole"),
    ([{"path": "/", "ws": "w-work1"}], "whole"),
    ([{"path": "~/Work", "ws": "w-gone1"}], "no such workspace"),
    ([{"path": "~/Work", "ws": "w-work1"}, {"path": "~/Work/", "ws": "w-work1"}], "twice"),
    ("nope", "must be a list"),
])
def test_bad_folder_rules_are_refused(bad, why):
    with pytest.raises(ValueError, match=why):
        workspaces.save([WORK], {}, folders=bad)


def test_the_route_saves_folder_rules():
    r = dpost("/local/workspaces", {"workspaces": [WORK], "assign": {},
                                    "folders": [{"path": "~/Work", "ws": "w-work1"}]})
    assert r["code"] == 200 and r["obj"]["folders"] == [{"path": "~/Work", "ws": "w-work1"}]
    assert dpost("/local/workspaces", {"workspaces": [WORK], "assign": {},
                                       "folders": [{"path": "x", "ws": "w-work1"}]})["code"] == 400


# --- the bridge resolves a project's workspace ---------------------------------

import os as _os

from bridge import config as _config

HOME = _os.path.expanduser("~")


def _rules(*pairs, assign=None):
    return workspaces.save([WORK, PERSONAL], assign or {},
                           folders=[{"path": p, "ws": w} for p, w in pairs])


def test_resolve_order():
    _rules(("~/Work", "w-work1"), ("~/Work/sandbox", "default"), assign={"~/Work/odd": "w-pers1"})
    r = workspaces.resolve
    assert r("~/Work/x", HOME + "/Work/x") == "w-work1", "a rule over the folder"
    assert r("~/Work/sandbox/y", HOME + "/Work/sandbox/y") == "default", "the deepest rule wins"
    assert r("~/Work/odd", HOME + "/Work/odd") == "w-pers1", "a hand assignment beats every rule"
    assert r("~/Elsewhere", HOME + "/Elsewhere") == "default", "no rule: DEFAULT"
    assert r("~/Workshop", HOME + "/Workshop") == "default", "a sibling sharing the prefix is no child"


def test_in_base_projects_follow_rules():
    base = _config.BASE_PATH
    _rules((base, "w-work1"), (base + "/special", "w-pers1"))
    r, f = workspaces.resolve, workspaces.project_folder
    assert f("/a", None) == base + "/a"
    assert r("/a", f("/a", None)) == "w-work1", "a rule on the projects root takes its projects"
    assert r("/special", f("/special", None)) == "w-pers1", "a deeper rule sends one elsewhere"


def test_hidden_rule_and_hand_override():
    _rules(("~/tmpstuff", "hidden"), assign={"~/tmpstuff/x": "w-work1"})
    r = workspaces.resolve
    assert r("~/tmpstuff/y", HOME + "/tmpstuff/y") == workspaces.HIDDEN
    assert r("~/tmpstuff/x", HOME + "/tmpstuff/x") == "w-work1", "placed by hand, it shows"


def test_jobs_and_shared_ignore_rules():
    _rules(("/srv", "w-work1"), assign={"team:shared": "w-pers1"})
    f = workspaces.project_folder
    assert f("rivendell:jobs", "/srv/x") is None and f("team:shared", "/srv/x") is None
    assert workspaces.resolve("rivendell:jobs", None) == "default"
    assert workspaces.resolve("team:shared", None) == "w-pers1"


def test_a_claude_app_session_goes_by_its_own_folder():
    _rules(("~/Library", "hidden"))
    cwd = HOME + "/Library/Application Support/Claude/scratch-workspaces/a/b"
    assert workspaces.project_folder("claude-app:sessions", cwd) == cwd
    assert workspaces.resolve("claude-app:sessions", cwd) == workspaces.HIDDEN


def test_group_key_matches_the_sidebar():
    g = workspaces.group_key
    assert g({"origin": "team:abc", "project": "/x"}) == "team:shared"
    assert g({"origin": "rivendell:prod", "project": "/x"}) == "rivendell:jobs"
    assert g({"origin": "terminal", "project": "/.bridge_uploads/videos/v1"}) == "rivendell:jobs"
    assert g({"origin": "dashboard", "project": "/x", "job": {"kind": "review"}}) == "rivendell:jobs"
    assert g({"origin": "terminal", "project": "~/Library/Application Support/Claude/scratch-workspaces/a"}) == "claude-app:sessions"
    assert g({"origin": "terminal", "project": "~/Work/repo"}) == "~/Work/repo"


def test_rules_may_name_any_folder_but_root_or_home():
    got = _rules(("/srv/data/", "w-work1"), ("~/Work", "hidden"))
    assert got["folders"] == [{"path": "/srv/data", "ws": "w-work1"}, {"path": "~/Work", "ws": "hidden"}]


def test_snoozed_is_kept():
    assert workspaces.set_prefs(snoozed=["~/Work", "~/Work"])["snoozed"] == ["~/Work"]
    with pytest.raises(ValueError, match="snoozed"):
        workspaces.set_prefs(snoozed="~/Work")


def test_no_thanks_is_kept_and_can_be_taken_back():
    assert workspaces.listing()["declined"] is False
    assert workspaces.set_prefs(declined=True)["declined"] is True
    assert workspaces.listing()["declined"] is True
    assert workspaces.set_prefs(snoozed=["~/x"])["declined"] is True, "another pref leaves it alone"
    assert workspaces.set_prefs(declined=False)["declined"] is False
    with pytest.raises(ValueError):
        workspaces.set_prefs(declined="yes")
