"""POST butler/reply: your answer to one exact card of a Butler's task.

butler/respond names a task (by number or a word of its title, if need be) and a request id. That does
for a board on this machine's own screen, a moment old. Over the node port the board can be minutes
old, the task on its next attempt and the same request id on another command. This route names it all
and refuses whatever moved: the Butler, the task, its session's running job, the request, its kind
and the card itself (`reply`, bridge/cardbind.py, on the card only when this can be done).

A path of its own, not new fields on butler/respond: a Mystical from before it answers "no such route"
(or that the device's access doesn't include it), where it would have ignored the fields and answered
whichever card has that number.

`butler` is the id on the board, `session_id` the chat's id on the machine asked. They differ for a
chat here whose turns run on a paired machine: its tasks, and the board, are that machine's
(butler._remote). It goes there as butler/respond does, only if `butler` is the session this chat has
there now, and that machine checks everything again for itself.

`may(child)` is who may, asked first for the Butler and last for the task, right before the card is taken (dashboard/server.py
_via_may_reply); None on this machine's own surfaces. `last` goes with a reply that already came
through one machine: the next one answers it itself or not at all, so a device's tap never crosses a
third.
"""

import contextlib
import threading

from bridge import cardbind, store

GONE = "That card isn't open any more. Read the board again."
FIELDS = ("butler", "task", "job_id", "request_id", "kind", "reply")

_taking: set = set()     # (job, request) being answered: AcpJob takes a gateway card off after acting on it
_lock = threading.Lock()


@contextlib.contextmanager
def taking(job_id: str, request_id: str):
    """Holds a card while it is answered, here or from a Retro. False: something else has it."""
    key = (job_id, request_id)
    with _lock:
        mine = key not in _taking
        _taking.add(key)
    try:
        yield mine
    finally:
        if mine:
            with _lock:
                _taking.discard(key)


def _bad(body: dict) -> str:
    """What is wrong with the request itself, or ""."""
    for k in FIELDS:
        if not isinstance(body.get(k), str) or not body[k]:
            return f"Missing `{k}`: copy it from the board."
    behavior, answers, message = body.get("behavior"), body.get("answers"), body.get("message")
    if behavior not in ("allow", "deny"):
        return "`behavior` must be allow or deny."
    if answers is not None and not (isinstance(answers, list) and all(isinstance(a, dict) for a in answers)):
        return "`answers` must be a list of answers."
    if message is not None and not isinstance(message, str):
        return "`message` must be text."
    if body["kind"] == "question" and (behavior != "allow" or not answers):
        return "A question takes `answers`."
    return ""


def post(s: dict, body: dict, may=None) -> "tuple[dict, int]":
    from bridge import butler, node_run
    may = may or (lambda child: True)
    if not may(None):
        return {"error": "not found"}, 404      # before anything that would say how the task stands
    if why := _bad(body):
        return {"error": why}, 400
    s = store.get_session(s["id"])
    if not butler.is_butler(s):
        return {"error": "This chat isn't a Butler."}, 409
    there = butler._remote(s)  # noqa: SLF001
    if body["butler"] != (there[1] if there else s["id"]):
        return {"error": "That board is another Butler's. Read it again."}, 409
    if there:
        out = {k: body[k] for k in (*FIELDS, "behavior", "answers", "message") if body.get(k) is not None}
        return butler._forward(s, "POST", "butler/reply", {**out, "last": True})  # noqa: SLF001
    t = butler.task(body["task"])
    if not t or t["butler"] != s["id"] or t.get("cleared") or t["state"] == "cancelled" or not t.get("session"):
        return {"error": GONE}, 409
    job = butler._job_of(t)  # noqa: SLF001 — the session's running turn: an earlier attempt's isn't it
    if job is None or job.id != body["job_id"] or job.interrupted:
        return {"error": GONE}, 409
    entry = next((p for p in list(job.pending) if p.get("request_id") == body["request_id"]), None)
    if entry is None or entry.get("kind") != body["kind"] or not cardbind.fits(job, entry, body["reply"]):
        return {"error": GONE}, 409
    if body.get("last") and node_run.current(store.get_session(t["session"])):
        return {"error": "That task runs on a third machine: answer it from the Butler's own machine."}, 409
    with taking(job.id, body["request_id"]) as mine:
        if not mine:
            return {"error": GONE}, 409
        if not may(t["session"]):
            return {"error": "not found"}, 404
        note = (body.get("message") or "").strip()[:4000] if body["behavior"] == "deny" else ""
        took = job.respond(body["request_id"], behavior=body["behavior"], answers=body.get("answers"),
                           message=note or None, expect=body["reply"])
        if not took:
            return cardbind.lost() if took is cardbind.UNKNOWN else ({"error": GONE}, 409)
    butler._publish(s["id"])  # noqa: SLF001
    return {"ok": True}, 200


def offered(board: dict, far: bool, may) -> dict:
    """A board for a paired device: `reply` stays on the cards it may answer. `far`: the board is
    another machine's, whose tasks on a third one are out of reach (`last`)."""
    def ok(t):
        return not t.get("node") if far else may(t.get("session"))
    if not isinstance(board.get("tasks"), list):
        return board
    all_ok = may(None)
    return {**board, "tasks": [
        t if not isinstance(t, dict) or not t.get("cards") or all_ok and ok(t) else
        {**t, "cards": [{k: v for k, v in c.items() if k != "reply"} if isinstance(c, dict) else c for c in t["cards"]]}
        for t in board["tasks"]]}
