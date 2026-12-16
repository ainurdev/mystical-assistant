"""What this device is (bridge/device_share.py): the facts a shared device tells
Rivendell in the websocket handshake, and whether it is ready to say so.

Every parser is a pure function and is fed output captured from a real Mac
(2026-10-16, MacBook Pro, Xcode 27.0): the simctl and ioreg captures are in
tests/fixtures/device/ (the ioreg UUID and serial numbers are fake; the simctl
device-type list is cut to two entries). No test touches the real machine: the
probes run through a fake `subprocess.run`, the platform is stubbed to Darwin.
Run: python -m pytest tests/test_device_share.py -v
"""

import base64
import hashlib
import json
import os
import shutil
import subprocess
import types

import pytest

from bridge import config
from bridge import device_share as ds

_FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "device")


def _fixture(name):
    with open(os.path.join(_FIX, name), encoding="utf-8") as f:
        return f.read()


DEV = "/Applications/Xcode.app/Contents/Developer"
XCODEBUILD = "Xcode 27.0\nBuild version 27A266a\n"
SIMCTL = _fixture("simctl-runtimes.json")
IOREG = _fixture("ioreg-platform-expert.txt")
UUID = "5E6D4C3B-1A2F-4E8D-9B7C-0F1E2D3C4B5A"        # the fake one in the ioreg fixture
ID = "7c50be1739dfacbb"                              # sha256(UUID)[:16], pinned on purpose

# What each binary says on this Mac. A str is stdout with exit 0, a (rc, str) a
# failure, an exception is raised the way subprocess raises it.
MAC = {
    "xcode-select": DEV + "\n",
    "sw_vers": "27.0.1\n",
    "sysctl": "Apple M5 Pro\n",
    "scutil": "Mahziyar’s MacBook Pro\n",
    "ioreg": IOREG,
    "xcodebuild": XCODEBUILD,
    "xcrun": SIMCTL,
    "node": "v26.11.0\n",
    "pod": "1.17.0\n",
    "dscl": "",
}

FACTS = {"id": ID, "name": "Mahziyar’s MacBook Pro", "os": "macOS", "osVersion": "27.0.1",
         "chip": "M5 Pro", "xcode": "27.0", "iosRuntimes": ["27.0"], "node": "26", "pods": "1.17.0"}
SET_UP = {"user": True, "helper": True, "claude": True, "wall": True}
# This bridge's own ports, which Set up walls the hidden user off: the dashboard, the Mini App, the landing page.
WALLED = sorted({config.DASH_PORT, config.MINIAPP_PORT, config.LANDING_PORT})
# The run helper as this checkout installs it, and as an older Mystical installed it.
HELPER_NEW = b"#!/usr/bin/python3\n# the run helper this checkout installs\n"
HELPER_OLD = b"#!/usr/bin/python3\n# the run helper from before the live view\n"


def fake_run(answers=None):
    """A stand-in for subprocess.run that answers from MAC (plus `answers`) and
    records every call as (cmd, kwargs). A binary missing from the table is a
    KeyError, so a test notices a command it did not expect."""
    table = {**MAC, **(answers or {})}
    calls = []

    def run(cmd, **kw):
        calls.append((cmd, kw))
        a = table[cmd[0]]
        if isinstance(a, BaseException):
            raise a
        rc, out = a if isinstance(a, tuple) else (0, a)
        return subprocess.CompletedProcess(cmd, rc, out, "")

    run.calls = calls
    return run


def _platform(monkeypatch, system="Darwin", node="box.local"):
    monkeypatch.setattr(ds, "platform", types.SimpleNamespace(system=lambda: system, node=lambda: node))


@pytest.fixture(autouse=True)
def mac(monkeypatch):
    """A Mac, and no facts cached from another test."""
    _platform(monkeypatch)
    ds.refresh()
    yield
    ds.refresh()


# --- the parsers, on captured output ---------------------------------------------

