"""Where a paired device's plain message runs: where its person saw it would, or nowhere.

`POST /local/run` starts a turn wherever the chat points once it gets to it. That is right on a
desktop's own page, and wrong for a phone: between what it showed and the start lie its network, a
relevance check of up to 25 seconds, the end of a background wait and a second machine. Moved in
between, a message meant for another machine ran on this one, one whose worktree was removed ran in
the main checkout, and one for a deleted chat went into another chat of that project. Every one
answered 200 (2026-12-27, tests/test_send_target.py).

So, two routes of their own (dashboard/server.py _send_target, _send):

  GET  /local/send-target?session_id=   where a message to this chat would run now: `where`, to
       show, and `target`, to send back as it is.
  POST /local/send {session_id, target, prompt, ...}   runs it there, or answers why not.

Routes and not a field on `run`, as an older Mystical ignores a field it doesn't know and runs the
prompt anyway. It has neither route, so it answers 403 or 404 and starts nothing.

A target says nothing this machine acts on. It is a digest of what this machine itself knows
(_look): the chat, the asking device's pairing and level, its Butler task's attempt, and the
checkout with its branch, or the paired machine with the chat's session there. Only a comparison is
made with it, so a made-up one can only fail. A chat on another machine has that machine's own
digest inside (`there`), which goes back to it: each machine answers for its own folder.

Compared again (Bound.check): when the request comes in, in runner.start_streaming_job before it
touches the chat, once the chat's slot is held, once the folder is picked, and right before the
child starts. On another machine: before anything goes there, and by that machine the same way.
After the first check nothing falls back: not to another folder, session or machine, not into a
turn that runs, not as the answer to a question it waits on, not into the queue.
shortcut: the child opens the path a moment after the last check; closing that needs an open
folder handed to it, which Claude Code doesn't take.

What follows from the message by itself is held to the same place: its turn carried on after a
restart, a crash, a usage limit or a sign-in, and what it leaves for later in its chat (a goal's
nudge, a flow's step, a council fix, a wait, a check's verdict, a helper's report). Those start
minutes or hours on, through the queue or not, wherever the chat points by then. So the place is
kept with the turn (keep), and runner.start_streaming_job, which all of them end in, asks follow_on:
moved, or its device shut out, the turn is refused in the chat's own words and starts nothing. One
gate, as each of those starts would else need its own. The branch may differ by then: a turn makes
them. Each follow-on keeps the place for the next. A turn anyone else sends ends the hold: that one
says where the chat runs now. Not held: starts with a reason of their own (wakes.automatic says
which are not), like a Butler's own follow-ups on its tasks, and other chats this one starts.
shortcut: moved by Mystical itself counts as moved, so a flow's build, which takes the chat to a
branch of its own, waits for a person; keep the new place there once that bites.

No grant is added: who may send is what _via_owns and the node port's level say for `run`, asked
again at each check. A request another machine passed on (`relayed`) goes no further: one hop.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from contextlib import closing

from bridge import browser, config, git, node_client, node_trust, state, store, transcript_jsonl

V = 1
FEATURE = "run_target"          # in /node/info. It is about that machine alone: ask send-target per chat
# A device's words that aren't provably the owner's: delivered, but nobody's name (sender.who).
PAIRED = "mystical:paired"
STARTED_WAIT_S = 20             # a turn here: until its child is about to start
REMOTE_WAIT_S = 45              # on another machine, which waits as above itself
# Everything a plain message may bring. Any other field is refused, never dropped: a flow or BOLD
# starts steps later by itself, a cwd or project here would be a claim, and a newer device may
# mean something by a word this version doesn't know.
FIELDS = frozenset((
    "session_id", "target", "relayed", "prompt", "images", "model", "effort", "permission_mode", "pick_once",
    "force", "style", "ponytail", "no_path", "agent", "profile_id", "git_level", "butler_locks", "butler_tests",
    "auto", "sent_by", "said_ago"))


class Refused(Exception):
    """Nothing was started for this message. `why` is for the device, the words for its person."""

    def __init__(self, why: str, words: str, code: int = 409):
        super().__init__(words)
        self.why, self.code = why, code

    def body(self) -> dict:
        return {"error": str(self), "why": self.why}


CHANGED = "Where this chat runs has changed. Nothing was sent. Look at where it runs now, then send again."


def _changed() -> Refused:
    return Refused("target_changed", CHANGED)


def _busy() -> Refused:
    return Refused("busy", "This chat is in a turn. Nothing was sent or put in line.")


# ── what this machine knows ──────────────────────────────────────────────────


def _project_dir(project: str) -> str:
    return os.path.realpath(os.path.expanduser(project) if project.startswith("~")
                            else os.path.join(config.BASE_PATH, project.lstrip("/")))


def _usable(path: str) -> str:
    """The real folder, one Mystical may work in now (bridge/roots.py). Raises Refused."""
    real = os.path.realpath(path)
    if not browser.within_base(real):
        raise Refused("outside", "Mystical may not work in this chat's folder any more. Nothing was sent.", 403)
    if not os.path.isdir(real):
        raise Refused("gone", "This chat's folder is gone. Nothing was sent.", 410)
    return real


def checkout(cwd: str) -> dict:
    """What tells this checkout from another one at the same path, and its branch (its commit when on
    none). Inodes, as a folder can be made again; a worktree's `.git` file's time too, as an inode
    can be handed out again. Raises Refused when git can't say."""
    try:
        out = {"cwd": os.path.realpath(cwd), "ino": os.stat(cwd).st_ino}
        rc, said, err = git._run(cwd, "rev-parse", "--path-format=absolute", "--git-dir",  # noqa: SLF001
                                 "--git-common-dir", "--show-toplevel")
        if rc == 128:
            return {**out, "git": None, "head": ""}       # no repository
        if rc:
            raise OSError(err)
        tree, common, top = said.splitlines()[:3]
        rc, head, err = git._run(cwd, "symbolic-ref", "-q", "HEAD")  # noqa: SLF001
        if rc == 1:
            rc, head, err = git._run(cwd, "rev-parse", "HEAD")  # noqa: SLF001
        if rc:
            raise OSError(err)
        dot = os.path.join(top, ".git")
        return {**out, "git": [tree, os.stat(tree).st_ino, common, os.stat(common).st_ino, top,
                               os.stat(dot).st_mtime_ns if os.path.isfile(dot) else 0], "head": head.strip()}
    except (OSError, ValueError) as e:
        raise Refused("unverified", "This chat's folder can't be checked now. Nothing was sent.") from e


