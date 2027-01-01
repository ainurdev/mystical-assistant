"""Each paired device's own network and access: the move from the machine-wide
answer and back, invitations that grant exactly what they say, editing one device
without touching another, and a real node port with one listener per route.
Run: python -m pytest tests/test_node_access.py -q"""

import copy
import json
import os
import socket
import subprocess
import sys
import textwrap
import threading
import time
import uuid

import pytest

from bridge import config, node_api, node_client, node_cloudflare, node_discovery, node_setup, node_trust, store

_ADDRESS_TOWARD = node_trust._address_toward    # the real one: hub stubs it
store.init()
CHAT = config.DASH_CHAT_ID
# A bridge exports its .env into the shells it hosts: this machine's own tunnel stays out.
_NO_TUNNEL = dict.fromkeys(
    ("TUNNEL_ID", "TUNNEL_NAME", "TUNNEL_CREDENTIALS_FILE", "TUNNEL_CONFIG_FILE", "PREVIEW_HOSTNAME"), "")
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_trust, "_pending", {})
    monkeypatch.setattr(node_trust, "_seen_nonces", {})
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(node_client, "_refused", {})
    monkeypatch.setattr(node_trust, "_address_toward", lambda target: None)
    return d


def _pair(device_id, network="lan", route=None, **grant):
    got = node_trust.open_pairing(network, **grant)
    return _finish(got["code"], device_id, route or node_trust.NETWORKS[network][0])


def _finish(code, device_id, route, n=None):
    fp = node_trust.own_fingerprint()
    n = n or uuid.uuid4().hex
    hi = node_trust.pair_hello(n, route)
    proof = node_trust.proof(code, "device", fp, n, hi["nonce"])
    return node_trust.pair_finish(n, proof, {"id": device_id, "name": device_id}, route)


def _post(via=None, **body):
    return node_api.post(body, CHAT, via=via)


def _nets():
    return {p["id"]: p["network"] for p in node_trust.peers()}


# ── from the machine-wide answer, and back ───────────────────────────────────

OLD = {
    "id": "a" * 32,
    "name": "gondor",
    "access": {"reach": "lan", "who": "invited", "level": "work", "managed": True,
               "telegram": False, "port": 9123},
    "peers": [
        {"id": "arda", "name": "arda", "level": "admin", "kind": "mine",
         "secret": "s1", "paired": 1.0, "seen": 2.0, "colour": "teal"},
        {"id": "friend", "name": "phone", "level": "run", "kind": "guest",
         "secret": "s2", "paired": 3.0, "seen": 4.0},
    ],
    "remotes": [{"id": "lab", "name": "lab", "host": "100.64.0.9", "port": 8792, "level": "work",
                 "transport": "tailscale", "fingerprint": "f" * 64, "secret": "s3"}],
    "prefs": {"/p": {"node": "lab", "project": "/p"}},
    "later": {"kept": True},
}


def _write(hub, data):
    (hub / "nodes.json").write_text(json.dumps(data))


def _file(hub):
    return json.loads((hub / "nodes.json").read_text())


@pytest.mark.parametrize("reach", ["off", "lan", "tailscale", "both"])
def test_paired_devices_inherit_the_saved_network_once_and_keep_everything_else(hub, reach):
    old = copy.deepcopy(OLD)
    old["access"]["reach"] = reach
    _write(hub, old)
    got = node_trust.read()
    assert [p.pop("network") for p in got["peers"]] == [reach, reach]
    for k in ("id", "name", "peers", "remotes", "prefs", "later"):
        assert got[k] == old[k], k
    assert node_trust.access() == {"who": "invited", "telegram": False, "port": 9123}
    assert node_trust.port_open() is (reach != "off")
    first = (hub / "nodes.json").read_bytes()
    node_trust.read()
    node_trust.touch_peer("nobody")
    assert (hub / "nodes.json").read_bytes() == first, "moved once"
    # What an older Mystical would read: the same network, and nobody made admin for being first.
    assert _file(hub)["access"]["reach"] == reach and _file(hub)["access"]["managed"] is False


def test_a_file_in_an_odd_state_lets_nobody_new_in(hub):
    # No answer saved: nobody comes in.
    _write(hub, {"id": "x1", "peers": [{"id": "d", "level": "admin", "secret": "s"}, "junk"]})
    assert _nets() == {"d": "off"}
    # Values a newer version wrote are kept, and grant nothing.
    new = copy.deepcopy(OLD)
    new["policy"] = {"v": 7, "reach": "off", "more": 1}
    new["access"].update(reach="off", future=1)
    new["peers"][0].update(network="satellite", level="chats")
    new["peers"][1].update(network=["lan"], level=None)
    _write(hub, new)
    node_trust.set_name("renamed")
    kept = _file(hub)
    assert kept["peers"][0] == new["peers"][0] and kept["access"]["future"] == 1
    assert kept["policy"] == {"v": 7, "reach": "off", "more": 1}
    assert (kept["peers"][1]["network"], kept["peers"][1]["level"]) == ("off", "none")
    assert not node_trust.port_open()
    assert not node_trust.level_allows("chats", "run")
    from bridge import node_peer
    assert not node_peer.allowed("chats", "POST", "run")
    assert not any(node_trust.continues_own_chats(p) for p in node_trust.peers())
    # A file that can't be read is set aside, not written over.
    (hub / "nodes.json").write_text('{"id": "x1", "peers": [')
    assert node_trust.peers() == []
    assert (hub / "nodes.json.unreadable").read_text() == '{"id": "x1", "peers": ['


