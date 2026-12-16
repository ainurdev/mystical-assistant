"""Unit tests for multi-account profile overlays (bridge/accounts.py).

A profile is a CLAUDE_CONFIG_DIR: its own .credentials.json, everything else
symlinked back to ~/.claude so transcripts/skills/settings stay shared. Env is
pinned before importing the package so config picks it up.
"""

import hashlib
import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
os.environ["ACCOUNTS_DIR"] = os.path.join(tempfile.mkdtemp(), "accounts")

from bridge import accounts  # noqa: E402


# --- overlay construction ---------------------------------------------------

def _fake_claude_home():
    """A stand-in ~/.claude with the entries a profile shares. Returns its path;
    accounts.CLAUDE_HOME is repointed at it."""
    home = tempfile.mkdtemp()
    for d in ("projects", "skills", "plugins", "hooks", "sessions"):
        os.makedirs(os.path.join(home, d), exist_ok=True)
    for f in ("settings.json", "CLAUDE.md"):
        with open(os.path.join(home, f), "w") as fh:
            fh.write("{}")
    with open(os.path.join(home, ".credentials.json"), "w") as fh:
        fh.write('{"claudeAiOauth": {"accessToken": "live-token"}}')
    accounts.CLAUDE_HOME = home
    return home


def test_ensure_profile_links_shared_state_back_and_repairs_a_missing_link():
    home = _fake_claude_home()
    p = accounts.ensure_profile(2)
    for name in ("projects", "skills", "plugins", "settings.json", "CLAUDE.md"):
        link = os.path.join(p, name)
        assert os.path.islink(link), f"{name} must be shared by symlink"
        assert os.path.realpath(link) == os.path.realpath(
            os.path.join(home, name))
    # settings.local.json is optional: a profile must not link a dangling name.
    assert not os.path.lexists(os.path.join(p, "settings.local.json"))

    with open(os.path.join(p, ".credentials.json"), "w") as fh:
        fh.write('{"claudeAiOauth": {"accessToken": "slot2-token"}}')
    os.remove(os.path.join(p, "projects"))

    accounts.ensure_profile(2)

    assert os.path.islink(os.path.join(p, "projects")), "link not repaired"
    with open(os.path.join(p, ".credentials.json")) as fh:
        assert "slot2-token" in fh.read(), "credentials were clobbered"


# --- registry: add / list / remove / disable ---------------------------------

def _fresh_root():
    """Point ROOT at an empty dir so each registry test starts blank."""
    accounts.ROOT = os.path.join(tempfile.mkdtemp(), "accounts")
    return accounts.ROOT


def _fake_identity(email="me@example.com", mcp=None):
    """Stand-in ~/.claude.json (identity lives OUTSIDE ~/.claude)."""
    path = os.path.join(tempfile.mkdtemp(), ".claude.json")
    data = {"oauthAccount": {"emailAddress": email}}
    if mcp is not None:
        data["mcpServers"] = mcp
    with open(path, "w") as fh:
        json.dump(data, fh)
    accounts.IDENTITY = path
    return path


def _fake_credentials(home, **oauth):
    with open(os.path.join(home, ".credentials.json"), "w") as fh:
        json.dump({"claudeAiOauth": {"accessToken": "t", **oauth}}, fh)


def test_the_ambient_login_is_slot_one_and_each_login_names_its_plan():
    """One account and no config must still work: slot 1 is ~/.claude itself.
    The plan is read off the login's own credentials: subscription type, plus
    the rate-limit multiplier when the tier carries one. No type, no plan."""
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("solo@example.com")
    _fake_credentials(home, subscriptionType="team", rateLimitTier="default_claude_max_5x")
    got = accounts.list_accounts()
    assert [a["slot"] for a in got] == [1]
    assert got[0]["email"] == "solo@example.com" and got[0]["default"] is True
    assert got[0]["plan"] == "TEAM 5x"
    _fake_credentials(home, subscriptionType="pro", rateLimitTier="default_claude_pro")
    assert accounts.list_accounts()[0]["plan"] == "PRO"
    _fake_credentials(home)
    assert accounts.list_accounts()[0]["plan"] is None


