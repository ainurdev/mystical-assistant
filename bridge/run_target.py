"""Where a paired device's plain message runs: where its person saw it would, or nowhere.

`POST /local/run` starts a turn wherever the chat points once it gets to it. That is right on a
desktop's own page, and wrong for a phone: between what it showed and the start lie its network, a
relevance check of up to 25 seconds, the end of a background wait and a second machine. Moved in
between, a message meant for another machine ran on this one, one whose worktree was removed ran in
the main checkout, and one for a deleted chat went into another chat of that project. Every one
answered 200 (2026-12-27, tests/test_send_target.py). The last is refused on `run` too now (not_here).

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

What the message sets going by itself is held to the same target: its turn carried on after a
restart, a limit, a crash or a sign-in, and what a turn leaves for later in its chat (a goal's nudge,
a flow's step, a council fix, a wait, a check's verdict, a helper's report). Those start minutes or
hours on, with other turns in between. So each keeps its cause, the id of the turn it comes from: on
the goal, the flow, the council, the check, the helper and the queued prompt. The held turns are a
table (store.held_turns); a turn that isn't in it holds nothing. runner.start_streaming_job, which
all of them end in, asks follow_on() and compares again as for the message itself: same machine,
folder and branch (a new commit is fine), same pairing and level of the same device. If not, the turn
is refused in the chat's own words and starts nothing, and its goal waits as blocked. Each follow-on
is held for the next.

Asked before anything else: a refused start ends no background command, wait or title of another turn,
and one that comes while an answered turn's process is up leaves that be, says why there and is no turn
at all (runner._held_back). While the chat is at work, what a held turn left goes into that very turn
only, until it has answered, and only while its device still may (enters()). Not the place: a turn at
work isn't stopped by a move. Into any other turn it would lose whose it is, so it waits for a start of
its own. A check's verdict that was refused is `unheard` (check_waits.heard), never sent again by itself;
a goal's nudge blocks the goal with the reason, its last round too (goals.held_back).

The cause and not the chat: a turn somebody else sends runs where the chat points and is held to
nothing, and doesn't free a goal the message woke. What a person starts or presses is theirs: setting
or reopening a goal, answering a blocked one, sending a step's command, the FLOW and council buttons.
Work with a cause of its own stays free too, like a goal set at the desktop, also with a held turn in
between. For a resume that doesn't say what it resumes, any held turn that was cut since the last
finished one counts (store.held_cut): unclear is held.

Not carried on at all, as nobody could ask again: what a machine starts by itself for a message
another one passed on (`relayed`), since only that one knows the device; and a flow's steps that open
chats or a branch of their own (paths._go), which wait for a person.

Into another chat (pass_on). A helper a held turn starts, what it says to a helper, and a message it
sends to another chat get a cause of their own: the same target, plus the place of that chat (`own`) and
the turn it comes from (`turn`). Both places are compared, and that chat's turns are held in the same
way, so its resumes and checks are too. While `turn` is at work this is that turn's own doing: only its
device is asked about, not its place. The record belongs to the chat that gets the work, so it outlasts
the turn; with the first chat gone, nothing can be compared and it is refused. What can't be held is
refused in the tool's answer, before it leaves: work for a chat on another machine, whose own later
starts this one can't hold, and a message to another chat when nobody here can ask about the device.
shortcut: a Butler's tasks and its words to them carry no cause yet; that is its filing's to do
(pass_on, enqueue's and start_streaming_job's `cause`). A child that still runs isn't stopped by a move.

A message can also ask to run only if the chat's last turn, its settings and a design's pages are as they
were read (`only_if`, bridge/only_if.py). Then Bound.check asks that too, each time, and what the turn sets going
by itself in this chat is held to those settings as well (Kept.runs). Not what it gives to other chats.

No grant is added: who may send is what _via_owns and the node port's level say for `run`, asked
again at each check. A request another machine passed on (`relayed`) goes no further: one hop.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
import uuid
from contextlib import closing

from bridge import browser, config, git, node_client, node_trust, only_if, state, store, transcript_jsonl

V = 1
FEATURE = "run_target"          # in /node/info. It is about that machine alone: ask send-target per chat
# A device's words that aren't provably the owner's: delivered, but nobody's name (sender.who).
PAIRED = "mystical:paired"
STARTED_WAIT_S = 20             # a turn here: until its child is about to start
REMOTE_WAIT_S = 45              # on another machine, which waits as above itself
# Everything a plain message may bring. Any other field is refused, never dropped: a flow or BOLD
# starts steps later by itself, `agent` moves the chat to another login, a cwd or project here would
# be a claim, and a newer device may mean something by a word this version doesn't know.
FIELDS = frozenset(("session_id", "target", "prompt", "images", "model", "effort", "permission_mode", "pick_once",
                    "force", "style", "ponytail", "no_path", "said_ago"))
# And what the machine it came through adds. None of it grants anything: same_settings, sender_of.
RELAYED = frozenset(("relayed", "profile_id", "git_level", "butler_locks", "butler_tests", "auto", "sent_by"))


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


def not_here() -> Refused:
    """A paired device's `run` for a chat it can't have, or that isn't there: the same answer. 403, as a
    machine that passes its own chat's turn on makes a new session here on that, when somebody at its
    own page sent it (node_run._run)."""
    return Refused("no_chat", "run in a session this device made here", 403)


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


def _asker(via: "str | None") -> str:
    """The asking device as it is paired now, to compare. A digest: it is kept with the turn."""
    return hashlib.sha256(json.dumps(_device(via), sort_keys=True).encode()).hexdigest()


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


def _sees_folders(via: "str | None") -> bool:
    """Whether a device may list its chats, which says their folders. One at `run` may not: it knows
    the folder its chat was made in, and isn't told where that was moved to."""
    from bridge import node_peer
    return not via or node_peer.allowed((node_trust.peer(via) or {}).get("level") or "", "GET", "sessions")


