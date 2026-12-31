"""Whose ElevenLabs key a recording runs on, and the way to it when it is another machine's.

The one place that decides it. A chat's turns run on this machine or on a paired one (a node),
and a recording made for that chat runs on the key of the machine its turns run on:

  the node has a key           its key, under its limits, in its ledger
  it has none                  this machine's
  neither has one              refused, with the way to the setting
  it won't lend us its key     this machine's. Only the owner's own device at admin may record
                               there (dashboard/server.py _dictation holds that, over there), so a
                               teammate's machine or a lower level is no way to spend their key
  unreachable, or too old      this machine's, with a note that says so
  its key is refused, out of   refused, naming that machine. A cap that quietly moves the bill
  credit, over its limit, or   to another key is no cap, and an off switch is an answer
  voice input is off there

**No key travels.** The node mints a live recording's single-use token, and only that comes here
(the browser then talks to ElevenLabs itself). A batch recording's sound goes to the node, which
sends it on. Its words come back here and are kept nowhere.

**How it records stays this machine's** (dictation.HOW: live or not, language, words, fillers, clean-up): it
is the same microphone, the same message box and the same person, whichever chat is open, and the
node gets those settings with the request. What a voice may do (auto-send, questions,
permissions) never leaves or enters: those are read from this machine's file only, so no other
machine can turn on permission by voice here. What the node alone decides is what is spent: its
key, its limits, and whether voice input is on there.

**Picked once.** A recording on a node is named "<node>.<its id there>", so its end, its upload and
a second try go to the same machine without anything remembered here: a bridge that restarts
in between, or a page that reports late (lib/micdeps.ts sweep), still finds it. Only a start whose
answer never got back leaves its client with no more than the id it picked itself: `_picked` says
where that one went.
shortcut: `_picked` is in memory, so a restart right after a lost answer leaves that hold standing, as
with a crashed tab (dictation.py).

The phone app records the same way (`far`): it names the chat, and the machine it is paired with
decides here, as for its own dashboard, so a chat that runs on another machine uses that one's key.
One hop all the same: a machine that asks for another's chat sends how to record (`as`) and no chat,
and gets this machine's key and nothing further. Where nobody here has a key the phone asks the other
computers it is paired with itself (shared/dictation/keys.ts), and only for that reason.

A recording with its length told first (`need`: Telegram's voice messages in bridge/tgvoice.py, and one
a page or phone still has whole after its start failed) goes the same way. A machine from before that says so (no `files` in its state) and counts as too old.
"""

import json
import threading
import urllib.parse
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import NamedTuple

from bridge import dictation as d, node_client, node_mirror, node_run, node_trust, store


_picked: "dict[str, str]" = {}      # a client's own id -> "<node>.<its id there>", the latest hundred


class Place(NamedTuple):
    node: str = ""              # "" is this machine
    name: str = ""
    note: str = ""              # why it isn't the chat's own machine, when that is worth a line
    usage: "dict | None" = None


def node_of(session_id) -> str:
    """The paired machine this chat's turns run on; "" for this one, or for no chat."""
    s = store.get_session(session_id) if isinstance(session_id, str) and session_id else None
    return node_mirror.mirror_of(s) or node_run.current(s) if s else ""


def _ask(node: str, method: str, sub: str = "", body=None, query: str = "", timeout: float = 15) -> "tuple[int, dict]":
    """That machine's own voice route. Status 0: no answer came."""
    try:
        status, raw, _ = node_client.call(node, method, "/node/api/dictation" + (sub and "/" + sub), body, timeout, query)
        got = json.loads(raw)
    except node_client.NodeError:
        return 0, {}
    except (OSError, ValueError):
        return 0, {}
    # 401: it doesn't know this machine any more, or not over this network.
    return (0 if status == 401 else status), got if isinstance(got, dict) else {}


def _name(node: str) -> str:
    return str((node_trust.remote(node) or {}).get("name") or "") or node[:8]


