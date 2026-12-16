"""Telegram surface for the fallback ladder: the approval card's buttons and the
/accounts and /policy commands (bridge/dispatch.py).

The card is the default policy's whole interface — if its callbacks don't route,
'ask' is a dead end that silently degrades to waiting.
"""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
os.environ["ACCOUNTS_DIR"] = os.path.join(tempfile.mkdtemp(), "accounts")

from bridge import config, dispatch, store  # noqa: E402

store.init()
CHAT = 555


def _cb(data, chat_id=CHAT):
    return {"id": "cb1", "data": data,
            "message": {"chat": {"id": chat_id}, "message_id": 7}}


def _patch(**attrs):
    """Swap dispatch attributes; returns the restore closure."""
    saved = {k: getattr(dispatch, k) for k in attrs}
    for k, v in attrs.items():
        setattr(dispatch, k, v)
    return lambda: [setattr(dispatch, k, v) for k, v in saved.items()]


class _Rec:
    def __init__(self, ret=None):
        self.calls = []
        self._ret = ret

    def __call__(self, *a, **kw):
        self.calls.append((a, kw))
        return self._ret


PROJ = os.path.join(config.BASE_PATH, "proj")
os.makedirs(PROJ, exist_ok=True)


def _session():
    """A session keyed the way the runner keys them: project = rel(cwd)."""
    from bridge.browser import rel
    return store.create_session(CHAT, rel(PROJ), cwd=PROJ)


# --- the approval card's buttons ---------------------------------------------

def test_switch_button_takes_the_account_rung_for_its_own_chat_only():
    s = _session()
    take = _Rec(ret={"kind": "account", "slot": 2, "label": "Account 2"})
    restore = _patch(answer_cb=_Rec(), edit=_Rec(), send=_Rec())
    saved_take, saved_allowed = dispatch.ladder.take, config.ALLOWED_CHAT_IDS
    dispatch.ladder.take = take
    try:
        dispatch.handle_callback(_cb(f"fb:a:{s['id']}:2"))
        assert len(take.calls) == 1
        rung = take.calls[0][0][2]
        assert rung["kind"] == "account" and rung["slot"] == 2
        # Card callbacks are owner-scoped like the review cards: another chat
        # cannot spend your accounts.
        config.ALLOWED_CHAT_IDS = {CHAT, 999}
        dispatch.handle_callback(_cb(f"fb:a:{s['id']}:2", chat_id=999))
        assert len(take.calls) == 1, "session belongs to another chat"
    finally:
        dispatch.ladder.take, config.ALLOWED_CHAT_IDS = saved_take, saved_allowed
        restore()


def test_wait_button_takes_no_rung_and_leaves_the_session_parked():
    s = _session()
    take = _Rec()
    edit = _Rec()
    restore = _patch(answer_cb=_Rec(), edit=edit, send=_Rec())
    saved_take, saved_offer, answered = dispatch.ladder.take, dispatch.limits.offer, []
    dispatch.ladder.take = take
    dispatch.limits.offer = lambda sid, rungs: answered.append((sid, rungs)) or True
    try:
        dispatch.handle_callback(_cb(f"fb:w:{s['id']}"))
        assert take.calls == []
        assert len(edit.calls) == 1, "the card should resolve to a final state"
        assert answered == [(s["id"], None)], "the chat's card stops asking too"
        for bad in ("fb:a:", "fb:", "fb:a:nosuch:2"):          # answered, not crashed
            dispatch.handle_callback(_cb(bad))
        assert take.calls == []
    finally:
        dispatch.ladder.take = saved_take
        dispatch.limits.offer = saved_offer
        restore()


# --- /policy ----------------------------------------------------------------

def test_policy_command_shows_sets_and_refuses():
    s = _session()
    send = _Rec()
    restore = _patch(send=send)
    saved = dispatch.state.active.get(CHAT)
    dispatch.state.active[CHAT] = PROJ
    try:
        assert dispatch.handle_fallback_command(CHAT, "/policy") is True
        assert len(send.calls) == 1
        assert "ask" in send.calls[0][0][1].lower()
        dispatch.handle_fallback_command(CHAT, "/policy yolo")
        assert store.get_session(s["id"])["fallback_policy"] is None
        assert "yolo" in send.calls[-1][0][1] or "ask" in send.calls[-1][0][1]
        assert dispatch.handle_fallback_command(CHAT, "/policy auto") is True
        assert store.get_session(s["id"])["fallback_policy"] == "auto"
        assert dispatch.handle_fallback_command(CHAT, "/status") is False   # not claimed
    finally:
        if saved is None:
            dispatch.state.active.pop(CHAT, None)
        else:
            dispatch.state.active[CHAT] = saved
        restore()


# --- /accounts --------------------------------------------------------------


def test_accounts_add_reports_the_new_slot_or_a_missing_login():
    from bridge import accounts as acc
    send = _Rec()
    restore = _patch(send=send)
    saved_add = dispatch.accounts.add
    dispatch.accounts.add = lambda *a, **kw: 2
    try:
        dispatch.handle_fallback_command(CHAT, "/accounts add")
        assert "2" in send.calls[0][0][1]

        def boom(*a, **kw):
            raise acc.NoLogin("no login")
        dispatch.accounts.add = boom                 # a missing login is explained, not an error
        dispatch.handle_fallback_command(CHAT, "/accounts add")
        assert "login" in send.calls[-1][0][1].lower()
    finally:
        dispatch.accounts.add = saved_add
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


def test_accounts_lists_both_windows_names_a_dead_login_and_tags_auto_switch():
    """The weekly cap is usually what's binding, but its reset is days out —
    so a row carries the 5-hour reset too, and a login whose token expired
    says so instead of going quiet. One kept out of Auto-switch is tagged."""
    import time
    send = _Rec()
    restore = _patch(send=send)
    saved = (dispatch.accounts.list_accounts, dispatch.accounts.meter)
    soon = time.time() + 1800
    dispatch.accounts.list_accounts = lambda: [
        {"slot": 1, "email": "a@x.com", "alias": None, "disabled": False,
         "default": True, "auto_switch": True, "plan": "MAX 20x"},
        {"slot": 2, "email": "b@x.com", "alias": None, "disabled": False,
         "default": False, "auto_switch": False, "plan": None}]
    dispatch.accounts.meter = lambda slot: (
        {"left": 70, "resets_at": None, "logged_in": True,
         "five_hour": {"percent": 5, "resets_at": soon, "severity": "normal"},
         "seven_day": {"percent": 30, "resets_at": soon + 5 * 86400, "severity": "normal"}}
        if slot == 1 else
        {"left": None, "resets_at": None, "logged_in": False,
         "five_hour": None, "seven_day": None})
    try:
        dispatch.handle_fallback_command(CHAT, "/accounts")
        text = send.calls[0][0][1]
        assert "5h 95% left, resets " in text and "week 70% left, resets " in text
        assert "login expired" in text
        one, two = [ln for ln in text.splitlines() if ln[:2] in ("1.", "2.")]
        assert two.endswith("(out of Auto-switch)") and "Auto-switch" not in one
    finally:
        dispatch.accounts.list_accounts, dispatch.accounts.meter = saved
        restore()
