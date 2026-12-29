"""The Butler's quiet marker: what it is, which turns may use it, and text without it.

A Butler's automatic check-in ends in QUIET when it has nothing for you. That is a word
between the model and the bridge, so no surface shows it. Hiding only the turns that said
nothing else wasn't enough: a check-in that wrote one public line and then the marker drew
"[butler:quiet]" as its Answer (2026-12-23).

The journal keeps what the model wrote. This is for reading it: only in a check-in's own
turn (follow_ids), and only where the marker is the first or last line by itself. In your
words, in another chat, in a quote or mid-sentence it is ordinary text. The clients do the
same in lib/butler.ts (hideQuiet), one copy each.

No bridge imports: store-level readers use this too.
"""

import re

QUIET = "[butler:quiet]"
# What a check-in did rather than said: lib/butler.ts MACHINERY, one copy each. Anything else keeps
# its turn on screen, a kind of card this list has never heard of included.
MACHINERY = frozenset(("tool", "tool_done", "thinking", "log", "background", "background_done", "background_set",
                       "permission_resolved", "question_answered", "secret_answered", "retry", "ratelimit", "resume",
                       "rule", "computer_state", "browser_mode", "quiet"))
FOLLOW_SENT_BY = "mystical:butler-follow"   # the turn the Butler gets when a child stops or asks
_RESUME = "⏮"                               # how every carry-on nudge starts (paths._RESUME)
_TAIL = re.compile(r"(?:\A|\n)[ \t]*" + re.escape(QUIET) + r"\s*\Z")
_HEAD = re.compile(r"\A\s*" + re.escape(QUIET) + r"[ \t]*(?:\r?\n|\Z)")


def strip(text) -> str:
    """A check-in's words without a marker standing on the first or last line."""
    text = text if isinstance(text, str) else ""
    if QUIET not in text:
        return text
    out = _HEAD.sub("", _TAIL.sub("", text))
    return text if out == text else out.strip()


def follow_ids(turns) -> set:
    """The check-ins among a chat's turns (oldest first: id, prompt, sent_by), with the turns
    that carried one on after a restart, a limit or an error: those are sent as a resume."""
    out, on = set(), False
    for t in turns:
        by = t["sent_by"]
        on = by == FOLLOW_SENT_BY or (on and by in (None, "", "mystical:resume")
                                      and (t["prompt"] or "").startswith(_RESUME))
        if on:
            out.add(t["id"])
    return out


def says_nothing(turn: dict, events: list, read) -> bool:
    """A finished check-in with nothing for you, which no chat draws: lib/butler.ts quietFollow.
    `events`: the whole turn's, as {type, seq}; `read`: seqs -> {seq: event}, asked for the words
    only when nothing else keeps the turn on screen."""
    if turn.get("sent_by") != FOLLOW_SENT_BY or turn.get("status") != "done":
        return False
    said = [e["seq"] for e in events if e["type"] in ("text", "result")]
    if not said or any(e["type"] not in MACHINERY for e in events if e["type"] not in ("text", "result")):
        return False
    got = list(read(said).values())
    words = [e.get(e["type"]) or "" for e in got]
    return (any(QUIET in w for w in words) and not any(e.get("is_error") for e in got)
            and not any(strip(w).strip() for w in words))


def follows(c, session_id: str) -> set:
    """follow_ids of a stored chat, on an open connection."""
    return follow_ids(c.execute("SELECT id, prompt, sent_by FROM turns WHERE session_id=? ORDER BY seq",
                                (session_id,)).fetchall())