def test_the_parsers_read_the_captured_output():
    assert ds.parse_xcode(XCODEBUILD) == "27.0"
    assert ds.parse_xcode("Xcode 15.4\nBuild version 15F31d\n") == "15.4"
    assert ds.parse_xcode("xcode-select: error: tool 'xcodebuild' requires Xcode") is None
    assert ds.parse_xcode("") is None and ds.parse_xcode(None) is None
    assert ds.parse_node("v26.11.0\n") == "26" and ds.parse_node("v8.17.0") == "8"
    assert ds.parse_node("") is None and ds.parse_node(None) is None and ds.parse_node("node: not found") is None
    assert ds.parse_chip("Apple M5 Pro\n") == "M5 Pro" and ds.parse_chip("Apple M1") == "M1", "the Apple goes"
    assert ds.parse_chip("Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz\n") == "Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz"
    assert ds.parse_chip("") is None and ds.parse_chip(None) is None
    assert ds.parse_uuid(IOREG) == UUID
    assert ds.parse_uuid("no such class") is None and ds.parse_uuid(None) is None
    assert ds.parse_text("Mahziyar’s MacBook Pro\n") == "Mahziyar’s MacBook Pro"
    assert ds.parse_text("  \n") is None and ds.parse_text(None) is None


def test_ios_runtimes_are_the_available_ios_ones():
    assert ds.parse_ios_runtimes(SIMCTL) == ["27.0"]

    # The real capture plus what other Macs also list: runtimes of other
    # platforms, an iOS runtime that is not available, and two older available ones.
    d = json.loads(SIMCTL)
    real = d["runtimes"][0]
    more = [dict(real, version=v, platform=p, isAvailable=ok)
            for v, p, ok in (("9.3", "iOS", True), ("26.4", "iOS", True), ("18.0", "iOS", False),
                             ("12.0", "watchOS", True), ("27.0", "tvOS", True), ("2.5", "xrOS", True))]
    d["runtimes"] += more
    # Newest first, numerically (9.3 is older than 26.4): Rivendell keeps the first ten.
    assert ds.parse_ios_runtimes(json.dumps(d)) == ["27.0", "26.4", "9.3"]
    for out in (None, "not json", '{"runtimes": null}', '{"runtimes": [1, "x"]}',
                '{"runtimes": [{"platform": "iOS", "isAvailable": true}]}'):      # nothing useful
        assert ds.parse_ios_runtimes(out) == [], out


# --- developer_dir ----------------------------------------------------------------

def test_the_developer_dir_is_the_active_xcode_else_the_xcode_app(monkeypatch, tmp_path):
    """This Mac: xcode-select points at CommandLineTools while Xcode.app exists.
    The Command Line Tools alone are no developer dir."""
    run = fake_run({"xcode-select": "/Applications/Xcode-beta.app/Contents/Developer\n"})
    assert ds.developer_dir(run) == "/Applications/Xcode-beta.app/Contents/Developer"
    clt = fake_run({"xcode-select": "/Library/Developer/CommandLineTools\n"})
    monkeypatch.setattr(ds, "XCODE_DEV", str(tmp_path))
    assert ds.developer_dir(clt) == str(tmp_path)
    assert ds.developer_dir(fake_run({"xcode-select": (2, "")})) == str(tmp_path)
    assert ds.developer_dir(fake_run({"xcode-select": FileNotFoundError("xcode-select")})) == str(tmp_path)
    monkeypatch.setattr(ds, "XCODE_DEV", str(tmp_path / "no-xcode"))
    assert ds.developer_dir(clt) is None
    assert ds.developer_dir(fake_run({"xcode-select": (2, "")})) is None


# --- device_facts -----------------------------------------------------------------

def test_the_facts_of_this_mac():
    """The id is the first 16 hex of the sha256 of the platform UUID; every
    binary runs with a 10 s timeout, and all but xcode-select (which finds the
    dir) under the developer dir."""
    run = fake_run()
    f = ds.device_facts(run)
    assert f == FACTS
    assert f["id"] == ID == hashlib.sha256(UUID.encode()).hexdigest()[:16]
    assert {c[0] for c, _ in run.calls} == set(MAC) - {"dscl"}
    assert all(kw["timeout"] == 10 for _, kw in run.calls)
    assert all(kw["env"]["DEVELOPER_DIR"] == DEV for c, kw in run.calls if c[0] != "xcode-select")


def test_a_missing_binary_is_a_missing_fact_not_an_exception(monkeypatch):
    _platform(monkeypatch, node="box.local")
    run = fake_run({"node": FileNotFoundError("node"),
                    "pod": subprocess.TimeoutExpired("pod", 10),
                    "sysctl": (1, ""), "scutil": (1, "")})
    f = ds.device_facts(run)
    assert (f["node"], f["pods"], f["chip"]) == (None, None, None)
    assert f["xcode"] == "27.0" and f["iosRuntimes"] == ["27.0"] and f["id"] == ID
    assert f["name"] == "box.local", "the name falls back to the hostname"