def offer(chat: int, sid: str, via: "str | None", owns, relayed: bool = False, condition: bool = False) -> dict:
    """GET send-target's answer, with `only_if` when the device asked for one. Raises Refused."""
    got = _offer(chat, sid, via, owns, relayed)
    if condition:
        if relayed or not got["where"]["machine"]["here"]:
            raise only_if.elsewhere()
        got["only_if"] = only_if.offer(store.get_session(sid) or {})
    if not _sees_folders(via):
        got["where"]["folder"] = None
        if str(got["where"].get("project") or "").startswith("~"):      # a folder outside the projects one
            got["where"]["project"] = os.path.basename(got["where"]["project"])
    return got


def _offer(chat: int, sid: str, via: "str | None", owns, relayed: bool) -> dict:
    at = _look(chat, sid, via, owns, relayed)
    if not at.node:
        return {"target": {"v": V, "stamp": at.stamp(None)}, "where": at.where, "busy": busy(sid)}
    got = _ask_target(at)
    there, theirs = got["target"]["stamp"], got["where"]
    return {"target": {"v": V, "stamp": at.stamp(there), "there": there},
            "where": {**at.where, **{k: theirs.get(k) for k in ("project", "folder", "branch")}},
            "busy": busy(sid) or got.get("busy") is True}


def plain(body: dict) -> None:
    """Raises Refused for a body with more in it than a plain message."""
    if "only_if" in body and body.get("relayed") is True:
        raise only_if.elsewhere()
    known = FIELDS | RELAYED if body.get("relayed") is True else only_if.FIELDS if "only_if" in body else FIELDS
    if other := sorted(set(body) - known):
        raise Refused("not_plain", f"A message sent this way can't bring: {', '.join(other)}.", 400)
    if body.get("sent_by") not in (None, PAIRED):
        raise Refused("not_plain", "A message sent this way can't say who sent it.", 400)


def same_settings(body: dict, session: dict) -> None:
    """The chat's profile and git level, as the machine that passed the message on has them, are in
    force here already. `run` takes them over; a message that may yet be refused changes nothing."""
    from bridge import gitlevel
    pid, level = body.get("profile_id"), body.get("git_level")
    if pid and pid != session.get("profile_id") \
            or level and level != gitlevel.resolve(session["id"], session.get("project") or None)[0]:
        raise Refused("settings_changed", "This chat's profile or git level was changed on the desktop and isn't in force "
                      "on the machine it runs on yet. Nothing was sent. Send its next message from the desktop.")