def _device(via: "str | None") -> "dict | None":
    """The asking device's pairing as nodes.json has it now. The port asked when the request came in."""
    if not via:
        return None
    from bridge import node_peer
    p = node_trust.peer(via) or {}
    if not p or p.get("network") == "off" or not node_peer.allowed(p.get("level"), "POST", "send"):
        raise Refused("denied", "This device may not send here any more. Nothing was sent.", 403)
    return {k: p.get(k) for k in ("id", "paired", "invite", "kind", "level")}


def _task(sid: str) -> "list | None":
    """The Butler task this chat is the current attempt of: queued again, it has another chat."""
    from bridge import butler
    t = butler.task_of(sid)
    return [t["id"], t["butler"], t["state"] == "cancelled"] if t else None


def _shared(node: str, there: str, sid: str) -> bool:
    """Whether another chat here has that same session there."""
    from bridge import node_run
    with closing(store._connect()) as c:  # noqa: SLF001
        rows = c.execute("SELECT id, node FROM sessions WHERE id<>? AND instr(node, ?)>0", (sid, there)).fetchall()
    return any(node_run.meta(dict(r))["remote"].get(node) == there for r in rows)


def _node_of(s: dict) -> str:
    """The machine this chat's turns run on, "" for this one. A row nobody can read is no "here"."""
    from bridge import node_run
    raw = s.get("node")
    if not raw:
        return ""
    try:
        m = json.loads(raw)
    except (TypeError, ValueError):
        m = None
    if not isinstance(m, dict) or not isinstance(m.get("id", ""), str):
        raise Refused("unverified", "It isn't clear which machine this chat runs on. Nothing was sent.")
    return node_run.current(s)