def test_without_xcode_nothing_asks_xcodebuild_or_xcrun(monkeypatch, tmp_path):
    """On a Mac with no developer tools those two are shims that pop up an
    'install the command line tools' dialog, so they are never started blind."""
    monkeypatch.setattr(ds, "XCODE_DEV", str(tmp_path / "no-xcode"))
    run = fake_run({"xcode-select": (2, "")})
    f = ds.device_facts(run)
    assert f["xcode"] is None and f["iosRuntimes"] == []
    assert {c[0] for c, _ in run.calls}.isdisjoint({"xcodebuild", "xcrun"})
    assert f["osVersion"] == "27.0.1", "the rest is still read"


def test_off_a_mac_there_are_no_facts(monkeypatch):
    _platform(monkeypatch, system="Linux")
    run = fake_run()
    assert ds.device_facts(run) is None
    assert run.calls == [], "not even a probe"


def test_facts_are_cached_for_five_minutes_and_refresh_drops_them(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(ds, "time", types.SimpleNamespace(monotonic=lambda: clock[0]))
    run = fake_run()
    ds.device_facts(run)
    one = len(run.calls)
    clock[0] += 299
    ds.device_facts(run)
    assert len(run.calls) == one, "inside the 300 s: answered from the cache"
    clock[0] += 2
    ds.device_facts(run)
    assert len(run.calls) == 2 * one, "past it: probed again"
    ds.refresh()
    ds.device_facts(run)
    assert len(run.calls) == 3 * one, "refresh() forgets them at once"


# --- setup_state ------------------------------------------------------------------

# Set up's root-owned config once Claude is installed for device runs.
INSTALLED = json.dumps({"owner": "mahziyar", "uid": 501, "launch": "sudo",
                        "claude": "/usr/local/libexec/mystical-runs/claude", "walled": WALLED})


def _config(monkeypatch, tmp_path, text):
    """/usr/local/etc/mystical-runs.json holds `text` (None: Set up never ran)."""
    path = tmp_path / "mystical-runs.json"
    if text is not None:
        path.write_text(text)
    elif path.exists():
        path.unlink()
    monkeypatch.setattr(ds, "RUNS_CONFIG", str(path))


def test_setup_state_is_the_hidden_user_the_helper_claude_and_the_wall(monkeypatch, tmp_path):
    _config(monkeypatch, tmp_path, INSTALLED)
    run = fake_run()
    assert ds.setup_state(exists=lambda p: True, run=run) == SET_UP
    assert run.calls[0][0] == ["dscl", ".", "-read", "/Users/mysticalruns"]
    # each part is told apart
    assert ds.setup_state(exists=lambda p: True, run=fake_run({"dscl": (56, "")})) == \
        {"user": False, "helper": True, "claude": True, "wall": True}
    assert ds.setup_state(exists=lambda p: False, run=fake_run()) == \
        {"user": True, "helper": False, "claude": True, "wall": True}
    assert ds.setup_state(exists=lambda p: False, run=fake_run({"dscl": FileNotFoundError("dscl")})) == \
        {"user": False, "helper": False, "claude": True, "wall": True}


def test_the_wall_holds_only_for_the_bridges_own_three_ports_as_they_are_now(monkeypatch, tmp_path):
    """A changed port needs Set up again, to wall the new one."""
    assert ds.wall_ports() == WALLED and len(WALLED) == 3
    for why, walled, holds in [("the bridge's ports", WALLED, True),
                               ("Set up from before the wall", None, False),
                               ("a port has changed since", WALLED[:-1] + [WALLED[-1] + 1000], False),
                               ("not a list", ",".join(map(str, WALLED)), False)]:
        cfg = json.loads(INSTALLED)
        if walled is None:
            del cfg["walled"]
        else:
            cfg["walled"] = walled
        _config(monkeypatch, tmp_path, json.dumps(cfg))
        assert ds.setup_state(exists=lambda p: True, run=fake_run())["wall"] is holds, why


def test_claude_is_what_set_up_recorded_not_a_look_inside_the_hidden_home(monkeypatch, tmp_path):
    """The hidden home stays closed to the owner, so nothing is looked up in it."""
    for why, text, claude in [("installed", INSTALLED, True),
                              ("Set up never ran", None, False),
                              ("not JSON", "{not json", False),
                              ("Claude didn't install", json.dumps({"owner": "mahziyar", "uid": 501}), False),
                              ("an empty path", json.dumps({"claude": ""}), False),
                              ("not an object", json.dumps(["claude"]), False)]:
        _config(monkeypatch, tmp_path, text)
        looked = []
        assert ds.setup_state(exists=lambda p: looked.append(p) or True, run=fake_run())["claude"] is claude, why
        assert not [p for p in looked if p.startswith("/Users/mysticalruns")]


# --- helper_outdated --------------------------------------------------------------

def _reads(installed, repo=HELPER_NEW):
    """A `read` for helper_outdated: the installed helper holds `installed` and
    this checkout's holds `repo` (None: there is no such file, an OSError: it
    can't be read). Any other path is a KeyError, so a test notices a file it did
    not expect."""
    def read(path):
        got = {ds.HELPER: installed, ds.REPO_HELPER: repo}[path]
        if got is None:
            raise FileNotFoundError(path)
        if isinstance(got, OSError):
            raise got
        return got
    return read


def test_the_helper_is_outdated_only_when_one_is_installed_and_it_differs():
    for why, installed, repo, outdated in [
            ("an older helper is installed", HELPER_OLD, HELPER_NEW, True),
            ("the installed helper is this checkout's", HELPER_NEW, HELPER_NEW, False),
            ("no helper is installed", None, HELPER_NEW, False),
            ("the installed one can't be read", PermissionError("root's"), HELPER_NEW, False),
            ("this checkout's can't be read", HELPER_OLD, FileNotFoundError("moved"), False)]:
        assert ds.helper_outdated(read=_reads(installed, repo)) is outdated, why


def test_what_set_up_installs_is_not_outdated_until_it_differs(monkeypatch, tmp_path):
    """The default read, on real files. setup.sh installs a copy of the file beside
    it, so a copy of REPO_HELPER is current; a REPO_HELPER that pointed anywhere
    else would read as unreadable, never outdated, and SET UP would never be offered."""
    assert os.path.isfile(os.path.join(os.path.dirname(ds.REPO_HELPER), "setup.sh"))
    copy = tmp_path / "mystical-run-helper"
    shutil.copyfile(ds.REPO_HELPER, copy)
    monkeypatch.setattr(ds, "HELPER", str(copy))
    assert ds.helper_outdated() is False
    copy.write_bytes(HELPER_OLD)
    assert ds.helper_outdated() is True


# --- share_state ------------------------------------------------------------------

def _device(monkeypatch, facts=FACTS, setup=SET_UP, helper=HELPER_NEW):
    """This device is what the arguments say, whatever machine the test runs on
    (`helper`: what the installed run helper holds, against this checkout's)."""
    monkeypatch.setattr(ds, "device_facts", lambda *a, **k: facts)
    monkeypatch.setattr(ds, "setup_state", lambda *a, **k: setup)
    monkeypatch.setattr(ds.helper_outdated, "__defaults__", (_reads(helper),))


def _state(monkeypatch, inst=None, facts=FACTS, setup=SET_UP):
    _device(monkeypatch, facts, setup)
    return ds.share_state({} if inst is None else inst)


NOTHING = {"user": False, "helper": False, "claude": False, "wall": False}


def test_a_device_that_has_everything_is_ready(monkeypatch):
    s = _state(monkeypatch)
    assert s["state"] == "READY" and s["facts"] == FACTS
    # The order is the order the panel draws them in.
    assert s["checks"] == [
        {"key": "macos", "label": "MACOS 27.0.1", "ok": True},
        {"key": "xcode", "label": "XCODE 27.0", "ok": True},
        {"key": "ios", "label": "IOS 27.0 SIMULATOR", "ok": True},
        {"key": "node", "label": "NODE 26", "ok": True},
        {"key": "pods", "label": "COCOAPODS 1.17.0", "ok": True},
        {"key": "user", "label": "USER MYSTICALRUNS", "ok": True},
        {"key": "wall", "label": "WALL", "ok": True},
    ]
    assert s["installed"] is True
    assert s["outdated"] is False, "the installed helper is this checkout's"
    # sharing defaults to on, so an old instance shares
    assert _state(monkeypatch, {"name": "production"})["state"] == "READY"


def test_off_beats_everything_but_not_a_mac_and_its_checks_still_show(monkeypatch):
    assert _state(monkeypatch, facts=None) == {"state": "NOT_MAC", "checks": [], "facts": None, "installed": False}
    s = _state(monkeypatch, {"share_device": False})
    assert s["state"] == "OFF" and s["facts"] == FACTS and len(s["checks"]) == 7
    bare = dict(FACTS, xcode=None, iosRuntimes=[])
    assert _state(monkeypatch, {"share_device": False}, facts=bare, setup=NOTHING)["state"] == "OFF"
    assert _state(monkeypatch, {"share_device": False}, facts=None)["state"] == "NOT_MAC"


def test_the_user_check_and_installed_hold_whatever_the_state(monkeypatch):
    """The settings panel offers REMOVE on the user check and on `installed`
    (lib/deviceruns.ts), with sharing on or off, so neither may depend on the
    state; `installed` holds for a partial setup too (a Set up cut short)."""
    for inst, facts in [({"share_device": False}, FACTS), ({}, FACTS), ({}, {**FACTS, "xcode": None})]:
        for setup, set_up in [(SET_UP, True), ({**SET_UP, "user": False}, False), ({**SET_UP, "claude": False}, False)]:
            s = _state(monkeypatch, inst, facts=facts, setup=setup)
            assert [c["ok"] for c in s["checks"] if c["key"] == "user"] == [set_up], (inst, facts, setup)
        for setup, installed in [(NOTHING, False), ({**NOTHING, "user": True}, True), ({**NOTHING, "helper": True}, True)]:
            assert _state(monkeypatch, inst, facts=facts, setup=setup)["installed"] is installed, (inst, setup)


def test_no_xcode_or_no_ios_runtime_is_xcode_missing_before_the_setup_is_asked_for(monkeypatch):
    for gone, label in [({"xcode": None}, "XCODE"), ({"iosRuntimes": []}, "IOS SIMULATOR")]:
        s = _state(monkeypatch, facts={**FACTS, **gone})
        assert s["state"] == "XCODE_MISSING"
        assert [c["label"] for c in s["checks"] if not c["ok"]] == [label], "a missing version drops out of its label"
    assert _state(monkeypatch, facts={**FACTS, "xcode": None}, setup=NOTHING)["state"] == "XCODE_MISSING"


def test_any_missing_part_of_the_setup_needs_setup(monkeypatch):
    for part, check in [("user", "user"), ("helper", "user"), ("claude", "user"), ("wall", "wall")]:
        s = _state(monkeypatch, setup={**SET_UP, part: False})
        assert s["state"] == "NEEDS_SETUP", part
        assert [c["key"] for c in s["checks"] if not c["ok"]] == [check], "a changed port is a ✗ WALL of its own"


def test_node_and_cocoapods_are_shown_but_do_not_hold_a_device_back(monkeypatch):
    s = _state(monkeypatch, facts={**FACTS, "node": None, "pods": None})
    assert s["state"] == "READY"
    assert [(c["label"], c["ok"]) for c in s["checks"] if not c["ok"]] == [("NODE", False), ("COCOAPODS", False)]
    s = _state(monkeypatch, facts={**FACTS, "iosRuntimes": ["27.0", "26.4", "9.3"]})
    assert s["checks"][2]["label"] == "IOS 27.0 SIMULATOR", "the ios check names the newest runtime"


# --- handshake_headers ------------------------------------------------------------

def _decode(raw):
    """What Node's Buffer.from(raw, 'base64url') reads: the URL-safe alphabet, padding optional."""
    assert "=" not in raw and "+" not in raw and "/" not in raw
    return json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))


