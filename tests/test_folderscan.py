"""bridge/folderscan.py discovers projects under top folders and resolves each
project's workspace the same way the sidebar will.
"""

import os
import tempfile
import time
import uuid

import pytest

from bridge import config, workspaces
from bridge import store
from bridge import folderscan

CHAT = 555


@pytest.fixture(autouse=True)
def _workspaces_path(tmp_path, monkeypatch):
    monkeypatch.setattr(workspaces, "_PATH", str(tmp_path / "workspaces.json"))
    monkeypatch.setattr(folderscan, "_cache", {})
    store.init()


NOW = time.time()


def _uniq(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:6]}"


# --- top_of -----------------------------------------------------------------

def test_top_folders():
    home = os.path.expanduser("~")
    base = config.BASE_PATH

    # BASE_PATH itself is a top; not temporary, not home.
    assert folderscan.top_of(base) == (folderscan._collapse(base), False)

    # Anywhere under a temp area is that area's top: a real folder a rule can name.
    path, temp = folderscan.top_of(tempfile.mkdtemp())
    assert temp is True and path.startswith("/")
    assert folderscan.top_of("/tmp/some/scratch") == (os.path.realpath("/tmp"), True)

    # Home is its own top.
    assert folderscan.top_of(home) == ("~", False)

    # First folder below home becomes the top.
    assert folderscan.top_of(os.path.join(home, "Work", "a", "b")) == ("~/Work", False)

    # Everything else uses its first path component.
    assert folderscan.top_of("/srv/data/x") == ("/srv", False)


# --- discover ---------------------------------------------------------------

def test_discover_groups_and_counts():
    home = os.path.expanduser("~")
    work = _uniq("Work")
    pers = _uniq("Personal")

    store.upsert_native_session(
        "sid-work1", CHAT, f"~/Work-{work}/a",
        os.path.join(home, f"Work-{work}", "a"),
        title="t", updated=NOW - 1000.0, origin="terminal")
    store.upsert_native_session(
        "sid-work2", CHAT, f"~/Work-{work}/b",
        os.path.join(home, f"Work-{work}", "b"),
        title="t", updated=NOW - 900.0, origin="terminal")
    store.upsert_native_session(
        "sid-pers1", CHAT, f"~/Personal-{pers}/x",
        os.path.join(home, f"Personal-{pers}", "x"),
        title="t", updated=NOW - 950.0, origin="terminal")

    result = folderscan.discover(CHAT)
    ours = {t["path"]: t for t in result["tops"]
            if t["path"] in (f"~/Work-{work}", f"~/Personal-{pers}")}

    assert len(ours) == 2
    assert ours[f"~/Work-{work}"]["sessions"] == 2
    assert ours[f"~/Work-{work}"]["last"] == NOW - 900.0
    assert ours[f"~/Personal-{pers}"]["sessions"] == 1
    assert ours[f"~/Personal-{pers}"]["last"] == NOW - 950.0
    assert sorted(p["path"] for p in ours[f"~/Work-{work}"]["projects"]) == [
        f"~/Work-{work}/a", f"~/Work-{work}/b"]
    for top in ours.values():
        assert top["placed"] is False and top["base"] is False
        for p in top["projects"]:
            assert p["workspace"] == "default"


def test_a_rule_places_a_top():
    home = os.path.expanduser("~")
    name = _uniq("Work")

    workspaces.save([{"id": "w-work1", "name": "Work", "image": None}], {},
                    folders=[{"path": f"~/Work-{name}", "ws": "w-work1"}])

    store.upsert_native_session(
        "sid-rule1", CHAT, f"~/Work-{name}/a",
        os.path.join(home, f"Work-{name}", "a"),
        title="t", updated=NOW - 1000.0, origin="terminal")

    result = folderscan.discover(CHAT)
    top = next((t for t in result["tops"] if t["path"] == f"~/Work-{name}"), None)
    assert top is not None
    assert top["placed"] is True
    assert top["workspace"] == "w-work1"
    assert len(top["projects"]) == 1
    assert top["projects"][0]["workspace"] == "w-work1"


def test_snooze():
    home = os.path.expanduser("~")
    first = _uniq("Snooze")

    store.upsert_native_session(
        "sid-snooze1", CHAT, f"~/Snooze-{first}/a",
        os.path.join(home, f"Snooze-{first}", "a"),
        title="t", updated=NOW - 1000.0, origin="terminal")

    before = folderscan.discover(CHAT)
    unplaced = [t["path"] for t in before["tops"] if not t["placed"]]
    assert unplaced
    workspaces.set_prefs(snoozed=unplaced)

    after = folderscan.discover(CHAT)
    assert after["snoozed_hit"] is True

    other = _uniq("Other")
    store.upsert_native_session(
        "sid-other1", CHAT, f"~/Other-{other}/x",
        os.path.join(home, f"Other-{other}", "x"),
        title="t", updated=NOW - 900.0, origin="terminal")

    folderscan._cache.clear()        # a new session reaches the card after _TTL
    hit = folderscan.discover(CHAT)
    assert hit["snoozed_hit"] is False