def test_add_copies_the_current_login_into_the_next_free_slot_once():
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("second@example.com")

    slot = accounts.add()

    assert slot == 2
    with open(accounts.credentials_path(2)) as fh:
        assert "live-token" in fh.read()
    mode = os.stat(accounts.credentials_path(2)).st_mode & 0o777
    assert mode == 0o600, f"tokens at mode {oct(mode)}"
    assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
    entry = [a for a in accounts.list_accounts() if a["slot"] == 2][0]
    assert entry["email"] == "second@example.com"         # the email it snapshotted
    # Pressing ADD twice must not mint two slots of the same account.
    try:
        accounts.add()
    except ValueError as e:
        assert "2" in str(e) and "second@example.com" in str(e)
    else:
        raise AssertionError("expected ValueError")
    assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
    # And with no login to copy there is nothing to add.
    os.remove(os.path.join(home, ".credentials.json"))
    _fake_identity("third@example.com")
    try:
        accounts.add()
    except accounts.NoLogin:
        return
    raise AssertionError("expected NoLogin")


def test_disable_keeps_a_slot_listed_and_remove_drops_it_but_never_the_ambient_login():
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity()
    accounts.add()

    accounts.disable(2)
    entry = [a for a in accounts.list_accounts() if a["slot"] == 2][0]
    assert entry["disabled"] is True

    accounts.enable(2)
    entry = [a for a in accounts.list_accounts() if a["slot"] == 2][0]
    assert entry["disabled"] is False

    p = accounts.profile_dir(2)
    assert os.path.isdir(p)
    accounts.remove(2)
    assert [a["slot"] for a in accounts.list_accounts()] == [1]
    assert not os.path.exists(p)

    # Slot 1 is the user's real ~/.claude: removing it is never our business, and
    # a stale UI cancelling a sign-in on it that never ran must not wipe it either.
    try:
        accounts.remove(1)
    except ValueError:
        pass
    else:
        raise AssertionError("expected ValueError")
    accounts.cancel_login(1)
    assert os.path.exists(os.path.join(home, ".credentials.json"))
    assert [a["slot"] for a in accounts.list_accounts()] == [1]


def test_every_account_starts_in_auto_switch_and_any_can_be_kept_out():
    """The default login too: its switch is kept even though slot 1 has no
    registry row. Out of Auto-switch is not disabled: the account stays usable."""
    _fresh_root()
    _fake_claude_home()
    _fake_identity("acct2@example.com")
    accounts.add()
    _fake_identity()
    assert [a["auto_switch"] for a in accounts.list_accounts()] == [True, True]

    accounts.set_auto_switch(1, False)
    accounts.set_auto_switch(2, False)
    assert [(a["slot"], a["auto_switch"], a["disabled"]) for a in accounts.list_accounts()] == \
        [(1, False, False), (2, False, False)]

    accounts.set_auto_switch(1, True)
    assert [a["auto_switch"] for a in accounts.list_accounts()] == [True, False]
    try:
        accounts.set_auto_switch(9, False)
    except ValueError:
        return
    raise AssertionError("expected ValueError for a slot with no account")


# --- user-scoped MCP state follows the ambient login into every profile ------

def test_ensure_profile_seeds_user_scoped_mcp_servers_and_the_ambient_wins():
    """A slot's fresh .claude.json knows nothing of `claude mcp add --scope
    user` servers: they live in the ambient ~/.claude.json."""
    _fresh_root()
    _fake_claude_home()
    _fake_identity(mcp={"railway": {"url": "https://new"}})
    p = accounts.ensure_profile(2)
    with open(os.path.join(p, ".claude.json")) as fh:
        assert json.load(fh)["mcpServers"]["railway"]["url"] == "https://new"
    with open(os.path.join(p, ".claude.json"), "w") as fh:
        json.dump({"oauthAccount": {"emailAddress": "slot@example.com"},
                   "mcpServers": {"railway": {"url": "https://old"},
                                  "local-only": {"url": "https://keep"}}}, fh)

    accounts.ensure_profile(2)

    with open(os.path.join(p, ".claude.json")) as fh:
        got = json.load(fh)
    assert got["mcpServers"]["railway"]["url"] == "https://new"
    assert got["mcpServers"]["local-only"]["url"] == "https://keep"
    assert got["oauthAccount"]["emailAddress"] == "slot@example.com"


