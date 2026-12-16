"""Session lifecycle: done / abandoned / backlog, and the invariant that
`archived` stays the derived 'hidden' flag every existing query filters on."""

from bridge import store
from bridge.dashboard import server as dash

store.init()
CHAT = 555


def _session(project="/lifecycle"):
    return store.create_session(CHAT, project)["id"]


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)   # noqa: SLF001
    return h, box


def _row(sid):
    return store.get_session(sid)


def test_each_state_hides_the_session_and_clearing_revives_it():
    """done/abandoned/backlog all mean 'not in the active list': archived is how
    every existing query already expresses that, so it must follow."""
    r = _row(_session())
    assert r["lifecycle"] is None and r["archived"] == 0
    for state in store.LIFECYCLES:
        sid = _session()
        store.set_lifecycle(sid, state)
        r = _row(sid)
        assert r["lifecycle"] == state
        assert r["archived"] == 1, f"{state} must hide the session"
    store.set_lifecycle(sid, None)
    r = _row(sid)
    assert r["lifecycle"] is None and r["archived"] == 0


def test_hidden_sessions_drop_out_of_the_active_list_and_history_carries_the_reason():
    """Without the reason, backlog and done are indistinguishable once hidden, which
    would make 'not now' the same as 'finished'."""
    proj = "/lifecycle-list"
    keep, gone = _session(proj), _session(proj)
    store.set_lifecycle(gone, "backlog")
    ids = {s["id"] for s in store.list_sessions(CHAT, proj)}
    assert keep in ids and gone not in ids
    ids_all = {s["id"] for s in store.list_sessions(CHAT, proj, include_archived=True)}
    assert gone in ids_all
    row = next(r for r in store.history(CHAT, include_archived=True) if r["id"] == gone)
    assert row["lifecycle"] == "backlog"


def test_archive_still_works_states_a_reason_and_keeps_a_stated_one():
    """The old boolean setter has callers; archiving with no reason reads as done
    rather than leaving lifecycle NULL while archived=1."""
    sid = _session()
    store.archive(sid)
    r = _row(sid)
    assert r["archived"] == 1 and r["lifecycle"] == "done"
    sid = _session()
    store.set_lifecycle(sid, "backlog")
    store.archive(sid)
    assert _row(sid)["lifecycle"] == "backlog"   # COALESCE keeps the real reason
    store.archive(sid, False)                    # unarchive clears the reason
    r = _row(sid)
    assert r["archived"] == 0 and r["lifecycle"] is None


# --- endpoint ----------------------------------------------------------------

def test_endpoint_sets_and_clears_and_refuses_bad_states_and_other_chats():
    sid = _session()
    h, box = _handler()
    h._post_api(f"/local/sessions/{sid}/lifecycle", {"lifecycle": "sorta-done"})  # noqa: SLF001
    assert box["code"] == 400 and _row(sid)["lifecycle"] is None
    h._post_api(f"/local/sessions/{sid}/lifecycle", {"lifecycle": "backlog"})  # noqa: SLF001
    assert box["code"] == 200 and box["obj"]["lifecycle"] == "backlog"
    assert _row(sid)["archived"] == 1
    h._post_api(f"/local/sessions/{sid}/lifecycle", {"lifecycle": None})       # noqa: SLF001
    assert box["obj"]["lifecycle"] is None
    assert _row(sid)["archived"] == 0
    other = store.create_session(999, "/notyours")["id"]
    h._post_api(f"/local/sessions/{other}/lifecycle", {"lifecycle": "done"})   # noqa: SLF001
    assert box["code"] == 404 and _row(other)["lifecycle"] is None


def test_the_lifecycle_route_no_longer_shadows_the_state_module(monkeypatch):
    """A local named `state` in _post_api made every `state.project_dir(chat)`
    there (POST /local/shell) raise UnboundLocalError."""
    monkeypatch.setattr(dash.shell, "run", lambda cwd, cmd: {"cwd": cwd, "cmd": cmd})
    h, box = _handler()
    h._post_api("/local/shell", {"command": "true"})
    assert box["code"] == 200 and box["obj"]["cmd"] == "true"
