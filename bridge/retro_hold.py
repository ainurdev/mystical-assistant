"""Holds a paired device's exact Retro to who sent it and where it was sent, until its turn starts.

butler/retro/send answers once the Retro is claimed, but its message to the Butler can wait in the queue
behind a long turn, also over a restart. The queue starts a prompt wherever the chat points by then,
with this machine's own say: moved to another folder or machine, on another branch, its folder gone (then
in the project's main one), or the device removed, it went all the same, and the device had been told
"sent" (2026-12-27). So a submit that came through the node port writes down what it was accepted
for (take), in the transaction that claims the Retro:

  the device: its pairing, kind and level, and that it may send to this Butler
  the Retro: its Butler, the very text, and the hash of each picture
  the place: this machine, the folder and checkout, and the branch (the commit when on none)

All of it is compared again (Hold.check) when the queue wants to start it, with the chat's slot held, once
the folder is picked, and last before the agent's process starts; or before it is folded into a turn
that runs, which must be in that folder. A new commit on the branch is fine. Anything else, or
anything that can't be read: it isn't sent, its row in the queue fails and says why, and so does
the receipt. Never another folder, and never this machine's own say in place of the device's. The cards and
decisions were done when it was submitted, and aren't done again.
shortcut: the process opens the folder a moment after the last check, as any does.

One that another machine passed on (`last`) goes at once or not at all: only that machine knows whether
the device behind it may still ask.

Not held: a submit on this machine's own screens, and RETRY pressed on them, which is a new decision made
there. RETRY from a device is held to the first place, and to that device.

What a held turn leads to later (carried on after a restart or a limit) is not this module's.

`delivery` ({state, why}) on the receipt and on GET butler/retro says how far the message got:
  waiting    in the queue, not started
  starting   its turn started, or it was folded into one that runs; nobody can say yet whether the agent has it
  delivered  the agent's process was given it. Not that the model read it, or what it did with it
  failed     it was not sent, and won't be by itself. `why` is a sentence for the person, without paths
  unsure     it may have been sent: look at the Butler's chat

Folded into a running turn, Claude's process has it in its stdin and Codex has answered for it. An ACP agent
takes nothing in the middle of a turn: acp.soft_steer keeps the message in this process's memory until
that turn is cancelled, and it is lost when the agent, a Stop or the bridge ends it first (2026-12-27: it had
been called delivered by then). So it is `folded` in the table, `starting` here, and the end of that turn
says which it was (ended). Until then, and when it can't be told, the receipt's `told` is false and its
`outcome` `uncertain`. It is never sent again by itself.

Codex's answer can stay out, and codex_app.steer says False for that as for a refusal: the message was queued,
and the Butler got it twice (2026-12-27). So a False after Codex may have been asked is `unsure`, and only
one that can't have been sent waits for its own turn (maybe). `unsure` is written before it is asked, for a
bridge that dies in the middle.
shortcut: a plain refusal ends as unsure too, until codex_app.steer can say which it was.
The checkout is read from its files, as this runs under the queue's lock, where git could take seconds.
"""

import json
import os
import re
import sys
import time
from contextlib import closing

from bridge import browser, config, node_trust, retro_pictures, store, transcript_jsonl

SENT_WHY = "a paired device sent this Retro"      # on the queued item: it is held, also if the record is gone
_HEAD = re.compile(r"ref: refs/heads/(?!\.invalid$)\S+|[0-9a-f]{40,64}")
NOT_READ = "the Butler's folder can't be checked"


class Held(Exception):
    """Why it isn't sent. `started`: it had started before, so it may have been. `unsure`: it was given to
    a running turn, and nobody can say whether that took it."""

    def __init__(self, why: str = "", started: bool = False, unsure: bool = False):
        super().__init__("It isn't known whether the Butler got this, so it isn't sent again. Look at its chat first. "
                         "Your answers are saved: if it didn't, ask it to read butler_retro_result." if unsure else
                         "Not sent again: it had already started. The Butler's chat shows how far it got." if started else
                         f"Not sent: {why}. Your answers are saved. To go on, write to the Butler: ask it to read "
                         "butler_retro_result.")
        self.why, self.started, self.unsure = why, started, unsure


# ── what it is held to ───────────────────────────────────────────────────────

