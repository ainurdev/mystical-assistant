"""`mystical setup`, `mystical pair` and `mystical access …`: making this
machine a node from its own terminal, for a machine with no screen.

Setup asks what holds for the whole machine (its name, whether guests may be
invited, Telegram). How a device connects and what it may do is asked per
invitation and stays with that device (bridge/node_trust.py), each question with
its safest answer as the default (Enter takes it). Nothing is opened until an
invitation is, and a running bridge picks every change up within two seconds
(node_peer.Supervisor reads nodes.json), so this works whether it is running or
not.

  mystical setup            the questions, then optionally a first device
  mystical pair [--network lan|tailscale|both|cloudflare] [--level run|work]
                [--manage] [--guest]
                            a pairing code (10 minutes, one device) that grants
                            exactly that; at a terminal it asks for what's missing,
                            a script has to say --network
  mystical access           the answers, and each paired device's network and access
  mystical access set <device> [--network lan|tailscale|both|cloudflare|off]
                [--level run|work] [--manage]
                            change one device (its name or id), no other. A new
                            --level takes managing away. --network cloudflare
                            prints the device's address, a new one each time
  mystical access off       turn every device's network off; the pairings stay
  mystical access reset     closed to everyone, Cloudflare too, every pairing forgotten (a
                            running bridge stops those devices' turns): the
                            way back in when a change from another device cut
                            you off
  mystical cloudflare       whether devices can come in through Cloudflare Tunnel
  mystical cloudflare on --quick
  mystical cloudflare on --hostname <name> --tunnel <id> --credentials <file>
  mystical cloudflare on --hostname <name> --shared | --external
                            turn it on (bridge/node_cloudflare.py has the four
                            kinds); with nothing after `on`, as it was set last.
                            It lets nobody in by itself
  mystical cloudflare off   close it, and cut whoever is on it

Reads and writes only nodes.json, node_cloudflare.json and the certificate, so it never needs the
bridge's secrets; the .env is loaded by bin/mystical only for BRIDGE_DB.
"""

from __future__ import annotations

import sys
import time

from bridge import node_trust

NETWORK_CHOICES = [
    ("lan", "Only this local network (the Wi-Fi or cable it's on now)"),
    ("tailscale", "Only my Tailscale network (from anywhere, encrypted by Tailscale)"),
    ("both", "Both: the local network and Tailscale"),
]
CLOUDFLARE_CHOICE = ("cloudflare", "Only through Cloudflare Tunnel (from anywhere, no app needed on the device's network)")
CF_MODES = {
    "quick": "Quick Tunnel, a new address at every start",
    "dedicated": "a tunnel of its own",
    "shared": "the Mini App's tunnel",
    "external": "a tunnel you run yourself",
}
WHO_CHOICES = [
    ("mine", "Only my own devices"),
    (
        "invited",
        "My devices, and people I give a guest code to (they can only run chats, on this machine's logins)",
    ),
]
LEVEL_CHOICES = [
    ("run", "Run chats only"),
    ("work", "Run chats, and use the projects' files, git, terminals and dev servers"),
]
LEVEL_WORDS = {
    **dict(LEVEL_CHOICES),
    "admin": "Everything: manages this Mystical, its settings and accounts included",
}
USAGE = """usage: mystical setup
       mystical pair [--network lan|tailscale|both|cloudflare] [--level run|work] [--manage] [--guest]
       mystical access [set <device> [--network lan|tailscale|both|cloudflare|off] [--level run|work] [--manage] | off | reset]
       mystical cloudflare [on [--quick | --hostname <name> (--tunnel <id> --credentials <file> | --shared | --external)] | off]"""


def _ask_choice(q: str, choices, default_key: str, inp=input, out=print) -> str:
    out("")
    out(q)
    for i, (key, label) in enumerate(choices, 1):
        mark = "  (default)" if key == default_key else ""
        out(f"  {i}) {label}{mark}")
    while True:
        raw = inp("> ").strip()
        if not raw:
            return default_key
        if raw.isdigit() and 1 <= int(raw) <= len(choices):
            return choices[int(raw) - 1][0]
        for key, _ in choices:
            if raw.lower() == key:
                return key
        out(
            f"  Type a number from 1 to {len(choices)}, or press Enter for the default."
        )