class _Look:
    """One look at a chat: its row, the evidence, and what to show. `folder` here, or `node` and `there`
    (the chat's session on it) on another machine."""
    __slots__ = ("session", "evidence", "where", "folder", "node", "there")

    def stamp(self, inside: "str | None") -> str:
        raw = json.dumps([V, self.evidence, inside], sort_keys=True)
        return hashlib.sha256(raw.encode()).hexdigest()


def _look(chat: int, sid: str, via: "str | None", owns, relayed: bool) -> _Look:
    from bridge import node_run, team
    device, s = _device(via), store.get_session(sid) if sid else None
    if not s or s["chat_id"] != chat:
        raise Refused("no_chat", "This chat isn't there any more. Nothing was sent.", 404)
    if str(s.get("origin") or "").startswith("mirror:"):
        raise Refused("copy", "This is a copy of another machine's chat. Nothing was sent.", 403)
    if not owns(sid):
        raise Refused("denied", "This device may not send in this chat. Nothing was sent.", 403)
    if why := team.refusal(s.get("origin")):
        raise Refused("read_only", why, 403)
    out, node, project = _Look(), _node_of(s), str(s.get("project") or "")
    out.session, out.node, out.folder, out.there = s, node, None, None
    who = {"chat": [sid, s.get("created")], "device": device, "task": _task(sid), "project": project}
    where = {"machine": {"id": node_trust.node_id(), "name": node_trust.node_name(), "here": True},
             "project": project, "butler": bool(s.get("butler"))}
    if node:
        if relayed:
            raise Refused("one_hop", "This chat runs on a third machine. Nothing was sent.", 403)
        r = node_trust.remote(node)
        if not r:
            raise Refused("unpaired", "This chat runs on a machine that isn't paired any more. Nothing was sent.")
        m = node_run.meta(s)
        out.there = m["remote"].get(node)
        if not isinstance(out.there, str) or not out.there:
            raise Refused("no_session_there", "This chat hasn't run on that machine yet. Send its first message there from the desktop.")
        if _shared(node, out.there, sid):
            raise Refused("unverified", "Two chats here share one on that machine. Nothing was sent.")
        out.evidence = {**who, "node": [node, r.get("paired"), r.get("fingerprint")], "there": out.there,
                        "there_at": [node_run.remote_of(s)[1], (m.get("cwd") or {}).get(node)]}
        out.where = {**where, "machine": {"id": node, "name": r.get("name") or node[:8], "here": False}}
        return out
    if node_run.is_remote_project(project):
        raise Refused("unverified", "This chat's project is on another machine only. Nothing was sent.")
    own = _usable(_project_dir(project))       # its project may be shut while a folder of it still opens
    cwd = s.get("cwd")
    if not cwd and s.get("claude_session_id"):      # as runner._finalize_run_context finds it
        path = transcript_jsonl.find_transcript(s["claude_session_id"])
        cwd = transcript_jsonl.recover_cwd(path) if path else None
    out.folder = _usable(cwd or own)
    place = checkout(out.folder)
    out.evidence = {**who, "place": place}
    out.where = {**where, "folder": out.folder, "branch": place["head"].removeprefix("refs/heads/")}
    return out


def refuse_busy(sid: str) -> None:
    if busy(sid):
        raise _busy()


def busy(sid: str) -> bool:
    """In a turn, also one that waits on you. Not one that only waits on background commands: a new
    message ends that wait, as everywhere (runner.end_bg_wait)."""
    from bridge import runner
    if not state.is_running(sid):
        return False
    j = runner._latest_jobs().get(sid)  # noqa: SLF001
    return not (j is not None and j.bg_waiting())


# ── the other machine ────────────────────────────────────────────────────────


def _ask(node: str, method: str, path: str, body: "dict | None" = None, query: str = "", timeout: float = 60) -> dict:
    """The other machine's answer. Raises Refused with its own `why`, or NodeError when nobody can say
    what became of the request."""
    status, data, _ = node_client.call(node, method, "/node/api/" + path, body, timeout=timeout, query=query)
    try:
        got = json.loads(data)
    except ValueError:
        got = None
    got = got if isinstance(got, dict) else {}
    if status < 400:
        return got
    why = got.get("why")
    if status == 401:
        raise Refused("unpaired", "That machine doesn't let this one in now. Nothing was sent.")
    if isinstance(why, str) and why != "uncertain":
        raise Refused(why, str(got.get("error") or CHANGED), status if status < 500 else 409)
    if status in (403, 404):
        raise Refused("unsupported", "That machine's Mystical can't check where a message runs. Update it, or send from the desktop.")
    if status < 500:
        raise Refused("denied", str(got.get("error") or f"That machine answered {status}. Nothing was sent."), status)
    raise node_client.NodeError(str(got.get("error") or f"HTTP {status}"), status)