def test_an_open_code_and_an_unconfirmed_change_from_before(hub):
    old = copy.deepcopy(OLD)
    until = time.time() + 40
    old["pairing"] = {"code": "A" * 16, "until": until + 500, "fails": 0, "kind": "mine"}
    old["access"]["reach"] = "tailscale"
    old["revert"] = {"previous": {**OLD["access"], "reach": "lan"}, "until": until, "by": "arda"}
    _write(hub, old)
    assert node_trust.pairing_state() is None, "it never said what it grants"
    assert _nets() == {"arda": "tailscale", "friend": "tailscale"}
    assert node_trust.revert_due(now=until + 1)
    assert _nets() == {"arda": "lan", "friend": "lan"} and node_trust.access()["port"] == 9123


def test_going_back_to_an_older_mystical_never_widens_and_its_change_holds_on_return(hub):
    _write(hub, OLD)
    node_trust.set_peer_access("friend", network="tailscale")
    f = _file(hub)
    assert f["access"]["reach"] == "off", "one switch can't say both: the older one lets nobody in"
    assert (f["access"]["level"], f["access"]["managed"]) == ("run", False)
    # Unchanged there: every device has its own network when this version is back.
    f["peers"][0]["seen"] = 99
    _write(hub, f)
    assert _nets() == {"arda": "lan", "friend": "tailscale"}
    # Changed there: that held for every device.
    f["access"]["reach"] = "tailscale"
    # And it paired one, which knows nothing of networks.
    f["peers"].append({"id": "new", "name": "new", "level": "run", "kind": "mine", "secret": "s"})
    _write(hub, f)
    assert _nets() == {"arda": "tailscale", "friend": "tailscale", "new": "tailscale"}
    assert _nets() == {"arda": "tailscale", "friend": "tailscale", "new": "tailscale"}


def test_a_second_start_changes_nothing_and_brings_back_no_ended_code(hub):
    for i, network in enumerate(["lan", "tailscale", "both"]):
        _pair(f"dev{i}", network, level="work" if i else None)
    node_cloudflare.configure(mode="external", hostname="gondor.example.com")
    node_cloudflare.enable()
    _pair("tunnel", "cloudflare")
    _pair("quiet", manage=True)
    node_trust.set_peer_access("quiet", "off")
    want = {"dev0": "lan", "dev1": "tailscale", "dev2": "both", "tunnel": "cloudflare", "quiet": "off"}
    code = node_trust.open_pairing("lan")
    node_trust.close_pairing(code["id"])
    gone = node_trust.open_pairing("lan", now=time.time() - 601)
    before = (hub / "nodes.json").read_bytes()
    # Another process, as a restart is.
    said = subprocess.run([sys.executable, "-c", textwrap.dedent("""
        import json
        from bridge import node_trust as t
        print(json.dumps([{p["id"]: p["network"] for p in t.peers()}, t.pairing_state(), t.pairing_ended(),
                          [t.route_open(r) for r in t.ROUTES], t.peer("quiet")["level"]]))
        """)], env={**os.environ, **_NO_TUNNEL, "BRIDGE_DB": str(hub / "bridge.db"), "PYTHONPATH": REPO},
        capture_output=True, text=True, timeout=60)
    assert said.returncode == 0, said.stderr
    nets, inv, ended, routes, level = json.loads(said.stdout)
    assert nets == want and level == "admin"
    assert inv is None and ended == {"id": gone["id"], "why": "expired"}
    assert dict(zip(node_trust.ROUTES, routes)) == {"lan": True, "tailscale": True, "cloudflare": True}
    assert (hub / "nodes.json").read_bytes() == before


@pytest.mark.parametrize("who", ["mine", "invited"])
def test_the_old_answers_give_a_new_device_nothing(hub, who):
    # Machine-wide "admin, manages, everyone": only what a device was itself given counts.
    old = copy.deepcopy(OLD)
    old["access"].update(reach="both", who=who, level="admin", managed=True)
    old["peers"][0]["level"] = "work"
    old["remotes"] = []
    _write(hub, old)
    levels = lambda: {p["id"]: p["level"] for p in node_trust.peers()}  # noqa: E731
    assert levels() == {"arda": "work", "friend": "run"}
    assert _pair("new")["level"] == "run" and _nets()["new"] == "lan"
    # `who` only says whether a guest's code can be made. Changed, it changes no device.
    before = node_trust.peers()
    for w in ("invited", "mine"):
        assert _post(action="access", access={"who": w})[1] == 200
        assert node_trust.peers() == before
    with pytest.raises(PermissionError):
        node_trust.open_pairing("lan", kind="guest")
    # No device yet: a machine left at "both" opens nothing, and its first is no manager.
    old["peers"] = []
    _write(hub, old)
    assert not node_trust.port_open()
    assert _pair("first")["level"] == "run" and _nets() == {"first": "lan"}