class Bound:
    """A message held to one target, from its request to the start of its turn."""
    by_itself = False
    own, turn = None, ""        # Kept's, for work passed on to another chat
    only_if = None              # what else it depends on (bridge/only_if.py)
    began = ""                  # its own turn, once that is written
    cut = ""                    # Kept's: the very turn a resume carries on

    def __init__(self, chat: int, sid: str, target, via: "str | None", owns, relayed: bool = False):
        t = target if isinstance(target, dict) else {}
        self.stamp, self.there = t.get("stamp"), t.get("there")
        if t.get("v") != V or not isinstance(self.stamp, str) or not isinstance(self.there, (str, type(None))):
            raise Refused("bad_target", "The message doesn't say where it is for. Nothing was sent.", 400)
        self.chat, self.sid, self.via, self.owns, self.relayed = chat, sid, via, owns, relayed
        self.asker = None       # _asker as the message came in
        self.settle = None      # called once, when the last check let the child start: what must not outlive a refusal

    def check(self, cwd: "str | None" = None) -> _Look:
        """The chat as it is now, once it is all as it was shown; `cwd`: the folder its turn starts in.
        Raises Refused."""
        at = _look(self.chat, self.sid, self.via, self.owns, self.relayed)
        if at.stamp(self.there) != self.stamp or (cwd is not None and os.path.realpath(cwd) != at.folder):
            raise _changed()
        if self.only_if:
            if at.node:
                raise only_if.elsewhere()
            self.only_if.check(at.session, self.began)
        self.asker = self.asker or _asker(self.via)
        return at

    def depends(self, body: dict) -> None:
        """Take in the message's `only_if`, if it has one. Raises Refused."""
        if "only_if" in body:
            from bridge import node_peer
            self.only_if = only_if.OnlyIf(body, not self.via or node_peer.allowed(
                (node_trust.peer(self.via) or {}).get("level") or "", "POST", "chat/design"))

    def may_still_ask(self) -> bool:
        """The device has the pairing and level it asked with, and may send in that chat. Not where the chat
        runs: a turn at work isn't stopped by a move."""
        try:
            return _asker(self.via) == self.asker and bool(self.owns(self.sid))
        except Refused:
            return False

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

    def why(self, cwd: "str | None" = None) -> "str | None":
        """Why it may not start now, or None."""
        try:
            self.check(cwd)
            return None
        except Refused as e:
            return str(e)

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


class Kept(Bound):
    """A follow-on start in `sid`, held to the target of the message it comes from."""
    by_itself = True

    def __init__(self, hold: dict, sid: str):
        from bridge.dashboard import server     # lazy: it reaches the runner, which asks here
        via = hold.get("via")
        super().__init__(hold["chat"], hold["sid"], {"v": V, "stamp": hold["stamp"], "there": hold.get("there")}, via,
                         lambda s: server._via_owns(via, s), hold.get("relayed") is True)  # noqa: SLF001
        self.asker, self.own, self.turn = hold.get("asker"), hold.get("own"), hold.get("turn") or ""
        self.elsewhere = sid != (self.own[0] if self.own else hold["sid"]) or hold.get("v") != V
        self.runs = hold.get("runs")        # the settings that were approved with it (only_if.pin)
        self.now = None                     # them as last compared

    def check(self, cwd: "str | None" = None) -> _Look:
        try:
            at, on = None, _at_work(self.turn) if self.turn else None
            if on is None and self.relayed:
                raise Refused("held", "The message came through another machine, and only that one knows if its device may still ask.")
            if self.elsewhere:
                raise _changed()
            if on is None:
                at = super().check(None if self.own else cwd)
            elif not on.may_still_ask():
                raise _denied()
            if self.own:
                s = store.get_session(self.own[0])
                if not s or _place_of(s) != self.own[1] or (cwd is not None and os.path.realpath(cwd) != _folder_of(s)):
                    raise _changed()
            elif self.runs:
                if self.cut:
                    only_if.follows(self.sid, self.cut, self.began)
                self.now = only_if.holds(at.session, self.runs)
            return at
        except Refused as e:
            raise _held(e) from e

    def starts(self, model, effort, mode, slot, runtime) -> "str | None":
        """Why its turn may not start with these: a resume brings its own login and model."""
        if self.runs and not self.own and not (self.now and only_if.launches(self.now, model, effort, mode, slot, runtime)):
            return str(_held(Refused("run_changed", "It would have gone on with another mode, model or login than the message was approved with.")))
        return None

    def check_there(self, busy_ok: bool = False) -> _Look:
        try:
            return super().check_there(busy_ok)
        except Refused as e:
            raise _held(e) from e

    def send_there(self, body: dict, stopped, retry_s: float) -> dict:
        try:
            return super().send_there(body, stopped, retry_s)
        except Refused as e:
            raise (e if e.why in ("uncertain", "stopped") else _held(e)) from e