def _checkout(cwd: str) -> "tuple[list | None, str]":
    """What tells the checkout `cwd` is in from another at that path, and its branch. (None, "") outside
    a repository. Inodes, as a folder can be made again; a worktree's `.git` file's time too."""
    top = cwd
    while not os.path.lexists(os.path.join(top, ".git")):
        if os.path.dirname(top) == top:
            return None, ""
        top = os.path.dirname(top)
    dot = os.path.join(top, ".git")
    st, tree = os.stat(dot), dot
    if os.path.isfile(dot):
        with open(dot, encoding="utf-8") as f:
            word, _, to = f.read(4096).strip().partition(": ")
        if word != "gitdir" or not to:
            raise ValueError(dot)
        tree = os.path.join(top, to)
    with open(os.path.join(tree, "HEAD"), encoding="utf-8") as f:
        head = f.read(4096).strip()
    if not _HEAD.fullmatch(head):
        raise ValueError(head)
    return [top, st.st_ino, st.st_mtime_ns if tree != dot else 0, os.path.realpath(tree), os.stat(tree).st_ino], head


def _folder(s: dict) -> str:
    """Where the chat's next turn starts here, as runner._finalize_run_context finds it, with no way out."""
    cwd = s.get("cwd")
    if not cwd and s.get("claude_session_id"):
        path = transcript_jsonl.find_transcript(s["claude_session_id"])
        cwd = transcript_jsonl.recover_cwd(path) if path else None
    if not cwd:
        p = str(s.get("project") or "")
        cwd = os.path.expanduser(p) if p.startswith("~") else os.path.join(config.BASE_PATH, p.lstrip("/"))
    if not os.path.isdir(cwd):
        raise Held("the folder the Butler works in is gone")
    return os.path.realpath(cwd)


def _device(via: str, s: dict) -> dict:
    """The device's pairing, as nodes.json has it now."""
    from bridge.dashboard import server     # lazy: it reaches the runner, which asks here
    p = node_trust.peer(via)
    if not p:
        raise Held("the device that sent it isn't paired here any more")
    if not (server._via_granted(via, "butler/retro/send") and server._via_may_reply(via, s)):  # noqa: SLF001
        raise Held("the device that sent it may not send to this Butler any more")
    return {k: p.get(k) for k in ("id", "paired", "invite", "kind", "level")}


def _butler(sid: str) -> dict:
    from bridge import butler, node_run
    s = store.get_session(sid)
    if not s or not butler.is_butler(s):
        raise Held("this chat isn't the Butler it was sent to any more")
    try:
        meta = json.loads(s.get("node") or "{}")
    except ValueError:
        meta = None
    if not isinstance(meta, dict):
        raise Held("it isn't clear which machine the Butler runs on")
    if butler._remote(s) or node_run.current(s):  # noqa: SLF001
        raise Held("the Butler runs on another machine now")
    return s


def _look(sid: str, via: str) -> dict:
    s = _butler(sid)
    device = _device(via, s)
    cwd = _folder(s)
    try:
        ino, (repo, head) = os.stat(cwd).st_ino, _checkout(cwd)
    except (OSError, ValueError) as e:
        raise Held(NOT_READ) from e
    return {"device": device, "chat": [sid, s.get("created")], "machine": node_trust.node_id(),
            "folder": [cwd, ino, repo, browser.within_base(cwd)], "head": head}


_CHANGED = {"device": "the device that sent it was paired again, or its access changed",
            "chat": "this chat isn't the one it was sent to", "machine": "this is another machine than it was sent to",
            "folder": "the Butler works in another folder now", "head": "the Butler's folder is on another branch now"}


def take(sid: str, via: str, last: bool) -> dict:
    """What a submit is accepted for. Raises Held: then it isn't."""
    return {"via": via, "last": last, **_look(sid, via)}


def keep(c, run: str, hold: dict) -> None:
    """On the caller's connection, in its transaction."""
    c.execute("INSERT INTO retro_holds (run, retro, hold, at) VALUES (?,?,?,?)", (run, run[:12], json.dumps(hold), time.time()))


# ── the queued message ───────────────────────────────────────────────────────

def _row(run: "str | None") -> "dict | None":
    with closing(store._connect()) as c:  # noqa: SLF001
        r = c.execute("SELECT * FROM retro_holds WHERE run=?", (run or "",)).fetchone()
    return dict(r) if r else None


