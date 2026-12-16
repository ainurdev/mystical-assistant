from bridge import config, council, store
from bridge.dashboard import server as dash

store.init()


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)   # noqa: SLF001
    return h, box


def _sid(chat=None):
    return store.create_session(chat or config.DASH_CHAT_ID, "/counciltest", origin="dashboard")["id"]


def test_settings_and_idle_brief_routes():
    h, box = _handler()
    h._get_api("/local/council/settings", {})                          # noqa: SLF001
    assert box["code"] == 200 and box["obj"]["bar"] == 9.0 and isinstance(box["obj"]["accounts"], list)
    h._post_api("/local/council/settings", {"bar": 12})                # noqa: SLF001
    assert box["obj"]["bar"] == 10.0 and isinstance(box["obj"]["accounts"], list)
    h._post_api("/local/council/settings", {"bar": 9})                 # noqa: SLF001
    # The brief route of an idle session.
    h, box = _handler()
    h._get_api(f"/local/council/{_sid()}", {})            # noqa: SLF001
    assert box["code"] == 200 and box["obj"]["status"] == "idle"


def test_run_route_calls_start_and_maps_errors(monkeypatch, tmp_path):
    sid, calls = _sid(), []
    store.set_work_cwd(sid, str(tmp_path))
    monkeypatch.setattr(council, "start", lambda s, cwd: calls.append((s["id"], cwd)) or {"status": "reviewing"})
    h, box = _handler()
    h._post_api(f"/local/council/{sid}", {"action": "run"})            # noqa: SLF001
    assert box["code"] == 200 and box["obj"] == {"status": "reviewing"} and calls == [(sid, str(tmp_path))]
    for code in ("running", "busy", "nothing", "action"):
        def boom(*a, code=code):
            raise ValueError(code)
        monkeypatch.setattr(council, "start", boom)
        monkeypatch.setattr(council, "act", boom)
        for action in ("run", "stop"):
            h._post_api(f"/local/council/{sid}", {"action": action})   # noqa: SLF001
            assert (box["code"], box["obj"]) == (409, {"error": code})


def test_unknown_session_is_404():
    other = _sid(999)
    h, box = _handler()
    for sid in ("nope", other):
        h._get_api(f"/local/council/{sid}", {})                        # noqa: SLF001
        assert box["code"] == 404 and box["obj"] == {"error": "no such session"}
        h._post_api(f"/local/council/{sid}", {"action": "run"})        # noqa: SLF001
        assert box["code"] == 404 and box["obj"] == {"error": "no such session"}


def test_full_brief_uses_the_session_checkout(monkeypatch, tmp_path):
    # No checkout is a 400.
    sid = _sid()
    store.set_work_cwd(sid, str(tmp_path / "gone"))
    h, box = _handler()
    h._post_api(f"/local/council/{sid}", {"action": "run"})            # noqa: SLF001
    assert (box["code"], box["obj"]) == (400, {"error": "the session has no checkout"})
    h._get_api(f"/local/council/{sid}", {"full": ["1"]})               # noqa: SLF001
    assert box["code"] == 400
    sid, got = _sid(), []
    store.set_work_cwd(sid, str(tmp_path))
    monkeypatch.setattr(council, "brief", lambda s, cwd=None, full=False: got.append((cwd, full)) or {})
    h, box = _handler()
    h._get_api(f"/local/council/{sid}", {"full": ["1"]})               # noqa: SLF001
    assert box["code"] == 200 and got == [(str(tmp_path), True)]
    # #8: as the session's own turns do (runner): a gone work_cwd means its cwd, not a 400.
    sid, got = _sid(), []
    store.set_cwd(sid, str(tmp_path))
    store.set_work_cwd(sid, str(tmp_path / "gone"))
    monkeypatch.setattr(council, "start", lambda s, cwd: got.append(cwd) or {"status": "reviewing"})
    monkeypatch.setattr(council, "brief", lambda s, cwd=None, full=False: got.append(cwd) or {})
    h, box = _handler()
    h._post_api(f"/local/council/{sid}", {"action": "run"})            # noqa: SLF001
    assert box["code"] == 200
    h._get_api(f"/local/council/{sid}", {"full": ["1"]})               # noqa: SLF001
    assert box["code"] == 200 and got == [str(tmp_path), str(tmp_path)]


