"""HTTP surface for the fallback ladder: account meters + per-session policy,
on both the dashboard (/local/...) and the Mini App (/api/...). Driven without
sockets via Handler.__new__ (mirrors test_graph_endpoints.py).
"""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("ACCOUNTS_DIR", os.path.join(tempfile.mkdtemp(), "accounts"))

from bridge import accounts, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402
from bridge.miniapp import server as mini  # noqa: E402

store.init()
CHAT = 555


def _dash_handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def _mini_handler():
    h = mini.Handler.__new__(mini.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def _stub_accounts(rows, left=50):
    saved = (accounts.list_accounts, accounts.headroom)
    accounts.list_accounts = lambda: rows
    accounts.headroom = lambda slot: left
    return lambda: (setattr(accounts, "list_accounts", saved[0]),
                    setattr(accounts, "headroom", saved[1]))


ROWS = [{"slot": 1, "email": "a@x.com", "alias": None, "disabled": False,
         "default": True},
        {"slot": 2, "email": "b@x.com", "alias": None, "disabled": False,
         "default": False}]


# --- accounts list -----------------------------------------------------------

def test_dashboard_accounts_endpoint_lists_slots_with_headroom_and_the_default_policy():
    """The settings tab renders both from one call."""
    from bridge import ladder
    restore = _stub_accounts(ROWS, left=78)
    h, box = _dash_handler()
    try:
        ladder.set_default_policy("auto")
        h._get_api("/local/accounts", {})
        assert box["code"] == 200
        got = box["obj"]["accounts"]
        assert [a["slot"] for a in got] == [1, 2]
        assert got[0]["left"] == 78 and got[1]["email"] == "b@x.com"
        assert box["obj"]["default_policy"] == "auto"
    finally:
        ladder.set_default_policy(None)
        restore()


# --- per-session policy ------------------------------------------------------

def test_dashboard_sets_a_sessions_policy_refuses_a_bad_one_and_404s_a_foreign_session():
    s = store.create_session(CHAT, "/pol1")
    h, box = _dash_handler()
    h._post_api(f"/local/sessions/{s['id']}/policy", {"policy": "yolo"})
    assert box["code"] == 400
    assert store.get_session(s["id"])["fallback_policy"] is None
    h._post_api(f"/local/sessions/{s['id']}/policy", {"policy": "auto"})
    assert box["code"] == 200 and box["obj"]["ok"] is True
    assert store.get_session(s["id"])["fallback_policy"] == "auto"
    foreign = store.create_session(999, "/pol3")
    h._post_api(f"/local/sessions/{foreign['id']}/policy", {"policy": "auto"})
    assert box["code"] == 404
    assert store.get_session(foreign["id"])["fallback_policy"] is None


def test_miniapp_sets_and_clears_a_sessions_policy_and_the_brief_carries_it():
    """Empty policy = back to the configured default (NULL in the DB). The UIs
    need the current value to render the picker state."""
    s = store.create_session(CHAT, "/pol4")
    h, box = _mini_handler()
    h._api_session_policy(CHAT, s["id"], {"policy": "wait"})
    assert box["code"] == 200
    assert store.get_session(s["id"])["fallback_policy"] == "wait"
    assert mini._session_brief(store.get_session(s["id"]))["fallback_policy"] == "wait"

    h._api_session_policy(CHAT, s["id"], {"policy": None})
    assert box["code"] == 200
    assert store.get_session(s["id"])["fallback_policy"] is None


# --- global default policy (settings tab) ------------------------------------

def test_default_policy_falls_back_to_env_persists_and_yields_to_a_sessions_own():
    from bridge import config, ladder
    ladder.set_default_policy(None)          # nothing persisted
    assert ladder.default_policy() == config.FALLBACK_POLICY
    plain, own = store.create_session(CHAT, "/pol6"), store.create_session(CHAT, "/pol7")
    store.set_fallback_policy(own["id"], "ask")
    try:
        ladder.set_default_policy("auto")
        ladder._cache = None                 # simulate a bridge restart
        assert ladder.default_policy() == "auto"
        assert ladder.policy_for(store.get_session(plain["id"])) == "auto"
        assert ladder.policy_for(store.get_session(own["id"])) == "ask"
    finally:
        ladder.set_default_policy(None)


def test_dashboard_sets_the_default_policy_and_rejects_an_unknown_one():
    from bridge import ladder
    h, box = _dash_handler()
    try:
        h._post_api("/local/policy/default", {"policy": "yolo"})
        assert box["code"] == 400
        h._post_api("/local/policy/default", {"policy": "auto"})
        assert box["code"] == 200
        assert ladder.default_policy() == "auto"
    finally:
        ladder.set_default_policy(None)


# --- account actions (settings tab) ------------------------------------------

def _stub_action(name, ret=None):
    saved = getattr(accounts, name)
    calls = []

    def fn(*a, **kw):
        calls.append((a, kw))
        return ret

    setattr(accounts, name, fn)
    return calls, (lambda: setattr(accounts, name, saved))


def test_dashboard_adds_an_account_and_reports_a_missing_login_cleanly():
    calls, restore = _stub_action("add", ret=2)
    h, box = _dash_handler()
    try:
        h._post_api("/local/accounts", {"action": "add"})
        assert box["code"] == 200 and box["obj"]["slot"] == 2
        assert len(calls) == 1
    finally:
        restore()

    def boom(*a, **kw):
        raise accounts.NoLogin("no login")
    saved, accounts.add = accounts.add, boom
    try:
        h._post_api("/local/accounts", {"action": "add"})
        assert box["code"] == 400
        assert "login" in box["obj"]["error"].lower()
    finally:
        accounts.add = saved


def test_dashboard_slot_actions_and_their_refusals():
    h, box = _dash_handler()
    h._post_api("/local/accounts", {"action": "remove", "slot": 1})   # the ambient login: refused, not crashed
    assert box["code"] == 400
    h._post_api("/local/accounts", {"action": "nuke", "slot": 2})
    assert box["code"] == 400
    for action in ("disable", "enable", "remove"):
        calls, restore = _stub_action(action)
        try:
            h._post_api("/local/accounts", {"action": action, "slot": 2})
            assert box["code"] == 200, f"{action} failed"
            assert calls[0][0] == (2,)
        finally:
            restore()


def test_dashboard_sets_auto_switch_and_its_order():
    """Any account's switch, the default login's too; the order is the whole
    list, first choice first. Anything else is a 400."""
    calls, restore = _stub_action("set_auto_switch")
    h, box = _dash_handler()
    try:
        h._post_api("/local/accounts", {"action": "auto_switch", "slot": 1, "on": False})
        assert box["code"] == 200 and calls == [((1, False), {})]
        for bad in ({"slot": "1", "on": False}, {"slot": 2, "on": "no"}, {"slot": 2}):
            h._post_api("/local/accounts", {"action": "auto_switch", **bad})
            assert box["code"] == 400, bad
        assert len(calls) == 1
    finally:
        restore()
    calls, restore = _stub_action("set_order")
    try:
        h._post_api("/local/accounts", {"action": "order", "slots": [3, 1, 2]})
        assert box["code"] == 200 and calls == [(([3, 1, 2],), {})]
        for bad in ({}, {"slots": "3,1"}, {"slots": [3, "1"]}, {"slots": [True]}):
            h._post_api("/local/accounts", {"action": "order", **bad})
            assert box["code"] == 400, bad
        assert len(calls) == 1
    finally:
        restore()


# --- adding an account from the dashboard ------------------------------------

def _stub_login(begin=None, submit=None):
    saved = (accounts.begin_login, accounts.submit_login_code)
    accounts.begin_login = begin or (
        lambda slot=None: {"slot": slot or 2, "url": "https://x/oauth"})
    accounts.submit_login_code = submit or (
        lambda slot, code: {"slot": slot, "email": "new@x.com"})
    return lambda: (setattr(accounts, "begin_login", saved[0]),
                    setattr(accounts, "submit_login_code", saved[1]))


def test_dashboard_starts_a_sign_in_and_re_logins_the_slot_it_names():
    """RE-LOGIN on an account row: the slot has to ride through, or an expired
    login would be 'fixed' by adding a second copy of the same account."""
    seen = []
    restore = _stub_login(begin=lambda slot=None: seen.append(slot)
                          or {"slot": slot or 2, "url": "https://x/oauth"})
    h, box = _dash_handler()
    try:
        h._post_api("/local/accounts", {"action": "login_begin"})
        assert box["code"] == 200
        assert box["obj"]["url"] == "https://x/oauth" and box["obj"]["slot"] == 2
        h._post_api("/local/accounts", {"action": "login_begin", "slot": 1})
        assert box["code"] == 200 and box["obj"]["slot"] == 1
        assert seen == [None, 1]
    finally:
        restore()


def test_dashboard_finishes_a_sign_in_and_a_failure_answers_with_the_reason():
    seen = {}

    def boom(slot=None):
        raise accounts.LoginFailed("sign-in timed out")
    restore = _stub_login(begin=boom, submit=lambda slot, code: seen.update(slot=slot, code=code)
                          or {"slot": slot, "email": "new@x.com"})
    h, box = _dash_handler()
    try:
        h._post_api("/local/accounts", {"action": "login_submit", "slot": 2,
                                        "code": "abc#state"})
        assert box["code"] == 200 and box["obj"]["email"] == "new@x.com"
        assert seen == {"slot": 2, "code": "abc#state"}
        h._post_api("/local/accounts", {"action": "login_begin"})      # not a 500
        assert box["code"] == 400 and "timed out" in box["obj"]["error"]
    finally:
        restore()


if __name__ == "__main__":
    import traceback
    fails = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception:  # noqa: BLE001
                fails += 1
                print(f"FAIL {name}")
                traceback.print_exc()
    print(f"\n{fails} failure(s)")
    sys.exit(1 if fails else 0)
