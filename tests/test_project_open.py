"""A project head's right-click: OPEN ON COMPUTER (POST /local/projects/open) and the
folder roots the sidebar reads a project's path from (GET /local/projects base, home)."""

import os

import pytest

from bridge import chat_files, config, roots
from bridge.dashboard import server as dash


@pytest.fixture()
def base(tmp_path, monkeypatch):
    b = os.path.realpath(str(tmp_path / "base"))
    os.makedirs(os.path.join(b, "org", "app"))
    monkeypatch.setattr(config, "BASE_PATH", b)
    return b


def _post(monkeypatch, body):
    h = dash.Handler.__new__(dash.Handler)
    box = {"opened": []}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    monkeypatch.setattr(chat_files, "_command", lambda real: ["opener", real])
    monkeypatch.setattr(chat_files, "_spawn", lambda cmd: box["opened"].append(cmd))
    h._post_api("/local/projects/open", body)
    return box


def test_it_opens_the_projects_own_folder(base, monkeypatch):
    box = _post(monkeypatch, {"project": "/org/app"})
    assert box["code"] == 200 and box["opened"] == [["opener", os.path.join(base, "org", "app")]]


@pytest.mark.parametrize("project", ["/", "/nope", "/../..", "~/.ssh", "@node/org/app", None])
def test_anything_but_a_project_folder_here_opens_nothing(base, monkeypatch, project):
    box = _post(monkeypatch, {"project": project})
    assert box["code"] == 404 and box["opened"] == []


def test_an_allowed_outside_folder_opens(base, monkeypatch, tmp_path):
    out = tmp_path / "outside"
    out.mkdir()
    monkeypatch.setattr(roots, "allowed", lambda real: real == str(out))
    monkeypatch.setattr(os.path, "expanduser", lambda p: p.replace("~", str(tmp_path), 1))
    box = _post(monkeypatch, {"project": "~/outside"})
    assert box["code"] == 200 and box["opened"] == [["opener", str(out)]]


def test_the_listing_says_where_projects_are(base):
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h._get_api("/local/projects", {})
    assert box["obj"]["base"] == base and box["obj"]["home"] == os.path.expanduser("~")