def _held(e: Refused) -> Refused:
    """That no, for something nobody just sent."""
    if e.why == "held":
        return e
    said = "Where this chat runs, or what that device may do, has changed." if str(e) == CHANGED \
        else str(e).split(" Nothing was sent.")[0]
    return Refused("held", f"Not carried on by itself: a paired device's message set this going. {said} "
                   f"Look at {'its settings' if e.why in ('run_changed', 'unverifiable') else 'where this chat runs'}, "
                   "then send a message to go on.")


def keep(sid: str, turn: str, target: Bound) -> None:
    """`turn` starts now, held by `target`, and so is what it sets going. Written before the turn is, so
    one that was cut can't be found without it."""
    target.began = turn
    runs = only_if.pin(target.only_if.now) if target.only_if else getattr(target, "runs", None) if not target.own else None
    store.set_held_turn(turn, sid, {"v": V, "chat": target.chat, "sid": target.sid, "via": target.via,
                                    "relayed": target.relayed, "stamp": target.stamp, "there": target.there,
                                    "asker": target.asker, **({"runs": runs} if runs else {}),
                                    **({"own": target.own, "turn": target.turn} if target.own else {})})


def _denied() -> Refused:
    return Refused("denied", "This device may not send here any more. Nothing was sent.", 403)


def _at_work(turn: str) -> "Bound | None":
    """What holds that turn, while it is at work and hasn't answered yet."""
    from bridge import runner
    job = runner.get_job(turn)
    if job is None or job.status != "running" or getattr(job, "answered_at", None):
        return None
    return getattr(job, "target", None)


def _folder_of(s: dict) -> str:
    return os.path.realpath(s.get("cwd") or _project_dir(str(s.get("project") or "")))


THERE = ("A paired device's message set this going, and work on another machine can't be held to where that message "
         "was shown to run. Nothing was sent there. Do it here, or tell the user to start it from the desktop.")


def _place_of(s: dict) -> str:
    """Where another chat of this machine runs, to compare. Raises Refused."""
    if _node_of(s):
        raise Refused("held", THERE)
    folder = _folder_of(s)
    if not os.path.isdir(folder):
        raise Refused("gone", "That chat's folder is gone. Nothing was sent.", 410)
    return hashlib.sha256(json.dumps([s["id"], s.get("created"), checkout(folder)], sort_keys=True).encode()).hexdigest()


def pass_on(turn: str, s: dict, helper: bool = False) -> str:
    """The cause for work the held turn `turn`, at work now, gives to chat `s`; "" when that turn isn't held.
    Raises Refused, for the tool's answer, when `s` couldn't be held to it. `helper`: a chat under this one,
    whose work is this turn's own while it lasts."""
    hold = store.held_turn(turn)
    if not hold:
        return ""
    from bridge import runner
    on = getattr(runner.get_job(turn), "target", None)
    if on is None or not on.may_still_ask():
        raise Refused("held", "The paired device whose message started this turn may not ask for this any more. Nothing was sent.")
    if hold.get("relayed") and not helper:
        raise Refused("held", "The message that started this turn came through another machine, so nobody here can ask later if "
                      "its device may still send. Nothing was sent. Tell the user to send it to that chat themselves.")
    cause = "to-" + uuid.uuid4().hex
    hold.pop("runs", None)          # the settings of this chat, not of that one
    store.set_held_turn(cause, s["id"], {**hold, "own": [s["id"], _place_of(s)], "turn": turn})
    return cause