def _away(name: str, here: str = "this computer") -> str:
    return f"{name} doesn't answer, so this uses {here}'s ElevenLabs key."


def _old(name: str, here: str = "this computer") -> str:
    return f"{name} runs an older Mystical, so this uses {here}'s ElevenLabs key."


def _refused(name: str, got: dict) -> d.DictationError:
    """What that machine refused with, in our own words and with its name. Its text isn't passed on:
    "Settings" in it would mean the settings over there."""
    code, there = str(got.get("code") or "refused"), f"in Settings ▸ Voice on {name}"
    if code == "limit":
        when = {"daily": " for today", "monthly": " for this month"}.get(str(got.get("limit")), "")
        left = got.get("left")
        words = (f"{name} has only {d._long(left)} of voice input left{when}, less than this recording. Raise the limit {there}."   # noqa: SLF001
                 if type(left) is int else f"{name}'s voice input limit{when} is used up. Raise it {there}.")
    elif code == "off":
        words = f"Voice input is off on {name}, where this chat runs. Turn it on {there}."
    elif code in d.WORDS:
        words = f"{name}'s ElevenLabs key: {d.WORDS[code]}"
    elif code in ("too_long", "done", "running", "lost", "gone"):
        words = f"{name}: {got.get('error')}"
    else:
        code, words = "refused", f"{name} refused the recording."
    return d.DictationError(code, words[:300], {"limit": 429, "gone": 404}.get(code, 409), where=name,
                            **{k: got[k] for k, t in (("limit", str), ("left", int)) if type(got.get(k)) is t})


def whose(session_id, here: str = "this computer", file: bool = False) -> Place:
    """The machine whose key a recording for this chat runs on (`file`: one with its length told first). Raises when that
    machine has a key and says no. `here`: what a note calls this machine."""
    node = node_of(session_id)
    r = node_trust.remote(node) if node else None
    # The level that machine gives us, as it last said. It checks again itself.
    if not r or r.get("level") not in (None, "admin"):
        return Place()
    name = _name(node)
    if not node_client.online(node):
        return Place(note=_away(name, here))
    status, got = _ask(node, "GET", timeout=5)
    if status == 403:
        return Place()
    if status == 404 or status == 200 and not got.get("files" if file else "lends"):
        return Place(note=_old(name, here))
    if status != 200:
        return Place(note=_away(name, here))
    if not got.get("key_set"):
        return Place()
    if not (got.get("settings") or {}).get("enabled"):
        raise _refused(name, {"code": "off"})
    return Place(node, name, usage=got.get("usage"))


def _how() -> dict:
    s = d.settings()
    return {k: s[k] for k in d.HOW}


def start(session_id=None, clean: bool = False, edit: bool = False, far: bool = False,
          rid: str = "", need: float = 0) -> dict:
    """Let a recording for this chat in: dictation.start(), on the key that whose() picks. With
    `where` ({id, name}) and that machine's `usage` when it isn't this one's, or a `note`. `far`: for
    the phone app, which reads this elsewhere and whose upload has to fit the node port. `rid`: the id
    it picked, so that it can end one whose answer got lost."""
    here = node_trust.node_name() if far else "this computer"
    if not d.settings()["enabled"]:
        return d.start(clean)                               # refuses, in its own words
    at = whose(session_id, here, bool(need))
    if at.node:
        there = uuid.uuid4().hex
        if isinstance(rid, str) and rid:
            while len(_picked) >= 100:
                _picked.pop(next(iter(_picked)), None)
            _picked[rid] = f"{at.node}.{there}"
        status, got = _ask(at.node, "POST", "start", {"clean": clean, "edit": edit, "as": _how(), "id": there,
                                                       **({"seconds": need} if need else {})})
        if status == 200 and got.get("id") == there:
            out = {k: got[k] for k in ("mode", "max_seconds", "bound_by", "sample_rate", "url", "leave_out", "clean_up") if k in got}
            return {**out, "id": f"{at.node}.{there}", "where": {"id": at.node, "name": at.name}, "usage": at.usage}
        if status == 0:
            # It may have let it in and be holding the time.
            threading.Thread(target=_ask, args=(at.node, "POST", "finish", {"id": there, "seconds": 0}), daemon=True).start()
            at = Place(note=_away(at.name, here))
        elif status == 403 or got.get("code") == "no_key":  # changed since it was asked
            at = Place()
        else:
            raise _refused(at.name, got)
    try:
        out = d.start(clean, rid=rid, edit=edit, lent=far, need=need)
    except d.DictationError as e:
        node = node_of(session_id)
        if e.code != "no_key" or not node_trust.remote(node):
            raise
        words = f"Neither {_name(node)}, where this chat runs, nor {here} has an ElevenLabs key to use."
        raise d.DictationError("no_key", f"{at.note and at.note.split(',')[0] + '. '}{words} Add one in Settings ▸ Voice{far and f' on {here}' or ''}.",
                               e.status) from None
    return {**out, "note": at.note} if at.note else out


