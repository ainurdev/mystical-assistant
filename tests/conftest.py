"""Test-suite fixtures + environment isolation.

CRITICAL: bridge/config.py reads every setting from os.environ AT IMPORT TIME and
freezes it into module constants. So the test environment must be pinned HERE —
in conftest, which pytest imports before any test module (and therefore before
the first `import bridge.config`) — not in each test file's preamble, where a
value leaking from the developer's shell (they run the bridge from it) would win
and, worse, point tests at the real ~/.bridge_state DB and the real chat-id
allow-list. We hard-assign (not setdefault) so a shell value can never leak in.
"""

import fcntl
import functools
import ipaddress
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import types
from urllib.error import URLError

import pytest

# Every mkdtemp() below and in the tests lands under one root that the session
# removes when it ends (pytest_sessionfinish). The suite used to leave ~3,400
# files in /tmp per run, and on 2026-10-06 parallel runs filled the tmpfs's
# inodes, so anything on the machine needing a temp file (the live bridge too)
# failed. TMPDIR covers the subprocesses the tests spawn.
_SHARED_TMP = tempfile.gettempdir()    # before the override: under xdist, the one dir every worker shares
_TMP_ROOT = tempfile.mkdtemp(prefix="mystical-tests-")
tempfile.tempdir = _TMP_ROOT
os.environ["TMPDIR"] = _TMP_ROOT

# Every `git init` in the suite (several hundred) copied git's stock template: 14 hook samples and a
# description nobody reads. This one keeps only what code and tests use: an empty hooks/ (a test
# writes its own pre-push there) and info/exclude (graphmap only appends to it if info/ exists).
_GIT_TEMPLATE = os.path.join(_TMP_ROOT, "git-template")
os.makedirs(os.path.join(_GIT_TEMPLATE, "hooks"))
os.makedirs(os.path.join(_GIT_TEMPLATE, "info"))
open(os.path.join(_GIT_TEMPLATE, "info", "exclude"), "w").close()
os.environ["GIT_TEMPLATE_DIR"] = _GIT_TEMPLATE

# A git hook (.githooks/pre-push runs this suite) hands its children GIT_DIR, GIT_INDEX_FILE and
# the rest of `git rev-parse --local-env-vars`. With them set, every `git -C <tmp repo> init/
# config/branch` a test runs goes to the repo that ran the hook, whatever folder it names: on
# 2026-12-17 a push left the real checkout with core.bare=true, a t@t user, hooksPath=.husky and
# 31 junk branches. Dropping them here makes the suite safe however it was started. The
# GIT_CONFIG_COUNT/KEY_n/VALUE_n set goes too: it is how Mystical points a session's git at its
# hook wrapper (~/.mystical/githooks), which a test's `git commit` in a temp repo must not run.
_GIT_REPO_ENV = (
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX",
    "GIT_SHALLOW_FILE", "GIT_COMMON_DIR", "GIT_QUARANTINE_PATH", "GIT_NAMESPACE",
)
for _k in list(os.environ):
    if _k in _GIT_REPO_ENV or _k.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_")):
        os.environ.pop(_k)
# Hook fixtures run simulated commands. A pre-push run inside a Codex chat
# can inherit its live approval card transport. Only the card tests opt in,
# with their own local gateway and token.
for _k in ("MYSTICAL_GIT_ASK", "MYSTICAL_HOOK_URL", "MYSTICAL_HOOK_TOKEN"):
    os.environ.pop(_k, None)
# A chat on a second Claude account has that login's folder here. The tests start on the first: a push from
# such a chat ran the suite with it, and test_only_if.py failed (2027-01-01).
os.environ.pop("CLAUDE_CONFIG_DIR", None)
# And a test whose own repo is missing (a typo, a failed init) must not climb out of the temp
# root into whatever repo holds it: git stops discovery at the temp root's parent. Repos made
# under the temp root still find themselves, from any folder inside them.
os.environ["GIT_CEILING_DIRECTORIES"] = os.path.dirname(os.path.realpath(_TMP_ROOT))

