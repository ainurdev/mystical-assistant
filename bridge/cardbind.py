"""Which card an answer is for: one string that names a waiting card and all it asks.

A request id alone doesn't. Codex and ACP agents number requests per connection (`cx-1` is in
every Codex turn), so an answer to a card drawn a minute ago can land on another one: a later turn's,
or one with another command under the same id. of(job, entry) covers the job (one turn), the request,
its kind and everything the card says. A client sends back what it was given, as `reply`, and the
job compares it while it takes the card (runner.Job.respond's `expect`), so nothing fits in between.

It says what was answered, never who may: anyone who can see the card can have it. Who may is
dashboard/server.py's _via_owns and _via_may_reply.

It is also how a client learns that this machine checks it: a card without one can't be answered that
way. A turn on a paired machine (bridge/node_run.py) has one only if that machine gave its own, which
goes back with the answer and is checked there too. An older machine gives none, and would have
ignored it.

Not in it: the parts of a card that change while it waits (its explanation, when it came).
"""

import hashlib
import json

from bridge import askcmd

KINDS = ("question", "permission")   # others (a secret, a sign-in) are answered in the chat
_MOVES = ("at", "explain")


def of(job, entry: dict) -> str:
    """The card's `reply`, or "" when it can't be answered this way."""
    rid = str(entry.get("request_id") or "")
    if entry.get("kind") not in KINDS or not rid or rid.startswith("bg:"):
        return ""
    if getattr(job, "node", "") and not entry.get("reply"):
        return ""
    says = {k: v for k, v in askcmd.public(entry).items() if k not in _MOVES}
    if isinstance(says.get("cmd"), dict):
        says["cmd"] = {k: v for k, v in says["cmd"].items() if k != "explain"}
    says["options"] = entry.get("options")     # what an ACP agent's Allow picks from
    raw = json.dumps([str(getattr(job, "id", "")), says], sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8", "surrogatepass")).hexdigest()


def fits(job, entry: dict, expect: "str | None") -> bool:
    """Whether `entry` is the card the answer was for. None: the caller named the request alone."""
    return expect is None or bool(expect) and of(job, entry) == expect


def public(job, entry: dict) -> dict:
    """askcmd.public with this machine's `reply` on it, never the one another machine gave."""
    card = {k: v for k, v in askcmd.public(entry).items() if k != "reply"}
    got = of(job, entry)
    return {**card, "reply": got} if got else card
