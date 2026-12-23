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
"""

import json
import os
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field

_TERMINAL = ("done", "failed")


def _newid() -> str:
    return "q" + uuid.uuid4().hex[:10]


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
    # A Rivendell queue-mode batch's turns: what the row says, where it links,
    # and the "<instance id>:<request id>" its worker finds them by (also after
    # a restart — these persist with the item).
    label: "str | None" = None
    link: "str | None" = None
    ref: "str | None" = None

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
            "label": self.label, "link": self.link, "ref": self.ref,
        }


class PreviewQueue:
    """Per-session prompt queues. Thread-safe; all public ops take the session id
    as their first argument."""

    def __init__(self, run_fn, *, interrupt_fn=None, publish_fn=None,
                 steer_fn=None, persist_path=None, prefer_steer_fn=None, idle_job_fn=None):
        # run_fn(item) -> job_id | None  (None means the session was busy).
        self._run_fn = run_fn
        self._interrupt_fn = interrupt_fn      # interrupt_fn(job_id) -> None
        self._steer_fn = steer_fn              # steer_fn(sid, text, images[, sent_by]) -> took it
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

    def _touch(self, sid: str, b: dict) -> None:
        """Bump the revision, persist, and publish the new snapshot."""
        b["rev"] += 1
        if self._path:
            try:
                self._save()
            except OSError:
                pass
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
            return
        job_id = self._run_fn(nxt)
        if not job_id:
            # Session busy: a turn that answered with its child kept takes it now,
            # anything else retries on the next notify/enqueue/resume/kick.
            self._follow_up(sid, nxt, running)
            return
        nxt.status = "running"
        nxt.job_id = job_id
        nxt.started = time.time()
        self._went(nxt)

    def _went(self, it: QueueItem) -> None:
        """A Butler's message left the queue: its card in the Butler's chat says so
        (bridge/butler_activity.py), and whether it had to wait here first."""
        if it.sent_by == _FROM_BUTLER:
            from bridge import butler_activity
            butler_activity.went(it, it.id == self._entering)

    def _steer_item(self, sid: str, it: QueueItem) -> bool:
        """steer_fn for a queued item, naming its sender when you didn't type it."""
        who = {"sent_by": it.sent_by} if it.sent_by else {}
        return self._steer_fn(sid, it.prompt, it.images, **who)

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
            if not self._steer_item(sid, nxt):
                return
        except Exception:  # noqa: BLE001 — it stays queued, as for a busy session
            return
        nxt.status, nxt.job_id, nxt.started = "running", jid, time.time()
        self._went(nxt)

    # --- public API --------------------------------------------------------

    def enqueue(self, sid: str, *, text, prompt, images, model, effort,
                permission_mode, width, sel, surface, chat_id, project,
                run_job_id=None, agent=None, label=None, link=None, ref=None,
                flow=None, flow_by=None, sent_by=None, sent_why=None, style=None, bold=False) -> str:
        with self._lock:
            b = self._bucket(sid)
            item = QueueItem(
                id=_newid(), session_id=sid, chat_id=chat_id, project=project,
                text=text, prompt=prompt, images=list(images or []), model=model,
                effort=effort, permission_mode=permission_mode, width=width,
                sel=list(sel or []), surface=surface, run_job_id=run_job_id,
                agent=agent, label=label, link=link, ref=ref, created=time.time(),
                flow=flow, flow_by=flow_by, sent_by=sent_by, sent_why=sent_why, style=style, bold=bold)
            b["items"].append(item)
            if not sent_by and self._steer_fn is not None and self._prefer_steer_fn is not None \
                    and not b["paused"] and self._prefer_steer_fn(sid):
                # A Butler is always reachable: your message folds into its running turn
                # rather than waiting for it to end. Nothing took it: it stays queued.
                try:
                    took = self._steer_item(sid, item)
                except Exception:  # noqa: BLE001 — a failed steer just leaves it queued
                    took = False
                if took:
                    item.status, item.result, item.started = "done", "folded into the running turn", time.time()
            self._entering = item.id
            self._advance(sid, b)
            self._entering = None
            self._touch(sid, b)
            return item.id

    def notify_job_done(self, sid: str, job_id: str, status: str, result,
                        cost, elapsed, error=None) -> None:
        """Called when ANY run in this session finishes (queue item or not). Marks
        the matching item terminal, then starts the next queued one."""
        with self._lock:
            b = self._bucket(sid)
            # More than one when prompts went into the same child as follow-ups.
            for it in [x for x in b["items"] if x.job_id == job_id and x.status == "running"]:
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

    def bump(self, sid: str, item_id: str) -> None:
        """Move a queued item so it runs next (just before the first queued one)."""
        with self._lock:
            b = self._bucket(sid)
            items = b["items"]
            i = next((k for k, x in enumerate(items) if x.id == item_id), -1)
            if i < 0 or items[i].status != "queued":
                return
            m = items.pop(i)
            fq = next((k for k, x in enumerate(items) if x.status == "queued"),
                      len(items))
            items.insert(fq, m)
            self._touch(sid, b)

    def reorder(self, sid: str, from_id: str, to_id: str) -> None:
        """Drop one queued item just before another queued item."""
        with self._lock:
            b = self._bucket(sid)
            items = b["items"]
            fi = next((k for k, x in enumerate(items) if x.id == from_id), -1)
            if fi < 0 or items[fi].status != "queued":
                return
            target = next((x for x in items if x.id == to_id), None)
            if target is None or target.status != "queued":
                return
            m = items.pop(fi)
            ti = next((k for k, x in enumerate(items) if x.id == to_id), len(items))
            items.insert(ti, m)
            self._touch(sid, b)

    def remove(self, sid: str, item_id: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if it is None or it.status == "running":
                return
            b["items"].remove(it)
            self._touch(sid, b)

    def move(self, sid: str, item_id: str, dst: str) -> None:
        """Eject a queued item into another session's queue, where it runs instead.
        The destination queue advances immediately (a fresh session is idle), so a
        prompt stuck behind a long turn here starts right away over there."""
        with self._lock:
            if not dst or dst == sid:
                return
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            # A batch's turn belongs to its session's branch and history.
            if it is None or it.status != "queued" or it.ref:
                return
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
        this session), "batch" (a batch's step), "paused" (the queue is held),
        "busy" (a turn runs that can't take a message, e.g. it is ending).
        Under the lock, so the queue can't also start it on its own."""
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if it is None or it.status != "queued":
                return False, "gone"
            if it.ref:              # a batch's turn is its own step, as in move
                return False, "batch"
            if self._steer_fn is not None and self._steer_item(sid, it):
                b["items"].remove(it)
                self._went(it)
                self._touch(sid, b)
                return True, "steered"
            if b["paused"]:
                return False, "paused"
            if any(x.status == "running" for x in b["items"]):
                return False, "busy"
            # Nothing running took it, and nothing in the queue is running: run it
            # now, first in line (a session busy outside the queue says no).
            b["items"].remove(it)
            fq = next((k for k, x in enumerate(b["items"]) if x.status == "queued"), len(b["items"]))
            b["items"].insert(fq, it)
            job_id = self._run_fn(it)
            if job_id:
                it.status, it.job_id, it.started = "running", job_id, time.time()
                self._went(it)
            self._touch(sid, b)
            return (True, "started") if job_id else (False, "busy")

    def edit(self, sid: str, item_id: str, text: str, prompt: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if it is None or it.status != "queued":
                return
            it.text = text
            it.prompt = prompt
            self._touch(sid, b)

    def cancel(self, sid: str, item_id: str) -> None:
        """Stop the running item: mark it failed and interrupt its job. The real
        completion (notify_job_done) arrives later and just advances the queue."""
        jid = None
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if it is None or it.status != "running":
                return
            jid = it.job_id
            it.status = "failed"
            it.error = "cancelled by user"
            self._touch(sid, b)
        if jid and self._interrupt_fn:
            self._interrupt_fn(jid)

    def retry(self, sid: str, item_id: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            it = next((x for x in b["items"] if x.id == item_id), None)
            if it is None or it.status not in _TERMINAL:
                return
            it.status = "queued"
            it.job_id = None
            it.result = None
            it.error = None
            it.cost = None
            it.elapsed = None
            it.started = None
            it.images = []          # the original upload files were cleaned after the run
            it.run_job_id = None
            self._advance(sid, b)
            self._touch(sid, b)

    def clear_done(self, sid: str) -> None:
        with self._lock:
            b = self._bucket(sid)
            b["items"] = [x for x in b["items"] if x.status not in _TERMINAL]
            self._touch(sid, b)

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
        data = {
            sid: {
                "paused": b["paused"], "rev": b["rev"],
                "items": [asdict(it) for it in b["items"]],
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


# --------------------------------------------------------------------------
# Module-level singleton wired to the real runner / pubsub / persistence.
# (Glue — exercised through the dashboard, not the unit tests above.)
# --------------------------------------------------------------------------

_instance: "PreviewQueue | None" = None
_instance_lock = threading.Lock()


def _default_run_fn(item: QueueItem):
    from bridge import ladder, runner
    try:
        slot, runtime = ladder.resolve_agent(item.agent or "")
    except ValueError:
        slot, runtime = None, None     # the pick went away while queued
    job = runner.start_streaming_job(
        chat_id=item.chat_id, prompt=item.prompt, image_paths=list(item.images or []),
        project=item.project, job_id=item.run_job_id, model=item.model,
        effort=item.effort, permission_mode=item.permission_mode,
        session_id=item.session_id, origin="preview-queue",
        account_slot=slot, runtime=runtime, flow=item.flow, flow_by=item.flow_by, bold=item.bold,
        sent_by=item.sent_by, sent_why=item.sent_why, style=item.style)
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


def _default_steer(sid: str, text: str, images: list, sent_by: "str | None" = None) -> bool:
    from bridge import runner
    return runner.steer(sid, text, list(images or []), sent_by=sent_by)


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


def notify_job_done(sid, job_id, status, result, cost, elapsed, error=None):
    return get().notify_job_done(sid, job_id, status, result, cost, elapsed, error=error)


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


def edit(sid, item_id, text, prompt):
    return get().edit(sid, item_id, text, prompt)


def cancel(sid, item_id):
    return get().cancel(sid, item_id)


def retry(sid, item_id):
    return get().retry(sid, item_id)


def clear_done(sid):
    return get().clear_done(sid)
