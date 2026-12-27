"""A held message that runs only if the chat still is what its person read and said yes to.

run_target holds a paired device's message to a place. An offered review and feedback on a design need
more: the person said yes to a prompt that answers one finished turn, in one mode, on one login, about one
version of a page. Each of those can change on the desktop with the place unchanged: between the phone's
last look and the start another turn came and went, the chat was made looser and `send` ran it in that, or
it was made tighter and the mode sent along (`pick_once`) went over it, or a page was edited that the words
call "version 1" (#171's contract/projects, P22 to P24).

So `send` takes one more field, only when the device asks for it:

  GET  /local/send-target?session_id=&only_if=1   the same answer and `only_if`: {v, turn, at, runs}
  POST /local/send {..., permission_mode, pick_once: true, only_if: {v, turn, at, runs[, design]}}

  turn    the id of the chat's newest turn, null when it has none. Left out, the message is refused.
  at      that turn as it stood: it can go on under the same id (a restart carries it on).
  runs    how the next turn would run: profile, agent, login, model, mode, effort, style, tools, git level.
  design  {board, pages: [{name, version, hash}]} as POST chat/design gave them. Only for a device that
          may read boards. Without it the message is an offered review, which answers a turn that is done.

A device asks first, reads what it shows after, and sends the first answer back: a change in between is
then a refusal, never a page that shows one thing and a yes to another. `permission_mode` is the mode the
page showed. It has to be the chat's own, so it picks nothing: a tighter one set meanwhile refuses.

`at` and `runs` are digests with a key of this process, so they say nothing (a login's address could be
guessed from a plain one) and can only be compared. After a restart of Mystical none fits: look again.
A top-level field, as an older desktop refuses one it doesn't know (run_target.plain) and starts nothing.
Inside `target` it would be ignored. /node/info lists FEATURE.

Asked wherever run_target asks for the place (Bound.check): as the message comes in, before anything of
the chat is touched, with its slot held, and right before the child starts. It ends no background command
either: a turn whose process is up isn't finished.

What can't be compared is refused: a chat on another machine or a message one passed on (each would have to
answer for its own turns, and nothing keeps which of theirs is which of ours), another agent than Claude
(its login and default mode are its own), a login without an address, a chat of an editor's that wasn't
taken over yet (that changes its mode and profile at the start), and a page at an address.
shortcut: not seen are Claude Code's own settings files, a picture inside a page, and a comment edited since.

What such a turn sets going by itself in its chat keeps the settings too, on top of its place: a resume after a
crash, a limit, a sign-in or a restart, a check's verdict, a wait, a goal it woke. pin() is written with the
turn (run_target.keep), a digest with a salt of its own as _KEY is gone after a restart. holds() compares it
with the chat as it is by then, and launches() what the child is really started with, as a resume can bring a
login, a model or an effort of its own. Any difference refuses, a tighter mode too: nobody said yes to that
turn, and the old one would go over it. So the ladder moves no such turn to another login or model
(runner._maybe_auto_resume); it waits for its own. A resume also names the exact turn it carries on, which
has to be the chat's newest still (run_target.follow_on, follows())."""

import hashlib
import hmac
import json
import os

from bridge import accounts, config, design_board, gitlevel, profiles, store, tool_policy

V = 1
FEATURE = "send_only_if"
# What may come along. No model, effort, style or picture: the page the person read showed the chat's own.
FIELDS = frozenset(("session_id", "target", "prompt", "permission_mode", "pick_once", "force", "said_ago", "only_if"))
_KEY = os.urandom(32)


def _no(why: str, words: str, code: int = 409):
    from bridge.run_target import Refused       # it reaches this module
    return Refused(why, words, code)


def _bad(words: str):
    return _no("bad_condition", f"{words} Nothing was sent.", 400)


def elsewhere():
    return _no("elsewhere", "This chat runs on another machine, which can't check what you read. Nothing was sent. "
               "Start it on the desktop.")