# The bridge package lives at the repo root (parent of tests/); put it on the
# path once so every test module imports `bridge` without its own sys.path hack.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Pin the security-relevant env before bridge.config is imported anywhere.
os.environ["TELEGRAM_BOT_TOKEN"] = "12345:TESTTOKEN"
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["DASH_TOKEN"] = "test-dash-token"     # non-empty → the CSRF gate is ON
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "bridge-test.db")
# The UX knowledge base (bridge/ux_mcp.py) lives in ~/.mystical/ux; no test may write there.
os.environ["MYSTICAL_UX_DIR"] = tempfile.mkdtemp()
# The Mini App's tunnel: Cloudflare, the default, whatever this machine's .env picks
# (a laptop behind a VPN that blocks port 7844 runs Tailscale; docs/adr/0001).
os.environ["MINIAPP_TUNNEL"] = "cloudflare"
# The MCP allowlist seeds default_disabled_tools(); the bridge exports .env into
# the shells it hosts, so an unpinned value flips that default under the very
# sessions that run this suite (tests patch config.MCP_SERVERS when they want one).
os.environ["MCP_SERVERS"] = ""
# TICKETS starts ticket sessions by itself; a developer's .env turning it on must not
# reach the suite, which switches it per test (aifeatures.enabled).
os.environ["TICKET_RUNS"] = "0"
os.environ["TICKET_APPROVE"] = "0"
# A model call per permission card (bridge/cmdexplain.py): its own tests switch it on.
os.environ["EXPLAIN_COMMANDS_ENABLE"] = "0"
# Hard-pin a canonical project root before config freezes it, so within_base()
# is deterministic suite-wide (config.BASE_PATH is read once, at first import).
# Tests that assert on containment should build fixtures under config.BASE_PATH.
os.environ["BASE_PATH"] = tempfile.mkdtemp()
# Same freeze-at-import rule for the file that holds real credentials: a test
# module importing bridge.accounts before its own preamble runs would
# otherwise write account profiles into the developer's actual ~/.mystical.
os.environ["ACCOUNTS_DIR"] = os.path.join(tempfile.mkdtemp(), "accounts")
# Sharing choices and the gateway's own logins: never the real ones in ~/.mystical.
os.environ["MCP_SHARE_FILE"] = os.path.join(tempfile.mkdtemp(), "mcp-share.json")
os.environ["SKILL_SHARE_FILE"] = os.path.join(tempfile.mkdtemp(), "skill-share.json")
os.environ["MCP_OAUTH_FILE"] = os.path.join(tempfile.mkdtemp(), "mcp-oauth.json")
os.environ["TOOL_POLICY_FILE"] = os.path.join(tempfile.mkdtemp(), "tool-policy.json")
os.environ["GIT_LEVEL_FILE"] = os.path.join(tempfile.mkdtemp(), "git-level.json")
os.environ["RULES_FILE"] = os.path.join(tempfile.mkdtemp(), "rules.json")
# Codex's home (its hooks.json and config.toml, read by hooks_config and codex_hooks):
# never the real ~/.codex, whose hooks and trust entries a test must not read or write.
os.environ["CODEX_HOME"] = tempfile.mkdtemp()
# Backstop: a regression once reached the real `claude` binary during a test
# run, against the developer's live login, and refreshed
# ~/.claude/.credentials.json twice. Pin an absolute path that cannot exist:
# runner.claude_bin() returns an absolute override as-is, unchecked
# (bridge/runner.py ~206-226), so any test that regresses into spawning claude
# fails fast with "`claude` not found" instead of running the real CLI.
# toolsets._fill catches the OSError and returns [].
os.environ["CLAUDE_BIN"] = os.path.join(tempfile.mkdtemp(), "no-real-claude")