def _ask_target(at: _Look) -> dict:
    from urllib.parse import urlencode
    try:
        got = _ask(at.node, "GET", "send-target", query=urlencode({"session_id": at.there, "relayed": 1}), timeout=15)
    except node_client.NodeError as e:
        raise Refused("unreachable", f"{at.where['machine']['name']} doesn't answer. Nothing was sent.", 503) from e
    t, where = got.get("target"), got.get("where")
    if not isinstance(t, dict) or t.get("v") != V or not isinstance(t.get("stamp"), str) or not isinstance(where, dict):
        raise Refused("unsupported", "That machine's Mystical can't check where a message runs. Nothing was sent.")
    if at.where["butler"] and not where.get("butler"):
        raise Refused("not_butler", "This chat is no Butler on that machine. Nothing was sent.")
    return got


# ── the two routes ───────────────────────────────────────────────────────────


def offer(chat: int, sid: str, via: "str | None", owns, relayed: bool = False) -> dict:
    """GET send-target's answer. Raises Refused."""
    at = _look(chat, sid, via, owns, relayed)
    if not at.node:
        return {"target": {"v": V, "stamp": at.stamp(None)}, "where": at.where, "busy": busy(sid)}
    got = _ask_target(at)
    there, theirs = got["target"]["stamp"], got["where"]
    return {"target": {"v": V, "stamp": at.stamp(there), "there": there},
            "where": {**at.where, **{k: theirs.get(k) for k in ("project", "folder", "branch")}},
            "busy": busy(sid) or got.get("busy") is True}


def _but_head(e: "dict | None") -> dict:
    e = e or {}
    return {**e, "place": {**(e.get("place") or {}), "head": ""}}


class Bound:
    """A message held to one target, from its request to the start of its turn."""

    def __init__(self, chat: int, sid: str, target, via: "str | None", owns, relayed: bool = False):
        t = target if isinstance(target, dict) else {}
        self.stamp, self.there = t.get("stamp"), t.get("there")
        if t.get("v") != V or not isinstance(self.stamp, str) or not isinstance(self.there, (str, type(None))):
            raise Refused("bad_target", "The message doesn't say where it is for. Nothing was sent.", 400)
        self.chat, self.sid, self.via, self.owns, self.relayed = chat, sid, via, owns, relayed
        self.seen: "dict | None" = None

    def check(self, cwd: "str | None" = None) -> _Look:
        """The chat as it is now, once it is all as it was shown; `cwd`: the folder its turn starts in.
        Raises Refused."""
        at = _look(self.chat, self.sid, self.via, self.owns, self.relayed)
        if at.stamp(self.there) != self.stamp or (cwd is not None and os.path.realpath(cwd) != at.folder):
            raise _changed()
        self.seen = at.evidence
        return at

    def check_there(self, busy_ok: bool = False) -> _Look:
        """check(), and the other machine says the same of its part. It starts nothing. `busy_ok`: a
        turn there may still be letting go of its slot, which send_there waits for."""
        at = self.check()
        if at.node:
            got = _ask_target(at)
            if got["target"]["stamp"] != self.there:
                raise _changed()
            if got.get("busy") is True and not busy_ok:
                raise _busy()
        return at

    def moved(self) -> bool:
        """At the end of the turn: whether its chat points elsewhere now. Not its branch: a turn may
        well make one."""
        try:
            now = _look(self.chat, self.sid, self.via, self.owns, self.relayed).evidence
        except Refused:
            return True
        return self.seen is None or _but_head(now) != _but_head(self.seen)

    def send_there(self, body: dict, stopped, retry_s: float) -> dict:
        """The message to the machine it is for, once: {job_id, ...}. Only a busy answer is asked again,
        for a turn there that is letting go of its slot; that answer means nothing was started."""
        until = time.time() + retry_s
        while True:
            at = self.check()
            if stopped():
                raise Refused("stopped", "Stopped before it was sent.")
            try:
                got = _ask(at.node, "POST", "send", {
                    **body, "session_id": at.there, "target": {"v": V, "stamp": self.there}, "relayed": True})
            except Refused as e:
                if e.why != "busy" or time.time() >= until:
                    raise
                time.sleep(0.5)
                continue
            except node_client.NodeError as e:
                raise _uncertain(at) from e
            if not isinstance(got.get("job_id"), str) or not got["job_id"]:
                raise _uncertain(at)
            return got