# ── invitations ──────────────────────────────────────────────────────────────


def test_an_invitation_grants_what_it_says_and_managing_is_never_silent():
    # The first device of a machine gets what its invitation says, and no more.
    assert _pair("first")["level"] == "run"
    assert _pair("second", "tailscale", level="work")["network"] == "tailscale"
    assert _pair("third", "both", route="tailscale", manage=True)["level"] == "admin"
    assert _nets() == {"first": "lan", "second": "tailscale", "third": "both"}
    # Paired again, it has the new invitation's grant, not the old one's.
    assert _pair("third")["level"] == "run" and _nets()["third"] == "lan"
    for bad in (
        {"network": "lan", "level": "admin"},
        {"network": "lan", "level": "work", "manage": True},
        {"network": "lan", "level": "root"},
        {"network": "off"},
        {"network": "cloudflare"},
        {"network": None},
    ):
        with pytest.raises(ValueError):
            node_trust.open_pairing(**bad)


def test_an_invitation_answers_on_its_network_once_until_it_ends_or_is_withdrawn():
    a = node_trust.open_pairing("lan")
    for route in ("tailscale", "cloudflare", None):
        with pytest.raises(PermissionError):
            node_trust.pair_hello(uuid.uuid4().hex, route)
    # A hello over the right network doesn't finish over another.
    n = uuid.uuid4().hex
    hi = node_trust.pair_hello(n, "lan")
    proof = node_trust.proof(a["code"], "device", node_trust.own_fingerprint(), n, hi["nonce"])
    with pytest.raises(PermissionError):
        node_trust.pair_finish(n, proof, {"id": "dev"}, "tailscale")
    # Replaced: the old code is over, its hello too, and the old dialog can't withdraw the new one.
    b = node_trust.open_pairing("tailscale")
    with pytest.raises(PermissionError, match="hello"):
        node_trust.pair_finish(n, proof, {"id": "dev"}, "tailscale")
    assert node_trust.read()["pairing"]["fails"] == 0
    assert _post(action="pairing_close", id=a["id"])[0]["self"]["pairing"]["id"] == b["id"]
    # Withdrawn.
    assert _post(action="pairing_close", id=b["id"])[0]["self"]["pairing"] is None
    with pytest.raises(PermissionError):
        node_trust.pair_hello(uuid.uuid4().hex, "tailscale")
    assert not node_trust.port_open() and node_trust.peers() == []
    # Expired: it says so, and the port closes.
    c = node_trust.open_pairing("lan")
    later = c["until"] + 1
    assert node_trust.port_open() and not node_trust.route_open("lan", now=later)
    assert node_trust.pairing_ended() is None
    assert node_trust.pairing_ended(now=later) == {"id": c["id"], "why": "expired"}
    with pytest.raises(PermissionError):
        node_trust.pair_hello(uuid.uuid4().hex, "lan", now=later)
    # Used: once.
    _finish(c["code"], "dev", "lan")
    assert node_trust.peers()[0]["invite"] == c["id"] and node_trust.pairing_ended() is None
    with pytest.raises(PermissionError):
        _finish(c["code"], "dev2", "lan")


def test_only_a_local_network_invitation_is_announced_there():
    ann = node_discovery.Announcer()
    _pair("dev", "lan")
    assert not ann._should(), "paired already"
    for network, said in (("tailscale", False), ("lan", True), ("both", True)):
        node_trust.open_pairing(network)
        assert ann._should() is said, network


# ── one device at a time, through the API ────────────────────────────────────


def test_editing_a_device_changes_that_one_and_an_older_page_resets_none():
    _pair("arda", "lan", manage=True)
    _pair("phone", "both", level="work")
    out, code = _post(action="peer_access", id="phone", network="tailscale")
    assert code == 200 and _nets() == {"arda": "lan", "phone": "tailscale"}
    assert _post(action="peer_access", id="phone", level="run")[1] == 200
    before = node_trust.read()
    # The machine-wide answers of an older page, and a pairing that doesn't say what it grants.
    for access in ({"reach": "both"}, {"reach": "off"}, {"level": "admin"}, {"managed": True},
                   {"telegram": True, "reach": "both"}):
        assert _post(via="arda", action="access", access=access)[1] == 409, access
    assert _post(via="arda", action="pairing_open")[1] == 409
    assert node_trust.read() == before
    # Its other changes still work, and leave the network alone.
    assert _post(via="arda", action="peer_level", id="phone", level="work")[1] == 200
    assert _post(via="arda", action="access", access={"telegram": False})[1] == 200
    assert node_trust.access()["telegram"] is False
    assert node_trust.peer("phone")["level"] == "work" and _nets()["phone"] == "tailscale"
    # Managing is its own yes, and goes with everything.
    assert _post(action="peer_access", id="phone", level="admin")[1] == 400
    assert _post(action="peer_access", id="phone", level="work", manage=True)[1] == 400
    out, _ = _post(action="peer_access", id="phone", manage=True)
    row = out["self"]["peers"][1]
    assert (row["level"], row["manage"], row["owner_chats"]) == ("admin", True, True)
    assert _post(action="peer_access", id="phone", manage=False)[1] == 200
    assert node_trust.peer("phone")["level"] == "run"
    for bad in ("cloudflare", "satellite", ["lan"], 1):
        assert _post(action="peer_access", id="phone", network=bad)[1] == 400, bad
    assert _nets() == {"arda": "lan", "phone": "tailscale"}
    # Off keeps the pairing; every device off, and one back.
    assert _post(action="peers_off")[1] == 200
    assert _nets() == {"arda": "off", "phone": "off"} and not node_trust.port_open()
    assert _post(action="peer_access", id="arda", network="lan")[1] == 200
    assert _nets() == {"arda": "lan", "phone": "off"}