def _unclear(words: str):
    return _no("unverifiable", f"{words} Nothing was sent. Start it on the desktop.")


def _seal(*what) -> str:
    return hmac.new(_KEY, json.dumps(what, sort_keys=True).encode(), hashlib.sha256).hexdigest()


def _runs(s: dict) -> dict:
    """How this chat's next turn runs, as runner.start_streaming_job takes it from the row."""
    if s.get("origin") in ("vscode", "terminal"):
        raise _unclear("This chat comes from an editor or a terminal, and its settings change with its first message here.")
    e = profiles.effective(s)
    if e["agent"] != profiles.CLAUDE:
        raise _unclear("This chat's agent keeps its own login and mode, which can't be checked.")
    login = accounts.identity(profiles.claude_slot(e))
    if not login["email"] or not login["usable"]:
        raise _unclear("This chat's login can't be checked, or is off or gone.")
    project = s.get("project") or None
    return {**{k: e[k] for k in ("profile_id", "agent", "account", "model", "effort", "style")},
            "mode": e["permission_mode"] or config.MINIAPP_PERMISSION_MODE, "login": login,
            "tools": profiles.tools_for(s), "policy": tool_policy._scopes(project, s),  # noqa: SLF001
            "git": gitlevel.resolve(s["id"], project)[0],
            "row": [s.get("autocompact"), s.get("fallback_policy"), bool(s.get("butler")),
                    bool((store.parse_job(s.get("job")) or {}).get("untrusted"))]}


def _turn(sid: str, began: str) -> "tuple[dict | None, str]":
    """The newest turn before this message's own, and its seal."""
    rows = store.newest_turns(sid, 2)
    if began:
        if not rows or rows[0]["id"] != began:
            raise _turned()
        rows = rows[1:]
    t = rows[0] if rows else None
    return t, _seal("at", sid, t and [t[k] for k in ("id", "seq", "status", "started", "elapsed")])


def _turned():
    return _no("turn_changed", "Something else happened in this chat since you looked. Nothing was sent. Look at it, then send again.")


def _finished(t: "dict | None") -> None:
    """Answered isn't over: while its process is up for a background command the row says running."""
    if t and t["status"] == "running":
        raise _no("busy", "This chat's last turn isn't over. Nothing was sent or put in line.")


def _digest(salt: str, now: dict) -> str:
    return hashlib.sha256(json.dumps([salt, now], sort_keys=True).encode()).hexdigest()


def pin(now: dict) -> list:
    """The settings a turn started with, to keep with it: only good for comparing."""
    salt = os.urandom(16).hex()
    return [salt, _digest(salt, now)]


def holds(s: dict, kept) -> dict:
    """The chat's settings, once they are those that were kept. Raises Refused."""
    now = _runs(s)
    if not isinstance(kept, list) or len(kept) != 2 or not all(isinstance(x, str) for x in kept) \
            or not hmac.compare_digest(_digest(kept[0], now), kept[1]):
        raise _no("run_changed", "The chat's mode, model, profile, login or tools aren't what the message was approved with.")
    return now


def launches(now: dict, model, effort, mode, slot, runtime=None) -> bool:
    """Whether a turn made with these runs as `now` says. No slot is the ambient login, which is the default one."""
    return not (runtime or "").startswith("acp:") \
        and [model or None, effort or None, mode or config.MINIAPP_PERMISSION_MODE, int(slot or accounts.DEFAULT_SLOT)] \
        == [now["model"], now["effort"], now["mode"], int(profiles.claude_slot(now) or accounts.DEFAULT_SLOT)]


def follows(sid: str, turn: str, began: str = "") -> None:
    """Nothing came after `turn`, which a resume carries on. Raises Refused."""
    rows = [r["id"] for r in store.newest_turns(sid, 2) if r["id"] != began]
    if rows[:1] != [turn]:
        raise _no("turn_changed", "Something else ran in this chat after the turn that was cut.")