def test_ensure_profile_syncs_mcp_oauth_into_a_logged_in_slot():
    """MCP OAuth tokens (Notion, GitHub, plugin servers…) are the user's tool
    logins, not the Claude account's; a slot without them has every external
    server stuck at 'needs authentication'."""
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity()
    with open(os.path.join(home, ".credentials.json"), "w") as fh:
        json.dump({"claudeAiOauth": {"accessToken": "ambient-token"},
                   "mcpOAuth": {"notion|abc": {"accessToken": "n1", "expiresAt": 200},
                                "github|def": {"accessToken": "g1", "expiresAt": 200}}}, fh)
    p = accounts.ensure_profile(2)
    creds = os.path.join(p, ".credentials.json")
    # Never created for a pending login: submit_login_code treats the file's
    # existence as login success. Nor is it a link to the ambient login's
    # (exists() follows one): every slot is one login.
    assert not os.path.exists(creds)
    with open(creds, "w") as fh:
        json.dump({"claudeAiOauth": {"accessToken": "slot-token"},
                   "mcpOAuth": {"notion|abc": {"accessToken": "n-newer",
                                               "expiresAt": 900}}}, fh)

    accounts.ensure_profile(2)

    with open(creds) as fh:
        got = json.load(fh)
    assert got["claudeAiOauth"]["accessToken"] == "slot-token", \
        "the Claude login is the slot's own, never overwrite it"
    assert got["mcpOAuth"]["github|def"]["accessToken"] == "g1", "missing token copied"
    assert got["mcpOAuth"]["notion|abc"]["accessToken"] == "n-newer", \
        "a fresher slot token must survive the sync"
    assert os.stat(creds).st_mode & 0o777 == 0o600


def test_mcp_sync_leaves_a_slot_alone_while_its_claude_writes_the_tokens(monkeypatch):
    """A claude refreshing this slot's login holds the CLI's storage lock. A
    merge that went ahead anyway could write back the refresh token that
    refresh just rotated out, and the account would log out at the next one.
    The sync skips this spawn and catches up on the next."""
    from bridge import credentials
    monkeypatch.setattr(credentials, "_LOCK_WAIT", 0.2)
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity()
    with open(os.path.join(home, ".credentials.json"), "w") as fh:
        json.dump({"claudeAiOauth": {"accessToken": "ambient-token"},
                   "mcpOAuth": {"notion|abc": {"accessToken": "n1", "expiresAt": 200}}}, fh)
    p = accounts.ensure_profile(2)
    creds = os.path.join(p, ".credentials.json")
    with open(creds, "w") as fh:
        json.dump({"claudeAiOauth": {"accessToken": "slot-token"}}, fh)
    os.mkdir(os.path.join(p, ".storage-write.lock"))      # that claude, mid-write

    accounts.ensure_profile(2)

    with open(creds) as fh:
        assert "mcpOAuth" not in json.load(fh)

    os.rmdir(os.path.join(p, ".storage-write.lock"))
    accounts.ensure_profile(2)

    with open(creds) as fh:
        assert json.load(fh)["mcpOAuth"]["notion|abc"]["accessToken"] == "n1"


def test_env_for_a_slot_points_claude_at_its_profile_and_repairs_it():
    """Slot 1 is the ambient ~/.claude login: it must not be redirected (None is
    slot 1). Every other spawn self-heals: a server added to the ambient login
    after the slot was created still reaches the next turn run on that slot."""
    _fresh_root()
    _fake_claude_home()
    _fake_identity(mcp={"railway": {"url": "https://x"}})
    assert accounts.env_for(1) == {} and accounts.env_for(None) == {}

    env = accounts.env_for(4)

    assert env["CLAUDE_CONFIG_DIR"] == accounts.profile_dir(4)
    assert accounts.profile_dir(4).endswith(os.path.join("accounts", "4"))
    with open(os.path.join(accounts.profile_dir(4), ".claude.json")) as fh:
        assert "railway" in json.load(fh)["mcpServers"]


# --- browser sign-in ---------------------------------------------------------
# The real `claude auth login` prints an OAuth URL, waits for a pasted code and
# writes credentials into CLAUDE_CONFIG_DIR. A stand-in speaking that protocol
# covers the flow without a network round-trip.