# Tests stay on this machine. Two Rivendell tests once called the real Telegram,
# and on a network that dropped its IPv4 (2026-11-06) every full run sat in
# SYN_SENT until killed. A connect to anything but loopback now fails at once,
# and the test it happened in fails too, naming the host (_offline below).
# shortcut: a thread a test leaves behind is blamed on the test running when it
# connects (the message names the thread); track threads per test if that misleads.
_left: list = []
_connect = socket.socket.connect


def _stay_local(sock, address):
    host = address[0] if isinstance(address, tuple) else None      # AF_UNIX: a path
    try:
        local = host is None or host in ("localhost", "0.0.0.0", "::") or ipaddress.ip_address(host).is_loopback
    except ValueError:                                              # a name to resolve
        local = False
    if not local:
        who = threading.current_thread()
        _left.append(f"{host}:{address[1]}" + ("" if who is threading.main_thread() else f" from thread {who.name}"))
        raise ConnectionRefusedError(f"tests stay off the network: {host}:{address[1]}")
    return _connect(sock, address)


socket.socket.connect = _stay_local

# bridge/credentials.py decides KEYCHAIN from sys.platform at import, so on a Mac
# every test that touches a login ran the real `security` against the
# developer's login Keychain: reading their live tokens, and leaving an item
# behind for every slot a test wrote (2026-10-09: 68 of them in one afternoon).
# Off for the whole suite; the fake_keychain fixture turns it back on against
# the stand-in `security` below.
from bridge import credentials  # noqa: E402
credentials.KEYCHAIN = False

# Claude Code's live-session registry is a path frozen at import in bridge.machine,
# with no env knob. native.scan() now indexes what that registry lists, so leave it
# pointed at the developer's real ~/.claude/sessions and the suite would index the
# very sessions running it. Empty temp dir; a test that wants rows writes them there.
from bridge import machine  # noqa: E402
machine.SESSIONS_DIR = tempfile.mkdtemp()
# And its transcripts: native.scan() indexed every one in the real ~/.claude/projects into
# each fresh store (929 on 2026-12-18, 2.9 s per cold session list, past 10 s under load).
from bridge import transcript_jsonl  # noqa: E402
machine.PROJECTS_DIR = transcript_jsonl.PROJECTS_DIR = tempfile.mkdtemp()

# limits._fire looks up Claude's API before it resumes a chat (limits.online). An address needs no
# resolver: the suite asks no real one, and passes with no network.
from bridge import limits  # noqa: E402
limits.API_HOST = "127.0.0.1"

# Same story for ~/.claude.json: toolsets merges other projects' local-scope MCP
# servers straight from it, and the path is frozen at import with no env knob.
# Point it at a file that doesn't exist so the suite never reads the real one.
from bridge import toolsets  # noqa: E402
toolsets.CLAUDE_JSON = os.path.join(tempfile.mkdtemp(), "claude.json")

# bridge/models.py reads Claude Code's OAuth login from the developer's real
# ~/.claude/.credentials.json (frozen at import) and fetches the model list with
# it on a background thread. Any test that reaches get_models() without a stub
# left that thread behind, and the next test failed for reaching the network
# (test_bridge.py::test_store_latest_and_ensure, 2026-12-05). No login here, so
# no fetch: get_models() serves the fallback list.
from bridge import models  # noqa: E402
models._CREDS = os.path.join(tempfile.mkdtemp(), "no-credentials.json")

# bridge/acp_agents.py freezes three paths in the developer's real home at
# import time, with no env knob: ACCOUNTS_FILE, OPTIONS_FILE, HOMES. A test
# that triggers remember_options()/add_account() without its own monkeypatch
# would write agent accounts, options and homes into the real ~/.mystical.
from bridge import acp_agents  # noqa: E402
_acp_tmp = tempfile.mkdtemp()
acp_agents.ACCOUNTS_FILE = os.path.join(_acp_tmp, "agent-accounts.json")
acp_agents.OPTIONS_FILE = os.path.join(_acp_tmp, "acp-options.json")
acp_agents.HOMES = os.path.join(_acp_tmp, "agent-homes")