def _split(rid) -> "tuple[str, str]":
    node, dot, theirs = rid.partition(".") if isinstance(rid, str) else ("", "", "")
    if not dot:
        return "", rid
    if not node_trust.remote(node):
        raise d.DictationError("gone", "No such recording", 404)        # unpaired since: nobody to tell
    return node, theirs


def finish(rid, seconds, left: bool = False) -> dict:
    """dictation.finish() on the machine that let it in."""
    if isinstance(rid, str) and not d._row(rid):         # noqa: SLF001 - one that fell back to this machine is here
        rid = _picked.get(rid, rid)
    node, theirs = _split(rid)
    if not node:
        return d.finish(rid, seconds, left)
    status, got = _ask(node, "POST", "finish", {"id": theirs, "seconds": seconds, **({"left": True} if left else {})})
    if status == 200:
        return got.get("usage") or {}
    if status == 0:                             # the page says it again later
        raise d.DictationError("node", f"{_name(node)} doesn't answer.", 503)
    raise _refused(_name(node), got)


def transcribe(rid, pcm: bytes, clean: bool = False, encoded: bool = False) -> dict:
    """dictation.transcribe() on the machine that let it in, with the `usage` there."""
    node, theirs = _split(rid)
    if not node:
        return {**d.transcribe(rid, pcm, clean, encoded=encoded), "usage": d.usage()}
    q = {"id": theirs, "as": json.dumps(_how(), separators=(",", ":")), **({"clean": "1"} if clean else {}),
         **({"file": "1"} if encoded else {})}
    # Longer than the machine itself waits for ElevenLabs, or its answer would come to nobody.
    wait = 2 * (d.ogg_seconds(pcm) or d.CEILING_S) if encoded else d.seconds_of(len(pcm))
    status, got = _ask(node, "POST", "transcribe", pcm, urllib.parse.urlencode(q), timeout=120 + wait)
    if status == 200 and isinstance(got.get("text"), str):
        return got
    if status in (0, 502) and got.get("code") not in d.WORDS and got.get("code") != "lost":
        raise d.DictationError("node", f"The connection to {_name(node)} broke before the text came back.", 503)
    raise _refused(_name(node), got)


def others() -> "list[dict]":
    """Each paired machine and what a chat on it records with, for Settings ▸ Voice."""
    def one(r: dict) -> dict:
        says = "no_access"
        if r.get("level") in (None, "admin"):
            status, got = _ask(r["id"], "GET", timeout=5) if node_client.online(r["id"]) else (0, {})
            says = ("no_access" if status == 403 else "old" if status == 404 or status == 200 and not got.get("lends")
                    else "away" if status != 200 else "none" if not got.get("key_set")
                    else "own" if (got.get("settings") or {}).get("enabled") else "off")
        return {"id": r["id"], "name": r.get("name") or r["id"][:8], "key": says}
    rs = node_trust.remotes()
    with ThreadPoolExecutor(max_workers=8) as ex:
        return list(ex.map(one, rs))
