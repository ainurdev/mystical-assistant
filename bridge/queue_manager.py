"""Per-session sequential prompt queue for the dashboard composer, and for the
Rivendell worker's queue-mode batch turns.

A session may hold only one in-flight Claude turn (see bridge/state.py), so the
queue runs queued prompts ONE AT A TIME per session and auto-advances when each
finishes. Runs go through the same path the dashboard's /local/run uses
(runner.start_streaming_job), injected here as `run_fn` so the state machine is
testable without Claude. Completion is signalled by notify_job_done(), which the
runner calls in its finally block after releasing the session's run slot.

State is keyed by the store session id (the same key the run slot uses), so a
queued item, the run it spawns, and the completion callback all line up. The
whole per-session snapshot is published to the pubsub topic `queue:<session_id>`
and persisted to JSON next to the bridge DB so it survives a server restart.

A turn can answer while its child lives on (a Helper or background command it
started keeps the process and the session's run slot): no new run can start,
and nothing ends to call notify_job_done, for as long as those last. The next
queued prompt then goes into that child as a follow-up turn (runner.steer),
offered the moment the turn answers (runner._offer_queue -> kick_session) and on
every enqueue; it stays "running" on that job until the child exits. Before
this, a prompt queued there waited on the Helpers with nothing to wake it
("redesign android to match ios", 2026-12-18).

An automatic item is one the bridge queued for a Butler about its own tasks. You see
it wait like any other, but its row is read-only: steering it, running it elsewhere
or removing it would lose the Butler news it has no other way to get (2026-12-24).
Only the recorded sender says so (`sent_by`, _FOLLOW_LAST): a prompt you typed that
starts with "[mystical]" is yours. refusal() is the one rule. The mutations ask it
under the lock and public() turns it into `can`, so a row offers what the server takes.
What acts on the whole queue (pause, resume, clear_done, clear_updates) or the running turn (Stop,
runner's interrupt) is not a row's, and stays yours.

Editing takes your own words only. A goal's nudge, a wait's wake or a Butler's message to its task is
Mystical's to write, and a prompt whose sent text can't be rebuilt from its words (_recompose) would
say one thing in the row and send another. An edit changes the words and nothing else: place, pictures,
flow and settings are the item's. It names the words it was made from (`was`), so it never lands on
words another window put there, and it is on disk before it is called saved. The op is "rewrite",
in `can` and on both servers: "edit" was one that took any text for any row, ignored `was` and
answered 200 to a prompt that had run. A bridge that only has that one must say no, not yes.

RETRY sends a prompt's words again without its pictures, but for a Retro's: its words say they are
there. Those go again as they were, or it stays failed and its row says why (retro.resend, Unsent).

A Retro a paired device sent starts where it was sent to and for that device, or fails here and says why
(bridge/retro_hold.py). It can't be moved to another chat.

A Butler's message to its task can wait here for hours, and by then the task may be cancelled or started
again, its chat moved, or the device that sent it removed. So it keeps what it is for (`task`, on this
machine only: no route takes or shows it) and butler.may_go is asked right before it goes, each way it can.
One that may not ends as failed, with why on its row and in the Butler's chat. It can't be moved to another
chat. RETRY asks again, for whoever sent it first. It goes out once: started before a restart, or on its way
to a machine that didn't answer, it isn't sent again by itself. No other item is asked any of this.
"""

import json
import os
import sys
import threading
import time
import uuid
from dataclasses import asdict, dataclass

from bridge import cardbind, retro_hold, run_target, sender

_TERMINAL = ("done", "failed")
FOLDED = "folded into the running turn"     # a done item's result: that turn was given it
ROW_OPS = ("steer", "move", "remove", "rewrite", "bump", "reorder", "cancel", "retry")


class Unsent(str):
    """Why RETRY sent nothing, as a sentence for the person. The other ops' whys are words of refusal()."""


def _newid() -> str:
    return "q" + uuid.uuid4().hex[:10]


# Who types a prompt, and the surfaces only Mystical queues on (bridge/wakes.py has them too): an item
# saved before senders were named says so by its surface alone.
_PEOPLE = (None, "", *sender.PEOPLE)
_GENERATED = ("channel", "council", "goal", "retro", "wait", "background")


def _recompose(it: "QueueItem", text: str) -> "str | None":
    """The full prompt with `text` in the place of the item's own words, whatever was composed
    around them kept. None when those words aren't there once, on lines of their own."""
    if it.prompt == it.text:
        return text
    head, found, tail = it.prompt.partition(it.text)
    if not it.text or not found or it.text in tail or (head and head[-1] != "\n") or (tail and tail[0] != "\n"):
        return None
    return head + text + tail


def _sentence(why: "str | None") -> "str | None":
    return why[:1].upper() + why[1:] if why else None


def _refused(it: "QueueItem | None", op: str) -> "str | None":
    return it.refusal(op) if it else "gone"