_FAKE_CLI = '''#!/usr/bin/env python3
import json, os, sys, time
url = "https://claude.com/cai/oauth/authorize?code=true&client_id=x"
# The CLI hyperlinks the URL, so it arrives as OSC-8 target *and* link text.
sys.stdout.write("\\x1b]8;;%s\\x1b\\\\%s\\x1b]8;;\\x1b\\\\\\n" % (url, url))
sys.stdout.write("Paste code here if prompted > ")
sys.stdout.flush()
# A line that isn't CODE#STATE is turned down, and the CLI waits for another.
while True:
    line = sys.stdin.readline()
    if not line:
        sys.exit(1)
    code, _, state = line.strip().partition("#")
    if code and state:
        break
    sys.stderr.write("Invalid code. Please make sure the full code was copied.\\n")
    sys.stderr.flush()
# No CLAUDE_CONFIG_DIR = the ambient login (slot 1): the real CLI writes ~/.claude.
home = os.environ.get("CLAUDE_CONFIG_DIR") or os.environ["FAKE_CLAUDE_HOME"]
if code != "good-code":
    sys.stdout.write("Login failed: Request failed with status code 400\\n")
    sys.exit(1)
# The identity first and the tokens second, in the real CLI's order.
with open(os.path.join(home, ".claude.json"), "w") as fh:
    json.dump({"oauthAccount": {"emailAddress": "other@example.com"}}, fh)
creds = {"claudeAiOauth": {"accessToken": "slot-token-%d" % os.getpid()}}
if os.environ.get("FAKE_KEYCHAIN"):
    # On a Mac the real CLI keeps the login in the Keychain, under a service
    # name hashed from the config dir, and never writes the file. It hands
    # `security -i` the command on stdin, the tokens hex-encoded.
    import getpass, hashlib, subprocess
    svc = "Claude Code-credentials-" + hashlib.sha256(home.encode()).hexdigest()[:8]
    cmd = 'add-generic-password -U -a "%s" -s "%s" -X "%s"\\n' % (
        os.environ.get("USER") or getpass.getuser(), svc, json.dumps(creds).encode().hex())
    subprocess.run(["security", "-i"], input=cmd.encode(), check=True)
else:
    with open(os.path.join(home, ".credentials.json"), "w") as fh:
        json.dump(creds, fh)
# What the real CLI still does once the tokens are stored: the org role, a
# policy check, telemetry. The marker says it got to finish.
time.sleep(float(os.environ.get("FAKE_CLI_WRAP_UP") or 0))
open(os.path.join(home, "wrapped-up"), "w").close()
sys.stdout.write("Login successful.\\n")
'''


def _fake_cli():
    """Put a stand-in `claude` behind runner.claude_bin(); returns an undo."""
    from bridge import runner
    path = os.path.join(tempfile.mkdtemp(), "claude")
    with open(path, "w") as fh:
        fh.write(_FAKE_CLI)
    os.chmod(path, 0o755)
    original = runner.claude_bin
    runner.claude_bin = lambda: path
    return lambda: setattr(runner, "claude_bin", original)


def test_submit_login_code_registers_the_account_it_signed_in_as(monkeypatch):
    """And leaves the ambient login alone, the whole point over add(): slot 1 is
    never logged out to gain a slot 2.

    The paste carries the whitespace a phone adds (a wrapped line, a stray
    space): a line break would have reached the CLI as two lines, each half a
    code. And the CLI gets to finish after its tokens land: the org role, a
    policy check and telemetry come after, and the bridge used to kill it the
    moment the tokens showed up, cutting all of that off midway."""
    monkeypatch.setenv("FAKE_CLI_WRAP_UP", "1")
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("mine@example.com")
    undo = _fake_cli()
    before = open(os.path.join(home, ".credentials.json")).read()
    try:
        accounts.begin_login()
        done = accounts.submit_login_code(2, " good-code\n#sta te ", timeout=10)
        assert open(os.path.join(home, ".credentials.json")).read() == before
        assert done["email"] == "other@example.com"
        listed = accounts.list_accounts()
        assert [a["slot"] for a in listed] == [1, 2]
        assert listed[1]["email"] == "other@example.com"
        assert "slot-token" in open(accounts.credentials_path(2)).read()
        assert os.path.exists(os.path.join(accounts.profile_dir(2), "wrapped-up"))
    finally:
        undo()


