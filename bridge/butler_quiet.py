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


def follows(c, session_id: str) -> set:
    """follow_ids of a stored chat, on an open connection."""
    return follow_ids(c.execute("SELECT id, prompt, sent_by FROM turns WHERE session_id=? ORDER BY seq",
                                (session_id,)).fetchall())