def test_a_device_moving_itself_is_undone_alone_and_a_choice_made_here_stays():
    _pair("arda", "lan", manage=True)
    _pair("phone", "both", level="work")
    late = time.time() + 61

    def moves():
        assert _post(via="arda", action="peer_access", id="arda", network="tailscale")[1] == 200
        assert node_trust.pending_revert()["peers"] == {"arda": "lan"}

    # In arda's minute, the person at the machine edits the phone and arda's level, and pairs one.
    moves()
    assert _post(action="peer_access", id="phone", network="tailscale", level="run")[1] == 200
    assert _post(action="peer_access", id="arda", level="work")[1] == 200
    _pair("new", "both", route="lan")
    assert node_trust.revert_due(now=late)
    assert _nets() == {"arda": "lan", "phone": "tailscale", "new": "both"}
    assert [node_trust.peer(d)["level"] for d in ("arda", "phone")] == ["work", "run"]
    # A network picked here for arda stays, the one it had just moved to included.
    for picked in ("both", "tailscale"):
        node_trust.set_peer_access("arda", "lan", "admin")
        moves()
        assert _post(action="peer_access", id="arda", network=picked)[1] == 200
        assert node_trust.revert_due(now=late) is None and _nets()["arda"] == picked
    # An admin device editing another one is no way to lose itself: nothing to undo.
    assert _post(via="arda", action="peer_access", id="phone", network="lan")[1] == 200
    assert node_trust.pending_revert() is None and _nets()["phone"] == "lan"
    # "Doesn't manage" said of one that didn't leaves its level.
    node_trust.set_peer_access("phone", level="work")
    assert _post(action="peer_access", id="phone", manage=False)[1] == 200
    assert node_trust.peer("phone")["level"] == "work"