def test_a_rejected_code_or_the_ambient_account_leaves_no_half_made_account():
    _fresh_root()
    _fake_claude_home()
    _fake_identity()
    undo = _fake_cli()
    try:
        accounts.begin_login()
        try:
            accounts.submit_login_code(2, "wrong-code#state", timeout=10)
        except accounts.LoginFailed as e:
            assert "400" in str(e)
            assert "Paste code here" not in str(e), "the CLI's prompt is not an error"
        else:
            raise AssertionError("expected LoginFailed")
        assert [a["slot"] for a in accounts.list_accounts()] == [1]
        assert not os.path.exists(accounts.profile_dir(2))
        assert accounts.pending_login() is None
        # Signing in as the login already active in ~/.claude is a duplicate of
        # slot 1, not a new account.
        _fake_identity("other@example.com")   # ambient == what the fake CLI signs in as
        accounts.begin_login()
        try:
            accounts.submit_login_code(2, "good-code#state", timeout=10)
        except accounts.LoginFailed as e:
            assert "1" in str(e)
        else:
            raise AssertionError("expected LoginFailed")
        assert [a["slot"] for a in accounts.list_accounts()] == [1]
        assert not os.path.exists(accounts.profile_dir(2))
    finally:
        undo()


def test_a_half_code_can_be_pasted_again_and_a_second_sign_in_as_it_is_refused():
    """The CLI turns down a line that isn't CODE#STATE and waits for another.
    The bridge used to sit out its whole 90s timeout on that and then kill the
    sign-in, so a copy that missed half the code meant starting over."""
    _fresh_root()
    _fake_claude_home()
    _fake_identity("mine@example.com")
    undo = _fake_cli()
    try:
        accounts.begin_login()
        t0 = time.time()
        try:
            accounts.submit_login_code(2, "good-code", timeout=10)
        except accounts.LoginFailed as e:
            assert "#" in str(e)
        else:
            raise AssertionError("expected LoginFailed")
        assert time.time() - t0 < 5, "a rejected paste is answered at once"
        assert accounts.pending_login()["slot"] == 2, "the sign-in is still there"

        done = accounts.submit_login_code(2, "good-code#state", timeout=10)

        assert done["email"] == "other@example.com"
        assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]

        # Signing in as an account that already has a slot must not duplicate it.
        accounts.begin_login()
        try:
            accounts.submit_login_code(3, "good-code#state", timeout=10)  # same account
        except accounts.LoginFailed as e:
            assert "other@example.com" in str(e) and "2" in str(e)
        else:
            raise AssertionError("expected LoginFailed")
        assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
        assert not os.path.exists(accounts.profile_dir(3))
    finally:
        undo()


def test_a_new_sign_in_never_inherits_a_stale_slot_credential():
    """Spoil from an abandoned attempt would otherwise read as success. And the
    terminal-hyperlink escapes double the URL: one clean URL has to come out."""
    _fresh_root()
    _fake_claude_home()
    _fake_identity()
    undo = _fake_cli()
    stale = os.path.join(accounts.ensure_profile(2), ".credentials.json")
    with open(stale, "w") as fh:
        fh.write('{"claudeAiOauth": {"accessToken": "someone-elses"}}')
    try:
        began = accounts.begin_login()
        assert began["slot"] == 2
        assert began["url"] == "https://claude.com/cai/oauth/authorize?code=true&client_id=x"
        assert not os.path.exists(stale)
    finally:
        accounts.cancel_login(2)
        undo()


# --- macOS: the login lives in the Keychain, not in a file -------------------
# The CLI on a Mac writes ~/.claude/.credentials.json only when the Keychain
# refuses; a bridge reading just the file saw no login at all there.

def _keychain_service(config_dir):
    return "Claude Code-credentials-" + hashlib.sha256(config_dir.encode()).hexdigest()[:8]


def _mac_login(fake_keychain, home, **oauth):
    os.remove(os.path.join(home, ".credentials.json"))      # a Mac has no such file
    fake_keychain.put(_keychain_service(home),
                      json.dumps({"claudeAiOauth": {"accessToken": "kc-token", **oauth}}))


def test_on_macos_the_login_is_read_from_and_copied_into_the_keychain(fake_keychain):
    """COPY CURRENT LOGIN: the slot's item is the one `claude` reads under
    CLAUDE_CONFIG_DIR=<profile dir>; REMOVE takes the tokens with it."""
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("mac@example.com")
    _mac_login(fake_keychain, home, subscriptionType="max",
               rateLimitTier="default_claude_max_20x")

    got = accounts.list_accounts()

    assert [a["slot"] for a in got] == [1]
    assert got[0]["email"] == "mac@example.com"
    assert got[0]["plan"] == "MAX 20x"

    _fake_identity("mac2@example.com")
    slot = accounts.add()

    assert slot == 2
    assert "kc-token" in fake_keychain.get(_keychain_service(accounts.profile_dir(2)))
    assert not os.path.exists(accounts.credentials_path(2))
    assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]

    accounts.remove(2)

    assert fake_keychain.get(_keychain_service(accounts.profile_dir(2))) is None