# bridge/skillflows.py lists a flow for every skill in the real ~/.claude/skills that
# declares one, so the FLOWS a test sees would depend on the developer's skills. None here:
# tests/test_skillflows.py points it at a folder of its own.
from bridge import skillflows  # noqa: E402
_no_skills = tempfile.mkdtemp()
skillflows.roots = lambda: [_no_skills]

# The Bot API never answers a test: the token above is fake, and the "waiting on
# you" ping every question or approval card sends went to the real Telegram (13
# tests on 2026-11-06). Set once and never undone, so a thread a test leaves
# behind can't reach it either; tests that check what goes out patch urlopen.
from bridge import telegram  # noqa: E402


def _no_bot_api(*a, **k):
    raise URLError("tests never reach the Bot API")


telegram.urlopen = _no_bot_api

# A session parked on a limit is resumed by a timer (limits._arm_locked), a second later when its
# reset has passed. A test that parked one left it to fire into a later test, where it rewrote that
# test's parks and could start a real turn (test_limits, 1 run in 150 on 2026-12-27). Armed but never
# started here: a test that wants the resume calls limits._fire itself, and all of them do.
from bridge import limits  # noqa: E402


class _NeverFires(threading.Timer):
    def start(self):
        pass


limits.threading = types.SimpleNamespace(Timer=_NeverFires)      # its lock is made already


def _ends_a_turn(t) -> bool:
    return (t.name.startswith(("node-run-", "node-follow-", "node-adopt-"))
            or t.name.endswith(("(on_turn_end)", "(turn_ended)", "(_announce_end)")))


def _runs_a_turn(t) -> bool:
    return t.name.endswith("(_run_streaming)")      # the real one: a test's stub names its thread otherwise


from bridge import runner  # noqa: E402

_TURN_HUNG_S = 60       # only for a turn that never ends: a real one here ends at once, there is no CLI


def pytest_configure(config):
    config.addinivalue_line("markers", "resumes: its turns run an invented agent, and one that crashes is meant to be carried on")


@pytest.fixture(autouse=True)
def _turn_ends_stay_in_their_test(monkeypatch, request):
    """A turn sets `exited`, which tests wait for, and then tells its Butler, its channel and you
    from threads of their own. Waited for here, before the test's stubs are undone: one that
    outlived its test ran the real ping, and on a worker's last test it did so against a database
    the session had already deleted (2026-12-24).

    The turns themselves are waited for too, and one that resumed itself fails this test. With no CLI
    a turn started by accident dies and resumes itself, six turns in all, and those used to run into
    later tests' fakes: test_limits failed for a goal test_acp_runner had set (2026-12-27). The resume
    is the sign, not a turn still running when the test ends: that one depends on how busy the machine is.
    `@pytest.mark.resumes` is for a test of the resume itself: it may, and still may leave nothing running."""
    before = set(threading.enumerate())
    resumed = []
    start = runner.start_streaming_job

    @functools.wraps(start)
    def started(*a, **k):
        job = start(*a, **k)
        if job is not None and k.get("sent_by") == "mystical:resume" and _runs_a_turn(threading.current_thread()):
            resumed.append(job.store_session_id)
        return job

    monkeypatch.setattr(runner, "start_streaming_job", started)
    yield
    # A turn that resumes itself starts the next one before its own thread ends, so none slips between two looks.
    hung = time.monotonic() + _TURN_HUNG_S
    while turns := [t for t in set(threading.enumerate()) - before if _runs_a_turn(t)]:
        if time.monotonic() > hung:
            break
        if turns[0].ident is None:
            time.sleep(0.005)       # enumerate() lists one that is only about to start, and that can't be joined yet
        else:
            turns[0].join(0.5)
    deadline = time.monotonic() + 2       # a follow a test means to leave running is left
    while time.monotonic() < deadline and any(_ends_a_turn(t) for t in set(threading.enumerate()) - before):
        time.sleep(0.005)
    how = ("Stub what starts it (goals.kick, queue_manager.enqueue, runner.start_streaming_job), "
           "or runner._run_streaming if the test needs the start")
    assert not resumed or request.node.get_closest_marker("resumes"), (
                         f"this test started a real turn, which died and resumed itself {len(resumed)} times "
                         f"(session {resumed[0]}); left alone it runs into later tests. {how}.")
    assert not turns, (f"this test left a turn running that did not end in {_TURN_HUNG_S} s "
                       f"({', '.join(t.name for t in turns)}). End it in the test. {how}.")


