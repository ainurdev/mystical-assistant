"""`mystical setup`, `mystical pair` and `mystical access …`: making this
machine a node from its own terminal, for a machine with no screen.

The questions are the access answers in bridge/node_trust.py, asked in order,
each with its safest answer as the default (Enter takes it). Nothing is opened
until the last answer is in and you've seen the summary. The bridge picks the
answers up within two seconds (node_peer.Supervisor reads nodes.json), so this
works whether it is running or not.

  mystical setup            the questions, then optionally a pairing code
  mystical pair [--guest]   a fresh pairing code (10 minutes)
  mystical access           what the answers are now, and who is paired
  mystical access reset     closed to everyone, every pairing forgotten (a
                            running bridge stops those devices' turns): the
                            way back in when a change from another device cut
                            you off
  mystical lid [on|off]     a MacBook: awake with its lid closed while it's
                            plugged in (bridge/node_lid.py); `on` asks for the
                            Mac's password once, through sudo

Reads and writes only nodes.json and the certificate, so it never needs the
bridge's secrets; the .env is loaded by bin/mystical only for BRIDGE_DB.
"""

from __future__ import annotations

import sys
import time

from bridge import node_trust

REACH_CHOICES = [
    ("off", "Nowhere: this machine stays private"),
    ("lan", "Only this local network (the Wi-Fi or cable it's on now)"),
    ("tailscale", "Only my Tailscale network (from anywhere, encrypted by Tailscale)"),
    ("both", "Both"),
]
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
    ("admin", "Everything, settings and accounts included"),
]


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
    reach = _ask_choice(
        "Where can your other devices reach this machine from?",
        REACH_CHOICES,
        "off",
        inp,
        out,
    )
    ans = {"reach": reach, "who": "mine", "level": "run", "managed": False}
    if reach != "off":
        out("")
        out(
            "Know this first: a chat runs an agent here, as this machine's user, and whoever"
        )
        out(
            "drives the chat approves its commands. Any paired device, a guest's too, can have"
        )
        out(
            "it run commands on this machine. The levels below limit what a device reaches"
        )
        out("directly (files, settings), not what its agent can do.")
        ans["who"] = _ask_choice("Who can pair with it?", WHO_CHOICES, "mine", inp, out)
        ans["level"] = _ask_choice(
            "What can one of your devices do once paired?",
            LEVEL_CHOICES,
            "run",
            inp,
            out,
        )
        out("")
        ans["managed"] = _ask_yes(
            "Will you manage this machine from another device (no screen here)?\n"
            "  The first of your devices to pair then gets everything, settings and accounts\n"
            "  included; later ones get the answer above.",
            False,
            inp,
            out,
        )
    out("")
    ans["telegram"] = _ask_yes(
        "Run a Telegram bot and Mini App on this machine?\n"
        "  Usually no on a node: the machine you drive it from keeps the chats and pings you,\n"
        "  and the Mini App would open a public tunnel to this one.",
        False,
        inp,
        out,
    )
    return {"name": name, "access": ans}


def summary(ans: dict) -> "list[str]":
    a = ans["access"]
    lines = [
        f"  Name        {ans['name']}",
        f"  Reachable   {dict(REACH_CHOICES)[a['reach']]}",
    ]
    if a["reach"] != "off":
        lines += [
            f"  Who         {dict(WHO_CHOICES)[a['who']]}",
            f"  Can do      {dict(LEVEL_CHOICES)[a['level']]}",
            f"  Managed     {'yes: the first device you pair gets everything' if a['managed'] else 'no'}",
        ]
    # None is never asked: an install from before nodes keeps its bot (telegram_off).
    lines.append(
        f"  Telegram    {'off on this machine' if a['telegram'] is False else 'on'}"
    )
    return lines


def show_code(kind: str = "mine", out=print) -> None:
    got = node_trust.open_pairing(kind)
    left = int(got["until"] - time.time()) // 60
    out("")
    out(
        f"  Pairing code:  {got['code']}"
        + ("   (guest: runs chats only)" if kind == "guest" else "")
    )
    out(f"  Good for {left} minutes, once.")
    out("")
    out(
        "  On the device you want to pair: Settings ▸ Nodes ▸ FIND NODES, pick this machine"
    )
    out(f"  ({node_trust.node_name()}) and type the code. It checks this certificate:")
    out(f"  {node_trust.own_fingerprint()[:32]}")