def test_a_ready_device_sends_its_facts_in_the_handshake_as_url_safe_base64(monkeypatch):
    _device(monkeypatch)
    feature, device = ds.handshake_headers({})
    assert feature == "X-Mystical-Features: device-runs"
    name, _, raw = device.partition(": ")
    assert name == "X-Mystical-Device" and raw.isascii()
    assert _decode(raw) == FACTS
    facts = {**FACTS, "name": "~~~???>>>"}          # standard base64 of this name has a + and a /
    std = base64.b64encode(json.dumps(facts, separators=(",", ":")).encode()).decode()
    assert "+" in std and "/" in std, "the sample must need the URL-safe alphabet"
    _device(monkeypatch, facts)
    raw = ds.handshake_headers({})[1].partition(": ")[2]
    assert _decode(raw) == facts


def test_outdated_helper_stays_ready_and_offers_setup(monkeypatch):
    """A helper from before the live view still takes runs, so the device stays
    shared; `outdated` only has the panel offer SET UP. It is no part of
    setup_state: any False there would take the device off Rivendell's list."""
    _device(monkeypatch, helper=HELPER_OLD)
    s = ds.share_state({})
    assert s["state"] == "READY" and s["outdated"] is True
    feature, device = ds.handshake_headers({})
    assert feature == "X-Mystical-Features: device-runs"
    assert _decode(device.partition(": ")[2]) == FACTS