_RESUMES = "⏮"        # recovery's, limits' and the ladder's prompts name no sender


class Kept:
    """A follow-on start, held to where the message it comes from ran."""

    def __init__(self, had: dict):
        self.had = had

    def check(self, cwd: "str | None" = None) -> _Look:
        """The chat as it is now, once it is where the message ran. Raises Refused, in words for the chat."""
        try:
            return self._same(cwd)
        except Refused as e:
            raise Refused("held", f"Not carried on by itself: {str(e).removesuffix(' Nothing was sent.')} "
                          "Look at where this chat runs, then send a message to go on.") from e

    def _same(self, cwd: "str | None") -> _Look:
        h = self.had
        from bridge.dashboard import server     # lazy: it reaches the runner, which asks here
        at = _look(h["chat"], h["sid"], h["via"], lambda s: server._via_owns(h["via"], s), h["relayed"])  # noqa: SLF001
        if not h.get("seen") or _but_head(at.evidence) != _but_head(h["seen"]) \
                or (cwd is not None and os.path.realpath(cwd) != at.folder):
            raise Refused("held", "Where this chat runs has changed.")
        return at

    def moved(self) -> bool:
        return self.why() is not None

    def why(self, cwd: "str | None" = None) -> "str | None":
        """Why it may not start, or None."""
        try:
            self.check(cwd)
            return None
        except Refused as e:
            return str(e)


def _key(sid: str) -> str:
    return f"held_turn:{sid}"


def keep(sid: str, turn: str, target: "Bound | Kept") -> None:
    """`turn` starts now, held by `target`: what follows from it is held too. Written before the turn
    is, so a turn that was cut can't be found without it."""
    had = target.had if isinstance(target, Kept) else {
        "chat": target.chat, "sid": target.sid, "via": target.via, "relayed": target.relayed, "seen": target.seen}
    store.set_setting(_key(sid), json.dumps({**had, "turn": turn}))


def follow_on(sid: str, sent_by: "str | None", prompt: str, resume: bool = False) -> "Kept | None":
    """For a start that follows by itself from a held message, the chat's newest turn: its hold."""
    from bridge import wakes
    if not (resume or wakes.automatic(sent_by, prompt) or not sent_by and str(prompt or "").lstrip().startswith(_RESUMES)):
        return None
    raw = store.get_setting(_key(sid))
    had = json.loads(raw) if raw else None
    return Kept(had) if had and had["turn"] == store.latest_turn_id(sid) else None


def _uncertain(at: _Look) -> Refused:
    """The one case in which it may have run."""
    return Refused("uncertain", f"No answer from {at.where['machine']['name']}: the message may have arrived. "
                   "Look at the chat before you send it again.", 502)


def outcome(job, wait_s: float) -> bool:
    """Whether the turn's child, here or there, was started; False while that isn't known yet.
    Raises Refused when it won't be."""
    until = time.monotonic() + wait_s
    while not job.placed.wait(0.05):
        if job.exited.is_set() and not job.placed.is_set():
            raise job.refused or Refused("not_started", job.error_msg or "The turn didn't start.")
        if time.monotonic() >= until:
            return False
    if job.refused:
        raise job.refused
    return True


def sender_of(body: dict, prompt: str, via: str) -> "str | None":
    """Who a device's message is from. The names of this machine's own surfaces are never its to claim,
    and only one of the owner's own devices at admin goes unnamed, as its words on `run` do. `via` stays
    with the message beside this (butler.user_spoke)."""
    from bridge import sender
    tag = sender.relayed(body, prompt)
    if tag and not sender.person(tag):
        return tag
    return None if node_trust.continues_own_chats(node_trust.peer(via)) else PAIRED