def _ask_yes(q: str, default: bool = False, inp=input, out=print) -> bool:
    hint = "[Y/n]" if default else "[y/N]"
    while True:
        raw = inp(f"{q} {hint} ").strip().lower()
        if not raw:
            return default
        if raw in ("y", "yes"):
            return True
        if raw in ("n", "no"):
            return False
        out("  y or n.")


def questionnaire(inp=input, out=print) -> dict:
    cur = node_trust.read()
    out(
        "Set up this machine as a Mystical node. Enter takes the default, which is always"
    )
    out("the safest answer.")
    name = (
        inp(f"\nWhat should other devices call this machine? [{cur['name']}] ").strip()
        or cur["name"]
    )
    who = _ask_choice("Who can pair with it?", WHO_CHOICES, "mine", inp, out)
    out("")
    telegram = _ask_yes(
        "Run a Telegram bot and Mini App on this machine?\n"
        "  Usually no on a node: the machine you drive it from keeps the chats and pings you,\n"
        "  and the Mini App would open a public tunnel to this one.",
        False,
        inp,
        out,
    )
    return {"name": name, "access": {"who": who, "telegram": telegram}}


def ask_grant(
    network=None, level=None, manage=False, guest=False, inp=input, out=print
) -> dict:
    """What the next device gets: open_pairing's arguments. Asks for what isn't given."""
    out("")
    out(
        "Know this first: a chat runs an agent here, as this machine's user, and whoever"
    )
    out("drives the chat approves its commands. Any paired device, a guest's too, can have")
    out("it run commands on this machine. Its access limits what the device reaches")
    out("directly (files, settings), not what its agent can do.")
    if network is None:
        network = _ask_choice(
            "How will this device connect?",
            NETWORK_CHOICES + ([CLOUDFLARE_CHOICE] if node_trust.cloudflare_ready() else []),
            "lan", inp, out
        )
    if guest:
        return {"network": network, "level": "run", "manage": False, "kind": "guest"}
    if level is None and not manage:
        level = _ask_choice("What can it do?", LEVEL_CHOICES, "run", inp, out)
        out("")
        manage = _ask_yes(
            "Can it manage this Mystical too?\n"
            "  It then does everything here: settings, accounts, other devices' access, and\n"
            "  every chat on this machine. For a machine with no screen.",
            False,
            inp,
            out,
        )
    return {
        "network": network,
        "level": "admin" if manage else level,
        "manage": manage,
        "kind": "mine",
    }


def _machine(name: str, a: dict) -> "list[str]":
    return [
        f"  Name        {name}",
        f"  Who         {dict(WHO_CHOICES)[a['who']]}",
        # None is never asked: an install from before nodes keeps its bot (telegram_off).
        f"  Telegram    {'off on this machine' if a['telegram'] is False else 'on'}",
    ]


def show_code(ask: dict, out=print) -> None:
    got = node_trust.open_pairing(**ask)
    left = int(got["until"] - time.time() + 1) // 60
    out("")
    out(f"  Pairing code:  {got['code']}")
    out(f"  Good for {left} minutes, for one device.")
    out(
        f"  It connects over {node_trust.NETWORK_WORDS[got['network']]}. "
        f"{LEVEL_WORDS[got['level']]}." + (" A guest." if got["kind"] == "guest" else "")
    )
    out("")
    if got.get("address"):
        out("  Its address, shown this once (give it and the code to that device only):")
        out(f"  {got['address']}")
        out("")
        out("  On the device you want to pair: Settings ▸ Nodes ▸ FIND NODES ▸ BY ADDRESS,")
        out("  paste the address and type the code. It checks this certificate:")
        out(f"  {node_trust.own_fingerprint()[:32]}")
        _quick_note(out)
        return
    out(
        "  On the device you want to pair: Settings ▸ Nodes ▸ FIND NODES, pick this machine"
    )
    out(f"  ({node_trust.node_name()}) and type the code. It checks this certificate:")
    out(f"  {node_trust.own_fingerprint()[:32]}")
    here = [
        f"{node_trust.NETWORK_WORDS[k]} {v}"
        for k, v in node_trust.own_addresses().items()
        if node_trust.network_allows(got["network"], k)
    ]
    port = node_trust.access()["port"]
    if here:
        out(f"  Not listed there? BY ADDRESS: {', or '.join(here)}, port {port}")
    out("  The port opens within seconds while Mystical runs (start it with: mystical start).")
    if warn := node_trust.platform_warning():
        out("")
        out(f"Before another device can reach it: {warn}")