def test_a_device_that_is_not_ready_says_nothing(monkeypatch):
    for why, inst, facts, setup in [
            ("not a mac", {}, None, SET_UP),
            ("switched off", {"share_device": False}, FACTS, SET_UP),
            ("no xcode", {}, {**FACTS, "xcode": None}, SET_UP),
            ("needs setup", {}, FACTS, {**SET_UP, "helper": False}),
            ("its wall isn't the bridge's ports", {}, FACTS, {**SET_UP, "wall": False})]:
        _device(monkeypatch, facts, setup)
        assert ds.handshake_headers(inst) == [], why


# --- the whole way: what the binaries print, to the header ---------------------------

def test_from_the_binaries_to_the_handshake(monkeypatch, tmp_path):
    helper = tmp_path / "mystical-run-helper"
    helper.write_text("")
    monkeypatch.setattr(ds, "HELPER", str(helper))
    _config(monkeypatch, tmp_path, INSTALLED)
    run = fake_run()
    headers = ds.handshake_headers({}, run=run)
    assert headers[0] == "X-Mystical-Features: device-runs"
    assert _decode(headers[1].partition(": ")[2]) == FACTS
    assert {"ioreg", "dscl"} <= {c[0] for c, _ in run.calls}, "facts and setup are probed through the one seam"
    ds.refresh()
    assert ds.handshake_headers({}, run=fake_run({"ioreg": (1, "")})) == [], "ioreg failed: no id, so no device"
    # an owner who opted out is not even probed
    run = fake_run()
    assert ds.handshake_headers({"share_device": False}, run=run) == []
    assert run.calls == []