def test_two_processes_editing_two_devices_lose_neither(hub):
    _pair("arda", "lan")
    _pair("phone", "both")
    other = subprocess.Popen([sys.executable, "-c", textwrap.dedent("""
        from bridge import node_trust as t
        print("go", flush=True)
        for i in range(120):
            t.set_peer_access("phone", ("lan", "tailscale")[i % 2], ("run", "work")[i % 2])
            assert t.peer("phone")["network"] == ("lan", "tailscale")[i % 2], i
        """)], env={**os.environ, **_NO_TUNNEL, "BRIDGE_DB": str(hub / "bridge.db"), "PYTHONPATH": REPO},
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert other.stdout.readline() == "go\n"
        for i in range(120):
            node_trust.set_peer_access("arda", ("both", "off")[i % 2])
            assert _nets()["arda"] == ("both", "off")[i % 2], i
        _, err = other.communicate(timeout=60)
    finally:
        other.kill()
    assert other.returncode == 0, err
    assert _nets() == {"arda": "off", "phone": "tailscale"}
    assert node_trust.peer("phone")["level"] == "work"


# ── where it can be reached, and where a request seems to come from ──────────


def test_its_own_addresses_come_from_the_routing_table(monkeypatch):
    monkeypatch.setattr(node_trust, "_address_toward", _ADDRESS_TOWARD)
    asked = []

    class Udp:
        def __init__(self, family, kind):
            assert kind == socket.SOCK_DGRAM

        def connect(self, at):
            asked.append(at)
            if at[0] not in table:
                raise OSError("unreachable")
            self.at = at

        def getsockname(self):
            return (table[self.at[0]], 5)

        def close(self):
            pass

    monkeypatch.setattr(node_trust, "socket", type("S", (), {
        "socket": Udp, "AF_INET": socket.AF_INET, "SOCK_DGRAM": socket.SOCK_DGRAM}))
    for table, want in (
        ({"192.0.2.1": "192.168.1.9", "100.100.100.100": "100.64.0.7"}, {"lan": "192.168.1.9", "tailscale": "100.64.0.7"}),
        # Tailscale off: both go out by the default route, one address, once.
        ({"192.0.2.1": "192.168.1.9", "100.100.100.100": "192.168.1.9"}, {"lan": "192.168.1.9"}),
        ({"192.0.2.1": "8.8.8.8"}, {}),
        ({}, {}),
    ):
        assert node_trust.own_addresses() == want
    assert set(asked) == {("192.0.2.1", 9), ("100.100.100.100", 9)}


def test_a_source_address_says_the_network_not_the_path():
    allowed = lambda net, addr: node_trust.network_allows(net, node_trust.classify(addr))  # noqa: E731
    # Through a subnet router that puts its own address on it, a tailnet device looks local...
    router = "192.168.1.2"
    assert allowed("lan", router) and not allowed("tailscale", router)
    # ...and one that keeps the device's address leaves it Tailscale's.
    assert allowed("tailscale", "100.64.0.7") and not allowed("lan", "100.64.0.7")


# ── the terminal commands ────────────────────────────────────────────────────


def test_a_script_says_what_a_code_grants_and_edits_one_device(monkeypatch, capsys):
    monkeypatch.setattr(node_setup, "_live_settings", lambda: None)
    monkeypatch.setattr(sys, "stdin", open(os.devnull))
    run = node_setup.main
    assert run(["pair"]) == 1 and node_trust.pairing_state() is None
    for bad in (["--network", "wifi"], ["--network"], ["--netwrok=lan"], ["--network=cloudflare"],
                ["--network", "lan", "--level", "admin"],
                ["--network", "lan", "--level", "work", "--manage"],
                ["--network", "lan", "--guest"]):
        assert run(["pair", *bad]) == 1, bad
        assert node_trust.pairing_state() is None, bad
    assert run(["pair", "--network", "lan"]) == 0
    inv = node_trust.pairing_state()
    assert (inv["network"], inv["level"]) == ("lan", "run")
    assert run(["pair", "--network=tailscale", "--manage"]) == 0
    assert node_trust.pairing_state()["level"] == "admin"
    _pair("arda1234", "lan", manage=True)
    _pair("phone", "lan")
    capsys.readouterr()
    assert run(["access", "set", "phone", "--network", "tailscale", "--level", "work"]) == 0
    assert run(["access", "set", "arda12", "--network", "both"]) == 0
    assert run(["access", "set", "nobody", "--network", "both"]) == 1
    assert run(["access", "set", "phone"]) == 1
    assert _nets() == {"arda1234": "both", "phone": "tailscale"}
    assert node_trust.peer("arda1234")["level"] == "admin"
    assert run(["access"]) == 0
    said = capsys.readouterr().out
    assert "phone (phone, mine): Tailscale; Run chats, and use" in said
    assert run(["access", "off"]) == 0 and set(_nets().values()) == {"off"}
    assert run(["access", "everything"]) == 2
    assert run(["access", "reset"]) == 0 and _nets() == {}


# ── a real node port, one listener per route, in another process ─────────────

_NODE = textwrap.dedent("""
    import json, os, sys, threading
    answers, sys.stdout = sys.stdout, sys.stderr   # the bridge logs from its threads: never into an answer's line
    from tests import held_dash; held_dash.take()
    from bridge import node_api, node_peer, node_trust, store, terminals
    store.init()
    terminals.session_env = lambda: {}
    node_trust._address_toward = lambda target: None
    held_dash.start()
    node_trust.set_name("gondor")
    def listen(route):
        # The test is all on loopback, so each listener is told which network it is.
        srv = node_peer._Server(("::", 0), node_trust.server_context())
        srv.route_of = lambda source: route
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv.server_address[1]
    ports = {r: listen(r) for r in ("lan", "tailscale")}
    print(json.dumps({"ports": ports, "id": node_trust.node_id()}), file=answers, flush=True)
    for line in sys.stdin:
        try:
            r = eval(line)
        except Exception as e:
            r = repr(e)
        print(json.dumps(r, default=str), file=answers, flush=True)
""")


class Node:
    def __init__(self, tmp):
        home = tmp / "node"
        os.makedirs(home)
        env = {**os.environ, **_NO_TUNNEL, "BRIDGE_DB": str(home / "bridge.db"),
               "DASH_TOKEN": "t", "PYTHONPATH": REPO, "HOME": str(home), "SHELL": "/bin/sh"}
        self.err = open(home / "err", "w+")
        self.p = subprocess.Popen([sys.executable, "-c", _NODE], env=env, text=True, cwd=REPO,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err)
        got = self._read()
        self.ports, self.id = got["ports"], got["id"]

    def _read(self):
        if line := self.p.stdout.readline():
            return json.loads(line)
        self.err.seek(0)
        pytest.fail("the node stopped: " + self.err.read()[-2000:])

    def do(self, code):
        self.p.stdin.write(code + "\n")
        self.p.stdin.flush()
        return self._read()

    def close(self):
        self.p.kill()
        self.p.wait(5)
        for f in (self.p.stdin, self.p.stdout, self.err):
            f.close()


@pytest.fixture
def gondor(tmp_path):
    n = Node(tmp_path)
    yield n
    n.close()


@pytest.fixture
def dead():
    """Two ports where nothing answers. Held, never listening: a connection is refused, and no parallel test can
    be given one. Once closed, another test's node could take it and answer with its own certificate."""
    with socket.socket() as a, socket.socket() as b:
        for s in (a, b):
            s.bind(("127.0.0.1", 0))
        yield a.getsockname()[1], b.getsockname()[1]


def _join(gondor, route, network=None, **grant):
    """Pair this machine with the node over `route`."""
    inv = gondor.do(f"node_trust.open_pairing({network or route!r}, **{grant!r})")
    return node_client.pair("127.0.0.1", gondor.ports[route], inv["code"], route)


def test_a_device_gets_in_over_its_own_network_only_and_hears_why(gondor):
    # Nobody paired, nobody invited: no route gets even a TLS handshake.
    for port in gondor.ports.values():
        with pytest.raises(node_client.NodeError):
            node_client.hello("127.0.0.1", port)
    _join(gondor, "lan", manage=True)
    arda, info = node_trust.node_id(), ("GET", "/node/info")
    gondor.do("(lambda d: (d['peers'].append({'id': 'phone', 'network': 'both', 'secret': 's', 'level': 'run'}), "
              "node_trust._save(d)))(node_trust._load()) and None")
    # The port is open there for the phone. That widens nothing for arda.
    at = {"host": "127.0.0.1", "port": gondor.ports["tailscale"], "transport": "tailscale"}
    status, body, _ = node_client.call(gondor.id, *info, at=at)
    assert status == 401 and json.loads(body)["network"] == "lan"
    assert node_client.call_json(gondor.id, *info)["network"] == "lan"
    assert gondor.do(f"node_trust.peer({arda!r})['route']") == "lan"
    # Turned off there, this machine says why, not that it isn't answering.
    gondor.do(f"node_trust.set_peer_access({arda!r}, 'off')")
    node_client.forget(gondor.id)
    row = node_api.overview(None)["remotes"][0]
    assert row["online"] is False and row["refused_why"] == "network"


def test_an_open_terminal_closes_when_its_device_loses_it(gondor):
    _join(gondor, "lan", "both", level="work")
    me = node_trust.node_id()
    tid = gondor.do(f"terminals.create('/', owner='node:{me}')")["id"]

    def stream():
        s = node_client.open_stream(gondor.id, f"/node/term/{tid}")
        s.settimeout(10)
        deadline = time.time() + 5
        while not gondor.do("len(node_peer._streams)") and time.time() < deadline:
            time.sleep(0.02)
        return s

    def ended(s):
        try:
            while s.recv(4096):
                pass
        except TimeoutError:
            return False
        except OSError:
            pass
        s.close()
        return True

    # A change that leaves it what it uses leaves it open.
    s = stream()
    gondor.do(f"node_trust.set_peer_access({me!r}, 'lan')")
    assert gondor.do("node_peer.recheck()") == 0
    # Its network, its level, the pairing itself. Only the stream goes: the shell runs on.
    body = {"action": "peer_access", "id": me, "network": "tailscale"}
    assert gondor.do(f"node_api.post({body!r}, 555, None)[1]") == 200
    assert ended(s)
    for undo, lose in (
        (f"node_trust.set_peer_access({me!r}, 'lan')", f"node_trust.set_peer_access({me!r}, level='run')"),
        (f"node_trust.set_peer_access({me!r}, level='work')", f"node_trust.remove_peer({me!r})"),
    ):
        gondor.do(undo)
        s = stream()
        gondor.do(lose)     # as `mystical access` does, in another process
        assert gondor.do("node_peer.recheck()") == 1, lose
        assert ended(s)
    assert gondor.do("len(terminals.info())") == 1, "its shell is still there for this machine"
    with pytest.raises(node_client.NodeError):
        node_client.open_stream(gondor.id, f"/node/term/{tid}")


def test_moving_to_another_network_and_back_keeps_the_pairing(gondor, dead):
    lan, ts = gondor.ports["lan"], gondor.ports["tailscale"]
    _join(gondor, "lan", level="work")
    me = node_trust.node_id()
    was = node_trust.remote(gondor.id)

    def move(transport, port):
        return node_api.connect_over(gondor.id, transport, "127.0.0.1", port)

    # Not this machine's to change there: nothing moves, and it says what to do.
    with pytest.raises(ValueError, match="Allow Tailscale for it there first"):
        move("tailscale", ts)
    assert node_trust.remote(gondor.id)["port"] == lan
    # Allowed there by its owner: the new address is tried, and kept.
    gondor.do(f"node_trust.set_peer_access({me!r}, 'tailscale')")
    assert "Connected" in move("tailscale", ts)
    now = node_trust.remote(gondor.id)
    assert (now["port"], now["transport"], now["network"]) == (ts, "tailscale", "tailscale")
    assert (now["secret"], now["fingerprint"]) == (was["secret"], was["fingerprint"])
    # As a device that manages it, both ends change from here, back to the local network.
    gondor.do(f"node_trust.set_peer_access({me!r}, level='admin')")
    assert "only that way" in move("lan", lan)
    assert gondor.do(f"node_trust.peer({me!r})['network']") == "lan"
    assert gondor.do("node_trust.pending_revert()") is None, "confirmed over the new one"
    assert node_client.call_json(gondor.id, "GET", "/node/info")["network"] == "lan"
    # An address where nothing answers: the old one is put back, and the node undoes its side.
    with pytest.raises(ValueError, match="old address is back"):
        move("tailscale", dead[0])
    assert node_trust.remote(gondor.id)["port"] == lan
    assert gondor.do("bool(node_trust.revert_due(__import__('time').time() + 61))") is True
    assert gondor.do(f"node_trust.peer({me!r})['network']") == "lan"
    assert "before" not in node_trust.remote(gondor.id)


def test_an_address_that_doesnt_answer_never_replaces_one_that_does(gondor, dead, monkeypatch):
    lan, nid = gondor.ports["lan"], gondor.id
    _join(gondor, "lan", level="work")
    was = node_trust.remote(nid)
    monkeypatch.setattr(node_api, "_transport", lambda host, said=None: "lan")  # loopback stands in for it

    def end(r):
        return {k: r.get(k) for k in node_trust.ENDPOINT}

    def act(**body):
        out, status = node_api.post({"id": nid, **body}, 555, None)
        return out.get("note") or out.get("error"), status

    def move(port, action="remote_connection"):
        return act(action=action, host="127.0.0.1", port=port, transport="lan")

    # A typo, from this page and an older one: refused, and what works is as it was.
    for action in ("remote_connection", "remote_update"):
        said, status = move(dead[0], action)
        assert status == 400 and "Nothing was changed" in said
        assert end(node_trust.remote(nid)) == end(was)
        assert "before" not in node_trust.remote(nid)
    # Another machine answers: refused by its certificate, awake or asleep.
    real = node_client._connect
    monkeypatch.setattr(node_client, "_connect", lambda host, port, *a: (real(host, lan, *a)[0], "0" * 64))
    for action in ("remote_connection", "remote_update"):
        assert "certificate" in move(dead[0], action)[0]
        assert end(node_trust.remote(nid)) == end(was)

    # Asleep: the address can be set for later, says it isn't connected, and keeps the last good one.
    def asleep(host, port, *a):
        raise node_client.NodeError("unreachable")

    monkeypatch.setattr(node_client, "_connect", asleep)
    for port in dead:  # a second try keeps the one that worked, not the first try
        said, status = move(port)
        assert status == 200 and "not connected" in said
        now = node_trust.remote(nid)
        assert now["port"] == port and now["before"] == end(was)
        assert (now["secret"], now["fingerprint"]) == (was["secret"], was["fingerprint"])
    monkeypatch.setattr(node_client, "_connect", real)
    assert node_client.online(nid, max_age=0) is False, "nothing falls back by itself"
    assert node_trust.remote(nid)["port"] == dead[1]
    assert act(action="remote_connection", back=True) == ("gondor has its earlier address again.", 200)
    assert end(node_trust.remote(nid)) == end(was) and node_client.online(nid, max_age=0)
    assert act(action="remote_connection", back=True)[1] == 400
    # Once the machine answers at the new address there is nothing to go back to.
    node_trust.update_remote(nid, before={**end(was), "port": dead[0], "cf_route": "x" * 43})
    assert "x" * 43 not in json.dumps(node_trust.remotes()), "a Cloudflare address stays private there too"
    assert node_client.online(nid, max_age=0) and "before" not in node_trust.remote(nid)


def test_an_address_has_to_be_on_the_network_picked_for_it():
    for host, said, ok in [
        ("192.168.1.9", "lan", True), ("192.168.1.9", None, True), ("100.64.0.7", "tailscale", True),
        ("100.64.0.7", "lan", False), ("192.168.1.9", "tailscale", False), ("8.8.8.8", None, False),
        ("gondor.example.com", None, False), ("gondor.example.com", "cloudflare", False), ("", "lan", False),
    ]:
        if ok:
            assert node_api._transport(host, said) == node_trust.classify(host)
        else:
            with pytest.raises(ValueError):
                node_api._transport(host, said)


# ── a slow line: an ssh tunnel over a relay takes the connection at once and answers late ────


class _Line:
    """A local port in front of the node's: takes a connection at once, and brings each part
    of the node's answer `late` seconds after it came. `late` None: brings nothing at all."""

    def __init__(self, to: int):
        self.to, self.late = to, 0.0
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.port = self.sock.getsockname()[1]
        self.sock.settimeout(0.05)      # so close() ends the wait in accept, and the port with it
        threading.Thread(target=self._take, daemon=True).start()

    def _take(self):
        while True:
            try:
                near = self.sock.accept()[0]
            except TimeoutError:
                continue
            except OSError:
                return
            far = socket.create_connection(("127.0.0.1", self.to))
            threading.Thread(target=self._carry, args=(near, far, False), daemon=True).start()
            threading.Thread(target=self._carry, args=(far, near, True), daemon=True).start()

    def _carry(self, a, b, back):
        try:
            while part := a.recv(65536):
                while back and self.late is None:
                    time.sleep(0.05)
                if back:
                    time.sleep(self.late)
                b.sendall(part)
        except OSError:
            pass
        for s in (a, b):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


@pytest.fixture
def line(gondor):
    _join(gondor, "lan", level="work")
    it = _Line(gondor.ports["lan"])
    node_trust.update_remote(gondor.id, host="127.0.0.1", port=it.port)
    node_client.forget(gondor.id)
    yield it
    it.late = 0.0
    it.sock.close()


def test_a_node_on_a_slow_line_is_online(gondor, line):
    line.late = 2.5     # measured through a relay: 1 to 7 s for the handshake alone
    assert node_client.online(gondor.id)


def test_one_answer_that_comes_too_late_leaves_a_node_online_until_it_stays_quiet(gondor, line, monkeypatch):
    now = [time.time()]
    monkeypatch.setattr(node_client.time, "time", lambda: now[0])
    monkeypatch.setattr(node_client, "ANSWER_S", 0.3, raising=False)
    assert node_client.online(gondor.id)
    line.late = None
    # Another call's handshake runs out, and then the look itself.
    with pytest.raises(node_client.NodeError):
        node_client.call(gondor.id, "GET", "/node/info", timeout=0.3)
    assert node_client.online(gondor.id)
    now[0] += 25
    assert node_client.online(gondor.id)
    # Asked whether it answers right now, it says no, and nobody else is told it's offline.
    assert node_client.online(gondor.id, max_age=0) is False
    assert node_client.online(gondor.id)
    # The nodes list looks once, not on every poll.
    now[0] += 25
    looks = []
    real = node_client.call_json
    monkeypatch.setattr(node_client, "call_json", lambda *a, **k: looks.append(1) or real(*a, **k))
    assert [node_api.overview(None)["remotes"][0]["online"] for _ in range(3)] == [True] * 3 and len(looks) == 1
    line.late = 0.0
    assert node_client.online(gondor.id, max_age=0)
    line.late = None
    now[0] += node_client.QUIET_S + 1
    assert node_client.online(gondor.id) is False, "quiet this long is offline"


def test_a_late_answer_keeps_the_nodes_projects_in_the_sidebar(gondor, line):
    line.late = None
    threading.Timer(6.3, setattr, (line, "late", 0.0)).start()      # 7.4 s measured
    assert node_api.projects()["nodes"][gondor.id]["online"]


def test_a_node_that_cant_be_reached_is_offline_at_once(gondor, line):
    assert node_client.online(gondor.id)
    line.sock.close()
    time.sleep(0.1)
    with pytest.raises(node_client.NodeError):
        node_client.call(gondor.id, "GET", "/node/info")
    assert node_client.online(gondor.id) is False


def _settled(busy):
    end = time.time() + 60
    while busy and time.time() < end:
        time.sleep(0.02)
    assert not busy


def test_the_sidebars_tree_never_waits_on_a_silent_node(gondor, line, monkeypatch):
    from bridge import agent_tree

    nid, asked = gondor.id, []
    looking = node_client._asking  # noqa: SLF001
    monkeypatch.setattr(node_client, "ANSWER_S", 60)    # a look at a silent node outlasts the test
    monkeypatch.setattr(node_client, "api", lambda *a, **k: asked.append(1) or {"trees": {}})

    def read():
        """How often the tree asked the node."""
        asked.clear()
        agent_tree._node_trees(nid, [("here", "there")])  # noqa: SLF001
        return len(asked)

    # Not asked yet: this read goes without it, and the next one has it.
    line.late = None
    assert read() == 0 and nid in looking, "back while the look still waits"
    line.late = 0.0
    _settled(looking)
    assert read() == 1
    # Its last answer was late, or good but long ago: not asked while someone waits.
    node_client._mark(nid, False, slow=True)  # noqa: SLF001
    assert node_client.online(nid) and read() == 0
    line.late = None
    long_ago = time.time() - 3600
    monkeypatch.setitem(node_client._online, nid, (long_ago, True, long_ago))  # noqa: SLF001
    assert read() == 0 and nid in looking
    line.late = 0.0
    _settled(looking)


def test_opening_a_nodes_chat_waits_for_a_slow_node_and_not_for_a_silent_one(gondor, line, monkeypatch):
    from unittest.mock import MagicMock

    from bridge import node_mirror
    from bridge.dashboard import server

    s = store.create_session(CHAT, "@gondor/x", origin=f"mirror:{gondor.id}")
    synced, looks = [], []
    busy, real = node_mirror._catching, node_client.online  # noqa: SLF001
    monkeypatch.setattr(node_client, "ANSWER_S", 60)    # a look at a silent node outlasts the test
    monkeypatch.setattr(node_client, "online", lambda n: looks.append(1) or real(n))
    monkeypatch.setattr(node_mirror, "sync", lambda s: synced.append(1))
    monkeypatch.setattr(server, "_via", lambda h: None)

    line.late = 0.5
    node_mirror.catch_up(s, wait=60)
    assert synced == [1], "what the node added is on the page"
    line.late = None
    node_client.forget(gondor.id)
    for _ in range(2):      # the second page finds the first one's look, and starts none
        server.Handler._get_api(MagicMock(), f"/local/sessions/{s['id']}", {})  # noqa: SLF001
        assert s["id"] in busy, "back while the look still waits"
    assert len(looks) == 2 and synced == [1]
    line.late = 0.0
    _settled(busy)
    assert synced == [1, 1], "and it still came in, for the next read"