def of(item) -> "Hold | None":
    """What holds a queued prompt (queue_manager.QueueItem): a held Retro's only."""
    if item.surface != "retro" or not (item.run_job_id or item.sent_why == SENT_WHY):
        return None
    r = _row(item.run_job_id)
    return Hold(item, json.loads(r["hold"]) if r else None) if r or item.sent_why == SENT_WHY else None


class Hold:
    def __init__(self, item, hold: "dict | None"):
        self.item, self.run, self.hold, self.last = item, item.run_job_id, hold, bool((hold or {}).get("last"))
        self.job, self.over = None, False       # the running turn it is given to, and whether that had ended (takes)

    def check(self, cwd: "str | None" = None, begin: bool = False) -> dict:
        """The Butler's chat, once all is as it was accepted. `cwd`: the folder its turn starts in.
        `begin`: before anything was done for this turn. Raises Held."""
        from bridge import retro
        if not self.hold:
            raise Held("there is no record of who sent it")
        if begin and self.state() == "unsure":
            raise Held(unsure=True)
        if begin and (self.state() in ("starting", "folded", "delivered") or store.turn_session(self.run)):
            raise Held("", started=True)
        sid = self.item.session_id
        r = retro.get_retro(self.run[:12])
        receipt = (retro._j(r["result"], {}).get("receipt") or {}) if r else {}  # noqa: SLF001
        if not r or r["state"] != "submitted" or not receipt.get("sent"):
            raise Held("there is no record of what was submitted")
        if r["butler"] != sid:
            raise Held("this chat isn't the Butler it was sent to")
        if self.item.text != receipt["sent"] or self.item.prompt != receipt["sent"]:
            raise Held("its text isn't the one that was submitted")
        want = [h for _, h in receipt.get("files") or []]
        if len(want) != len(self.item.images) or any(
                retro_pictures._read(sid, p, None, h) != retro_pictures.READY  # noqa: SLF001
                for p, h in zip(self.item.images, want)):
            raise Held("a picture that goes with it is gone or was changed")
        now = json.loads(json.dumps(_look(sid, self.hold["via"])))
        for k, why in _CHANGED.items():
            if now[k] != self.hold.get(k):
                raise Held(why)
        if cwd is not None and os.path.realpath(cwd) != self.folder:
            raise Held(_CHANGED["folder"])
        return store.get_session(sid)

    @property
    def folder(self) -> str:
        return self.hold["folder"][0]

    def takes(self, job) -> bool:
        """Whether it may be folded into this turn: one here, in that folder. Raises Held."""
        at = job is not None and not getattr(job, "node", "") and (getattr(job, "work_cwd", None) or getattr(job, "cwd", None))
        if not at:
            return False
        self.check()
        if os.path.realpath(at) != self.folder:
            return False
        conn, turn = getattr(job, "conn", None), getattr(job, "turn", None)
        self.job, self.over = job, bool(
            getattr(job, "interrupted", False) or getattr(conn, "_closed", False) or getattr(turn, "done", False)
            or getattr(turn, "closing", False) or (getattr(turn, "finished", None) and turn.finished.is_set()))
        self.mark("unsure")
        return True

    def maybe(self, broke: bool = False) -> bool:
        """That turn wasn't said to take it: whether it may have all the same. `broke`: on an error, which can
        come after it was given. When it can't have, it waits. Of the turn's flags `over` was read before
        Codex could be asked and never goes back; its ids, once there, stay."""
        from bridge import runner
        if self.job is None:
            return False
        turn = getattr(self.job, "turn", None)
        if broke or (isinstance(self.job, runner.AcpJob) and self.job.caps.get("steer") == "native" and not self.over
                     and self.job.conn is not None and turn is not None and turn.sid and turn.turn_id):
            return True
        self.mark("waiting")
        return False

    def folded(self) -> None:
        """That turn took it: the agent has it, or for an ACP agent only this process does."""
        from bridge import runner
        if isinstance(self.job, runner.AcpJob) and self.job.caps.get("steer") != "native":
            return self.mark("folded", self.job.id)
        self.mark("delivered")

    def state(self) -> str:
        """The table's word for how far it got."""
        return (_row(self.run) or {}).get("state") or ""

    def mark(self, state: str, why: str = "") -> None:
        with closing(store._connect()) as c:  # noqa: SLF001
            c.execute("UPDATE retro_holds SET state=?, why=?, at=? WHERE run=? AND state<>'delivered'",
                      (state, why, time.time(), self.run))
            c.commit()

    def failed(self, e: Held) -> None:
        if not (e.started or e.unsure):
            self.mark("failed", str(e))

    def again(self, via: str) -> dict:
        """RETRY from a device: the same place, and that device. Raises Held."""
        if not self.hold:
            raise Held("there is no record of who sent it")
        now = json.loads(json.dumps(_look(self.item.session_id, via)))
        for k, why in _CHANGED.items():
            if k != "device" and now[k] != self.hold.get(k):
                raise Held(why)
        return {**self.hold, "via": via, "last": False, "device": now["device"]}


