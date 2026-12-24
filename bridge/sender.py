"""Who wrote a message, you, Mystical, or nobody can say; and when it was said.

Delivery knows; the words don't. A finished run_checks went into the chat as an ordinary message
with no sender, and ten of the twelve newest "human messages" on one Butler board were test logs
(2026-12-24). So every delivery names its sender where it leaves (turns.sent_by, a steer event's
`sent_by`), pairing carries the name along, and the readers that treat words as yours ask here.

who() has three answers, because history from before that has no names:

  OWNER    a person's surface is named, or nothing is and the words carry no mark of the bridge's.
  MACHINE  another sender is named, or an unnamed message is provably Mystical's: a check report
           that equals the one rebuilt from the chat's own `checks` event, or has the complete
           fixed shape of a passing one with nothing added.
  UNSURE   unnamed, and starts like something Mystical writes, but it can't be proven: you may have
           pasted a report and typed under it. It is never evidence of what you want, and it still
           counts as "something newer was said", so an older answer isn't used over it.

A name always beats the words: a report you paste into the box is yours. A log pasted without the
bridge's opening mark is yours too, named or not.

When: a prompt that waited in a queue starts later than a correction you sent into the running
turn, so its start says nothing about which came last. `said_at` (turns.said_at, a steer event's) is
when the bridge took the message in: the queue item's `created`, else now. turns.started and
the event order stay what they were: what ran when. Two machines' clocks disagree, so between them it
travels as an age, or beside the sender's own `now`. Where nobody kept it, it is empty and stays
empty: such a message can't be shown to be the latest word (butler_memory).

Imports nothing of the bridge at load: the store's readers and the delivery paths both use it.
"""

import json
import math
import re
import time

OWNER, MACHINE, UNSURE = "owner", "machine", "unsure"

# "you" is the channel's name for you: a message to one agent, from the grid or the bot.
PEOPLE = ("dashboard", "miniapp", "telegram", "native", "you")
CHECKS_BY, AGENT_BY = "mystical:checks", "mystical:agent"
NOW = "now"        # said_at's default: taken in at this call. None is "nobody knows".
CHECKS = "⧖ Your checks finished. "
FROM_USER = "⇄ From the user, sent to you directly:"

_BRIDGE = ("[from the Butler", "[mystical]", "↺ Retro #")     # never taken for your words, as before this
_MARKED = re.compile(r"⧖|⏮|⇄|\[(?:goal|council)\b|\[from the chat \"|Mystical stopped what you were waiting on")
_COUNT = r"\d+ (?:passed|failed|skipped)"
_PASSING = re.compile(re.escape(CHECKS) + rf"`[^\n]+`: (?:{_COUNT}(?:, {_COUNT})*|exit code -?\d+)\."
                      r"(?: All \d+ failures were already known, none are new\.)?"
                      r"\nFull output: (?:[^\n]*checks-last\.log)?")
_TAG = re.compile(r"(?:mystical:[a-z][a-z-]{0,40}|browser)")


def person(sent_by) -> bool:
    return bool(sent_by) and sent_by in PEOPLE


def who(sent_by, text, checks=None) -> str:
    """OWNER, MACHINE or UNSURE. `checks()` gives the chat's own `checks` events, read only for an
    unnamed message that starts like a check report."""
    if sent_by:
        return OWNER if person(sent_by) else MACHINE
    text = str(text or "").strip()
    if text.startswith(_BRIDGE):
        return MACHINE
    if text.startswith(FROM_USER):
        return OWNER
    if text.startswith(CHECKS) and _is_report(text, checks):
        return MACHINE
    return UNSURE if _MARKED.match(text) else OWNER


def _is_report(text: str, checks) -> bool:
    if _PASSING.fullmatch(text):
        return True
    from bridge.gateway_tools import _describe_checks  # local import: the tools reach the runner
    for ev in checks() if checks else ():
        try:
            if text == (CHECKS + _describe_checks(ev)).strip():
                return True
        except (KeyError, TypeError):
            continue        # an event of another shape proves nothing
    return False


def checks_of(c, session_id: str):
    """who()'s `checks` for a stored chat, on an open connection; read once, when first asked."""
    got: list = []
    done = False

    def read() -> list:
        nonlocal done
        if not done:
            done = True
            got.extend(json.loads(r[0]) for r in c.execute(
                "SELECT payload FROM events WHERE session_id=? AND type='checks'", (session_id,)))
        return got
    return read


def words(text) -> str:
    """Your words without the channel's envelope around them."""
    text = str(text or "")
    bare = text.lstrip()
    return bare[len(FROM_USER):].lstrip() if bare.startswith(FROM_USER) else text


def relayed(body: dict, text: str = "") -> "str | None":
    """The sender a paired machine names for what it forwards. One from before it named them says
    only `auto`, when nobody typed it; None when it says nothing, and the words have to do."""
    tag = body.get("sent_by")
    if isinstance(tag, str) and (tag in PEOPLE or _TAG.fullmatch(tag)):
        return tag
    if body.get("auto") is True:
        # A resume keeps its own name: a check-in's quiet marker is followed through it (butler_quiet).
        return "mystical:resume" if text.lstrip().startswith("⏮") else "mystical:auto"
    return None


def _number(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def stamp(said_at=NOW) -> "float | None":
    return time.time() if said_at == NOW else (said_at if _number(said_at) and said_at > 0 else None)


def ago(said_at) -> dict:
    """`said_at` for a request to another machine, measured as it leaves."""
    return {"said_ago": round(max(0.0, time.time() - said_at), 3)} if said_at else {}


def from_ago(body: dict) -> "float | None":
    """And back, on this machine's clock. None from a machine that doesn't say: it may have queued it."""
    age = body.get("said_ago")
    return time.time() - age if _number(age) and age >= 0 else None


def here(said_at, their_now) -> "float | None":
    """A time another machine stored, on this one's clock, given what its clock read as it answered."""
    if not (_number(said_at) and _number(their_now)):
        return None
    return min(time.time(), said_at + time.time() - their_now)