def test_project_map_has_every_project():
    home = os.path.expanduser("~")
    name = _uniq("Map")

    store.upsert_native_session(
        "sid-map1", CHAT, f"~/Map-{name}/a",
        os.path.join(home, f"Map-{name}", "a"),
        title="t", updated=NOW - 1000.0, origin="terminal")
    store.upsert_native_session(
        "sid-map2", CHAT, f"~/Map-{name}/b",
        os.path.join(home, f"Map-{name}", "b"),
        title="t", updated=NOW - 900.0, origin="terminal")

    pm = folderscan.project_map(CHAT)
    ours = {k: v for k, v in pm.items() if k.startswith(f"~/Map-{name}/")}
    assert set(ours.keys()) == {f"~/Map-{name}/a", f"~/Map-{name}/b"}
    assert all(v == "default" for v in ours.values())


def test_an_old_session_still_lists():
    home = os.path.expanduser("~")
    name = _uniq("Old")
    store.upsert_native_session(
        "sid-" + name, CHAT, f"~/{name}/a", os.path.join(home, name, "a"),
        title="t", updated=NOW - 400 * 86400.0, origin="terminal")
    assert f"~/{name}" in [t["path"] for t in folderscan.discover(CHAT)["tops"]]


def test_a_rule_over_part_of_a_top_leaves_it_unplaced():
    home = os.path.expanduser("~")
    name = _uniq("Orca")
    for sub in ("ruled/a", "loose/b"):
        store.upsert_native_session(
            f"sid-{name}-{sub}", CHAT, f"~/{name}/{sub}", os.path.join(home, name, sub),
            title="t", updated=NOW - 10.0, origin="terminal")
    workspaces.save([{"id": "w-work1", "name": "Work", "image": None}], {},
                    folders=[{"path": f"~/{name}/ruled", "ws": "w-work1"}])
    top = next(t for t in folderscan.discover(CHAT)["tops"] if t["path"] == f"~/{name}")
    assert top["placed"] is False, "one folder still has no answer"
    assert {p["workspace"] for p in top["projects"]} == {"w-work1", "default"}


def test_discover_route_and_listing_projects(monkeypatch):
    from bridge.dashboard import server as dash
    monkeypatch.setattr(dash, "_chat", lambda: config.DASH_CHAT_ID)

    home = os.path.expanduser("~")
    name = _uniq("Route")
    store.upsert_native_session(
        "sid-" + name, config.DASH_CHAT_ID, f"~/{name}/a", os.path.join(home, name, "a"),
        title="t", updated=NOW - 10.0, origin="terminal")

    def get(path):
        h, box = dash.Handler.__new__(dash.Handler), {}
        h._json = lambda obj, code=200: box.update(obj=obj, code=code)
        h._get_api(path, {})
        return box.get("code"), box.get("obj")

    code, body = get("/local/workspaces/discover")
    assert code == 200 and f"~/{name}" in [t["path"] for t in body["tops"]]
    code, body = get("/local/workspaces")
    assert code == 200 and f"~/{name}/a" in body["projects"]


def test_a_rule_through_a_symlinked_home_still_places(tmp_path, monkeypatch):
    real = tmp_path / "real-home"
    (real / "Work" / "a").mkdir(parents=True)
    link = tmp_path / "home-link"
    link.symlink_to(real)
    monkeypatch.setenv("HOME", str(link))
    workspaces.save([{"id": "w-work1", "name": "Work", "image": None}], {},
                    folders=[{"path": "~/Work", "ws": "w-work1"}])
    store.upsert_native_session(
        "sid-" + _uniq("link"), CHAT, "~/Work/a", str(real / "Work" / "a"),
        title="t", updated=NOW, origin="terminal")
    top = next(t for t in folderscan.discover(CHAT)["tops"] if t["path"] == "~/Work")
    assert top["placed"] is True and top["projects"][0]["path"] == "~/Work/a"


def test_a_home_projects_root_is_no_single_top(monkeypatch):
    # setup's default BASE_PATH: the tops are the folders in your home, each one rulable.
    home = os.path.expanduser("~")
    monkeypatch.setattr(config, "BASE_PATH", os.path.realpath(home))
    assert folderscan.top_of(os.path.join(home, "Work", "a")) == ("~/Work", False)
    assert folderscan.top_of(home) == ("~", False)