def held_by(*turns: "str | None") -> str:
    """The first of these turns that is held, "" when none is: the cause to write on what they set going."""
    return next((t for t in turns if t and store.held_turn(t)), "")


def cause_now(sid: str, sent_by: "str | None", prompt: str) -> str:
    """The cause of an automatic prompt queued now by code that names none: the chat's newest turn."""
    from bridge import wakes
    return held_by(store.latest_turn_id(sid)) if wakes.automatic(sent_by, prompt) else ""


def waits(sid: str, cause: str) -> "str | None":
    """Why what `cause` set going in this chat may not go on now, or None."""
    hold = store.held_turn(cause)
    return Kept(hold, sid).why() if hold else None


def follow_on(sid: str, cause: "str | None", sent_by: "str | None", prompt: str, resume: bool = False) -> "Kept | None":
    """What holds a start that follows by itself from a held message. `cause` None: its caller doesn't
    say, which only what resumes a cut turn may."""
    named = cause is not None
    resume = resume or sent_by == "mystical:resume" or not sent_by and str(prompt or "").lstrip().startswith(_RESUMES)
    if not named and resume:
        cause = store.held_cut(sid) or store.latest_turn_id(sid)
    hold = store.held_turn(cause)
    if not hold:
        return None
    kept = Kept(hold, sid)
    if kept.runs and resume:
        if named or cause == store.latest_turn_id(sid):
            kept.cut = cause
        else:
            kept.runs = None        # a turn nearby and not the one that is resumed, which would have been named: its place alone, as ever
    return kept


def exact(turn: "str | None") -> dict:
    """{"cause": turn} for what resumes that very turn, when it is held to its settings; {} for any other,
    which stays as it is."""
    return {"cause": turn} if (store.held_turn(turn) or {}).get("runs") else {}


def not_resumed(job) -> bool:
    """A resume of such a turn that was refused: it is no "Resuming", and what waits goes on waiting."""
    return bool(getattr(getattr(job, "target", None), "by_itself", False) and job.target.runs and getattr(job, "refusal", None))


def no_start(job) -> str:
    """Why this start, one that followed by itself, was refused; "" when it ran or somebody sent it."""
    if not getattr(getattr(job, "target", None), "by_itself", False):
        return ""
    return str(getattr(job, "refused", None) or getattr(job, "refusal", None) or "")


def enters(cause: "str | None", job) -> bool:
    """Whether what `cause` left may go into the turn `job`, which is at work: any that isn't held, else only
    into `cause` itself, before it answered (then its process may be at somebody else's words). A word passed
    on to a helper: into the turn that the same turn gave it."""
    hold = store.held_turn(cause)
    if not hold:
        return True
    on = getattr(job, "target", None)
    same = on is not None and (job.id == cause or cause.startswith("to-") and on.turn == hold["turn"])
    return (same and job.status == "running" and not getattr(job, "answered_at", None)
            and on.may_still_ask())


def joins(cause: str, job_id: str) -> bool:
    """Whether a queued prompt may go into that answered turn, whose child lives on: any that isn't held,
    else only a turn held to the same target, while that stands."""
    from bridge import runner
    hold = store.held_turn(cause)
    if not hold:
        return True
    if hold.get("own"):
        return False
    job = runner.get_job(job_id)
    on = getattr(job, "target", None)
    return on is not None and on.stamp == hold["stamp"] and Kept(hold, hold["sid"]).why(getattr(job, "cwd", None)) is None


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
    """Who a device's message is from. It can only make itself less: nobody typed it (`auto`), or not
    provably the owner's (PAIRED). Only one of the owner's own devices at admin goes unnamed, as its
    words on `run` do. `via` stays with the message beside this (butler.user_spoke)."""
    from bridge import sender
    if body.get("auto") is True:
        return sender.relayed({"auto": True}, prompt)
    return None if not body.get("sent_by") and node_trust.continues_own_chats(node_trust.peer(via)) else PAIRED
