"""Call review: after a laggy Osanwe call of yours, one Telegram message says what happened.

When it went wrong, the route the call took, the numbers, the likely cause and what to do. A good
call says nothing. Design and the week of calls behind the limits: docs/superpowers/specs/call-review.md.

Why here, with fixed rules, and not an Automation: an Automation always starts an agent, sends only
the first line it says and ignores quiet hours. The causes are few and known, so rules answer the
same way each time for no tokens. A call no rule explains gets an Investigate button instead.

The source is the LiveKit service's log, read through the bridge's own Rivendell link. A quiet look
costs two small searches (who left, who joined); a call's own lines are read only once it is over.

Off unless call_review.json sits beside the database: {"service_id", "identity", "project"} and, with
several Rivendells, "instance". It names one person's account, so it is never in the repo, and it is
read at each look, so setting it up needs no restart.

VPN or direct: this machine can't look its own exit up, as the VPN leaves from another address for
the call server than for the lookup services (tried 2026-12-31). The log teaches it instead: when a
call from Firefox on a Mac has its UDP cut at one address and carries on over TCP from another, the
second is the VPN and the first is the way around it. Any other address is "can't tell".

An IP address stays in this module's own state file. It is never in a message, the bell, the log or
an investigation's prompt.

The backup route is LiveKit's relay (TURN over TLS on 443, since 2026-12-31), for a network that cuts UDP.
The relay stands between you and the server, so the log shows the server's own address as yours: it says
neither VPN nor direct, and it is never learned. One cut that route saved gets a few lines and no cause:
the log can't show how bad the cut was, and that day's cost half a minute of frozen video (the user's pick).

Quiet hours hold the review whole and it goes out as they end, rather than as a line of the bell's
digest, which would cut the advice off and has no button.

shortcut: a server that dies mid-call logs no leaving, so that stay counts only if you join the room
again within a day, up to its last line in the log, and a stay of over OPEN_MAX_S is taken for one of
those; read the container's restarts if either ever matters.

Stdlib only.
"""

import json
import math
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime

from bridge import config, notices

EVERY_S = 300
OFF_S = 300              # off this long and the call is over; back sooner and it is the same call
MIN_CALL_S = 60
LATE_S = 2.0
RESUMES = 2
OPEN_MAX_S = 24 * 3600   # an open stay older than this lost its leaving
BEFORE_S = 3600          # how long after a call that fell back its slow route can still be there
NEAR_S = 60
JOIN_S = 5               # TCP this soon after joining is a route left over: the real log has those at 0 s, cuts from 10 s
DAY_S, DAY_TRIES = 86400, 12     # failing for a day is this long and this many tries: a sleep is neither
KEEP = 20
MAX_HOURS = 168          # Rivendell reads a week back at most
PREF = "media.peerconnection.ice.default_address_only"
FIREFOX = os.path.expanduser("~/Library/Application Support/Firefox Workspaces")

_lock = threading.RLock()
_started = False


# --- its files -------------------------------------------------------------------

def _file(name: str) -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), name)