def offer(s: dict) -> dict:
    """What a device sends back as `only_if`. Raises Refused."""
    t, at = _turn(s["id"], "")
    _finished(t)
    return {"v": V, "turn": t["id"] if t else None, "at": at, "runs": _seal("runs", s["id"], _runs(s))}


class OnlyIf:
    def __init__(self, body: dict, reads_boards: bool):
        c = body.get("only_if")
        if not isinstance(c, dict) or type(c.get("v")) is not int:
            raise _bad("The message doesn't say what it depends on.")
        if c["v"] != V:
            raise _no("unsupported", "This desktop's Mystical can't check what the message depends on. Nothing was sent.")
        if not {"v", "turn", "at", "runs"} <= set(c) <= {"v", "turn", "at", "runs", "design"}:
            raise _bad("The message says something else than the turn, the settings and the design it depends on.")
        self.turn, self.at, self.runs = c["turn"], c["at"], c["runs"]
        if not (self.turn is None or isinstance(self.turn, str) and self.turn) \
                or not all(isinstance(x, str) and x for x in (self.at, self.runs)):
            raise _bad("The message doesn't say which turn or settings it depends on.")
        self.mode = body.get("permission_mode")
        if not isinstance(self.mode, str) or not self.mode or body.get("pick_once") is not True:
            raise _bad("The message has to name the mode you saw, for this turn alone.")
        self.design = _design(c["design"]) if "design" in c else None
        if self.design and not reads_boards:
            raise _no("denied", "This device may not read designs here. Nothing was sent.", 403)
        if self.turn is None and not self.design:
            raise _bad("An offered review answers a turn, and the message names none.")
        self.now = None

    def check(self, s: dict, began: str = "") -> None:
        """The chat is as it was read. `began`: this message's own turn, once it has one. Raises Refused."""
        t, at = _turn(s["id"], began)
        if (t["id"] if t else None) != self.turn:
            _finished(t)
            raise _turned()
        _finished(t)
        if not hmac.compare_digest(at, self.at) or not self.design and t["status"] != "done":
            raise _turned()
        now = _runs(s)
        if now["mode"] != self.mode or not hmac.compare_digest(_seal("runs", s["id"], now), self.runs):
            raise _changed()
        self.now = now
        if self.design:
            _pages(s, *self.design)

    def starts(self, model, effort, mode, slot) -> None:
        """What the turn is about to be made with is what check() just compared, read a moment apart."""
        if not launches(self.now, model, effort, mode, slot):
            raise _changed()


def _changed():
    return _no("run_changed", "This chat's mode, model, profile, login or tools changed since you looked, or Mystical was "
               "restarted. Nothing was sent. Look at them, then send again.")


def _design(d) -> "tuple[str, list]":
    pages = d.get("pages") if isinstance(d, dict) and set(d) == {"board", "pages"} and isinstance(d["board"], str) else None
    if not isinstance(pages, list) or len(pages) > design_board.MAX_PAGES or not all(
            isinstance(p, dict) and set(p) == {"name", "version", "hash"} and isinstance(p["name"], str)
            and isinstance(p["hash"], str) and p["hash"] and (p["version"] is None or type(p["version"]) is int)
            for p in pages) or len({p["name"] for p in pages}) != len(pages):
        raise _bad("The message doesn't say which pages, and which version of each, it is about.")
    return d["board"], pages


def _pages(s: dict, board: str, pages: list) -> None:
    root = design_board.root_for(s)
    try:
        now = design_board.stand(root or "", board) if root else None
    except design_board.Refused:
        now = None
    for p in pages if now is not None else ():
        got = now.get(p["name"])
        if got and got.get("url"):
            raise _unclear(f"The page {p['name']} is at an address, so nobody can say if it still is what you saw.")
        if not got or got["hash"] != p["hash"] or p["version"] is not None and got["version"] != p["version"]:
            now = None
            break
    if now is None:
        raise _no("page_changed", "This design, or a page of it, changed since you looked. Nothing was sent. Look at it, then send again.")