def test_on_macos_a_sign_in_is_seen_landing_in_the_keychain(fake_keychain):
    """ADD ANOTHER ACCOUNT waits for the slot's credentials to appear; on a Mac
    they appear in the Keychain, and waiting on the file timed out."""
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("mine@example.com")
    _mac_login(fake_keychain, home)
    undo = _fake_cli()
    try:
        accounts.begin_login()
        done = accounts.submit_login_code(2, "good-code#state", timeout=10)
        assert done["email"] == "other@example.com"
        assert "slot-token" in fake_keychain.get(_keychain_service(accounts.profile_dir(2)))
        assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
    finally:
        undo()


# --- pick(): which account takes over ---------------------------------------

def _meter(five=0, seven=0, seven_reset=None):
    return {"available": True,
            "five_hour": {"percent": five, "resets_at": None, "severity": "normal"},
            "seven_day": {"percent": seven, "resets_at": seven_reset,
                          "severity": "normal"} if seven or seven_reset else None,
            "limits": []}


def _stub_usage(by_slot: dict):
    """Patch the usage lookup accounts.pick() reads, keyed by slot."""
    saved = accounts.usage.get_usage
    paths = {accounts.credentials_path(s): m for s, m in by_slot.items()}
    accounts.usage.get_usage = lambda p=None: paths.get(
        p or accounts.credentials_path(1), {"available": False})
    return lambda: setattr(accounts.usage, "get_usage", saved)


def _slots(n):
    """Register slots 2..n so list_accounts() reports them. Each add is a
    distinct login: the same account twice is exactly what add() refuses."""
    _fresh_root()
    _fake_claude_home()
    for i in range(2, n + 1):
        _fake_identity(f"acct{i}@example.com")
        accounts.add()
    _fake_identity()


def test_resets_at_reports_the_window_that_is_capping_you():
    """0% left because the weekly cap is spent is not freed by the 5-hour
    window rolling, so that is not the reset to show."""
    meter = {"available": True,
             "five_hour": {"percent": 20, "resets_at": "2026-09-03T18:00:00Z",
                           "severity": "normal"},
             "seven_day": {"percent": 100, "resets_at": "2026-09-07T00:00:00Z",
                           "severity": "normal"},
             "limits": []}
    restore = _stub_usage({1: meter})
    try:
        assert accounts.headroom(1) == 0
        assert accounts.resets_at(1) == "2026-09-07T00:00:00Z"
        assert accounts.resets_at(2) is None      # no readable meter, no reset
    finally:
        restore()


def test_pick_takes_the_first_login_down_the_order_with_room():
    """The order is the user's choice, not a tiebreak: slot 2 has the most
    left and still waits its turn. With no saved order it is slot order."""
    _slots(3)
    restore = _stub_usage({1: _meter(five=10), 2: _meter(five=0),
                           3: _meter(five=50)})
    try:
        assert accounts.pick() == 1
        assert [a["order"] for a in accounts.list_accounts()] == [0, 1, 2]
        accounts.set_order([3, 1, 2])
        assert accounts.pick() == 3
        assert accounts.pick(exclude=(3,)) == 1
    finally:
        restore()


def test_auto_switch_never_lands_on_a_login_kept_out_wherever_it_sits():
    """First in the order and out of Auto-switch: the move without asking skips
    it, and asking offers it only once the logins still in have no room."""
    _slots(3)
    accounts.set_order([2, 1, 3])
    accounts.set_auto_switch(2, False)
    restore = _stub_usage({1: _meter(five=0), 2: _meter(five=0), 3: _meter(five=0)})
    try:
        assert accounts.pick(auto_switch=True) == 1
        assert accounts.pick() == 1
    finally:
        restore()
    restore = _stub_usage({1: _meter(five=100), 2: _meter(five=0), 3: _meter(five=100)})
    try:
        assert accounts.pick(auto_switch=True) is None
        assert accounts.pick() == 2
    finally:
        restore()


