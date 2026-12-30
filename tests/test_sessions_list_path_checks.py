"""A sessions list looks at each project's folder once, not once per session
(2026-11-27: 715 sessions in 62 projects made 21,000 lstat calls a build, half its
time, and one install had GET /local/sessions over 500 ms on every poll, Sentry's
MYSTICAL-9). A project that is gone still marks every one of its sessions.

The same for every other look a row takes (2026-12-30: 18,000 disk and database calls
for 1,053 sessions, and each waits its turn for the GIL on a busy bridge): a longer
list reads nothing more.
Run: python -m pytest tests/test_sessions_list_path_checks.py -q"""

import builtins
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import uuid
from collections import Counter
from contextlib import closing

from bridge import browser, config, experimental, native, profiles, store
from bridge.dashboard import server as dash
from bridge.miniapp import server as mini

store.init()
CHAT = config.DASH_CHAT_ID


def _project(n):
    rel = f"/org/p-{uuid.uuid4().hex[:8]}"
    os.makedirs(os.path.join(config.BASE_PATH, rel.lstrip("/")), exist_ok=True)
    for _ in range(n):
        store.create_session(CHAT, rel, origin="dashboard")
    return rel


def _count(monkeypatch):
    asked = []
    for name in ("project_exists", "gone"):
        real = getattr(browser, name)
        monkeypatch.setattr(browser, name, lambda rel, real=real, name=name: asked.append((name, rel)) or real(rel))
    return asked


def _mini_list(rel):
    h = mini.Handler.__new__(mini.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj)
    h._api_sessions_list(CHAT, {"project": [rel]})
    return box["obj"]


def test_each_project_is_looked_at_once_however_many_sessions_it_has(monkeypatch):
    here, moved = _project(6), _project(6)
    shutil.rmtree(os.path.join(config.BASE_PATH, moved.lstrip("/")))
    asked = _count(monkeypatch)
    for build in (lambda rel: dash._sessions_payload(CHAT, rel), _mini_list):
        for rel, missing in ((here, False), (moved, True)):
            asked.clear()
            assert [b["missing"] for b in build(rel)["sessions"]] == [missing] * 6
            assert len(asked) <= 3, asked   # the list's own look, and gone()'s at the folder


def _chats(rel, butler, n):
    """n more chats in a project, each taking every look a row can: a helper on another
    machine, a profile, a branch it moved to, a Butler's task."""
    cwd = os.path.join(config.BASE_PATH, rel.lstrip("/"))
    pid = (profiles.all_profiles() or [{"id": "none"}])[0]["id"]
    for _ in range(n):
        s = store.create_session(CHAT, rel, origin="butler", cwd=cwd, profile_id=pid)
        store.set_node(s["id"], {"id": "another-machine"})
        store.set_work_cwd(s["id"], cwd)
        with closing(store._connect()) as c:
            c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,created,updated) "
                      "VALUES(?,?,1,'t','done',?,1,1)", (uuid.uuid4().hex, butler, s["id"]))


def _reads(monkeypatch, build):
    """What a warm build asks the disk, the database and other programs on this thread, by who asks."""
    build()
    asked, me = Counter(), threading.get_ident()

    def spy(real, name):
        def call(*a, **k):
            if threading.get_ident() == me:
                f = sys._getframe(1)
                while f and f"{os.sep}bridge{os.sep}" not in f.f_code.co_filename:
                    f = f.f_back
                asked[f"{f.f_code.co_qualname if f else '?'}: {name}"] += 1
            return real(*a, **k)
        return call
    with monkeypatch.context() as m:
        for mod, name in ((os, "stat"), (os, "lstat"), (os, "open"), (builtins, "open"),
                          (sqlite3, "connect"), (subprocess, "Popen")):
            m.setattr(mod, name, spy(getattr(mod, name), name))
        rows = build()["sessions"]
    return rows, asked


def test_a_longer_list_reads_nothing_more(monkeypatch):
    monkeypatch.setattr(native, "refresh", lambda chat: 0)     # its own scan, on its own clock
    was = experimental.enabled()
    experimental.set_enabled(True)
    try:
        for build in (lambda rel: dash._sessions_payload(CHAT, rel), _mini_list):
            rel = _project(1)
            butler = store.create_session(CHAT, rel, origin="dashboard")
            store.rename(butler["id"], "Alfred")
            _chats(rel, butler["id"], 2)
            _, few = _reads(monkeypatch, lambda: build(rel))
            _chats(rel, butler["id"], 10)
            rows, many = _reads(monkeypatch, lambda: build(rel))
            assert len(rows) == 14
            assert many == few, many - few
            assert [r["butler_of"]["title"] for r in rows if r["origin"] == "butler"] == ["Alfred"] * 12
    finally:
        experimental.set_enabled(was)