@dataclass
class QueueItem:
    """One queued prompt. `text` is the human instruction shown in the UI; `prompt`
    is the full composed prompt actually sent to Claude (selectors, viewport…)."""

    id: str
    session_id: str
    chat_id: int
    project: "str | None"
    text: str
    prompt: str
    images: list
    model: "str | None"
    effort: "str | None"
    permission_mode: "str | None"
    width: int
    sel: list
    surface: str
    status: str = "queued"          # queued | running | done | failed
    job_id: "str | None" = None
    run_job_id: "str | None" = None  # pre-assigned run id (so its image uploads clean up)
    result: "str | None" = None
    error: "str | None" = None
    cost: "float | None" = None
    elapsed: "int | None" = None
    created: float = 0.0
    started: "float | None" = None
    agent: "str | None" = None      # who runs it (ladder.resolve_agent vocabulary)
    flow: "str | None" = None       # the prompt box's flow, started when this prompt runs (paths.start_flow)
    flow_by: "str | None" = None    # "you" | "guess"
    bold: bool = False              # BOLD lit with DESIGN: the flow's design step is a Bold run
    sent_by: "str | None" = None    # who sent it when you didn't type it (store.start_turn)
    sent_why: "str | None" = None
    style: "str | None" = None      # a lit flow's Output style, else the session's when it runs
    # A Rivendell queue-mode batch's turns (`label` also an automatic item's): what the row says, where it links,
    # and the "<instance id>:<request id>" its worker finds them by (also after
    # a restart — these persist with the item).
    label: "str | None" = None
    link: "str | None" = None
    ref: "str | None" = None
    task: "dict | None" = None      # a Butler's message: the attempt, place and sender it is for (butler.may_go)
    cause: str = ""     # the held turn that set it going, "" for none (bridge/run_target.py)

    @property
    def automatic(self) -> bool:
        return self.sent_by == _FOLLOW_LAST

    def refusal(self, op: str) -> "str | None":
        """Why a person can't do `op` (ROW_OPS) to this item now, or None when they can:
        "automatic" (whatever its state), "batch" (a batch's turn belongs to its session's
        branch and history, and its row shows a name, not the prompt), "system" (words Mystical
        wrote), "composed" (_recompose), or "gone" (it isn't in the state the op needs any more)."""
        if self.automatic:
            return "automatic"
        if self.ref and op in ("steer", "move", "rewrite"):
            return "batch"
        if op == "move" and self.surface == "retro" and self.sent_why == retro_hold.SENT_WHY:
            return "held"
        if self.task and op == "move":
            return "gone"
        if op == "rewrite" and (self.sent_by not in _PEOPLE or self.surface in _GENERATED):
            return "system"
        if op == "rewrite" and _recompose(self, self.text) is None:
            return "composed"
        fits = {"remove": self.status != "running", "cancel": self.status == "running",
                "retry": self.status in _TERMINAL}.get(op, self.status == "queued")
        return None if fits else "gone"

    def public(self) -> dict:
        """The shape the frontend renders — omits the run payload (prompt/images/
        chat_id/project), keeps everything the QUEUE tab + progress sidebar show."""
        return {
            "id": self.id, "status": self.status, "text": self.text,
            "sel": self.sel, "width": self.width, "surface": self.surface,
            "model": self.model, "effort": self.effort, "style": self.style,
            "permission_mode": self.permission_mode, "job_id": self.job_id,
            "result": self.result, "error": self.error, "cost": self.cost,
            "elapsed": self.elapsed, "created": self.created, "started": self.started,
            "label": self.label or (_sentence(self.sent_why) if self.automatic else None),
            "link": self.link, "ref": self.ref,
            "files": len(self.images or []),
            "automatic": self.automatic, "can": [op for op in ROW_OPS if not self.refusal(op)],
        }