def _quick_note(out) -> None:
    from bridge import node_cloudflare

    if node_cloudflare.settings()["mode"] == "quick":
        out("  A Quick Tunnel's address is new each time Mystical starts here: each device then")
        out("  needs the new hostname (`mystical cloudflare` says it). The pairing stays.")


def cmd_cloudflare(rest: "list[str]", out=print) -> int:
    from bridge import node_cloudflare as cf

    if rest[:1] == ["on"]:
        given = _flags(rest[1:], ("quick", "shared", "external", "hostname", "tunnel", "credentials"))
        modes = [m for m in ("quick", "shared", "external") if given.get(m)]
        if "tunnel" in given or "credentials" in given:
            modes.append("dedicated")
        if len(modes) > 1:
            raise ValueError("one kind of tunnel: --quick, --shared, --external, or --tunnel with --credentials")
        if "hostname" in given and (modes or [cf.settings()["mode"]]) == ["quick"]:
            raise ValueError("a Quick Tunnel gets its hostname from Cloudflare: leave --hostname out, or say which other tunnel")
        new = {k: given[f] for k, f in (("hostname", "hostname"), ("tunnel_id", "tunnel"),
                                        ("credentials_file", "credentials")) if f in given}
        if modes:
            new["mode"] = modes[0]
        if new:
            cf.configure(**new)
        cf.enable()
        out("On. It lets nobody in by itself: `mystical pair --network cloudflare` invites a device.")
        out("The running Mystical picks it up within seconds.")
        _quick_note(out)
        return 0
    if rest == ["off"]:
        cf.disable()
        out("Off. Devices that use it stay paired and can't get in until it's on again.")
        return 0
    if rest:
        out(USAGE)
        return 2
    st = cf.state()
    out(f"  Cloudflare  {st['state'] if st['on'] else 'off'}, {CF_MODES[st['mode']]}")
    if st["hostname"]:
        out(f"  Hostname    {st['hostname']}")
    if st["error"]:
        out(f"  Problem     {st['error']}")
    return 0


def cmd_setup(inp=input, out=print) -> int:
    ans = questionnaire(inp, out)
    out("\nThat's:")
    for line in _machine(ans["name"], ans["access"]):
        out(line)
    if not _ask_yes("\nSave these?", True, inp, out):
        out("Nothing changed.")
        return 1
    node_trust.set_name(ans["name"])
    node_trust.set_access(ans["access"])
    n = len(node_trust.peers())
    out("Saved." + (f" {n} paired device(s) keep what they have: mystical access" if n else ""))
    if ans["access"]["telegram"] is False:
        out("Telegram goes off at the next start of Mystical.")
    if not _ask_yes("\nPair a device now?", False, inp, out):
        out("Pair one later with: mystical pair")
        return 0
    return cmd_pair({}, inp, out)


def cmd_pair(given: dict, inp=input, out=print) -> int:
    try:
        node_trust.own_fingerprint()
    except (OSError, RuntimeError) as e:
        out(f"The certificate couldn't be made: {e}")
        return 1
    show_code(ask_grant(**given, inp=inp, out=out), out)
    return 0


def cmd_status(out=print) -> int:
    st = node_trust.read()
    a = st["access"]
    out(f"  Name        {st['name']}  ({st['id'][:12]})")
    for line in _machine(st["name"], a)[1:]:
        out(line)
    out(f"  Port        {a['port']}, {'open' if node_trust.port_open() else 'closed'}")
    peers = node_trust.peers()
    out(f"  Paired      {len(peers)} device(s)")
    for p in peers:
        out(
            f"    - {p['name']} ({p['id'][:12]}, {p.get('kind', 'mine')}): "
            f"{node_trust.network_words(p['network'])}; {LEVEL_WORDS.get(p['level'], 'nothing')}"
        )
    if node_trust.pending_revert():
        out("  A change a device made to how it connects is waiting for it to confirm.")
    return 0