# --- the last run this device ran (Settings' STATE row) -------------------------------------

def test_the_last_run_is_noted_beside_the_db_for_the_owner_only(monkeypatch, tmp_path):
    monkeypatch.setattr(ds.config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    assert ds.last_run() is None, "nothing ran here yet"
    ds.record_last_run("Mahdi", "RIV-42")
    ds.record_last_run("Sara", None)
    note = tmp_path / "device_last_run.json"
    assert (note.stat().st_mode & 0o777) == 0o600
    last = ds.last_run()
    assert (last["by"], last["task"]) == ("Sara", None) and isinstance(last["at"], float)
    # a note that cannot be written never fails the run
    monkeypatch.setattr(ds.config, "BRIDGE_DB", str(tmp_path / "gone" / "bridge.db"))
    ds.record_last_run("Mahdi", "RIV-42")
    assert ds.last_run() is None


def test_the_notes_temp_file_is_never_written_through_a_link_nor_passes_its_mode_on(monkeypatch, tmp_path):
    monkeypatch.setattr(ds.config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    target = tmp_path / "elsewhere"
    target.write_text("keep")
    (tmp_path / "device_last_run.json.tmp").symlink_to(target)
    ds.record_last_run("Mahdi", "RIV-42")
    assert target.read_text() == "keep"
    os.unlink(tmp_path / "device_last_run.json.tmp")
    leftover = tmp_path / "device_last_run.json.tmp"
    leftover.write_text("half a note")
    leftover.chmod(0o644)
    ds.record_last_run("Sara", "RIV-43")
    assert ((tmp_path / "device_last_run.json").stat().st_mode & 0o777) == 0o600
    assert ds.last_run()["by"] == "Sara"