class PreviewQueue:
    """Per-session prompt queues. Thread-safe; all public ops take the session id
    as their first argument."""

    def __init__(self, run_fn, *, interrupt_fn=None, publish_fn=None,
                 steer_fn=None, persist_path=None, prefer_steer_fn=None, idle_job_fn=None):
        # run_fn(item) -> job_id | None  (None means the session was busy).
        self._run_fn = run_fn
        self._interrupt_fn = interrupt_fn      # interrupt_fn(job_id) -> None
        self._steer_fn = steer_fn              # steer_fn(sid, text, images, said_at=[, sent_by=]) -> took it
        self._prefer_steer_fn = prefer_steer_fn  # prefer_steer_fn(sid) -> steer your message in, don't queue it
        self._publish_fn = publish_fn          # publish_fn(sid, snapshot) -> None
        # idle_job_fn(sid) -> job id | None: the session's turn that answered while
        # its child lives on (runner.answered_job), which takes the next prompt.
        self._idle_job_fn = idle_job_fn
        self._entering: "str | None" = None    # the item enqueue() is adding: sent now, it never waited
        self._path = persist_path
        self._lock = threading.RLock()
        self._q: dict = {}                     # sid -> {"items": [...], "paused": bool, "rev": int}
        self._cut: dict = {}                   # turn id a restart cut -> the item that sent it (adopt)
        if persist_path:
            self._load()

    # --- bucket helpers ----------------------------------------------------

    def _bucket(self, sid: str) -> dict:
        b = self._q.get(sid)
        if b is None:
            b = {"items": [], "paused": False, "rev": 0}
            self._q[sid] = b
        return b

    def _snap(self, sid: str, b: dict) -> dict:
        return {
            "session_id": sid, "seq": b["rev"], "paused": b["paused"],
            "items": [it.public() for it in b["items"]],
        }

    def _touch(self, sid: str, b: dict, must_save: bool = False) -> None:
        """Bump the revision, persist, and publish the new snapshot. `must_save`: a failed
        write raises, with nothing published."""
        b["rev"] += 1
        if self._path:
            try:
                self._save()
            except OSError:
                if must_save:
                    b["rev"] -= 1
                    raise
        snap = self._snap(sid, b)
        if self._publish_fn:
            self._publish_fn(sid, snap)
        else:
            try:
                from bridge import pubsub
                pubsub.publish(f"queue:{sid}", snap)
            except Exception:  # noqa: BLE001  — never let publishing break a mutation
                pass

    # --- the runner: start the next queued item when idle ------------------

    def _advance(self, sid: str, b: dict) -> None:
        if b["paused"]:
            return
        running = [it for it in b["items"] if it.status == "running"]
        # A tagged batch is over at its first failed turn: never start its next
        # one (its worker removes them, see rivendell.Worker._wait_queue).
        dead = {it.ref for it in b["items"] if it.ref and it.status == "failed"}
        ready = [it for it in b["items"] if it.status == "queued" and it.ref not in dead]
        # A Butler's follow-up turns (bridge/butler.py) wait behind anything else queued: a
        # message of yours never sits behind the Butler reading its own tasks' news.
        nxt = next((it for it in ready if it.sent_by != _FOLLOW_LAST), None) or (ready[0] if ready else None)
        if nxt is None:
            return
        if running:
            self._follow_up(sid, nxt, running)
            if nxt.status == "failed":
                self._advance(sid, b)       # what is behind it doesn't wait for that
            else:
                self._pass_held(sid, nxt, ready, running)
            return
        if self._stopped(nxt):
            self._advance(sid, b)
            return
        try:
            job_id = self._run_fn(nxt)
        except retro_hold.Held as e:
            self._unsent(nxt, e)
            self._advance(sid, b)
            return
        if not job_id:
            # Session busy: a turn that answered with its child kept takes it now,
            # anything else retries on the next notify/enqueue/resume/kick.
            self._follow_up(sid, nxt, running)
            if nxt.status == "failed":
                self._advance(sid, b)
            else:
                self._pass_held(sid, nxt, ready, running)
            return
        nxt.status = "running"
        nxt.job_id = job_id
        nxt.started = time.time()
        self._went(nxt)

    def _unsent(self, it: QueueItem, e: "retro_hold.Held") -> None:
        """A held Retro that may not go any more: over, and said."""
        it.status, it.error = "failed", str(e)
        if hold := retro_hold.of(it):
            hold.failed(e)
        from bridge import notices
        notices.emit("failed", it.session_id, body=str(e))

    def _stopped(self, it: QueueItem) -> bool:
        """Whether this is a Butler's message that may not go to its task any more: over then, and said."""
        if it.sent_by != _FROM_BUTLER:
            return False
        from bridge import butler
        why = butler.STARTED if it.id in self._cut.values() else butler.may_go(it)
        if why:
            self._fail(it, why)
        return bool(why)

    def _fail(self, it: QueueItem, why: str, action: str = "failed") -> None:
        from bridge import butler_activity
        it.status, it.error = "failed", why
        self._cut = {t: i for t, i in self._cut.items() if i != it.id}      # RETRY starts afresh
        butler_activity.refused(it, why, action)

    def _pass_held(self, sid: str, nxt: QueueItem, ready: list, running: list) -> None:
        """`nxt` came from a held message and can't go into the answered turn that is up (run_target.joins).
        What else is queued behind it can, and doesn't wait for that turn's process to end."""
        if nxt.status == "queued" and nxt.cause:
            free = next((it for it in ready if not it.cause and it.sent_by != _FOLLOW_LAST), None)
            if free is not None:
                self._follow_up(sid, free, running)

    def _went(self, it: QueueItem) -> None:
        """A Butler's message left the queue: its card in the Butler's chat says so
        (bridge/butler_activity.py), and whether it had to wait here first."""
        if it.sent_by == _FROM_BUTLER:
            from bridge import butler_activity
            butler_activity.went(it, it.id == self._entering)

    def _steer_item(self, sid: str, it: QueueItem) -> bool:
        """steer_fn for a queued item, with its sender's name when it has one and when it was
        queued: sent in now, it is no newer than that (bridge/sender.py)."""
        who = {"said_at": it.created or None, **({"sent_by": it.sent_by} if it.sent_by else {})}
        if self._stopped(it):
            return False
        if it.task:
            return self._steer_task(sid, it, who)
        if not (hold := retro_hold.of(it)):
            return self._steer_fn(sid, it.prompt, it.images, **who)
        try:
            took = self._steer_fn(sid, it.prompt, it.images, **who, hold=hold)
        except retro_hold.Held as e:
            self._unsent(it, e)
            return False
        except Exception as e:  # noqa: BLE001 — the turn may have it by now
            if not hold.maybe(broke=True):
                raise
            print(f"[queue] folding in a Retro: {e!r}", file=sys.stderr)
            self._unsent(it, retro_hold.Held(unsure=True))
            return False
        if took:
            hold.folded()
        elif hold.maybe():
            self._unsent(it, retro_hold.Held(unsure=True))      # never queued: it could go twice
        return took

    def _steer_task(self, sid: str, it: QueueItem, who: dict) -> bool:
        """_steer_item for a Butler's message that is bound to its task."""
        # On disk as on its way first, so a restart in between doesn't send it again (_load).
        it.status, it.job_id = "running", f"sending-{it.id}"
        try:
            if self._path:
                try:
                    self._save()
                except OSError:
                    pass
            took = self._steer_fn(sid, it.prompt, it.images, **who)
        finally:
            it.status, it.job_id = "queued", None
        if took is cardbind.UNKNOWN:
            from bridge import butler
            self._fail(it, butler.UNSURE, "unsure")
        return bool(took)

    def _follow_up(self, sid: str, nxt: QueueItem, running: list) -> None:
        """Send `nxt` into the session's answered turn whose child lives on
        (runner.answered_job): a Helper or background command keeps the child and
        the run slot, and a new run can't start until the last one ends -- hours,
        maybe, with nothing to wake the queue when it does. It runs as a follow-up
        turn in that child (runner.steer), with that turn's model and mode, and
        stays "running" on its job until the child exits (notify_job_done). Only
        when every running item is on that same job: one turn at a time."""
        if self._idle_job_fn is None or self._steer_fn is None:
            return
        try:
            jid = self._idle_job_fn(sid)
            if not jid or any(it.job_id != jid for it in running):
                return
            if nxt.cause and not run_target.joins(nxt.cause, jid):
                return                  # it waits for a start of its own, which is checked
            if not self._steer_item(sid, nxt):
                return
        except Exception:  # noqa: BLE001 — it stays queued, as for a busy session
            return
        nxt.status, nxt.job_id, nxt.started = "running", jid, time.time()
        self._went(nxt)

    # --- public API --------------------------------------------------------
    # The ops on one item answer None, or why they did nothing (QueueItem.refusal).

    def enqueue(self, sid: str, *, text, prompt, images, model, effort,
                permission_mode, width, sel, surface, chat_id, project,
                run_job_id=None, agent=None, label=None, link=None, ref=None,
                flow=None, flow_by=None, sent_by=None, sent_why=None, style=None, bold=False, task=None,
                cause=None) -> str:
        if cause is None:
            cause = run_target.cause_now(sid, sent_by, prompt)
        with self._lock:
            b = self._bucket(sid)
            item = QueueItem(
                id=_newid(), session_id=sid, chat_id=chat_id, project=project,
                text=text, prompt=prompt, images=list(images or []), model=model,
                effort=effort, permission_mode=permission_mode, width=width,
                sel=list(sel or []), surface=surface, run_job_id=run_job_id,
                agent=agent, label=label, link=link, ref=ref, created=time.time(),
                flow=flow, flow_by=flow_by, sent_by=sent_by, sent_why=sent_why, style=style, bold=bold, task=task,
                cause=run_target.held_by(cause))
            b["items"].append(item)
            if sent_by in (None, "", "dashboard") and self._steer_fn is not None and self._prefer_steer_fn is not None \
                    and not b["paused"] and self._prefer_steer_fn(sid):
                # A Butler is always reachable: your message folds into its running turn
                # rather than waiting for it to end. Nothing took it: it stays queued.
                try:
                    took = self._steer_item(sid, item)
                except Exception:  # noqa: BLE001 — a failed steer just leaves it queued
                    took = False
                if took:
                    item.status, item.result, item.started = "done", FOLDED, time.time()
            self._entering = item.id
            self._advance(sid, b)
            self._entering = None
            if item.status == "queued" and (hold := retro_hold.of(item)):
                if hold.last:
                    self._unsent(item, retro_hold.Held(
                        "the Butler was busy, and it came through another machine: only that one knows whether the "
                        "device may still send, so it can't wait here"))
                else:
                    hold.mark("waiting")
            self._touch(sid, b)
            return item.id

    def notify_job_done(self, sid: str, job_id: str, status: str, result,
                        cost, elapsed, error=None, unsent: str = "") -> None:
        """Called when ANY run in this session finishes (queue item or not). Marks
        the matching item terminal, then starts the next queued one. `unsent`: why it
        never reached the agent (run_target.no_start)."""
        with self._lock:
            retro_hold.ended(job_id)
            b = self._bucket(sid)
            # More than one when prompts went into the same child as follow-ups.
            over = [x for x in b["items"] if x.job_id == job_id and x.status == "running"]
            for it in over:
                if status == "done":
                    it.status = "done"
                    it.result = result
                else:
                    it.status = "failed"
                    it.error = error or result or "run failed"
                it.cost = cost
                it.elapsed = elapsed
            self._advance(sid, b)
            self._touch(sid, b)
        for it in over:
            if str(it.sent_by or "").startswith("mystical:checks-"):
                from bridge import check_waits
                check_waits.heard(it.id, job_id, unsent)
            elif unsent and it.surface == "channel":
                from bridge import channel
                channel.unread(job_id)

    def adopt(self, sid: str, turn_id: str, job_id: str) -> bool:
        """Boot recovery carried on `turn_id`, the turn a restart cut, as `job_id`.
        The item that sent that turn follows the new run instead of being sent
        again when it ends: one prompt, one turn."""
        with self._lock:
            b = self._q.get(sid)
            item_id = self._cut.pop(turn_id, None)
            it = next((x for x in b["items"] if x.id == item_id and x.status == "queued"), None) if b else None
            if it is None:
                return False
            it.status, it.job_id, it.started = "running", job_id, time.time()
            self._touch(sid, b)
            return True

    def kick_session(self, sid: str) -> None:
        """A turn here answered and its child stays up (runner._offer_queue):
        send what's queued in, if it can take it now."""
        with self._lock:
            b = self._q.get(sid)
            if not b or not any(it.status == "queued" for it in b["items"]):
                return
            before = [(it.id, it.status) for it in b["items"]]
            self._advance(sid, b)
            if [(it.id, it.status) for it in b["items"]] != before:
                self._touch(sid, b)

    def kick(self) -> None:
        """Boot: start what a restart left queued. A prompt enqueued while the
        bridge was going down was refused (start_streaming_job answers None once
        shutting_down) — a WaitForSession wake, say — and an idle session has no
        turn to end that would advance it. Called after boot recovery, so a turn
        it resumed goes first; a paused bucket (a batch's steps) stays held."""
        with self._lock:
            for sid, b in self._q.items():
                if any(it.status == "queued" for it in b["items"]):
                    self._advance(sid, b)
                    self._touch(sid, b)

    def pause(self, sid: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            b["paused"] = True
            self._touch(sid, b)

    def resume(self, sid: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            b["paused"] = False
            self._advance(sid, b)
            self._touch(sid, b)

    def bump(self, sid: str, item_id: str) -> "str | None":
        """Move a queued item so it runs next (just before the first queued one)."""
        with self._lock:
            b = self._bucket(sid)
            items = b["items"]
            i = next((k for k, x in enumerate(items) if x.id == item_id), -1)
            if why := _refused(items[i] if i >= 0 else None, "bump"):
                return why
            m = items.pop(i)
            fq = next((k for k, x in enumerate(items) if x.status == "queued"),
                      len(items))
            items.insert(fq, m)
            self._touch(sid, b)

    def reorder(self, sid: str, from_id: str, to_id: str) -> "str | None":
        """Drop one queued item just before another queued item."""
        with self._lock:
            b = self._bucket(sid)
            items = b["items"]
            fi = next((k for k, x in enumerate(items) if x.id == from_id), -1)
            if why := _refused(items[fi] if fi >= 0 else None, "reorder"):
                return why
            target = next((x for x in items if x.id == to_id), None)
            if target is None or target.status != "queued":
                return "gone"
            m = items.pop(fi)
            ti = next((k for k, x in enumerate(items) if x.id == to_id), len(items))
            items.insert(ti, m)
            self._touch(sid, b)

    def remove(self, sid: str, item_id: str) -> "str | None":
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "remove"):
                return why
            if it.status == "queued" and (hold := retro_hold.of(it)):
                hold.failed(retro_hold.Held("it was taken out of the Butler's queue"))
            b["items"].remove(it)
            self._touch(sid, b)

    def has_run(self, run: str) -> bool:
        """Whether the prompt with this turn id still waits here."""
        with self._lock:
            return any(it.run_job_id == run and it.status == "queued" for b in self._q.values() for it in b["items"])

    def withdraw(self, sid: str, dead) -> list:
        """Drop the queued items `dead(item, turn)` picks (`turn`: the one that ran it, also before a
        restart), and answer the jobs of the picked ones that run, unless something else runs in the
        same job. For a cancelled task's verdicts (bridge/check_waits.py). Under the lock, so an item is
        either still here or its job is registered."""
        with self._lock:
            b = self._q.get(sid)
            if not b:
                return []
            was = {item: turn for turn, item in self._cut.items()}
            hit = [it for it in b["items"] if it.status in ("queued", "running") and dead(it, it.job_id or was.get(it.id))]
            waiting = {it.id for it in hit if it.status == "queued"}
            if waiting:
                b["items"] = [it for it in b["items"] if it.id not in waiting]
                self._touch(sid, b)
            mine = {it.id for it in hit}
            shared = {it.job_id for it in b["items"] if it.status == "running" and it.id not in mine}
            return list({it.job_id for it in hit if it.status == "running" and it.job_id not in shared})

    def items_of(self, sid: str, turn: str) -> list:
        """The items that ran as this turn, also before a restart (bridge/wakes.py)."""
        with self._lock:
            b = self._q.get(sid)
            return [it for it in b["items"] if it.job_id == turn or self._cut.get(turn) == it.id] if b else []

    def move(self, sid: str, item_id: str, dst: str) -> "str | None":
        """Eject a queued item into another session's queue, where it runs instead.
        The destination queue advances immediately (a fresh session is idle), so a
        prompt stuck behind a long turn here starts right away over there."""
        with self._lock:
            if not dst or dst == sid:
                return "gone"
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "move"):
                return why
            b["items"].remove(it)
            d = self._bucket(dst)
            it.session_id = dst
            d["items"].append(it)
            self._advance(dst, d)
            self._touch(dst, d)
            self._touch(sid, b)

    def steer(self, sid: str, item_id: str) -> "tuple[bool, str]":
        """Send a queued item now: into the session's running (or answered, still
        live) turn instead of after it (runner.steer), or -- nothing running at
        all -- as the next turn, started at once. (True, "steered" | "started"),
        or (False, why) and it keeps its place: "gone" (not a queued prompt of
        this session), "automatic", "batch" (a batch's step), "paused" (the queue is held),
        "busy" (a turn runs that can't take a message, e.g. it is ending). A held Retro that failed is
        "unsent", or "unsure" when that turn may have it.
        Under the lock, so the queue can't also start it on its own."""
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "steer"):
                return False, why
            if self._steer_fn is not None and self._steer_item(sid, it):
                b["items"].remove(it)
                self._went(it)
                self._touch(sid, b)
                return True, "steered"
            if it.status == "failed" or not b["paused"] and self._stopped(it):
                self._touch(sid, b)
                if hold := retro_hold.of(it):
                    return False, "unsure" if hold.state() == "unsure" else "unsent"
                return False, "gone"
            if b["paused"]:
                return False, "paused"
            if any(x.status == "running" for x in b["items"]):
                return False, "busy"
            # Nothing running took it, and nothing in the queue is running: run it
            # now, first in line (a session busy outside the queue says no).
            b["items"].remove(it)
            fq = next((k for k, x in enumerate(b["items"]) if x.status == "queued"), len(b["items"]))
            b["items"].insert(fq, it)
            try:
                job_id = self._run_fn(it)
            except retro_hold.Held as e:
                self._unsent(it, e)
                self._touch(sid, b)
                return False, "unsent"
            if job_id:
                it.status, it.job_id, it.started = "running", job_id, time.time()
                self._went(it)
            self._touch(sid, b)
            return (True, "started") if job_id else (False, "busy")

    def edit(self, sid: str, item_id: str, text: str, was: "str | None" = None) -> "str | None":
        """New words for a prompt of yours that still waits here. Everything else about it stays.
        `was` is what the editor started from: not the item's words any more and nothing is
        written ("changed"). The words it already has are a success with nothing to do, so
        a save whose reply was lost can be sent again."""
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "rewrite"):
                return why
            if text == it.text:
                return None
            if was is not None and was != it.text:
                return "changed"
            if it.flow and text.startswith("/"):
                return "flow"       # paths.flow_refusal, which let it in with this flow
            old = it.text, it.prompt, it.created, it.sent_by, it.sent_why
            it.text, it.prompt = text, _recompose(it, text)
            it.created = time.time()     # new words are said now, not when the old ones were
            if not it.sent_by:           # an item from before senders: whoever wrote it, these words are yours
                it.sent_by, it.sent_why = "dashboard", None
            try:
                self._touch(sid, b, must_save=True)
            except OSError:
                it.text, it.prompt, it.created, it.sent_by, it.sent_why = old
                return "unsaved"
            # A restart cut the turn that sent the old words: boot recovery may carry that turn
            # on, but it isn't this item's any more, whose new words still have to go (adopt).
            self._cut = {t: i for t, i in self._cut.items() if i != item_id}

    def cancel(self, sid: str, item_id: str) -> "str | None":
        """Stop the running item: mark it failed and interrupt its job. The real
        completion (notify_job_done) arrives later and just advances the queue."""
        jid = None
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "cancel"):
                return why
            jid = it.job_id
            it.status = "failed"
            it.error = "cancelled by user"
            self._touch(sid, b)
        if jid and self._interrupt_fn:
            self._interrupt_fn(jid)

    def retry(self, sid: str, item_id: str, may=None) -> "str | None":
        """Run a finished item again. `may`: for a Retro with pictures, whether who asks may send to
        that Butler (retro.resend)."""
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if why := _refused(it, "retry"):
                return why
            was = it.status, it.job_id
        pics = None
        if it.surface == "retro":
            from bridge import retro
            try:
                pics = retro.resend(sid, it, may)       # not under the lock: it copies files
            except retro.Refused as e:
                if e.code not in ("access", "sending") and it.status == "failed":
                    with self._lock:
                        it.error = str(e)
                        self._touch(sid, b)
                return Unsent(e)
        with self._lock:
            if it not in b["items"] or (it.status, it.job_id) != was:
                if pics:
                    pics.drop()         # another tap was first
                return "gone"
            if pics:
                try:
                    retro.resent(pics.run, pics.hold)
                except BaseException:
                    pics.drop()
                    raise
            if hold := retro_hold.of(it):
                hold.mark("again")
                if not (pics and pics.hold):
                    it.sent_why = None      # pressed on this machine: its own person's say from here on
            it.status = "queued"
            it.job_id = None
            it.result = None
            it.error = None
            it.cost = None
            it.elapsed = None
            it.started = None
            it.images = pics.paths if pics else []      # the original upload files were cleaned after the run
            it.run_job_id = pics.run if pics else None
            self._advance(sid, b)
            if it.status == "queued" and (hold := retro_hold.of(it)):
                hold.mark("waiting")
            self._touch(sid, b)

    def clear_done(self, sid: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            b["items"] = [x for x in b["items"] if x.status not in _TERMINAL]
            self._touch(sid, b)

    def clear_updates(self, sid: str) -> None:
        """Drop the automatic items that finished well, and nothing else: your own rows, and
        any that failed, stay as they are."""
        with self._lock:
            b = self._bucket(sid)
            kept = [x for x in b["items"] if not (x.automatic and x.status == "done")]
            if len(kept) != len(b["items"]):
                b["items"] = kept
                self._touch(sid, b)

    def archive_unused(self, sid: str) -> bool:
        """Archive a session nothing was ever put in: no queue row in any state, no run, no turn.
        Under the lock, so a prompt can't be moved in between the look and the archiving."""
        from bridge import runner, store
        with self._lock:
            if (self._q.get(sid) or {}).get("items") or runner.live_job(sid) is not None:
                return False
            return store.archive_unused(sid)

    # --- reads -------------------------------------------------------------

    def snapshot(self, sid: str) -> dict:
        with self._lock:
            return self._snap(sid, self._bucket(sid))

    def backfill(self, sid: str, cursor: int) -> list:
        """SSE backfill: the current snapshot if the client is behind, else []."""
        with self._lock:
            snap = self._snap(sid, self._bucket(sid))
            return [snap] if snap["seq"] >= cursor else []

    def sessions(self) -> list:
        """Session ids that still hold items — the Mini App's WORK tab lists
        every queued prompt at once, not one session's."""
        with self._lock:
            return [sid for sid, b in self._q.items() if b["items"]]

    def find_ref(self, ref: str) -> "str | None":
        """The session whose queue holds an item tagged `ref`, in any state —
        a finished one still counts: its result may never have been posted."""
        with self._lock:
            for sid, b in self._q.items():
                if any(it.ref == ref for it in b["items"]):
                    return sid
        return None

    def owns_session(self, sid: str) -> bool:
        """True when a Rivendell batch's turns (items tagged `ref`) are still
        queued or running here: after a restart the queue, not boot recovery,
        drives this session's next turn (rivendell.Worker._reattach)."""
        with self._lock:
            b = self._q.get(sid)
            return bool(b) and any(it.ref and it.status in ("queued", "running") for it in b["items"])

    # --- persistence -------------------------------------------------------

    def _save(self) -> None:
        cut = {i: t for t, i in self._cut.items()}
        data = {
            sid: {
                "paused": b["paused"], "rev": b["rev"],
                # A Butler's message a restart cut stays that on disk until it is settled (_stopped).
                # `task` only where there is one: a Mystical from before it drops every row with a field it
                # doesn't know (_load), and your own messages aren't to go with a Butler's. `cause` the same.
                "items": [{**{k: v for k, v in asdict(it).items() if k not in ("task", "cause") or v},
                           **({"status": "running", "job_id": cut[it.id]}
                              if it.task and it.status == "queued" and it.id in cut else {})}
                          for it in b["items"]],
            }
            for sid, b in self._q.items()
        }
        os.makedirs(os.path.dirname(self._path), exist_ok=True)
        tmp = self._path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        os.replace(tmp, self._path)

    def _load(self) -> None:
        try:
            with open(self._path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            return
        if not isinstance(data, dict):
            return
        for sid, bd in data.items():
            items = []
            for d in bd.get("items", []):
                try:
                    it = QueueItem(**d)
                except TypeError:
                    continue  # stale schema — drop the item, keep the rest
                if it.status == "running":
                    # The job died with the server; re-queue so it runs again,
                    # unless boot recovery carries its turn on (adopt).
                    if it.job_id:
                        self._cut[it.job_id] = it.id
                    it.status = "queued"
                    it.job_id = None
                    it.started = None
                if not it.sent_by:
                    it.sent_by = _sender_of(it)
                items.append(it)
            self._q[sid] = {
                # A Rivendell batch's turns are driven by _reattach, which
                # resumes the bucket; nobody re-attaching means the request is
                # gone, so its steps wait for an explicit RESUME instead of
                # running on the next turn in this session.
                "paused": bool(bd.get("paused", False))
                          or any(it.ref and it.status == "queued" for it in items),
                "rev": int(bd.get("rev", 0)), "items": items,
            }


def _sender_of(it: QueueItem) -> "str | None":
    """The sender of an item saved before deliveries named one: only the bridge itself
    queued on these surfaces."""
    from bridge import sender
    if it.surface == "channel":
        return ("you" if it.prompt.startswith(sender.FROM_USER)
                else sender.CHECKS_BY if it.prompt.startswith(sender.CHECKS) else sender.AGENT_BY)
    return {"goal": "mystical:goal", "council": "mystical:council"}.get(it.surface)


# --------------------------------------------------------------------------
# Module-level singleton wired to the real runner / pubsub / persistence.
# (Glue — exercised through the dashboard, not the unit tests above.)
# --------------------------------------------------------------------------

_instance: "PreviewQueue | None" = None
_instance_lock = threading.Lock()


def _run_id(item: QueueItem) -> "str | None":
    """The id its turn gets. Not the one it was given once a turn has that: a restart cut it, nobody carried it on,
    and a second turn can't be written with the same id, which would hold up everything behind it. What leads the
    id stays (channel._reach). A Butler's message and a held Retro start once, and were refused before this."""
    from bridge import store
    run = item.run_job_id
    return run[:-32] + uuid.uuid4().hex if run and store.turn_session(run) else run


def _default_run_fn(item: QueueItem):
    from bridge import ladder, runner
    try:
        slot, runtime = ladder.resolve_agent(item.agent or "")
    except ValueError:
        slot, runtime = None, None     # the pick went away while queued
    job = runner.start_streaming_job(
        chat_id=item.chat_id, prompt=item.prompt, image_paths=list(item.images or []),
        project=item.project, job_id=_run_id(item), model=item.model,
        effort=item.effort, permission_mode=item.permission_mode,
        session_id=item.session_id, origin="preview-queue",
        account_slot=slot, runtime=runtime, flow=item.flow, flow_by=item.flow_by, bold=item.bold,
        sent_by=item.sent_by, sent_why=item.sent_why, style=item.style, said_at=item.created or None,
        cause=item.cause, **({"hold": hold} if (hold := retro_hold.of(item)) else {}))
    return job.id if job else None


def _default_interrupt(job_id: str) -> None:
    from bridge import runner
    job = runner.get_job(job_id)
    if job is not None:
        try:
            job.interrupt()
        except Exception:  # noqa: BLE001
            pass


_FROM_BUTLER = "mystical:butler"          # bridge/butler.SENT_BY: a message to one of its tasks
_FOLLOW_LAST = "mystical:butler-follow"   # bridge/butler.FOLLOW_SENT_BY, spelled here: no import at load


def _default_prefer_steer(sid: str) -> bool:
    """A Butler chat whose turn is running: your message goes into that turn."""
    from bridge import butler, runner
    return butler.is_butler_id(sid) and runner.live_job(sid) is not None


def _default_steer(sid: str, text: str, images: list, sent_by: "str | None" = None,
                   said_at: "float | str | None" = sender.NOW, hold=None) -> bool:
    from bridge import runner
    return runner.steer(sid, text, list(images or []), sent_by=sent_by, said_at=said_at, **({"hold": hold} if hold else {}))


def _default_idle_job(sid: str):
    from bridge import runner
    return runner.answered_job(sid)


def get() -> PreviewQueue:
    global _instance
    with _instance_lock:
        if _instance is None:
            from bridge import config
            path = os.path.join(os.path.dirname(config.BRIDGE_DB), "preview_queue.json")
            _instance = PreviewQueue(
                run_fn=_default_run_fn, interrupt_fn=_default_interrupt,
                steer_fn=_default_steer, persist_path=path,
                prefer_steer_fn=_default_prefer_steer, idle_job_fn=_default_idle_job)
        return _instance


# Thin module-level wrappers so callers can use queue_manager.enqueue(...) etc.
def enqueue(sid, **kw):
    return get().enqueue(sid, **kw)


def notify_job_done(sid, job_id, status, result, cost, elapsed, error=None, unsent=""):
    return get().notify_job_done(sid, job_id, status, result, cost, elapsed, error=error, unsent=unsent)


def snapshot(sid):
    return get().snapshot(sid)


def backfill(sid, cursor):
    return get().backfill(sid, cursor)


def sessions():
    return get().sessions()


def owns_session(sid):
    return get().owns_session(sid)


def adopt(sid, turn_id, job_id):
    return get().adopt(sid, turn_id, job_id)


def kick_session(sid):
    return get().kick_session(sid)


def pause(sid):
    return get().pause(sid)


def resume(sid):
    return get().resume(sid)


def bump(sid, item_id):
    return get().bump(sid, item_id)


def reorder(sid, from_id, to_id):
    return get().reorder(sid, from_id, to_id)


def remove(sid, item_id):
    return get().remove(sid, item_id)


def move(sid, item_id, dst):
    return get().move(sid, item_id, dst)


def steer(sid, item_id):
    return get().steer(sid, item_id)


def edit(sid, item_id, text, was=None):
    return get().edit(sid, item_id, text, was)


# Why an edit wasn't saved, said plainly.
_EDIT_REFUSED = {
    "automatic": "That's a Butler update: Mystical queued it for the Butler, so it can't be changed.",
    "gone": "That prompt isn't waiting any more: it already started or was removed. Your changes weren't saved.",
    "batch": "That prompt is a step of a Rivendell batch, so its words can't be changed here.",
    "system": "Mystical wrote that prompt, so its words can't be changed.",
    "composed": "That prompt was sent with more than its words, so it can't be changed here. Remove it and send it again.",
    "changed": "That prompt was changed somewhere else since you opened it. Your changes weren't saved.",
    "flow": "That prompt starts a flow, so it can't start with /.",
    "unsaved": "Mystical couldn't write the queue to disk, so your changes weren't saved.",
}


def edit_request(sid: str, body: dict) -> "tuple[dict, int]":
    """An edit from either app -> (reply, status). `was` is required: a client that doesn't say
    which words it read can't replace any. `prompt` is never taken: the sent text is built here."""
    text, was = body.get("text"), body.get("was")
    text = text.strip() if isinstance(text, str) else ""
    if not text:
        return {"error": "empty prompt"}, 400
    why = edit(sid, str(body.get("item_id") or "").strip(), text, was if isinstance(was, str) else "")
    if why:
        return {"error": _EDIT_REFUSED[why], "why": why, **snapshot(sid)}, 500 if why == "unsaved" else 409
    return {"saved": str(body.get("item_id") or "").strip(), **snapshot(sid)}, 200


def cancel(sid, item_id):
    return get().cancel(sid, item_id)


def retry(sid, item_id, may=None):
    return get().retry(sid, item_id, may)


def clear_done(sid):
    return get().clear_done(sid)


def clear_updates(sid):
    return get().clear_updates(sid)


def archive_unused(sid):
    return get().archive_unused(sid)
