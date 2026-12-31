"""GET /local/sessions is built once per (chat, project) and shared for
_SESSIONS_TTL seconds (bridge/dashboard/server.py): concurrent pollers wait for
that one build instead of each running it, and clearing the cache (what a
dashboard POST does) forces a fresh build.
Run: python -m pytest tests/test_dashboard_sessions_cache.py -v
"""

import threading
import time

from bridge.dashboard import server


def test_concurrent_pollers_share_one_build_and_clear_rebuilds(monkeypatch):
    builds = []

    def slow_build(chat, project):
        builds.append((chat, project))
        time.sleep(0.2)
        return {"sessions": [len(builds)]}

    monkeypatch.setattr(server, "_sessions_payload", slow_build)
    server._sessions_cache.clear()
    out = []
    threads = [threading.Thread(target=lambda: out.append(server._sessions_cached(1, None)))
               for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert builds == [(1, None)]
    assert out == [{"sessions": [1]}] * 8

    server._sessions_cached(2, None)              # another chat never gets chat 1's list
    assert builds[-1] == (2, None)

    server._sessions_cache.clear()
    assert server._sessions_cached(1, None) == {"sessions": [3]}
    # A stale entry is rebuilt.
    n = []
    monkeypatch.setattr(server, "_sessions_payload", lambda c, p: n.append(1) or {"n": len(n)})
    server._sessions_cache.clear()
    server._sessions_cached(1, "proj")
    server._sessions_cache[(1, "proj")] = (time.monotonic() - server._SESSIONS_TTL - 1, {"n": 1})
    assert server._sessions_cached(1, "proj") == {"n": 2}


def test_a_build_slower_than_the_ttl_still_answers_everyone_who_waited(monkeypatch):
    # On a busy machine each of eight waiting pages built the list again in turn (2026-12-30: 36 s a list).
    asked, builds, all_asked = [], [], threading.Event()
    lock = threading.Lock()

    class Queue:
        def __enter__(self):
            asked.append(1)
            if len(asked) == 8:
                all_asked.set()
            lock.acquire()

        def __exit__(self, *_):
            lock.release()

    def slow_build(chat, project):
        builds.append(1)
        assert all_asked.wait(60)
        time.sleep(0.2)
        return {"sessions": [len(builds)]}

    monkeypatch.setattr(server, "_SESSIONS_TTL", 0.05)
    monkeypatch.setattr(server, "_sessions_lock", Queue())
    monkeypatch.setattr(server, "_sessions_payload", slow_build)
    server._sessions_cache.clear()
    threads = [threading.Thread(target=server._sessions_cached, args=(1, None)) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(builds) <= 2      # the one running when they asked, and one begun after it


def test_a_change_during_a_build_is_in_the_next_answer(monkeypatch):
    names = ["old"]

    def build(chat, project):
        seen = list(names)
        if names == ["old"]:
            names[0] = "new"
            server._sessions_changed()       # what a dashboard POST does while the list is being built
        return {"sessions": seen}

    monkeypatch.setattr(server, "_sessions_payload", build)
    server._sessions_cache.clear()
    assert server._sessions_cached(1, None) == {"sessions": ["old"]}
    assert server._sessions_cached(1, None) == {"sessions": ["new"]}