# A profiles.json one test leaves behind would bind every later test's new
# sessions to its first profile (profiles.default_profile), so each test gets
# an empty list and no picked default.
from bridge import profiles, store  # noqa: E402


@pytest.fixture
def one_browser():
    """Hold this for the life of a test that starts a real Chromium. Each is a few hundred MB, and on
    6 xdist workers they started together and ran the machine out of memory (2026-12-16); a file lock
    shared by the workers lets one run at a time. The others wait, they don't skip."""
    with open(os.path.join(_SHARED_TMP, "mystical-tests-browser.lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


@pytest.fixture(autouse=True)
def _offline():
    _left.clear()
    yield
    assert not _left, f"this test reached the network ({', '.join(_left)}): stub the call"


@pytest.fixture(autouse=True)
def _no_profiles(monkeypatch, tmp_path):
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "conftest-profiles.json"))
    try:
        store.set_setting(profiles.DEFAULT_KEY, None)
    except Exception:  # noqa: BLE001 - a test that never ran store.init()
        pass


from bridge import integrations  # noqa: E402


@pytest.fixture(autouse=True)
def _plugins_installed(monkeypatch, tmp_path):
    """Every bundled plugin installed, so the Rivendell and design suites keep
    testing their features; test_integrations.py starts from none."""
    monkeypatch.setattr(integrations, "_path", lambda: str(tmp_path / "conftest-plugins.json"))
    monkeypatch.setattr(integrations, "_cache", dict.fromkeys(("rivendell", "design"), True))


from bridge import flowsettings  # noqa: E402
from bridge import pushgate  # noqa: E402

# bridge/pushgate.ensure() writes the hooks every Mystical git command runs, naming this process's
# python. Pinned here, at import, so child processes that import conftest (tests/reports_child.py)
# are covered too: under `uv run` that python is a temporary one, and every live session's commit
# failed once the suite had rewritten ~/.mystical/githooks with it (2026-12-10).
pushgate._DIR = os.path.join(_TMP_ROOT, "githooks")


@pytest.fixture(autouse=True)
def _fresh_flow_settings(monkeypatch, tmp_path):
    """Every test's flow settings seed afresh from the switches as that test set them
    (the engine and the scheduler read a flow's NEXT and TICKETS, seeded once from them)."""
    monkeypatch.setattr(flowsettings, "_file", lambda: str(tmp_path / "conftest-flow_settings.json"))
    monkeypatch.setattr(flowsettings, "_cache", {})

# An empty selection is not a failure. pytest counts session.testscollected AFTER
# -k/-m deselection (_pytest/main.py:870), so a filter that matches nothing lands
# on the same `testscollected == 0` branch as a bad path or a file with no tests
# and exits 5 (main.py:376). Only the second kind is worth failing over. Counting
# deselections tells them apart, and wrap_session returns session.exitstatus
# *after* pytest_sessionfinish runs, so reassigning it here is honoured.
# ponytail: any deselection counts, so --lf/--stepwise with nothing left to re-run
# also exits 0. Gate on config.option.keyword/markexpr if that ever bites.
_deselected = 0