# ── what became of it ────────────────────────────────────────────────────────

def ended(turn: str) -> None:
    """A turn is over: whether the agent was given what was folded into it. It was when the turn went on to
    its own end with nothing left to say. Never raises: the queue goes on."""
    from bridge import runner
    try:
        job = runner.get_job(turn)
        at = getattr(job, "turn", None)
        gave = at is not None and job.status == "done" and not job.interrupted and not getattr(at, "steers", True)
        with closing(store._connect()) as c:  # noqa: SLF001
            c.execute("UPDATE retro_holds SET state=?, why='', at=? WHERE state='folded' AND why=?",
                      ("delivered" if gave else "unsure", time.time(), turn))
            c.commit()
    except Exception as e:  # noqa: BLE001 — it stays folded, which reads as unsure once the turn is over
        print(f"[retro] folded into {turn}: {e!r}", file=sys.stderr)


_WORDS = {"unsure": "It isn't known whether the message reached the Butler. Look at its chat."}


def delivery(retro_id: str) -> "dict | None":
    """{state, why} of the newest message of a held Retro, None for any other. Not inside a transaction:
    it asks the queue, whose lock is held where this table is written."""
    return _now(retro_id)[0]


def _now(retro_id: str) -> "tuple[dict | None, str]":
    """(delivery, the table's own word for it)."""
    with closing(store._connect()) as c:  # noqa: SLF001
        # A folded one's `why` is the turn it went into. A stopped turn is recorded as done.
        r = c.execute("SELECT h.run, h.state, h.why, t.status, EXISTS (SELECT 1 FROM events e WHERE "
                      "e.session_id=t.session_id AND e.turn_id=t.id AND e.type='stopped') AS stopped "
                      "FROM retro_holds h LEFT JOIN turns t ON t.id=CASE h.state WHEN 'folded' THEN h.why ELSE h.run END "
                      "WHERE h.retro=? ORDER BY h.rowid DESC LIMIT 1", (retro_id,)).fetchone()
    if not r:
        return None, ""
    state = r["state"]
    if state == "starting":
        state = {"done": "unsure" if r["stopped"] else "delivered", "running": "starting"}.get(r["status"], "unsure")
    elif state == "folded":
        state = "starting" if r["status"] == "running" else "unsure"
    elif state == "waiting":
        from bridge import queue_manager
        state = "waiting" if queue_manager.get().has_run(r["run"]) else "unsure"
    elif state not in ("delivered", "failed"):
        state = "unsure"        # claimed, and nothing more is known; or sent again from this machine's screen
    return {"state": state, "why": r["why"] if state == "failed" else _WORDS.get(state, "")}, r["state"]


def said(got: dict) -> dict:
    """A submit's receipt with how far its message got by now. `told` and `outcome` never say more."""
    d, word = _now(got["retro"])
    if not d:
        return got
    got = {**got, "delivery": d}
    # As when the queue broke (retro._send). With nothing noted since the claim, or sent again from this
    # machine's screen, what the first receipt said stands.
    if word == "folded" or d["state"] == "unsure" and word not in ("", "again"):
        return {**got, "told": False, "outcome": "uncertain", "pictures": {**got["pictures"], "sent": None}}
    if d["state"] in ("waiting", "failed"):
        return {**got, "told": False, "outcome": "waiting" if d["state"] == "waiting" else "not_sent"}
    return got