def _device(ref: str) -> dict:
    """The one paired device `ref` names: its id, the start of it, or its name."""
    peers = node_trust.peers()
    hits = [p for p in peers if p["id"] == ref] or [
        p
        for p in peers
        if p["name"].lower() == ref.lower() or (len(ref) >= 6 and p["id"].startswith(ref))
    ]
    if len(hits) != 1:
        raise ValueError(
            f"{len(hits) or 'no'} paired device(s) called {ref!r}: `mystical access` lists them"
        )
    return hits[0]


def cmd_set(ref: str, given: dict, out=print) -> int:
    p = _device(ref)
    level = None
    if given.get("level") or given.get("manage"):
        level = node_trust.grant(given.get("level"), bool(given.get("manage")))
    if level is None and given.get("network") is None:
        raise ValueError("say what to change: --network, --level or --manage")
    address = None
    if given.get("network") == "cloudflare":
        from bridge import node_cloudflare

        address = node_cloudflare.allow(p["id"], level)
    else:
        node_trust.set_peer_access(p["id"], given.get("network"), level)
    now = node_trust.peer(p["id"]) or p
    out(f"{now['name']}: {node_trust.network_words(now['network'])}; {LEVEL_WORDS.get(now['level'], 'nothing')}")
    if address:
        out("Its address, shown this once. On that device: Settings ▸ Nodes ▸ this machine ▸ CONNECTION ▸ Cloudflare Tunnel")
        out(address)
        _quick_note(out)
    return 0


def _flags(rest: "list[str]", allow: "tuple[str, ...]") -> dict:
    """--network X --level X --manage --guest, as a dict. Anything else is an error: a
    misspelt flag must not hand out the default."""
    out: dict = {}
    it = iter(rest)
    for a in it:
        key, eq, val = a.partition("=")
        name = key[2:] if key.startswith("--") else ""
        if name not in allow:
            raise ValueError(f"unknown: {a}")
        if name in ("manage", "guest", "quick", "shared", "external"):
            if eq:
                raise ValueError(f"--{name} takes no value")
            out[name] = True
        else:
            out[name] = val if eq else next(it, "")
            if not out[name]:
                raise ValueError(f"--{name} needs a value")
    return out


def _live_settings() -> None:
    """The SYSTEM tab's saved settings on top of .env, as the bridge puts them at its
    start (claude_telegram_bridge.main). nodes.json sits beside BRIDGE_DB, which that
    tab can move: without this, the answers, the pairing code and `access reset`
    written here would land beside the .env one, where the running bridge never
    looks, and the way back in after a lock-out would do nothing."""
    try:
        from bridge import envsettings

        envsettings.apply()
    except Exception as e:  # noqa: BLE001 — say so, and go on with what .env says
        print(f"Couldn't read the settings saved in Settings ▸ System: {e!r}")


def main(argv: "list[str]") -> int:
    cmd = argv[0] if argv else "setup"
    rest = argv[1:]
    _live_settings()
    try:
        if cmd == "setup" and not rest:
            return cmd_setup()
        if cmd == "pair":
            given = _flags(rest, ("network", "level", "manage", "guest"))
            if given.get("network"):
                node_trust.check_network(given["network"])
            if given.get("level"):
                node_trust.grant(given["level"], bool(given.get("manage")))
            if not sys.stdin.isatty():
                if "network" not in given:
                    raise ValueError("say how the device connects: --network lan|tailscale|both|cloudflare")
                if not given.get("manage"):
                    given.setdefault("level", "run")
            return cmd_pair(given)
        if cmd == "access":
            if rest == ["reset"]:
                from bridge import node_cloudflare

                node_trust.reset_access()
                node_cloudflare.disable()
                print("Closed to everyone; every pairing is forgotten.")
                return 0
            if rest == ["off"]:
                n = node_trust.disable_all()
                print(f"Turned off {n} device(s). They stay paired: `mystical access set` lets one back in.")
                return 0
            if rest[:1] == ["set"] and len(rest) > 1:
                return cmd_set(rest[1], _flags(rest[2:], ("network", "level", "manage")))
            if not rest:
                return cmd_status()
        if cmd == "cloudflare":
            return cmd_cloudflare(rest)
    except (PermissionError, ValueError) as e:
        print(str(e))
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nNothing more changed.")
        return 130
    print(USAGE)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