def cmd_setup(inp=input, out=print) -> int:
    ans = questionnaire(inp, out)
    out("\nThat's:")
    for line in summary(ans):
        out(line)
    if not _ask_yes("\nSave these?", True, inp, out):
        out("Nothing changed.")
        return 1
    node_trust.set_name(ans["name"])
    node_trust.set_access(ans["access"])
    reach = ans["access"]["reach"]
    if reach == "off":
        out("Saved. This machine is reachable from nowhere.")
        if ans["access"]["telegram"] is False:
            out("Telegram goes off at the next start of Mystical.")
        return 0
    try:
        fp = node_trust.own_fingerprint()
    except (OSError, RuntimeError) as e:
        out(f"Saved, but the certificate couldn't be made: {e}")
        return 1
    out(
        f"Saved. Node port {node_trust.access()['port']} opens within seconds while Mystical runs "
        f"(start it with: mystical start)."
    )
    out(f"Certificate fingerprint: {fp[:32]}")
    if warn := node_trust.platform_warning():
        out("")
        out(f"Before another device can reach it: {warn}")
    if ans["access"]["telegram"] is False:
        out("Telegram goes off at the next start of Mystical.")
    if _ask_yes("\nPair a device now?", True, inp, out):
        show_code("mine", out)
    else:
        out("Pair one later with: mystical pair")
    return 0


def cmd_status(out=print) -> int:
    st = node_trust.read()
    a = st["access"]
    out(f"  Name        {st['name']}  ({st['id'][:12]})")
    for line in summary({"name": st["name"], "access": a})[1:]:
        out(line)
    out(f"  Port        {a['port']}")
    peers = node_trust.peers()
    out(f"  Paired      {len(peers)} device(s)")
    for p in peers:
        out(f"    - {p['name']} ({p.get('kind', 'mine')}, {p['level']})")
    if node_trust.pending_revert():
        out(
            "  A change made from another device is waiting for that device to confirm it."
        )
    return 0


def cmd_lid(rest: "list[str]", out=print, run=None) -> int:
    """Settings ▸ Nodes' AWAKE WITH THE LID CLOSED, from a terminal: for a MacBook
    set up over ssh, or when the dashboard's password prompt can't show."""
    import subprocess

    from bridge import node_lid

    run = run or subprocess.run
    if sys.platform != "darwin" or not node_lid.look(run)["lid"]:
        out("This isn't a MacBook: there's no lid to keep awake.")
        return 1
    if rest[:1] == ["on"]:
        if not (node_lid.ready() and node_lid.verify(run)["ok"]):
            out(
                "Once, with your Mac password: a sudoers rule that lets Mystical run "
                f"{node_lid.PMSET} -a disablesleep 0 and 1, and nothing else "
                f"({node_lid.rule_file()})."
            )
            got = node_lid.set_up_in_terminal(run)
            if not got["ok"]:
                out(got["error"])
                return 1
        node_trust.set_lid_mode(True)
        out(
            "On. While it's plugged in and other devices can reach it, closing the lid "
            "won't sleep it. On battery it sleeps as always."
        )
        return 0
    if rest[:1] == ["off"]:
        node_trust.set_lid_mode(False)
        out("Off. Closing the lid sleeps it again (a running Mystical puts sleep back within seconds).")
        return 0
    if rest:
        return 2
    root = node_lid.look(run)
    on = node_trust.lid_mode()
    out(f"  Awake with the lid closed  {'on' if on else 'off'}{'' if node_lid.ready() else ' (not set up: mystical lid on)'}")
    out(f"  Power       {'plugged in' if node_lid.on_power(run) else 'battery'}")
    out(f"  Sleep       {'off altogether now (pmset disablesleep 1)' if root['sleep_off'] else 'on'}")
    if node_trust.access()["reach"] == "off":
        out("  The node port is closed, so nothing holds sleep off: mystical setup opens it.")
    return 0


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
        if cmd == "setup":
            return cmd_setup()
        if cmd == "pair":
            if node_trust.access()["reach"] == "off":
                print(
                    "This machine is reachable from nowhere: run `mystical setup` first."
                )
                return 1
            show_code("guest" if "--guest" in rest else "mine")
            return 0
        if cmd == "access":
            if rest[:1] == ["reset"]:
                node_trust.reset_access()
                print(
                    "Closed to everyone; every pairing is forgotten. Run `mystical setup` to open it again."
                )
                return 0
            return cmd_status()
        if cmd == "lid":
            if (code := cmd_lid(rest)) != 2:
                return code
    except PermissionError as e:
        print(str(e))
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nNothing more changed.")
        return 130
    print(
        "usage: mystical setup | mystical pair [--guest] | mystical access [reset] | mystical lid [on|off]"
    )
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