def test_the_order_is_saved_and_a_new_login_joins_the_bottom():
    _slots(3)
    accounts.set_order([2, 3, 1])
    assert {a["slot"]: a["order"] for a in accounts.list_accounts()} == {2: 0, 3: 1, 1: 2}
    _fake_identity("acct4@example.com")
    accounts.add()
    assert {a["slot"]: a["order"] for a in accounts.list_accounts()} == {2: 0, 3: 1, 1: 2, 4: 3}
    try:
        accounts.set_order([9, 1])
    except ValueError:
        assert {a["slot"]: a["order"] for a in accounts.list_accounts()}[1] == 2   # nothing half-saved
        return
    raise AssertionError("expected ValueError for a slot with no account")


def test_pick_rules():
    _slots(3)

    def picks(by_slot, **kw):
        restore = _stub_usage(by_slot)
        try:
            return accounts.pick(**kw)
        finally:
            restore()
    # A fresh 5-hour window is worthless if the weekly one is nearly gone.
    assert picks({1: _meter(five=50, seven=50), 2: _meter(five=1, seven=95), 3: _meter(five=99)}) == 1
    # It skips the account that just died.
    meters = {1: _meter(five=10), 2: _meter(five=20), 3: _meter(five=30)}
    assert picks(meters, exclude=(1,)) == 2 and picks(meters, exclude=(1, 2)) == 3
    # ...and exhausted ones.
    assert picks({1: _meter(five=100), 2: _meter(five=99), 3: _meter(five=100)}) is None
    # A readable meter always beats a guess, even further down the order.
    assert picks({3: _meter(five=50)}, exclude=(1,)) == 3
    # But an unreadable one is gambled on rather than parking: the usage endpoint
    # 429s readily, so it is not evidence of an exhausted account. Skipping it
    # outright stranded sessions on a reset they did not need while a healthy
    # login sat unused.
    assert picks({1: _meter(five=100), 3: _meter(five=100)}) == 2
    # Disabled accounts are skipped.
    accounts.disable(2)
    assert picks({1: _meter(five=80), 2: _meter(five=0), 3: _meter(five=100)}) == 1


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


# --- re-auth: the same account back in the same slot -------------------------
# An expired OAuth session needs *this* login again. A free slot would be the
# same account twice (and get rejected as a duplicate), so begin_login(slot=N)
# signs N back in where it already lives.

def test_relogin_signs_the_same_slot_back_in_without_adding_a_row():
    _fresh_root()
    _fake_claude_home()
    _fake_identity("mine@example.com")
    undo = _fake_cli()
    try:
        accounts.begin_login()
        accounts.submit_login_code(2, "good-code#state", timeout=10)
        before = open(accounts.credentials_path(2)).read()

        began = accounts.begin_login(slot=2)
        assert began["slot"] == 2                       # not 3 — no new account
        done = accounts.submit_login_code(2, "good-code#state", timeout=10)

        assert done["relogin"] is True
        assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
        assert open(accounts.credentials_path(2)).read() != before   # fresh tokens

        # A failed relogin leaves the account it was signing in. The add path wipes
        # the half-made profile on failure; doing that to an existing account would
        # delete a working login over a mistyped code.
        accounts.begin_login(slot=2)
        try:
            accounts.submit_login_code(2, "nope#state", timeout=10)
            raise AssertionError("a bad code must fail the sign-in")
        except accounts.LoginFailed:
            pass
        assert os.path.exists(accounts.credentials_path(2))
        assert [a["slot"] for a in accounts.list_accounts()] == [1, 2]
    finally:
        undo()


def test_relogin_of_the_default_account_lands_in_the_ambient_login():
    """Slot 1 has no profile dir — its re-auth must write ~/.claude itself."""
    _fresh_root()
    home = _fake_claude_home()
    _fake_identity("mine@example.com")
    os.environ["FAKE_CLAUDE_HOME"] = home
    undo = _fake_cli()
    try:
        assert accounts.begin_login(slot=1)["slot"] == 1
        accounts.submit_login_code(1, "good-code#state", timeout=10)

        assert "slot-token" in open(os.path.join(home, ".credentials.json")).read()
        assert not os.path.exists(accounts.profile_dir(1))   # still ambient-only
        assert [a["slot"] for a in accounts.list_accounts()] == [1]
    finally:
        os.environ.pop("FAKE_CLAUDE_HOME", None)
        undo()