def _read(name: str) -> dict:
    try:
        with open(_file(name), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(state: dict) -> None:
    path = _file("call_review_state.json")
    tmp = f"{path}.tmp"
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(state, f)
    os.replace(tmp, path)


# --- the log, as events ------------------------------------------------------------

_KINDS = {"starting RTC session": "join", "participant closing": "leave", "resuming RTC session": "resume",
          "participant active": "active", "short ice connection": "short", "setting ICE config": "ice", "ice reconnected or switched pair": "pair",
          "received sender report, clock skew against media path": "late"}


def _at(line: dict) -> float:
    return datetime.fromisoformat(line["timestamp"].replace("Z", "+00:00")).timestamp()


def _way(candidate: "dict | None") -> dict:
    """How a pair reaches you: {proto, addr}. The relay's address is the call server's own, so it is left out."""
    c = candidate or {}
    if c.get("remoteCandidateType") == "relay":
        return {"proto": "relay", "addr": ""}
    return {"proto": c.get("remoteProtocol") or "", "addr": c.get("remoteAddress") or ""}


def _events(lines: list) -> list:
    """The lines that matter, small and in order: {at, kind, who, pid, room, …}."""
    out = []
    for ln in lines:
        p = ln.get("payload")
        kind = _KINDS.get(p.get("msg")) if isinstance(p, dict) else None
        if not kind or not p.get("participantID"):
            continue
        e = {"at": _at(ln), "kind": kind,
             "who": p.get("participant"), "pid": p["participantID"], "room": p.get("room") or ""}
        if kind == "join":
            client = (p.get("participantInit") or {}).get("Client") or {}
            e.update(browser=client.get("browser") or "", os=client.get("os") or "")
        elif kind == "leave":
            client = p.get("clientInfo") or {}
            e.update(dur=float(p.get("sessionDuration") or 0), browser=client.get("browser") or "", os=client.get("os") or "")
        elif kind == "ice":
            chosen = json.dumps(p.get("iceConfig") or {})
            if "ICT_TCP" not in chosen and "ICT_TLS" not in chosen:
                continue
            e["kind"] = "tcp" if "ICT_TCP" in chosen else "tls"
        elif kind == "pair":
            e.update(_way(p.get("newPair")), was=_way(p.get("existingPair")))
        elif kind == "active":
            how = p.get("connectionType")             # a call can start on UDP or the relay with no pair in the log
            if how == "turn":
                e.update(kind="pair", proto="relay", addr="", first=True)
            elif how in ("udp", "tcp"):
                e["proto"] = how
            else:
                continue
        elif kind == "late":
            if not str(p.get("mime") or "").startswith("audio/"):
                continue
            e["s"] = abs(float(p.get("diffFirst") or 0)) / 48000    # Opus always counts at 48 kHz
        out.append(e)
    return sorted(out, key=lambda e: e["at"])


def _calls(events: list, me: str, now: float, last_lines=dict) -> list:
    """Your calls, first ended first: {room, start, end, pids}, one still going ending now. Rejoins within OFF_S
    are one call. `last_lines()` gives each stay's last line, asked only for a stay whose leaving was never logged."""
    stays: dict = {}
    for e in events:
        if e["who"] != me or e["kind"] not in ("join", "leave"):
            continue
        s = stays.setdefault(e["pid"], {"room": e["room"], "pid": e["pid"], "start": e["at"], "end": None})
        s["start"] = min(s["start"], e["at"] - e.get("dur", 0))    # its length counts from after the joining
        if e["kind"] == "leave":
            s["end"] = e["at"]
    out: list = []
    ordered = sorted(stays.values(), key=lambda s: s["start"])
    lines = None
    for i, s in enumerate(ordered):
        again = next((n["start"] for n in ordered[i + 1:] if n["room"] == s["room"]), None)
        if s["end"] is None and again is not None:   # one identity is in a room once: joining again means this stay ended
            lines = last_lines() if lines is None else lines
            s["end"] = min(again, max(s["start"], lines.get(s["pid"], again)))
        if s["end"] is None and now - s["start"] > OPEN_MAX_S:
            continue
        end = now if s["end"] is None else s["end"]
        prev = next((c for c in reversed(out) if c["room"] == s["room"]), None)
        if prev and s["start"] - prev["end"] <= OFF_S:
            prev["end"] = max(prev["end"], end)
            prev["pids"].append(s["pid"])
        else:
            out.append({"room": s["room"], "start": s["start"], "end": end, "pids": [s["pid"]]})
    return sorted(out, key=lambda c: c["end"])


def _on_this_mac(device: "tuple | None") -> bool:
    return bool(device) and device[0] == "Firefox" and device[1].startswith("Mac")


def _learn(known: dict, events: list) -> None:
    """Which address is the VPN's and which goes around it (the module docstring says how)."""
    devices, udp, cut = {}, {}, set()
    for e in events:
        pid = e["pid"]
        if e["kind"] == "join":
            devices[pid] = (e["browser"], e["os"])
        elif e["kind"] == "tcp":
            cut.add(pid)
        elif e["kind"] == "pair" and e["proto"] == "udp":
            udp[pid] = e["addr"]
            cut.discard(pid)
        elif e["kind"] == "pair" and e["proto"] == "relay":    # what follows the relay is no longer that cut
            udp.pop(pid, None)
            cut.discard(pid)
        elif e["kind"] == "pair" and e["proto"] == "tcp" and pid in cut and _on_this_mac(devices.get(pid)):
            direct = udp.get(pid)
            # Going against what is known (the VPN dropped, say), it teaches nothing.
            if direct and direct != e["addr"] and known.get(direct) != "vpn" and known.get(e["addr"]) != "direct":
                known.setdefault(e["addr"], "vpn")
                known.setdefault(direct, "direct")


# --- the Firefox fix -----------------------------------------------------------------

def firefox_fix(start: float) -> str:
    """Did the call have the fix? missing | stale (Firefox is older than it) | failed (it had it) |
    unsure (Firefox was closed or restarted since, so nobody can say)."""
    path = os.path.join(FIREFOX, "Profile", "user.js")
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        written = os.path.getmtime(path)
    except OSError:
        return "missing"
    if not re.search(r'^\s*user_pref\("' + re.escape(PREF) + r'",\s*true\)', text, re.M):
        return "missing"
    try:
        out = subprocess.run(["ps", "-axo", "lstart=,command="], capture_output=True, text=True, timeout=10,
                             env={**os.environ, "LC_ALL": "C"}).stdout
    except (OSError, subprocess.SubprocessError):
        return "unsure"
    began = None
    for ln in out.splitlines():
        # lstart is 24 characters: "Thu Dec 31 03:26:35 2026". The helpers run from their own .app inside.
        if ln[24:].strip().startswith(os.path.join(FIREFOX, "Firefox.app/Contents/MacOS/firefox")):
            try:
                began = time.mktime(time.strptime(ln[:24].strip(), "%a %b %d %H:%M:%S %Y"))
            except ValueError:
                return "unsure"
            break
    if began is None or began > start:
        return "unsure"
    return "stale" if began < written else "failed"


_FIX = {
    "missing": f"The Firefox setting that prevents this is gone. In the Firefox Workspaces profile's user.js, put it back: {PREF} = true. Then restart Firefox.",
    "stale": "The Firefox fix is in place, but Firefox hasn't restarted since. Restart Firefox.",
    "unsure": "The Firefox fix is in place, and Firefox was closed or restarted since this call began. Your next call should hold; if it doesn't, the fix isn't enough.",
    "failed": "The Firefox fix was on during this call and didn't help.",
}


# --- judging one call ------------------------------------------------------------------

def _clock(at: float) -> str:
    return datetime.fromtimestamp(at).strftime("%H:%M")


def _day(at: float) -> str:
    d = datetime.fromtimestamp(at)
    return f"{d:%a} {d.day} {d:%b}"


def _long(s: float) -> str:
    return f"{round(s)} s" if s < 90 else f"{round(s / 60)} min"


def _count(n: int, word: str, many: str = "") -> str:
    return f"{n} {word if n == 1 else many or word + 's'}"


_VIA = {"vpn": "through the VPN", "direct": "direct"}


def _hops(mine: list, known: dict) -> list:
    """The route, one (UDP|TCP|RELAY, vpn|direct|"") per change."""
    out: list = []
    pairs: dict = {}
    for e in mine:
        if e["kind"] == "pair":
            pairs.setdefault(e["pid"], e)
    relayed = any(e["kind"] == "tls" or e.get("proto") == "relay" for e in mine)
    for e in mine:
        ways, pair = [], pairs.get(e["pid"])
        # What a stay began on: its first move to the relay names it with the address, else the line that says it is up.
        began = pair["was"] if pair and pair["proto"] == "relay" and (pair.get("was") or {}).get("proto") else pair
        if e["kind"] == "pair":
            ways = [began, e] if e is pair and began is not e else [e]
        elif e["kind"] == "active" and relayed and (not began or began["proto"] != e["proto"]):
            ways = [{"proto": e["proto"], "addr": ""}]
        for way in ways:
            hop = (way["proto"].upper(), known.get(way["addr"], ""))
            if not out or out[-1] != hop:
                out.append(hop)
    return out


def _once_up(events: list) -> list:
    """Without the tries of a stay before it came up on the backup route: a network with no UDP cut nothing."""
    up: dict = {}
    for e in events:
        if e["kind"] == "active" or e.get("first"):       # a stay is up from its first such line, whatever it says later
            up.setdefault(e["pid"], e["at"] if e.get("first") else 0)
    # With the backup route about, a stay that joined and was never said to be up is a try that failed.
    about = {e["who"] for e in events if e["kind"] == "tls" or e.get("proto") == "relay"}
    was_up = {e["pid"] for e in events if e["kind"] in ("active", "pair")}
    up.update({e["pid"]: math.inf for e in events if e["kind"] == "join" and e["who"] in about and e["pid"] not in was_up})
    return [e for e in events if e["at"] >= up.get(e["pid"], 0) or not (e["kind"] in ("tcp", "tls", "resume") or e.get("proto") == "relay")]


def _backup(mine: list) -> tuple:
    """(spans, moves): each time on the backup route as (stay, from, to), and the events that moved a call to it.
    Starting on it is no move: the server still remembers the last call's cut, or this network has no UDP."""
    joined = {e["pid"]: e["at"] for e in mine if e["kind"] == "join"}
    spans, moves, on = [], [], {}
    for e in mine:
        pid = e["pid"]
        if e["kind"] == "tls" or (e["kind"] == "pair" and e["proto"] == "relay"):
            if pid not in on:
                on[pid] = e["at"]
                if not e.get("first") and e["at"] - joined.get(pid, 0) >= JOIN_S:
                    moves.append(e)
        elif e["kind"] in ("active", "pair", "tcp") and pid in on:
            spans.append((pid, on.pop(pid), e["at"]))
    return spans + [(pid, at, math.inf) for pid, at in on.items()], moves


def _route(hops: list) -> str:
    if not hops:
        return "the server didn't log it"
    words = ["the backup route" if p == "RELAY" else f"{p}, {_VIA[via]}" if via else p for p, via in hops]
    said = ", then ".join(words[:3]) + (f", and {_count(len(words) - 3, 'more switch', 'more switches')}" if len(words) > 3 else "")
    return said + ("" if all(via or p == "RELAY" for p, via in hops) else ". I can't tell if it went through the VPN")


def _devices(mine: list) -> dict:
    return {e["pid"]: (e["browser"], e["os"]) for e in mine if e.get("browser") or e.get("os")}


def _cut_stay(mine: list, known: dict) -> "tuple | None":
    """(stay, when) its direct UDP was cut, if the call then carried on over TCP inside the VPN. In that order: a
    slow route left over can move to Wi-Fi later. The TCP can come in the next stay, as a cut can make the browser
    rejoin, but only at once and on the same device: a call can also move from a phone to the Mac."""
    devices = _devices(mine)
    pid, short, at = "", False, None                 # the stay on direct UDP, and what has happened to it
    for e in mine:
        if e["kind"] == "join":
            if at is None or e["at"] - at > NEAR_S or devices.get(e["pid"]) != devices.get(pid):
                pid, short, at = "", False, None
        elif e["kind"] == "pair" and e["proto"] in ("udp", "relay"):
            pid, short, at = e["pid"] if known.get(e["addr"]) == "direct" else "", False, None
        elif e["kind"] == "pair" and known.get(e["addr"]) == "vpn" and short and at is not None:
            return pid, at
        elif e["pid"] == pid and e["kind"] == "short":
            short = True
        elif e["pid"] == pid and e["kind"] == "tcp" and at is None:
            at = e["at"]
    return None


_SERVER = ("trouble on the server's side: someone else in the room dropped in the same minute.",
           "Nothing on your side. If it repeats, look at the call server.", False)


def _cause(call: dict, mine: list, before: list, others: list, hops: list, onset: float, cut: list, cut_at, device) -> "tuple | None":
    """(what, what to do, worth investigating) by the first signature that fits, or None."""
    # Your drops that count: where it began, and where the Wi-Fi was cut or, with no such cut, each one.
    spans, moves = _backup(mine)
    drops = [e["at"] for e in moves + [e for e in mine if e["kind"] in ("tcp", "resume")]]
    drops = [onset, *([cut_at] if cut else drops)]
    if any(e["room"] == call["room"] and abs(e["at"] - at) <= NEAR_S for e in others for at in drops):
        return _SERVER
    first = hops[0] if hops else ("", "")
    fell = any(e["kind"] == "tcp" for e in mine)
    if cut:
        what = "the direct Wi-Fi path was cut, so the call fell back to TCP inside the VPN."
        if not _on_this_mac(device):
            return (what, "If this was your Mac, join from Firefox: a setting there prevents this. Other apps have none.", False)
        state = firefox_fix(min(e["at"] for e in cut))
        return (what, _FIX[state], state == "failed")
    if first[0] == "TCP" and any(e["kind"] == "tcp" for e in before):
        return ("the slow route was left over from your call before this one.",
                "Stay out for a few minutes before you join again, so the server forgets it.", False)
    if hops and not fell and not moves and all(h == ("UDP", "vpn") for h in hops) and any(e["kind"] == "late" and e["s"] > LATE_S for e in mine):
        return ("the VPN was slow: the call kept its good route, but the sound came late.",
                "Try another VPN server before your next call.", False)

    devices = _devices(mine)

    def explained(e: dict) -> bool:                  # the old route goes bad shortly before you are off it
        return any(e["pid"] == pid and start <= e["at"] <= end for pid, start, end in spans) or any(
            start - NEAR_S <= e["at"] <= start and devices.get(e["pid"]) == devices.get(pid) for pid, start, _ in spans)
    signs = [e for e in mine if e in moves or e["kind"] in ("resume", "tcp") or (e["kind"] == "late" and e["s"] > LATE_S)]
    stray = [e["kind"] for e in signs if not explained(e)]
    # What the backup route doesn't explain must be no more than a good call has.
    if len(stray) < len(signs) and set(stray) <= {"resume"} and len(stray) < RESUMES:
        if not moves:
            began = "started" if first[0] == "RELAY" else "came back"
            what = f"the call {began} on the backup route, which is slower, because its usual route had been cut or blocked."
        elif _saved(mine, moves) < math.inf:
            what = "the call's usual route was cut, so it moved to the backup route, which is slower."
        elif any(e.get("proto") == "relay" and e["at"] >= moves[-1]["at"] for e in mine):
            what = "the call's usual route was cut and the call was lost. You came back on the backup route, which is slower."
        else:
            what = "the call's usual route was cut, and the log doesn't show the backup route taking over."
        return (what, "Before your next call, turn the VPN on or off, or use another network. Then stay out for a few minutes "
                "before you join again, so the server forgets the backup route.", False)
    return None


def _saved(mine: list, moves: list) -> float:
    """Seconds from the last cut until the backup route carried the call, endless if it never did. A rejoin
    counts only at once and on the same device: later, it is you coming back to a call that was lost."""
    cut, devices = moves[-1], _devices(mine)
    took = [e["at"] - cut["at"] for e in mine if e["kind"] == "pair" and e["proto"] == "relay" and e["at"] >= cut["at"]
            and (e["pid"] == cut["pid"] or (e["at"] - cut["at"] <= NEAR_S and devices.get(e["pid"]) == devices.get(cut["pid"])))]
    return min(took, default=math.inf)


def _review(call: dict, events: list, me: str, known: dict) -> "dict | None":
    """The call's review, or None for a good call: {title, text, body, prompt, dig}."""
    whole = [e for e in events if e["pid"] in call["pids"]]
    events = _once_up(events)
    mine = [e for e in events if e["pid"] in call["pids"]]
    resumes = [e for e in mine if e["kind"] == "resume"]
    late = [e for e in mine if e["kind"] == "late" and e["s"] > LATE_S]
    fell = [e for e in mine if e["kind"] == "tcp"]
    moves = _backup(mine)[1]
    if not (fell or late or moves or len(resumes) >= RESUMES):
        return None
    first_bad = min(fell + late + moves + (resumes if len(resumes) >= RESUMES else []), key=lambda e: e["at"])
    onset, (pid, cut_at) = first_bad["at"], _cut_stay(mine, known) or ("", None)
    cut = [e for e in mine if e["pid"] == pid]
    device = next(((e["browser"], e["os"]) for e in mine
                   if e["pid"] == (pid or first_bad["pid"]) and (e.get("browser") or e.get("os"))), None)
    before = [e for e in events if e["pid"] in call["before"]]
    others = [e for e in events if e["who"] != me and e["kind"] in ("resume", "tcp", "tls")]
    hops = _hops(mine, known)
    found = _cause(call, mine, before, others, hops, onset, cut, cut_at, device)
    what, do, dig = found or ("No known cause matches.", "Nothing I know of yet.", True)

    long = _long(call["end"] - call["start"])
    on = " on ".join(w for w in (device or ()) if w).replace("Mac OS X", "Mac") if device else ""
    last_bad = max(e["at"] for e in fell + late + moves + resumes)
    ended_bad = (hops and hops[-1][0] == "TCP") or call["end"] - last_bad < 300
    numbers = [_count(len(resumes), "reconnect")] + ([f"sound up to {round(max(e['s'] for e in late))} s late"] if late else [])
    if fell:
        numbers.append(f"fell back to TCP {_count(len(fell), 'time')}")
    if moves:
        numbers.append(f"sent to the backup route {_count(len(moves), 'time')}")
    head = f"{call['room']} · {_day(call['start'])}, {_clock(call['start'])} to {_clock(call['end'])} ({long})" + (f" · {on}" if on else "")
    title = f"{call['room']} · {_day(call['start'])} · {long}"
    if len(moves) == 1 and not (fell or late or len(resumes) >= RESUMES) and _saved(mine, moves) <= NEAR_S and found is not _SERVER:
        said = (f"The usual route was cut at {_clock(onset)}, {_long(max(0, onset - call['start']))} in, and the backup route "
                "saved the call. It may have frozen for up to a minute.")
        return {"title": title, "text": f"📞 Your Osanwe call was cut once\n{head}\n\n{said}", "body": said, "dig": False, "prompt": ""}
    text = "\n".join([
        "📞 Your Osanwe call lagged", head, "",
        f"When: from {_clock(onset)}, {_long(max(0, onset - call['start']))} in, " + ("until the end" if ended_bad else f"last at {_clock(last_bad)}"),
        f"Route: {_route(hops)}",
        f"Numbers: {' · '.join(numbers)}", "",
        f"Likely cause: {what}", "",
        f"What to do: {do}"])
    return {"title": title, "text": text, "body": f"{what[:1].upper()}{what[1:]} {do}",
            "dig": dig, "prompt": _prompt(text, whole, known)}


def _prompt(text: str, mine: list, known: dict) -> str:
    """What an investigation starts with: the review and the call's timeline, no address in either."""
    lines, worst = [], 0.0
    for e in mine:
        if e["kind"] == "active":
            continue
        if e["kind"] == "late":
            if e["s"] < worst + 1:
                continue
            worst = e["s"]
        said = {"join": "joined", "leave": "left", "resume": "reconnected", "short": "its connection was cut right after it opened",
                "tcp": "the server moved it to TCP", "tls": "the server chose the backup route", "late": f"sound {e.get('s', 0):.1f} s late",
                "pair": "on the backup route" if e.get("proto") == "relay" else f"on {e.get('proto', '').upper()}, {_VIA.get(known.get(e.get('addr'), ''), 'route not known')}"}[e["kind"]]
        lines.append(f"{datetime.fromtimestamp(e['at']).strftime('%H:%M:%S')} {said}")
    more = [f"… {len(lines) - 120} more"] if len(lines) > 120 else []
    return ("Find out why this Osanwe call of mine lagged. The fixed rules in bridge/callreview.py found no fix for it.\n\n"
            f"{text}\n\nTimeline, from the call server's log:\n" + "\n".join(lines[:120] + more) +
            "\n\nRead docs/superpowers/specs/call-review.md for the known causes, then the call server's log through "
            "Rivendell (get_service_logs). Say what you found and what would prove it. Change nothing, and never "
            "write an IP address in your answer.")


# --- the look, every five minutes ---------------------------------------------------------

def _look(cfg: dict, state: dict, now: float) -> None:
    from bridge import rivendell
    me = str(cfg["identity"])

    def lines(search: str, since: float) -> list:
        hours = min(MAX_HOURS, max(1, math.ceil((now - since) / 3600) + 1))
        return rivendell.service_logs(str(cfg["service_id"]), search, hours, str(cfg.get("instance") or ""))

    def ask(search: str, since: float) -> list:
        return _events(lines(search, since))

    known = state.setdefault("known", {})
    if "armed" not in state:      # the first look: learn the addresses from the past week, review none of it
        week = now - MAX_HOURS * 3600
        found = [e for q in ("starting RTC session", "setting ICE config", "ice reconnected or switched pair") for e in ask(q, week)]
        _learn(known, sorted((e for e in found if e["who"] == me), key=lambda e: e["at"]))
        state["armed"] = now
        return
    since = state.get("ok") or state["armed"]
    # Both as far back: a joining whose leaving is out of reach reads as a call still going.
    seen = [e for q in ("participant closing", "starting RTC session") for e in ask(q, since - OPEN_MAX_S)]

    def last_lines() -> dict:
        out: dict = {}
        for ln in lines(me, since - OPEN_MAX_S):
            pid = ln["payload"].get("participantID") if isinstance(ln.get("payload"), dict) else None
            if pid:
                out[pid] = max(out.get(pid, 0), _at(ln))
        return out

    calls = _calls(seen, me, now, last_lines)
    # By stay, not by a time: one the server never closed gets its end later, behind calls already looked at.
    done = state["done"] = {pid: end for pid, end in (state.get("done") or {}).items() if now - end < MAX_HOURS * 3600}
    todo = [c for c in calls if c["end"] > state["armed"] and not any(pid in done for pid in c["pids"])]
    for call in todo:
        if now - call["end"] < OFF_S:
            continue
        if call["end"] - call["start"] >= MIN_CALL_S:
            # What you left within the hour before: a slow route can be left over from it.
            earlier = [c for c in calls if call["start"] - BEFORE_S <= c["end"] <= call["start"]]
            call["before"] = [pid for c in earlier for pid in c["pids"]]
            back = min(c["start"] for c in [call, *earlier])
            mine = [e for e in ask(me, back) if e["who"] == me]
            # Someone who joins on a slow route has dropped from nothing.
            joined = {e["pid"]: e["at"] for e in seen if e["kind"] == "join"}
            rest = [e for q in ("setting ICE config", "resuming RTC session", "participant active") for e in ask(q, call["start"])
                    if e["who"] != me and not (e["kind"] in ("tcp", "tls") and e["at"] - joined.get(e["pid"], 0) < JOIN_S)]
            # From this call only: whether an earlier stay came up can be out of reach.
            rest += [e for e in seen if e["who"] != me and e["kind"] == "join" and e["at"] >= call["start"]]
            _learn(known, mine)
            got = _review(call, mine + rest, me, known)
            if got:
                _tell(cfg, state, call, got)
        done.update(dict.fromkeys(call["pids"], call["end"]))
    waiting = [c["start"] for c in todo if c["pids"][-1] not in done]
    state["ok"] = min([now, *waiting])     # a call still going keeps the searches reaching back to it


def _tell(cfg: dict, state: dict, call: dict, got: dict) -> None:
    text, keys, cwd = got["text"], None, _project(cfg)
    if got["dig"] and cwd:
        token = uuid.uuid4().hex[:10]
        cases = state.setdefault("cases", {})
        cases[token] = {"prompt": got["prompt"], "cwd": cwd, "title": f"Laggy call: {got['title']}"}
        for old in list(cases)[:-KEEP]:
            del cases[old]
        text += " Tap Investigate to have an agent look into it."
        keys = {"inline_keyboard": [[{"text": "Investigate", "callback_data": f"cr:{token}"}]]}
    _queue(state, "call_lag", f"call:{call['pids'][-1]}", got["title"], got["body"], text, keys)


def _queue(state: dict, kind: str, subject: str, title: str, body: str, text: str, keys: "dict | None" = None) -> None:
    state.setdefault("unsent", []).append({"bell": {"kind": kind, "subject": subject, "title": title, "body": body},
                                           "kind": kind, "text": text, "keys": keys})


def _project(cfg: dict) -> str:
    """The folder an investigation runs in, or "" and the review has no button."""
    name = str(cfg.get("project") or "")
    path = os.path.join(config.BASE_PATH, name.lstrip("/"))
    return path if name and os.path.isdir(path) else ""


def _deliver(state: dict, now: float, save) -> None:
    """The bell, then Telegram, for what waits. `save` runs before each, so a tap finds its case and a
    restart rings no bell twice. Quiet hours hold a message; one Telegram refused is tried for a day from then."""
    from bridge import telegram
    for m in list(state.get("unsent") or []):
        if (bell := m.pop("bell", None)):
            save()
            # meta whole: the digest leaves it out, as it comes whole when quiet hours end.
            notices.emit(bell["kind"], bell["subject"], title=bell["title"], body=bell["body"], meta={"whole": True})
        if notices.quiet():
            continue
        if config.TOKEN and notices.telegram_ok(m["kind"]):
            if not telegram.send(config.DASH_CHAT_ID, m["text"], m["keys"], markdown=False):
                m["tries"] = m.get("tries", 0) + 1
                if now - m.setdefault("refused", now) < DAY_S or m["tries"] < DAY_TRIES:
                    save()
                    continue
        state["unsent"].remove(m)
        save()


def _blind(state: dict, now: float, why: str) -> None:
    """A look that failed. After a day of them, one message: silence must mean good calls."""
    b = state.setdefault("blind", {"since": now, "tries": 0, "told": False})
    b["tries"] += 1
    if b["tries"] == 1:
        print(f"[callreview] can't read the call log: {why}", file=sys.stderr)
    if not b["told"] and b["tries"] >= DAY_TRIES and now - b["since"] >= DAY_S:
        b["told"] = True
        body = "For a day I can't read the call server's log, so a laggy call goes unnoticed. Check the Rivendell link in Settings, Integrations."
        _queue(state, "call_blind", "call-review", "Call reviews", body, f"📞 Call reviews are off. {body}")


def on() -> bool:
    """Whether this machine watches somebody's calls."""
    cfg = _read("call_review.json")
    return bool(cfg.get("service_id") and cfg.get("identity"))


def tick(now: "float | None" = None) -> None:
    """One look. Does nothing until call_review.json says whose calls to watch."""
    now = now or time.time()
    if not on():
        return
    cfg = _read("call_review.json")
    from bridge import rivendell
    with _lock:
        state = _read("call_review_state.json")
    filed = set(state.get("cases") or {})

    def save() -> None:
        """No lock is held while the log is read or Telegram answers, so a case tapped meanwhile stays gone."""
        nonlocal filed
        with _lock:
            still = _read("call_review_state.json").get("cases") or {}
            state["cases"] = {k: v for k, v in (state.get("cases") or {}).items() if k in still or k not in filed}
            filed = set(state["cases"])
            _save(state)

    try:
        _look(cfg, state, now)
        state.pop("blind", None)
        # A warning still waiting (quiet hours, no network) is no longer true.
        state["unsent"] = [m for m in state.get("unsent") or [] if m["kind"] != "call_blind"]
    except rivendell.TasksError as e:
        _blind(state, now, e.code)       # its code, never its words: they can name an address
    except Exception as e:  # noqa: BLE001 - a line this can't read blinds it as much as a dead link does
        _blind(state, now, type(e).__name__)
    save()
    _deliver(state, now, save)


def take(token: str) -> "dict | None":
    """An Investigate tap: {prompt, cwd, title}, once. None when it was tapped before, or is too old."""
    with _lock:
        state = _read("call_review_state.json")
        case = (state.get("cases") or {}).pop(token, None)
        if case:
            _save(state)
    return case


def _loop() -> None:
    time.sleep(60)               # the Rivendell links connect first
    while True:
        try:
            tick()
        except Exception as e:  # noqa: BLE001 - one odd log line mustn't end the reviews
            print(f"[callreview] {type(e).__name__} at a look", file=sys.stderr)
        time.sleep(EVERY_S)


def boot() -> None:
    global _started
    if not _started:
        _started = True
        threading.Thread(target=_loop, daemon=True, name="callreview").start()