def pytest_deselected(items):
    global _deselected
    _deselected += len(items)


def pytest_sessionfinish(session, exitstatus):
    if exitstatus == 5 and _deselected:      # 5 == ExitCode.NO_TESTS_COLLECTED
        session.exitstatus = 0
    # ponytail: a killed run (SIGKILL, power) still leaves its root behind;
    # it's one dir named mystical-tests-*, so a stale sweep is easy if it adds up.
    shutil.rmtree(_TMP_ROOT, ignore_errors=True)


# --- a stand-in macOS Keychain --------------------------------------------------
# bridge/credentials.py reads a Mac's login through the `security` tool, as the
# CLI does. This `security` speaks the three generic-password verbs both use,
# backed by one JSON file, so the macOS paths run on Linux: the suite can't
# reach a real Keychain, and must never touch one. It takes them in argv or, as
# `security -i`, one per line on stdin, with the secret as -w text or -X hex;
# every argv it is run with is logged, since an argv is what `ps` shows.

_FAKE_SECURITY = """#!/usr/bin/env python3
import json, os, shlex, sys
store = os.environ["FAKE_KEYCHAIN"]
with open(store + ".argv", "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")

def run(verb, args):
    items = json.load(open(store)) if os.path.exists(store) else {}
    opt = lambda flag: args[args.index(flag) + 1] if flag in args else ""
    key = opt("-a") + "\\0" + opt("-s")
    if verb == "find-generic-password":
        if key not in items:
            sys.stderr.write("security: SecKeychainSearchCopyNext: The specified item "
                             "could not be found in the keychain.\\n")
            return 44
        sys.stdout.write(items[key] + "\\n")
    elif verb == "add-generic-password":
        if key in items and "-U" not in args:
            return 45                     # errSecDuplicateItem
        items[key] = bytes.fromhex(opt("-X")).decode() if "-X" in args else opt("-w")
        json.dump(items, open(store, "w"))
    elif verb == "delete-generic-password":
        if key not in items:
            return 44
        del items[key]
        json.dump(items, open(store, "w"))
    else:
        return 2
    return 0

if sys.argv[1:] == ["-i"]:
    status = 0
    for line in sys.stdin:
        words = shlex.split(line)
        if words:
            status = run(words[0], words[1:])
    sys.exit(status)
sys.exit(run(sys.argv[1], sys.argv[2:]))
"""


class FakeKeychain:
    def __init__(self, store):
        self.store = store

    def _items(self) -> dict:
        return json.load(open(self.store)) if os.path.exists(self.store) else {}

    def argvs(self) -> list:
        """Every argv the stand-in `security` has been run with."""
        log = self.store + ".argv"
        return [json.loads(ln) for ln in open(log)] if os.path.exists(log) else []

    def get(self, service: str) -> "str | None":
        return self._items().get(self._key(service))

    def put(self, service: str, text: str) -> None:
        items = self._items()
        items[self._key(service)] = text
        json.dump(items, open(self.store, "w"))

    @staticmethod
    def _key(service: str) -> str:
        from bridge import credentials
        return credentials._user() + "\0" + service


@pytest.fixture
def fake_keychain(monkeypatch):
    """Flip bridge.credentials into its macOS mode against a fake `security`
    on PATH. Yields a FakeKeychain to seed and inspect items by service name."""
    from bridge import credentials
    d = tempfile.mkdtemp()
    script = os.path.join(d, "security")
    with open(script, "w") as f:
        f.write(_FAKE_SECURITY)
    os.chmod(script, 0o755)
    monkeypatch.setenv("PATH", d + os.pathsep + os.environ.get("PATH", ""))
    monkeypatch.setenv("FAKE_KEYCHAIN", os.path.join(d, "keychain.json"))
    monkeypatch.setattr(credentials, "KEYCHAIN", True)
    return FakeKeychain(os.path.join(d, "keychain.json"))
