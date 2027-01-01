"""Localhost-only desktop dashboard: a full-parity Claude client + live log
streaming over the SAME store/runner/devserver as the Mini App.

SECURITY (critical): bound to 127.0.0.1 and never exposed publicly — the only
tunnel this bridge runs fronts the Mini App, never DASH_PORT. Any web page the
user visits can reach 127.0.0.1:DASH_PORT, so:
  - EVERY request must carry an allow-listed Host header  -> defeats DNS-rebinding;
  - every state-changing (POST) request must carry the per-process secret
    DASH_TOKEN in X-Dash-Token plus an allow-listed Origin  -> defeats CSRF;
  - SSE streams carry the token in ?token= (EventSource cannot set headers); read
    GETs are further protected by the browser same-origin policy.
The dashboard operates as config.DASH_CHAT_ID, sharing that user's store sessions
and active project with the Telegram bot + Mini App.
"""

import contextlib
import functools
import getpass
import hmac
import json
import mimetypes
import os
import queue
import subprocess
import sys
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import parse_qs, quote, urlparse

import html
import re

from bridge import (acp_agents, acp_setup, agents, attribution, browser, config, folderscan, gitlevel, multi_api,
                    device_ask, device_setup, device_share, device_side, device_view,
                    devserver, fmt, git,
                    github, graphmap, httpgz, integrations, logostyle,
                    meter, models, native, notices, once, outputstyles, preview_detect, profiles, project_config,
                    projectmarks,
                    prstatus,
                    pubsub, queue_manager, relevance, report, reports, rivendell,
                    rivendell_instances, rivendell_video, runner, selfupdate,
                    share,
                    shell, skills, state, store, sysinfo, tabs, team, terminals, titler,
                    weather, workspaces, wsl, wsutil)
from bridge.miniapp.server import (_SERVABLE, _pre_title, _qs_int, _save_images,
                                   _session_brief,
                                   normalize_model_effort,
                                   save_run_settings, styles_for,
                                   transcript_for, transcript_part)

WEB_DIR = os.path.join(os.path.dirname(__file__), "web", "dist")
_HOSTS = {f"127.0.0.1:{config.DASH_PORT}", f"localhost:{config.DASH_PORT}",
          f"[::1]:{config.DASH_PORT}"}
_ORIGINS = {f"http://{h}" for h in _HOSTS}


def _tok_ok(tok: str) -> bool:
    if not config.DASH_TOKEN:          # gate disabled via DASH_TOKEN="" (see config)
        return True
    return hmac.compare_digest(tok or "", config.DASH_TOKEN)


def _ws_authorized(host: str, origin: str, token: str) -> bool:
    """Gate the terminal websocket upgrade. WebSockets bypass the browser
    same-origin policy, so the Origin allow-list is checked explicitly
    (anti-CSWSH) on top of the Host allow-list and the per-process token."""
    return host in _HOSTS and origin in _ORIGINS and _tok_ok(token)


def _chat() -> int:
    return config.DASH_CHAT_ID


# The tray companions (windows/tray.ps1, linux/tray.py) alert only while no
# dashboard page that raises its own OS alerts is polling; such a page asks for
# /local/running?alerts=1. 90 s outlasts Chrome's once-a-minute timers in a
# hidden window. -inf, not 0.0: monotonic() can be under 90 just after boot,
# which is exactly when a login-started bridge comes up.
_WATCH_S = 90

# Why STEER on a queued prompt didn't send it (PreviewQueue.steer), said plainly.
_AUTOMATIC = ("That's a Butler update: Mystical queued it for the Butler, so it can't be changed, moved or "
              "cancelled. It goes to the Butler by itself.")
_STEER_REFUSED = {
    "automatic": _AUTOMATIC,
    "gone": "That prompt isn't waiting in the queue any more: it already ran or was removed.",
    "batch": "That prompt is a step of a Rivendell batch: it runs in its turn, not into another.",
    "held": "A paired device sent this Retro to this Butler: it goes there, or nowhere.",
    "unsent": "It wasn't sent. Its row in the queue says why.",
    "unsure": "It isn't known whether the running turn took it, so it isn't sent again. Look at the chat first.",
    "paused": "The queue is paused, so nothing was sent: resume it and the prompt runs next.",
    "busy": "The running turn can't take a message right now (it's ending, or its agent has no "
            "mid-turn input): the prompt keeps its place and runs when that turn ends.",
}
_alerts_at = float("-inf")


def _watched(qs) -> bool:
    global _alerts_at
    now = time.monotonic()
    if qs.get("alerts") == ["1"]:
        _alerts_at = now
    return now - _alerts_at < _WATCH_S


def web_built() -> bool:
    return os.path.isfile(os.path.join(WEB_DIR, "index.html"))


def _self_rel() -> "str | None":
    """The bridge's own checkout as a project rel, or None when it lives outside BASE_PATH."""
    real = os.path.realpath(selfupdate.REPO)
    return browser.rel(real) if browser.within_base(real) and real != config.BASE_PATH else None


def _via(handler) -> "str | None":
    """The paired device a request came through the node port for (bridge/node_peer.py
    sets the header; only it can, the dashboard listens on loopback behind its token)."""
    h = getattr(handler, "headers", None)
    return (h.get("X-Mystical-Via-Node") or None) if h is not None else None


def _said_by(handler, body: dict, text: str = "") -> "str | None":
    """Who wrote what this request brings (bridge/sender.py): you, at this dashboard, or whoever the
    paired machine it came through names."""
    from bridge import sender
    return sender.relayed(body, text) if _via(handler) else "dashboard"


def _said_at(handler, body: dict) -> dict:
    """When it was said, for a message another machine took in; nothing for one typed here: now."""
    from bridge import sender
    return {"said_at": sender.from_ago(body)} if _via(handler) else {}


def _owner_admin(via: "str | None") -> bool:
    """One of the owner's own devices, paired at admin: it may change anything here anyway."""
    from bridge import node_trust
    p = node_trust.peer(via or "") or {}
    return bool(via) and p.get("kind") == "mine" and p.get("level") == "admin"


def _git_level_far(sid, method: str, body: "dict | None") -> "tuple[dict, int] | None":
    """The GIT switch for a chat another machine holds (bridge/node_mirror.py): its levels are
    that machine's (its own turns, a Butler's tasks there, never pass through here), so the
    switch reads and sets them there, a project pick for that machine's path of it. None for
    any other chat: this machine's levels, which go with each turn it runs on a node
    (node_run.git_level). Answers with this machine's project key, as the switch sent it."""
    from bridge import node_client, node_mirror, node_run
    row = store.get_session(str(sid or "")) if sid else None
    node = node_mirror.mirror_of(row) if row else ""
    if not node:
        return None
    m = node_run.meta(row)
    there = str(m["project"].get(node) or row.get("project") or "")
    try:
        if method == "GET":
            got = node_client.api(node, "GET", "/local/git-level", query=f"session={row['id']}", timeout=15)
        else:
            b = dict(body or {})
            if b.get("scope") == "project":
                b["key"] = there
            b["session"] = row["id"]
            got = node_client.api(node, "POST", "/local/git-level", b, timeout=15)
    except node_client.NodeError as e:
        code = e.status if isinstance(e.status, int) and 400 <= e.status < 500 else 503
        return {"error": str(e) or "that machine doesn't answer"}, code
    if not isinstance(got, dict):
        return {"error": "that machine gave no answer"}, 502
    from bridge import node_trust
    name = (node_trust.remote(node) or {}).get("name") or node[:8]
    return {**got, "project_key": row.get("project"), "on_machine": name}, 200


def _via_owns(via: "str | None", session_id: "str | None") -> bool:
    """Whether a request may touch this session's turns. Always, from this machine.
    Through the node port, only a session that device made here (POST /local/sessions
    marks it origin node:<device>): a paired device at "run" (a guest, say) starts and
    follows its own chats' turns, never this machine's owner's own chats, which hold
    their whole history for the agent to repeat back. Except for one of the owner's
    own devices at admin, below."""
    from bridge import node_trust
    if not via:
        return True
    s = store.get_session(session_id or "") if session_id else None
    if not s:
        return False
    if s.get("origin") == f"node:{via}":
        return True
    # One of the owner's own devices at admin lists this machine's chats and carries
    # them on from there (bridge/node_mirror.py): it can read every one of them, and
    # change every setting, anyway. A guest's device never is ("mine" only), nor one
    # the owner left at run or work. Not another machine's chat listed here: one hop.
    p = node_trust.peer(via) or {}
    return (p.get("kind") == "mine" and p.get("level") == "admin"
            and not str(s.get("origin") or "").startswith("mirror:"))


def _via_granted(via: "str | None", sub: str, method: str = "POST") -> bool:
    """Whether that device is still paired, let in and at a level that has `method` /local/<sub>, as
    nodes.json says now. The node port asked when the request came in; an answer to a card asks
    again right before it counts, as _via_owns alone holds for a chat a removed device made."""
    from bridge import node_peer, node_trust
    if not via:
        return True
    p = node_trust.peer(via)
    return bool(p) and p.get("network") != "off" and node_peer.allowed(p.get("level"), method, sub)


def _via_pairing(via: "str | None") -> "tuple | None":
    """Which pairing that device is let in by now. Paired again it keeps its id and has a new one of these, which is
    another grant; its level, network and name change without."""
    from bridge import node_trust
    p = node_trust.peer(via) if via else None
    return (p.get("paired"), p.get("invite")) if p else None


def _via_reads_chat(via: "str | None", sid: "str | None", sub: str) -> bool:
    """Whether a request may read, at GET /local/<sub>, what belongs to this chat. Always, from this machine.
    A paired device needs its access as it is now, a chat of this dashboard's owner, as the chat's own page
    asks (/local/sessions/<id>), and what _via_owns gives."""
    if not via:
        return True
    s = store.get_session(sid) if sid else None
    return bool(s) and s["chat_id"] == _chat() and _via_granted(via, sub, "GET") and _via_owns(via, sid)


def _via_reads_turn(via: "str | None", job) -> bool:
    """Whether a request may read this turn: its words, open cards and result. Always, from this machine.
    A paired device: as _via_reads_chat. Until 2026-12-27 the turn's id was enough for one of
    the owner's own devices to read a turn of another person this machine's bot lets in. Reading is no yes to
    answering, stopping or steering it (_via_controls)."""
    return _via_reads_chat(via, job.store_session_id, f"run/{job.id}")


def _via_controls(via: "str | None", session_id: "str | None", sub: str) -> bool:
    """Whether a request may act through POST /local/<sub> on this session: answer, stop or steer its
    turn, or set its git level. Always, from this machine. A paired device needs its access as it is now,
    what _via_owns gives, and a chat that is this dashboard's owner's: _via_owns doesn't ask whose
    it is, and a machine can hold chats of the others its bot lets in (ALLOWED_CHAT_IDS), which until
    2026-12-27 one of the owner's own devices could answer, stop and steer by their turn's id."""
    if not via:
        return True
    s = store.get_session(session_id) if session_id else None
    return bool(s) and s["chat_id"] == _chat() and _via_granted(via, sub) and _via_owns(via, session_id)


def _via_queues(via: "str | None", chat: int, sid: str) -> bool:
    """Whether a request may touch this chat's queue: always from this machine, through the node port only
    for one of the owner's devices at admin, and a chat whose turns it may touch."""
    if not via:
        return True
    s = store.get_session(sid) if sid else None
    return bool(s) and s["chat_id"] == chat and _owner_admin(via) and _via_granted(via, "queue") and _via_owns(via, sid)


def _via_may_reply(via: "str | None", s: "dict | None", child: "str | None" = None) -> bool:
    """Whether a request may answer cards of the Butler `s`, or the card of its task's session
    `child`: what _via_owns gives on the chats themselves, and one case more (below). The
    device's access is read again here, right before the answer. Until 2026-12-27 the board asked nothing, so any paired device could allow a command
    in the owner's own tasks.

    A device that made the Butler here may answer the tasks it started here (origin "butler"):
    they do what that device's own chat asked. What goes on to another machine, the Butler's own
    turns or one task's, goes with this machine's access there, so only for one of the
    owner's own devices at admin. A copy of another machine's Butler, for none: one hop."""
    from bridge import butler, node_run
    if not via:
        return True
    if not _via_granted(via, "butler/reply") or not s or not _via_owns(via, s["id"]):
        return False
    if butler._remote(s):  # noqa: SLF001
        return _owner_admin(via)
    if not child:
        return True
    c = store.get_session(child)
    if not c or c["chat_id"] != s["chat_id"]:
        return False
    if node_run.current(c):
        return _owner_admin(via) and _via_owns(via, child)
    if c.get("origin") == "butler":
        return (butler.task_of(child) or {}).get("butler") == s["id"]
    return _via_owns(via, child)


def _via_butler_refused(via: str, s: "dict | None", task: "str | None") -> bool:
    """Whether a paired device's respond, tell or retro/submit is refused: each can answer a
    task's card (a tell answers the question it waits on, a submit the cards in it). `task` as the
    body names it, None for a submit: every task that waits on a card."""
    from bridge import butler
    if not _via_may_reply(via, s):
        return True
    if butler._remote(s):  # noqa: SLF001
        return False                # its tasks are that machine's, which asks for itself
    if task is None:
        ts = [t for t in butler.tasks(s["id"]) if getattr(butler._job_of(t), "pending", None)]  # noqa: SLF001
    else:
        try:
            ts = [butler.find(s["id"], task)]
        except butler.Refused:
            return False            # none, or several: the route says so
    # One that hasn't started takes the words into its brief, and may start on another machine.
    return not all(_via_may_reply(via, s, t["session"]) if t.get("session") else not t.get("node") or _owner_admin(via)
                   for t in ts)


def _via_here_only(via: "str | None") -> bool:
    """Whether what a paired device asks of a Butler stops at this machine (butler.here_only): any at
    run, and any whose pairing doesn't say now that it is the owner's own at work or admin. A read
    that goes on would use this machine's access there, not the device's. The owner's own at work
    still reads on: whether it should is the owner's to settle."""
    from bridge import node_trust
    if not via:
        return False
    p = node_trust.peer(via) or {}
    return not (p.get("kind") == "mine" and p.get("level") in ("work", "admin") and p.get("network") != "off")


@contextlib.contextmanager
def _butler_reach(via: "str | None", path: str):
    """The context a butler route is answered in: who asked, for what it files (butler_filing), and how far it reads."""
    from bridge import butler, butler_filing
    stays = (path == "/local/butler" or path.startswith("/local/butler/")) and _via_here_only(via)
    with butler_filing.asked_by(via), butler.here_only() if stays else contextlib.nullcontext():
        yield


# What a paired device's board can do besides answering cards. Reads, follow-ups, and a Retro's submit
# and dismiss have their own checks or none on purpose.
_BUTLER_ACTS = {"elevate", "step-down", "task", "attempt", "add", "clear", "pin", "dismiss", "read", "locks", "recs/start",
                "recs/dismiss", "recs/note", "retro/start", "retro/stop", "retro/item"}


def _via_may_act(via: str, what: str, s: "dict | None", child: "str | None" = None, node: str = "") -> bool:
    """Whether a paired device may do butler/<what> on the chat `s`: at a level that has it now, and
    where it may answer that chat's cards, as each of these starts, stops or sets work there. `node`:
    the work goes on to that machine, with this one's access, so only for the owner's own device at
    admin. A pin and a dismissal stay in this machine's own row, a copy of another machine's Butler
    included, so there one hop doesn't come into it. Until 2026-12-27 any paired device could do all of this."""
    if not s or not _via_granted(via, "butler/" + what):
        return False
    if what in ("pin", "dismiss"):
        return _owner_admin(via) or _via_owns(via, s["id"])
    return _via_may_reply(via, s, child) and (not node or _owner_admin(via))


def _shots_of(job, listed: bool) -> str:
    """The folder in UPLOAD_DIR for files that go into a running turn, with an answer or a message: one of its own, in
    the turn's. So a device that may read the chat may open them (_via_owns_upload), by the record of the turn, which
    is this machine's. The event that lists them is no proof: one can come from another machine, a share or a copy.
    Before 2026-12-27 the folder was named after nothing.

    It still is where nothing would list them (`listed`: a card that is gone, an Allow), so that a late answer doesn't
    make an old turn's files new to runner._prune_uploads; and for a turn followed from another machine
    (node_run.adopt), whose id is that machine's word: it names no folder here."""
    own = uuid.uuid4().hex
    mine = (listed and job is not None and re.fullmatch(r"[0-9a-f]{32}", job.id) and getattr(job, "remote_job", "") != job.id
            and store.turn_session(job.id) == job.store_session_id)
    return os.path.join(job.id, own) if mine else own


def _via_run_refusal(chat: int, via: str, sid: str):
    """Why a paired device's `run` may not go into that chat, or None: it is one of this dashboard's
    owner (`_via_owns` says nothing about that: an admin device passes for another owner's chat),
    the device may run in it, and no teammate's. One answer for a chat that isn't there and one it
    may not have, so it doesn't tell which."""
    from bridge import run_target, team
    s = store.get_session(sid) if sid else None
    if not s or s["chat_id"] != chat or not _via_controls(via, sid, "run"):
        return run_target.not_here()
    why = team.refusal(s.get("origin"))
    # Not 403: a machine that passes its chat's turn on would make a new session here on that.
    return run_target.Refused("read_only", why, 400) if why else None


def _mark_locks(via: str, sid: str, body: dict) -> None:
    """A task of the hub's Butler: its locks are asked of the hub. Only for a chat that device made here."""
    from bridge import butler_locks_node
    mine = (store.get_session(sid) or {}).get("origin") == f"node:{via}"
    butler_locks_node.mark(sid, via, mine and body.get("butler_locks") is True, body.get("butler_tests") is not False)


class _Paired:
    """A paired device's `run` for one chat, from the request to its start. What a hub sends with its chat's
    turn is written in the very step that lets it in (__call__, the first thing runner.start_streaming_job
    does), so a refused one leaves nothing on a chat that is gone or no longer the device's.
    Not one transaction: the login is in the store and the git level in a file. Nothing waits in between.
    A device that was only lowered still has the chats it made (_via_controls); paired again is another grant."""

    def __init__(self, chat: int, via: str, body: dict):
        self.chat, self.via, self.body = chat, via, body
        self.sid = str(body.get("session_id") or "").strip()
        self.pairing, self.had = _via_pairing(via), None
        self.check()
        self.had = self._now()

    def _now(self) -> tuple:
        """The login and git level the chat has."""
        return ((store.get_session(self.sid) or {}).get("profile_id") or None,
                gitlevel.load()["chats"].get(self.sid) if self.body.get("git_level") in gitlevel.LEVELS else None)

    def check(self) -> None:
        if no := _via_run_refusal(self.chat, self.via, self.sid):
            s = store.get_session(self.sid) if self.had else None
            if s and s["chat_id"] == self.chat and no.why == "no_chat":
                raise self._gone()          # let in before, and the chat is still there: it's the device
            raise no
        if _via_pairing(self.via) != self.pairing:
            raise self._gone()

    @staticmethod
    def _gone():
        from bridge import run_target
        return run_target.Refused("denied", "this device may not run here any more", 403)

    def still(self) -> bool:
        """check() as a yes or no, for the start to ask once more with the chat's slot held."""
        from bridge import run_target
        try:
            self.check()
        except run_target.Refused:
            return False
        return True

    def __call__(self) -> dict:
        """Let it in and write what came with it. The chat's row as it is then; raises run_target.Refused.
        A login or level somebody picked since the request came in is newer than the one it brings: it stays."""
        from bridge import run_target
        self.check()
        login, level = self._now()
        pid = (self.body.get("profile_id") or "").strip()
        if pid and login != pid and login == self.had[0]:
            # The hub's pick of this machine's profiles for its chat (node_run.
            # set_node_profile): bind its session here to it before the turn, so the
            # turn runs on that login. A run's profile_id otherwise only binds a new one.
            out, code = profiles.bind(store.get_session(self.sid) or {}, pid)
            if code != 200:
                raise run_target.Refused("settings", str(out.get("error") or "its profile can't be used here"), code)
        want = self.body.get("git_level")
        if want in gitlevel.LEVELS and level != want and level == self.had[1]:
            # The hub's git level for its chat (node_run.git_level): this machine's hooks
            # gate the turn, reading this machine's file, so it becomes the session's
            # chat-scope level here, which wins over this project's and machine's.
            self.check()        # moving a chat to another agent's profile can take a moment
            try:
                gitlevel.put("chat", self.sid, want)
                from bridge import butler
                butler.sync_levels(self.sid)                  # and a Butler's tasks with it
            except ValueError:
                pass
        _mark_locks(self.via, self.sid, self.body)
        if not (s := store.get_session(self.sid)):
            raise run_target.not_here()
        return s


def _via_owns_upload(via: str, p: str) -> bool:
    """Through the node port, an upload only of a turn in a session that device made
    here (UPLOAD_DIR/<job id>/...): what node_run fetches for the chat it follows,
    never another chat's pictures, nor one of another person this machine's bot lets in.
    By the path as written first, so nothing is looked up on disk for a caller that may not
    have it, and then by where its links lead."""
    up, at = os.path.realpath(config.UPLOAD_DIR), os.path.normpath(p or "")
    top = next((d for d in (up, os.path.abspath(config.UPLOAD_DIR)) if at.startswith(d + os.sep)), None)
    if not top or not _via_owns_upload_of(via, name := at[len(top) + 1:].split(os.sep, 1)[0]):
        return False
    fp = os.path.realpath(p)
    if not fp.startswith(up + os.sep):
        return False
    to = fp[len(up) + 1:].split(os.sep, 1)[0]
    return to == name or _via_owns_upload_of(via, to)


def _via_owns_upload_of(via: str, name: str) -> bool:
    """The same for a folder of UPLOAD_DIR by its name."""
    job = runner.get_job(name)
    # A turn long over has no job any more; its folder is named by its turn id
    # (a job's id is its turn's), which the store still knows. A retro reply's image
    # (UPLOAD_DIR/retro-<item>) belongs to its Butler's chat.
    from bridge import retro
    sid = job.store_session_id if job else (store.turn_session(name) or retro.upload_owner(name))
    s = store.get_session(sid) if sid else None
    return bool(s) and s["chat_id"] == _chat() and _via_owns(via, sid)


def _abs_project(project) -> str | None:
    if not project:
        return None
    cand = os.path.realpath(os.path.join(config.BASE_PATH, str(project).lstrip("/")))
    return cand if browser.within_base(cand) and os.path.isdir(cand) else None


def _project_dir(project) -> str | None:
    """A project key's folder on this machine: "/x" under BASE_PATH, or "~", "~/x" an
    outside folder you allowed (bridge/roots.py). None for any other, or one that's gone."""
    if isinstance(project, str) and project.startswith("~"):
        from bridge import roots
        d = os.path.realpath(os.path.expanduser(project))
        return d if os.path.isdir(d) and roots.allowed(d) else None
    d = _abs_project(project)
    return d if d and d != config.BASE_PATH else None


def _abs_within(path: str) -> str | None:
    """Resolve an absolute path that must live under BASE_PATH (e.g. a session's
    worktree cwd). Returns the realpath, or None if it escapes the workspace."""
    if not path:
        return None
    cand = os.path.realpath(path)
    return cand if browser.within_base(cand) and os.path.isdir(cand) else None


def _rehome_moved(s: dict) -> bool:
    """Re-file a session whose own dir is gone under the tree its shell moved into
    (runner._note_work_cwd), when that tree still exists. True if it was."""
    wt = _abs_within(s.get("work_cwd") or "")
    if wt is None:
        return False
    s.update(project=browser.rel(wt), cwd=wt, work_cwd=None)
    store.rehome(s["id"], s["project"], wt)
    return True


# Every open tab polls /local/sessions every 5 s, and a build is ~0.2 s of GIL-bound
# work answered with ~700 KB. Without this, a few tabs pile builds up until each
# takes 30 s (2026-11-17: four orphaned headless dashboards pinned the bridge).
# The lock makes concurrent pollers wait for one build instead of each running it;
# a dashboard POST moves _sessions_moved so the user's own change shows on the next poll.
_SESSIONS_TTL = 2.0
_sessions_lock = threading.Lock()
# Times here are time.monotonic(): with the wall clock set back, a list never counted as old.
_sessions_cache: dict = {}    # (chat, project) -> (build began, payload)
_sessions_moved = 0.0         # the last change: a build begun before it answers nobody who asks after it


def _sessions_changed() -> None:
    """A dashboard POST, or a paired node's chats came in (bridge/node_mirror.py)."""
    global _sessions_moved
    _sessions_moved = time.monotonic()


from bridge import node_mirror as _node_mirror  # noqa: E402
_node_mirror.on_change(_sessions_changed)


def _butler_brief(m: dict) -> dict:
    """What a list says of a Butler: its short name and dismissal here, and your last message to it
    (bridge/butler.py), which a machine that mirrors it reads."""
    return {**({"butler_name": m["name"]} if m.get("name") else {}),
            **({"butler_dismissed": True} if m.get("dismissed") else {}),
            **({"butler_said": m["said"]} if m.get("said") else {})}


@once.build()
def _sessions_payload(chat, project) -> dict:
    """The /local/sessions answer for one chat (and project, or all when None)."""
    native.refresh(chat)           # surface VSCode sessions started since last poll
    # Project shortcuts survive the ordinary list's age cutoff. Archived chats stay hidden.
    rows = (store.list_sessions(chat, project, keep_butlers=True) if project is not None
            else store.list_sessions_all(chat, keep_butlers=True))
    # Sessions of a since-deleted dir (e.g. a removed worktree checkout)
    # stay out of the lists; their transcripts remain viewable by id.
    # One that had moved into a tree that still exists is re-filed there
    # instead: removing the tree it started in must not hide its work.
    # Plugin-worker sessions are exempt: their default workdir is
    # BASE_PATH itself ("/", never a project), and a run the PLUGINS
    # tab exists to show must not be filtered into invisibility.
    # A real project that moved or was deleted keeps its sessions listed,
    # marked missing (browser.gone), for MOVE TO PROJECT.
    # Home is no project, but one started there lists, as "~".
    # Each project's folder is looked at once a build: per session it was half the build.
    exists, gone = functools.cache(browser.project_exists), functools.cache(browser.gone)

    def there(rs):
        return [r for r in rs if integrations.is_plugin_origin(r.get("origin"))
                or exists(r["project"]) or _rehome_moved(r)
                or gone(r["project"]) or r["project"] == "~"]

    rows = there(rows)
    # Ticket and merge sessions name their super session; that one carries its set's count.
    from bridge import butler, tickets
    of, counts = tickets.owners()
    bms = {r["id"]: butler.meta(r) or {} for r in rows if r.get("butler")}
    dt = store.default_disabled_tools()
    # The workspace each lists in (bridge/workspaces.resolve): the sidebar filters
    # on this, so every surface and machine agrees. One read of the set per list.
    wsd = workspaces.listing()

    def brief(r):
        b = _session_brief(r, dt, gone)
        return {**b, "workspace": workspaces.row_workspace(r, wsd),
                **_butler_brief(bms.get(b["id"]) or {}),
                **({"ticket_of": of[b["id"]]} if b["id"] in of else {}),
                **({"tickets": counts[b["id"]]} if b["id"] in counts else {})}

    out = {"sessions": [brief(r) for r in rows]}
    if project is None:
        # Task chats past the cutoff whose Butler still lists. A key of their own, never in
        # `sessions`: only PROJECTS draws them, nested, so no other list fills up with them.
        have = {r["id"] for r in rows}
        old = [brief(r) for r in there(store.old_butler_tasks(chat)) if r["id"] not in have]
        old = [b for b in old if (b.get("butler_of") or {}).get("butler") in have]
        if old:
            out["old_tasks"] = old
    return out


# After a restart the first ask is answered from the last run's list, saved beside
# the DB, while the real one builds behind (the first build took 2.5 s on 2026-11-23).
# The page's next poll gets the real list. _sessions_boot holds what the file had at
# start, per list asked; a list leaves it once built, and a dashboard POST empties it.
_SESSIONS_SAVE_EVERY = 30.0   # a list is ~700 KB: the saved copy may be this much behind
_sessions_written: dict = {}   # json [chat, project] -> when this process last saved it


def _sessions_file() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "sessions_list.json")


def _load_saved_sessions() -> dict:
    """The saved lists by json [chat, project]; {} when missing or garbled (today's start)."""
    try:
        with open(_sessions_file(), encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(saved, dict):
        return {}
    return {k: v for k, v in saved.items()
            if isinstance(v, dict) and isinstance(v.get("sessions"), list)}


_sessions_boot = _load_saved_sessions()
_sessions_disk = dict(_sessions_boot)   # what the file holds, so a save never re-reads it
_sessions_behind: set = set()   # lists being built behind a saved answer


def _save_sessions(skey: str, payload: dict) -> None:
    """This list over what the file had: a temp file, then a replace, the way
    toolsets saves its list. Called holding _sessions_lock."""
    if time.time() - _sessions_written.get(skey, 0.0) < _SESSIONS_SAVE_EVERY:
        return
    _sessions_written[skey] = time.time()
    _sessions_disk[skey] = payload
    try:
        with open(_sessions_file() + ".tmp", "w", encoding="utf-8") as f:
            json.dump(_sessions_disk, f)
        os.replace(_sessions_file() + ".tmp", _sessions_file())
    except OSError:
        pass   # the next start just builds, as before


def _sessions_build(key) -> dict:
    # Before the lock: how old an answer may be counts from the ask. Counted from when the lock came,
    # a build slower than the TTL was too old for everyone it kept waiting, and each built the list
    # again in turn: 36 s a list on a busy Mac (2026-12-30). Now the next build answers them all.
    oldest = max(time.monotonic() - _SESSIONS_TTL, _sessions_moved)
    with _sessions_lock:
        hit = _sessions_cache.get(key)
        if hit is None or hit[0] < oldest:
            hit = (time.monotonic(), _sessions_payload(*key))
            _sessions_cache[key] = hit
            _sessions_boot.pop(json.dumps(list(key)), None)
            _save_sessions(json.dumps(list(key)), hit[1])
        return hit[1]


def _sessions_cached(chat, project) -> dict:
    key = (chat, project)
    saved = _sessions_boot.get(json.dumps([chat, project]))
    if saved is not None and key not in _sessions_cache:
        if key not in _sessions_behind:   # a racing second ask only builds once more, harmlessly
            _sessions_behind.add(key)
            threading.Thread(target=_sessions_build_behind, args=(key,),
                             daemon=True, name="sessions-behind").start()
        return {**saved, "stale": True}
    return _sessions_build(key)


def _sessions_build_behind(key) -> None:
    try:
        _sessions_build(key)
    except Exception:  # noqa: BLE001 — the next ask builds in the request, as before
        _sessions_boot.pop(json.dumps(list(key)), None)
        traceback.print_exc()
    finally:
        _sessions_behind.discard(key)


def _reveal_target(path) -> str | None:
    """The real path behind an absolute one the OS file manager may be shown, or
    None. The roots are the ones the dashboard already serves files from: the
    editor reads any tree under BASE_PATH, and UPLOAD_DIR (the attachments) sits
    inside it. exists() comes first because realpath() raises on a NUL byte."""
    if not isinstance(path, str) or not os.path.isabs(path) or not os.path.exists(path):
        return None
    real = os.path.realpath(path)
    return real if browser.within_base(real) else None


def _reveal_argv(real: str) -> list[str]:
    """The file manager's command for a checked path: an argv, never a shell."""
    if sys.platform == "darwin":
        return ["open", "-R", real]    # -R selects it in Finder; plain `open` would launch it
    from bridge import startup
    if startup._wsl():                 # a Windows bridge runs in WSL: hand Explorer a Windows path
        win = subprocess.run(["wslpath", "-w", real], capture_output=True, text=True,
                             timeout=10, check=True, env=wsl.windows_env()).stdout.strip()
        # Windows exes aren't on a WSL PATH (startup._POWERSHELL says the same).
        return ["/mnt/c/Windows/explorer.exe", "/select,", win]
    return ["xdg-open", os.path.dirname(real)]


def _server_cwd(chat, body) -> str:
    """The run directory a dev-server request targets: an absolute
    worktree cwd if given, else a project rel, else the chat's active project.
    Mirrors the worktree resolution used by /local/sessions."""
    return (_abs_within((body.get("cwd") or "").strip())
            or _abs_project(body.get("cwd_rel") or body.get("project"))
            or state.project_dir(chat))


# Managed git worktrees live under a hidden dir at the workspace root (see
# git.worktree_path_for), so the project browser never surfaces them as projects.
_slug = git.slug


def _worktree_path(project_rel: str, branch: str) -> str:
    return git.worktree_path_for(project_rel, branch)


def _worktree_for_branch(abs_p: str, branch: str) -> "str | None":
    """The worktree git already has checked out on `branch`, wherever it lives, or
    None. Git is the source of truth here, not our naming convention: a branch can
    be checked out in exactly one tree, and that tree may be Claude Code's native
    `<repo>/.claude/worktrees/<slug>`, a hand-made `git worktree add`, or the
    project checkout itself. Paths outside BASE_PATH are ignored — we can't hand
    those to a session — which leaves git to report the collision."""
    if not branch:
        return None
    for w in git.worktrees(abs_p):
        if w.get("branch") == branch:
            return _abs_within(w.get("path") or "")
    return None


def _worktree_cwd(project, branch) -> "str | None":
    """The working-tree dir to operate on for a project+branch: the branch's linked
    worktree when one exists on disk, else the project checkout. None if the project
    is invalid. Lets status/diff/commit target the right tree per selected branch."""
    abs_p = _abs_project(project)
    if abs_p is None:
        return None
    b = (branch or "").strip()
    if b:
        wt = _worktree_for_branch(abs_p, b)          # git first
        if wt is not None:
            return wt
        # Only then the naming convention, and only if the dir agrees it's on that
        # branch: a session can `git checkout` a managed worktree onto another one.
        wt = _abs_within(_worktree_path(str(project), b))
        if wt is not None and git.current_branch_cached(wt) in (b, ""):
            return wt
    return abs_p


# Headless one-shot prompt for "generate commit message" (mirrors preview_detect).
# Tagged so its throwaway session is kept out of the unified list (native.scan).
_COMMIT_MSG_PROMPT = (
    native.INTERNAL_ONESHOT_TAG + "\n"
    "Write a single git commit message for the staged changes below. Use the "
    "Conventional Commits format — `type(scope): summary`, with an imperative "
    "summary under 72 chars; add a short body only if it conveys real information. "
    "Respond with ONLY the commit message: no markdown, no code fences, no "
    "preamble.\n\nDIFF:\n"
)


def _plain_commit_message(paths: "list[str]") -> str:
    """What SHIP commits with when generated messages are switched off: the files
    that moved, not a guess at why."""
    names = [p.split("/")[-1] for p in paths]
    head = ", ".join(names[:3])
    rest = len(names) - 3
    return f"update {head}{f' and {rest} more' if rest > 0 else ''}" if names else "update"


# Settings › Plugins › DEVICE RUNS (DeviceRunsPanel.tsx). SHARED DEVICES ON NOW
# asks Rivendell, so each instance's answer is kept 30 s; Set up and Remove run
# one at a time.
_SHARED_ON_TTL = 30.0
_shared_on: dict = {}     # instance id -> (monotonic at, {on, free} | None)
_setup_lock = device_side.setup_lock     # Set up or Remove going: the device takes no run meanwhile


def _run_going() -> bool:
    """Is a teammate's run going on this device: the one in flight, whichever
    instance sent it, or one whose helper a restart didn't end that its
    instance's worker hasn't taken back yet (device_side.sweep, take_adopted)."""
    return rivendell._device_run is not None or any(device_side._adopted.values())


def _shared_on_now(inst: dict) -> "dict | None":
    """How many shared devices Rivendell has on and free: kept 30 s, None when
    Rivendell can't say."""
    at, val = _shared_on.get(inst["id"], (float("-inf"), None))
    if time.monotonic() - at < _SHARED_ON_TTL:
        return val
    _shared_on[inst["id"]] = (time.monotonic(), val)     # polls meanwhile keep the last answer
    try:
        d = device_ask.list_devices(inst)
        val = {"on": int(d["on"]), "free": int(d["free"])}
    except Exception:  # noqa: BLE001 — unreachable, refused or malformed: nothing to show
        val = None
    _shared_on[inst["id"]] = (time.monotonic(), val)
    return val


def _device_rows() -> list:
    """The panel's blocks, one per enabled instance (a switched-off one isn't
    drawn, so it isn't looked at either): Share this device, where this device
    stands, the Claude account the runs you send use (its slot, None for the
    default login), the shared devices on now (asked of Rivendell only off
    macOS, the one view that shows them), whether a teammate's run is running
    here now (and its read-only session, to watch or stop) or which one ran
    last, and whether a Set up or Remove is going."""
    live = rivendell.status()
    last = device_share.last_run()
    running = _run_going()                           # one at a time on the device, whichever instance sent it
    session = device_view.running_session()          # None until the run's view is made
    setting = _setup_lock.locked()
    rows = []
    for inst in rivendell_instances.raw_instances():
        if not inst.get("enable"):
            continue
        share = device_share.share_state(inst)
        rows.append({
            "id": inst["id"], "name": inst.get("name", ""), "api_url": inst.get("api_url", ""),
            "enable": True, "status": live.get(inst["id"], {"state": "off"}),
            "share_device": bool(inst.get("share_device", True)),
            "device_account": inst.get("device_account"),
            "share": share,
            "shared_on": _shared_on_now(inst) if share["state"] == "NOT_MAC" else None,
            "running": running, "running_session": session, "last_run": last, "setup_running": setting,
        })
    return sorted(rows, key=lambda r: r["name"].lower())


class Handler(BaseHTTPRequestHandler):
    server_version = "ClaudeBridgeDashboard"
    _t0 = None   # when this request's first line was read (parse_request)

    def log_message(self, *a):  # silence default logging
        pass

    # Every request timed from its first line read to its answer written, less its
    # waits outside the bridge (reports.outside); a slow one is a report on a team
    # install (bridge/reports.py bridge_call).
    def handle_one_request(self):
        self._t0 = self._status = None
        super().handle_one_request()
        waited = reports.take_outside()
        if self._t0 is not None:
            reports.bridge_call(self.command, self.path, self._status, time.monotonic() - self._t0 - waited)

    def parse_request(self):
        t0 = time.monotonic()
        ok = super().parse_request()
        self._t0 = t0 if ok else None   # a line it refused was never a request
        return ok

    def send_response(self, code, message=None):
        self._status = code
        super().send_response(code, message)

    # --- low-level ---
    def _send(self, data: bytes, code: int, ctype: str, cache: str = "no-cache"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_image(self, data: bytes, ctype: str, cache: str):
        """A logo or gallery image: an SVG opened on its own must not run as this
        origin's page, so it goes sandboxed and never sniffed."""
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return None

    def _download(self, path: str, name: str):
        """A file someone sent (bridge/team.py), as a download only: never shown as
        a page of this origin, never sniffed into one."""
        try:
            with open(path, "rb") as f:
                data = f.read()
        except OSError:
            return self._json({"error": "not found"}, 404)
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return None

    def _json(self, obj, code: int = 200):
        raw, zipped = httpgz.maybe_gzip(
            json.dumps(obj).encode(), self.headers.get("Accept-Encoding", ""))
        if not zipped:
            return self._send(raw, code, "application/json")
        # Inlined _send plus the one extra header (_send has no header hook).
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _read_json(self):
        try:
            n = int(self.headers.get("Content-Length", 0) or 0)
            return json.loads(self.rfile.read(n) or b"{}")
        except (ValueError, json.JSONDecodeError):
            return None

    def _host_ok(self) -> bool:
        return self.headers.get("Host", "") in _HOSTS

    # --- routing ---
    def do_GET(self):
        try:
            u = urlparse(self.path)
            path, qs = u.path, parse_qs(u.query)
            # Before the Host gate on purpose: a share link has to open on a
            # phone, which is never `localhost`. The unguessable token in the
            # path is the authorisation, and the page it returns is one
            # session's transcript, read-only, with no API behind it. Every
            # other route stays loopback-only. (See bridge/share.py.)
            if path.startswith("/share/"):
                return self._share(path[len("/share/"):])
            if not self._host_ok():
                return self._json({"error": "bad host"}, 403)
            # Backstop for every /local/ read: GETs carry no token, so an <img>
            # on any page could fire one at localhost. A browser marks those
            # with Sec-Fetch-Site; this dashboard's own fetches, streams and
            # sockets are same-origin, a typed URL is "none", and non-browser
            # callers (curl, agents via MYSTICAL_DASH, the probe) send none.
            if path.startswith("/local/") and self.headers.get(
                    "Sec-Fetch-Site") not in (None, "same-origin", "none"):
                return self._json({"error": "cross-site request"}, 403)
            if path == "/local/runs" or path.startswith("/local/runs/"):
                # Another program's runs (bridge/run_api.py): its own token on
                # every route, reads too, and nothing else here answers to it.
                from bridge import run_api
                return self._json(*run_api.http("GET", path, qs, None,
                                                self.headers.get("X-Run-Token")))
            if path == "/local/ws/terminal":
                return self._terminal_ws(qs)
            if path == "/local/ws/browser":
                return self._browser_ws(qs)
            if path.startswith("/local/stream/"):
                return self._stream(path[len("/local/stream/"):], qs)
            if path.startswith("/local/"):
                return self._get_api(path, qs)
            if path == "/manifest.webmanifest":
                return self._manifest()
            return self._static(path)
        except Exception as e:  # noqa: BLE001
            self._safe500(e)

    def do_POST(self):
        try:
            if not self._host_ok():
                return self._json({"error": "bad host"}, 403)
            origin = self.headers.get("Origin")
            if origin is not None and origin not in _ORIGINS:
                return self._json({"error": "bad origin"}, 403)
            path = urlparse(self.path).path
            if path == "/local/gateway":
                # An agent's own relay (bridge/gateway_relay.py): its token reaches this
                # route and this one session, not the dashboard token's anything.
                from bridge import gateway
                body = self._read_json()
                if body is None:
                    return self._json({"error": "bad json"}, 400)
                out, code = gateway.handle(self.headers.get("X-Gateway-Token"),
                                           str(body.get("method") or ""), body.get("params") or {})
                return self._json(out, code)
            if path == "/local/hook":
                # An agent's hook (bridge/hook_dispatch.py), on the same scoped token.
                from bridge import gateway
                body = self._read_json()
                if body is None:
                    return self._json({"error": "bad json"}, 400)
                out, code = gateway.hook(self.headers.get("X-Gateway-Token"), body)
                return self._json(out, code)
            if path == "/local/runs" or path.startswith("/local/runs/"):
                # The run API (bridge/run_api.py), on its own token like the two
                # above: a program holding it starts and stops its runs only.
                from bridge import run_api
                return self._json(*run_api.http("POST", path, {}, self._read_json(),
                                                self.headers.get("X-Run-Token")))
            if not _tok_ok(self.headers.get("X-Dash-Token", "")):
                return self._json({"error": "unauthorized"}, 401)
            if path == "/local/dictation/transcribe":
                return self._dictation(path, None)      # a recording's bytes, not JSON
            body = self._read_json()
            if body is None:
                return self._json({"error": "bad json"}, 400)
            try:
                return self._post_api(path, body)
            finally:
                _sessions_changed()        # a user change shows on the next poll, not 2 s later
                _sessions_boot.clear()     # ... and never the last run's list again
        except Exception as e:  # noqa: BLE001
            self._safe500(e)

    def _dictation(self, path, body):
        """Voice input (bridge/dictation.py). GET is `body` False; the recording to write out is
        read here. Through the node port: one of the owner's own devices at admin may read the
        limits and record on this machine's key, and nothing else, whatever its level. A recording
        made here, or on the phone for a chat here (`session`), goes to the machine its chat runs on
        (bridge/dictation_node.py); one made on another machine brings `as` and stays on this one."""
        from bridge import dictation as d, dictation_node
        verb, via = path[len("/local/dictation"):].strip("/"), _via(self)
        if via and not (_owner_admin(via) and (body is False and not verb or verb in ("start", "finish", "transcribe"))):
            self.close_connection = True                # its body may still be unread
            return self._json({"error": "only on that machine itself"}, 403)
        try:
            if body is False:
                if verb == "account":
                    return self._json({"account": d.account()})
                if verb == "nodes":
                    return self._json({"nodes": dictation_node.others()})
                return self._json(d.state(private=not via)) if not verb else self._json({"error": "not found"}, 404)
            if verb == "transcribe":
                n = int(self.headers.get("Content-Length") or 0)
                if not 0 < n <= (d.CEILING_S + 1) * d.BYTES_PER_S:
                    self.close_connection = True
                    raise d.DictationError("too_long", "That recording is empty or too long.", 413)
                q = parse_qs(urlparse(self.path).query)
                rid, clean = (q.get("id") or [""])[0], q.get("clean") == ["1"]
                pcm = self.rfile.read(n)
                if len(pcm) != n:       # half a recording isn't one, and its words would be handed out as the whole's
                    self.close_connection = True
                    raise d.DictationError("cut", "Only part of the recording arrived.", 400)
                if not via or "." in rid:
                    return self._json(dictation_node.transcribe(rid, pcm, clean))
                try:
                    how = d.how(json.loads((q.get("as") or ["{}"])[0]))
                except ValueError:
                    raise d.DictationError("bad", "Expected an object", 400) from None
                return self._json({**d.transcribe(rid, pcm, clean, how, q.get("file") == ["1"]), "usage": d.usage()})
            if not isinstance(body, dict):
                raise d.DictationError("bad", "Expected an object", 400)
            if verb == "start":
                clean, edit = body.get("clean") is True, body.get("edit") is True
                if not via or "as" not in body and _via_owns(via, body.get("session")):
                    return self._json(dictation_node.start(body.get("session"), clean, edit, bool(via), body.get("id") or "",
                                                              need=body.get("seconds") or 0))
                return self._json(d.start(clean, d.how(body.get("as")), body.get("id") or "", lent=True, edit=edit,
                                          need=body.get("seconds") or 0))
            if verb == "finish":
                return self._json({"usage": dictation_node.finish(body.get("id"), body.get("seconds"), body.get("left") is True)})
            if verb == "test":
                return self._json(d.test())
            if verb == "key":
                d.set_key(body.get("key"))
            elif not verb:
                d.save(body.get("set"), body.get("confirm") or ())
            else:
                return self._json({"error": "not found"}, 404)
            return self._json(d.state())
        except d.DictationError as e:
            return self._json(e.body(), e.status)

    def _safe500(self, e):
        if not isinstance(e, (BrokenPipeError, ConnectionResetError)):   # a page that hung up isn't a fault
            # Otherwise only the page sees it, and it's gone once that closes.
            print(f"[dashboard] {self.command} {urlparse(self.path).path} failed:", file=sys.stderr)
            traceback.print_exc()
            reports.request_crash("dashboard", self.command, self.path, e)
        try:
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)
        except Exception:  # noqa: BLE001
            pass

    # --- GET reads (Host-gated; SOP protects responses) ---
    def _get_api(self, path, qs):
        if (owner := integrations.route_owner(path)) and not integrations.installed(owner):
            return self._json({"error": "not installed"}, 404)
        chat = _chat()
        if path == "/local/message-pins":
            from bridge import message_pins
            sid = (qs.get("session") or [""])[0]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                return self._json({"error": "not found"}, 404)
            pins = message_pins.read(s)
            if not _via(self):
                from bridge import node_content, node_mirror
                node = node_mirror.mirror_of(s)
                if node:
                    pins = [node_content.mark_turn(p, node) for p in pins]
            return self._json(pins)
        if path.startswith("/local/council/"):
            from bridge import council
            sid = path[len("/local/council/"):]
            if sid == "settings":
                s = council.settings()
                return self._json({**s, "accounts": council.candidates(s["reviewers"])})
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "no such session"}, 404)
            full = qs.get("full", ["0"])[0] == "1"
            cwd = team._session_dir(s)  # noqa: SLF001 - its worktree while that exists, as its turns
            if full and not os.path.isdir(cwd):
                return self._json({"error": "the session has no checkout"}, 400)
            return self._json(council.brief(sid, cwd, full))
        if path == "/local/nodes" or path.startswith("/local/nodes/"):
            return self._nodes("GET", path, qs, None, chat)
        if path == "/local/chat-images/file":
            got = multi_api.image_file(qs, chat)
            if not got:
                return self._json({"error": "not found"}, 404)
            return self._send(got[0], 200, got[1], cache="private, max-age=3600")
        if path == "/local/mcp-share/callback":
            return self._html_text(multi_api.oauth_callback(qs))
        if path == "/local/butler" and "cards" in qs:
            # What its Butler did between turns, for the machine that chat was made on. The board
            # is any paired device's to read; these hold briefs, so only for one that may read the chat.
            from bridge import butler, butler_activity
            sid = (qs.get("session") or [""])[0]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not butler.is_butler(s) or not _via_owns(_via(self), sid):
                return self._json({"error": "not found"}, 404)
            return self._json(butler_activity.kept(s, _qs_int(qs, "cards") or 0))
        if path == "/local/locks/calls":
            # What this device's Butler tasks here ask of its locks (bridge/butler_locks_node.py).
            if not (via := _via(self)):
                return self._json({"error": "not found"}, 404)
            from bridge import butler_locks_node, experimental
            if not experimental.enabled():
                return self._json({"error": "EXPERIMENTAL is off"}, 409)
            v = _qs_int(qs, "v")
            return self._json(butler_locks_node.calls(via, qs.get("boot", [""])[0], _qs_int(qs, "after") or 0,
                                                      -1 if v is None else v, _qs_int(qs, "wait") or 0,
                                                      *(qs.get(k, [""])[0].split(",") for k in ("capped", "free"))))
        if path == "/local/butler/followups" and not _via_owns(_via(self), (qs.get("session") or [""])[0]):
            return self._json({"error": "not found"}, 404)      # it quotes the chat
        if path == "/local/butler/overlap" and _via(self):
            # File paths of its tasks' checkouts: only for a device that may read the chat, as git/tasks.
            from bridge import butler_overlap
            sid = (qs.get("session") or [""])[0]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                return self._json({"error": "No such chat."}, 404)
            return self._json(*butler_overlap.get(s, _via(self)))
        with _butler_reach(_via(self), path):
            multi = multi_api.get(path[len("/local/"):], qs, chat)
        if multi is not None:
            if path == "/local/butler" and (via := _via(self)) and multi[1] == 200:
                from bridge import butler, butler_replies
                s = store.get_session((qs.get("session") or [""])[0])
                multi = (butler_replies.offered(multi[0], bool(butler._remote(s)),  # noqa: SLF001
                                                lambda child: _via_may_reply(via, s, child)), 200)
            if path == "/local/butler/retro" and (via := _via(self)) and multi[1] == 200:
                from bridge import butler, retro_replies
                s = store.get_session((qs.get("session") or [""])[0])
                multi = (retro_replies.offered(multi[0], bool(s and butler._remote(s)),  # noqa: SLF001
                                               lambda child: _via_may_reply(via, s, child)), 200)
            if path == "/local/butler" and not _via_owns(_via(self), (qs.get("session") or [""])[0]):
                multi[0].pop("followups", None)
            return self._json(*multi)
        if path == "/local/state":
            pd = state.project_dir(chat)
            return self._json({
                "project": {"rel": browser.rel(pd), "name": project_config.name(browser.rel(pd), os.path.basename(pd))},
                "server": devserver.server_state(),
                "servers": devserver.list_servers(),
                "dev_port": config.PREVIEW_PORT,
                "permission_mode": config.MINIAPP_PERMISSION_MODE,
                "models": models.get_models()})
        if path == "/local/paths":
            # NEW PROJECT's path field (bridge/pathhints.py): ?mode=suggest for an
            # empty field, else ?q=<typed>&kind=folder|clone.
            from bridge import pathhints
            if qs.get("mode", [""])[0] == "suggest":
                dirs = [d for k in store.projects_by_recency(chat) if (d := _project_dir(k))]
                return self._json(pathhints.suggest(dirs))
            kind = "clone" if qs.get("kind", [""])[0] == "clone" else "folder"
            return self._json(pathhints.complete(qs.get("q", [""])[0][:4096], kind))
        if path == "/local/projects":
            relp = (qs.get("dir", [""])[0] or "").strip()
            cur = config.BASE_PATH if relp in ("", "/") else os.path.realpath(
                os.path.join(config.BASE_PATH, relp.lstrip("/")))
            if not browser.within_base(cur) or not os.path.isdir(cur):
                cur = config.BASE_PATH
            real = os.path.realpath(cur)
            projects = browser.list_projects()
            return self._json({"rel": browser.rel(cur), "at_base": real == config.BASE_PATH,
                               "can_up": real != config.BASE_PATH,
                               "dirs": browser.list_dirs(cur),
                               "projects": projects,
                               # Which GitHub repo a folder actually points at —
                               # the folder tree says ainurhq, origin may say
                               # ainurdev.
                               "remotes": {r: slug for r in projects
                                           if (slug := github.origin_slug(
                                               os.path.join(config.BASE_PATH, r.lstrip("/"))))},
                               "hidden": project_config.hidden_projects(),
                               "names": project_config.names(),
                               "marks": projectmarks.marks(projects),
                               # The bridge's own checkout, so the dashboard
                               # knows which project's logo is ours.
                               "self": _self_rel(),
                               # Folders outside BASE_PATH you allowed, and the
                               # folder chats live in: how the sidebar tells a
                               # chat from a repo, and what SETTINGS can remove.
                               "roots": browser.roots.listing(),
                               "chats": browser.rel(os.path.join(config.BASE_PATH, browser.CHATS_DIR)),
                               # Where a rel is on disk (a project head's hover, COPY PATH):
                               # "/x" under base, "~/x" (an allowed outside folder) under home.
                               "base": config.BASE_PATH,
                               "home": os.path.expanduser("~")})
        if path.startswith("/local/project-mark/logo/"):
            got = projectmarks.logo(path[len("/local/project-mark/logo/"):])
            if got is None:             # a pinned Butler's own image is served here too
                from bridge import butler as _butler
                got = _butler.icon(path[len("/local/project-mark/logo/"):])
            if got is None:
                return self._json({"error": "no such logo"}, 404)
            # The name is the bytes' hash, so a logo never changes under it.
            return self._send_image(*got, "public, max-age=31536000, immutable")
        if path == "/local/tabs":
            # The Main area's Tab strip, one for the Install (bridge/tabs.py).
            return self._json(tabs.listing(_chat()))
        if path == "/local/workspaces/discover":
            # The Sort your folders card: every project with sessions, under its top folder.
            return self._json(folderscan.discover(chat))
        if path == "/local/git-level":
            # The model menu's GIT switch (bridge/gitlevel.py): the level in force for a
            # chat (its project read from the row) or a project, and each scope's pick.
            sid = (qs.get("session") or [""])[0] or None
            if not _via(self) and (far := _git_level_far(sid, "GET", None)) is not None:
                return self._json(*far)
            row = store.get_session(sid) if sid else None
            project = (row or {}).get("project") or (qs.get("project") or [""])[0] or None
            return self._json({**gitlevel.state(sid if row else None, project), "project_key": project})
        if path == "/local/workspaces":
            # The sidebar's workspaces, and the bridge's answer for every discovered
            # project (`projects`), so a group with no session yet still files right.
            return self._json({**workspaces.listing(), "projects": folderscan.project_map(chat)})
        if path.startswith("/local/workspaces/image/"):
            got = workspaces.image(path[len("/local/workspaces/image/"):])
            if got is None:
                return self._json({"error": "no such picture"}, 404)
            # Named by its bytes' hash, like a project logo.
            return self._send_image(*got, "public, max-age=31536000, immutable")
        if path == "/local/project-mark/repo":
            # The mark editor's From this repo strip: the pictures the repo
            # tracks, each served by its hash like a stored logo.
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json({"images": projectmarks.repo_images(browser.rel(abs_p))})
        if path == "/local/project-mark/style":
            # STYLE WITH AI's run: its answers so far, for the Projects page and the bell.
            return self._json(logostyle.state())
        if path == "/local/project-mark/style/candidates":
            # What the page draws on the contact sheet (bridge/projectmarks.py).
            return self._json(projectmarks.style_candidates())
        if path == "/local/history":
            native.refresh(chat)           # surface VSCode sessions in the history view
            archived = qs.get("archived", ["0"])[0] == "1"
            return self._json({"sessions": profiles.history(chat, include_archived=archived)})
        if path == "/local/running":
            # `seen`: the page's last click or keypress — Telegram's "away" is
            # nobody clicking in any dashboard (bridge/notices.py). `needs`: the
            # one NEEDS YOU list the bell and the Mac menu bar both draw.
            try:
                notices.seen(float((qs.get("seen") or ["x"])[0]))
            except ValueError:
                pass
            snap = runner.running_snapshot(chat)
            needs = notices.needs(snap.get("status") or {})
            if not _via(self):
                # Chats listed here from a paired node show what they do there (node_mirror):
                # its own running chats, a Butler's tasks among them. Beside, never over, a
                # state this machine holds (a turn it runs there itself). After `needs`: the
                # bell and alerts stay this machine's; the node pings for its own.
                from bridge import node_mirror
                far = node_mirror.live_states()
                if far:
                    snap = {**snap, "status": {**far, **(snap.get("status") or {})}}
            return self._json({**snap, "watched": _watched(qs),
                               "needs": needs,
                               # STYLE WITH AI while it runs: the bell's live row.
                               "styling": logostyle.live()})
        if path == "/local/notices":
            return self._json({"notices": notices.feed(), "prefs": notices.prefs(),
                               "quiet": notices.quiet(),
                               # Whether any route to Telegram exists at all (System ▸ Telegram).
                               "telegram": bool(config.NOTIFY_ENABLE and config.TOKEN)})
        if path.startswith("/local/changelog/media/"):
            return self._change_media(path[len("/local/changelog/media/"):])
        if path == "/local/changelog":
            # project: where the changelog's Ask Claude starts its session (this checkout)
            return self._json({"notices": notices.changelog(), "project": selfupdate.project()})
        if path == "/local/queue":
            sid = (qs.get("session", [""])[0] or "").strip()
            if sid and not _via_queues(_via(self), chat, sid):
                return self._json({"error": "not found"}, 404)
            return self._json(queue_manager.snapshot(sid) if sid else
                              {"session_id": "", "seq": 0, "paused": False, "items": []})
        if path == "/local/flows":
            from bridge import flowsettings
            return self._json(flowsettings.state())
        if path == "/local/flow":
            from bridge import paths, tickets
            sid = (qs.get("session", [""])[0] or "").strip()
            s = store.get_session(sid) if sid else None
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            try:
                tset = tickets.flow_set(sid)
            except Exception:
                tset = None
            flow = paths.get(sid)
            if flow:
                flow["stations"] = paths.stations(sid)   # the steps as they stand: FLOW draws these
            # pack: the DESIGN PACK gate is open for it, so the prompt box offers BOLD beside DESIGN.
            return self._json({"flow": flow, "past": paths.past(sid), "set": tset, "pack": paths.design_pack(sid)})
        if path == "/local/tickets":
            from bridge import tickets
            return self._json({"sets": [x for x in tickets.summaries()   # this chat's flows' sets only
                                        if (store.get_session(x.get("parent_session") or "") or {}).get("chat_id") == chat]})
        if path == "/local/usage":
            from bridge import usage
            return self._json(usage.shown() or usage.get_usage())
        if path == "/local/provider-usage":
            # Every provider account's windows and credits in one shape (bridge/provider_usage):
            # Claude's logins, Codex, Kimi. ?fresh=N reads any older than N s (0 = now).
            from bridge import providers
            fresh = _qs_int(qs, "fresh")
            return self._json({"providers": providers.usage_all(None if fresh is None else max(0, fresh))})
        if path == "/local/today":
            # Local midnight, not "24h ago" — the header chip reads "TODAY".
            import datetime
            midnight = datetime.datetime.now().replace(
                hour=0, minute=0, second=0, microsecond=0).timestamp()
            return self._json(store.today(chat, midnight))
        if path == "/local/wins":
            # HOME's spine: what shipped today, the stretches worked, the gaps away.
            from bridge import wins
            return self._json(wins.today(chat))
        if path == "/local/report":
            # back=1 → the completed week (what the Monday push covers).
            return self._json(report.weekly(chat, back=_qs_int(qs, "back") or 0))
        if path == "/local/accounts":
            from bridge import accounts, ladder, usage
            # ?fresh=N reads any login whose meter is older than N s (0 = now):
            # the PROFILE menu on open, and its Check now.
            fresh = _qs_int(qs, "fresh")
            return self._json({
                "accounts": accounts.with_meters(usage.CACHE_TTL if fresh is None else max(0, fresh)),
                "default_policy": ladder.default_policy(),
                "pending_login": accounts.pending_login()})
        if path == "/local/profiles":
            return self._json(profiles.api_list())
        if path == "/local/styles":
            sid = (qs.get("session", [""])[0] or "").strip()
            s = store.get_session(sid) if sid else None
            if sid and (not s or s["chat_id"] != chat):
                return self._json({"error": "not found"}, 404)
            return self._json(styles_for(s))
        if path == "/local/aifeatures":
            from bridge import aifeatures
            return self._json({"features": aifeatures.state()})
        if path == "/local/savers":
            from bridge import savers
            return self._json({"savers": savers.state()})
        if path in ("/local/dictation", "/local/dictation/account", "/local/dictation/nodes"):
            return self._dictation(path, False)
        if path == "/local/integrations":
            return self._json({"plugins": integrations.state()})
        if path == "/local/envsettings":
            from bridge import envsettings
            return self._json({"settings": envsettings.state()})
        if path == "/local/usage-sharing":
            from bridge import usagesharing
            return self._json({"share": usagesharing.answer()})
        if path == "/local/telegram/hold":
            from bridge import tghold
            return self._json(tghold.status())
        if path == "/local/reports":
            return self._json(reports.status())
        if path == "/local/storage":
            # SETTINGS ▸ System ▸ Storage: what sessions left on disk (bridge/storage.py).
            from bridge import storage
            return self._json(storage.scan())
        if path == "/local/startup":
            from bridge import startup
            return self._json(startup.state())
        if path == "/local/next":
            from bridge import nextup
            kind = qs.get("kind", ["next"])[0]
            if kind not in nextup.KINDS:
                return self._json({"error": f"unknown kind: {kind}"}, 400)
            return self._json(nextup.board(chat, qs.get("project", [None])[0], kind))
        if path == "/local/shots":
            from bridge import shots
            try:
                since = float(qs.get("since", ["0"])[0])
            except ValueError:
                return self._json({"error": "since must be epoch seconds"}, 400)
            return self._json(shots.since(chat, since))
        if path == "/local/sessions":
            if not _via(self):
                # The paired nodes' chats, copied into this list (bridge/node_mirror.py),
                # behind: this answer is the list as it is; a change drops the cache.
                # Not for a request through the node port: one hop.
                from bridge import node_mirror
                node_mirror.refresh_lists(chat)
            return self._json(_sessions_cached(chat, qs.get("project", [None])[0]))
        # Before the transcript route below, which would otherwise swallow this
        # (it takes the first path segment and ignores the rest).
        if path.startswith("/local/sessions/") and path.endswith("/breakdown"):
            sid = path[len("/local/sessions/"):-len("/breakdown")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            return self._json(attribution.breakdown(sid))
        # Computer use's Tools row (bridge/computer.py).
        if path.startswith("/local/sessions/") and path.endswith("/computer"):
            from bridge import computer
            sid = path[len("/local/sessions/"):-len("/computer")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            return self._json(computer.status(sid))
        # The SESSION tab's window, time and spend, from the CLI's own transcript.
        if path.startswith("/local/sessions/") and path.endswith("/meter"):
            sid = path[len("/local/sessions/"):-len("/meter")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            return self._json(meter.read(s, store.turn_metrics(sid)) or {})
        if path.startswith("/local/sessions/"):
            sid = path[len("/local/sessions/"):].split("/")[0]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            if (part := qs.get("part", [""])[0]) in ("outline", "prompts"):
                return self._json(transcript_part(s, part))     # the rest of a lean page
            if not _via(self) and (s.get("origin") or "").startswith("mirror:"):
                # Another machine's chat: what it added there since the last look first.
                from bridge import node_mirror
                node_mirror.catch_up(s)
            if not _via(self):
                from bridge import butler_activity
                butler_activity.pull(s, wait=0 if cursor else 1)     # one made here, run on another machine
            from bridge import node_content, node_mirror, savers
            page = transcript_for(s, cursor, tail=_qs_int(qs, "tail"), before=_qs_int(qs, "before"),
                                  lean=bool(_qs_int(qs, "lean")), rev=qs.get("rev", [None])[0],
                                  upto=qs.get("upto", [None])[0])
            if not _via(self):
                # Another machine's chat: its pictures are that machine's paths, drawn
                # from there (bridge/node_content.py). Not for a device asking through
                # the node port: one hop.
                page = node_content.mark_transcript(page, node_mirror.mirror_of(s))
            # savers: the trials this session drew the saver in (its prompts' tag)
            # now: this clock, for a machine that copies the times (sender.here)
            return self._json({**page, "savers": savers.arms_for(sid), "now": time.time()})
        if path.startswith("/local/sync/"):
            # The work in a project here, for a paired device that syncs it to itself
            # (bridge/node_sync.py). Reads only; a chat's own checkout only when that
            # device may read the chat (_via_reads_chat); else the project's, as for a chat that isn't there.
            from bridge import node_sync
            via, sub = _via(self), path[len("/local/"):]
            pairing = _via_pairing(via)
            if not _via_granted(via, sub, "GET"):
                return self._json({"error": "not found"}, 404)      # since the node port let it in
            of = []

            def cwd_of(sid):
                if not _via_reads_chat(via, sid, sub):
                    return None
                of.append(sid)
                return (store.get_session(sid) or {}).get("cwd")
            got, code, ctype = node_sync.serve(path[len("/local/sync/"):], qs, cwd_of)
            # Git and hashing there can take minutes: asked again before any of it is said, of the same pairing.
            if (_via_pairing(via) != pairing or not _via_granted(via, sub, "GET")
                    or not all(_via_reads_chat(via, sid, sub) for sid in of)):
                return self._json({"error": "not found"}, 404)
            if isinstance(got, bytes):
                return self._send(got, code, ctype)
            return self._json(got, code)
        if path == "/local/attachment":
            p = qs.get("path", [""])[0]
            if (via := _via(self)) and not (_via_granted(via, "attachment", "GET") and _via_owns_upload(via, p)):
                return self._json({"error": "not found"}, 404)
            from bridge import node_content
            if (there := node_content.unmark(p)):
                # A picture in a chat on another machine: from that machine, now
                # (bridge/node_content.py). Never through the node port (one hop):
                # _via_owns_upload above refuses a path outside UPLOAD_DIR.
                got = node_content.fetch(*there)
                if not got:
                    return self._json({"error": "not found"}, 404)
                return self._send(got[0], 200, got[1], cache="private, max-age=300")
            return self._attachment(p)
        if path == "/local/send-target":
            from bridge import run_target
            via = _via(self)
            try:
                return self._json(run_target.offer(
                    chat, (qs.get("session_id") or [""])[0], via, lambda s: _via_owns(via, s),
                    relayed=(qs.get("relayed") or [""])[0] == "1",
                    condition=(qs.get("only_if") or [""])[0] == "1"))
            except run_target.Refused as e:
                return self._json(e.body(), e.code)
        if path.startswith("/local/run/"):
            job = runner.get_job(path[len("/local/run/"):])
            if not job or not _via_reads_turn(_via(self), job):
                return self._json({"error": "not found"}, 404)
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            return self._json(job.snapshot(cursor))
        if path == "/local/logs":
            try:
                n = int(qs.get("n", ["200"])[0])
            except ValueError:
                n = 200
            return self._json({"lines": devserver.log_tail(n)})
        if path in ("/local/git/tasks", "/local/git/inspect"):
            from bridge import git_inspect
            sid = (qs.get("session") or [""])[0]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                return self._json({"error": "No such chat."}, 404)
            return self._json(*git_inspect.get(s, path, {k: v[0] for k, v in qs.items() if v}, _via(self)))
        if path == "/local/git":
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(git.status(cwd))
        if path == "/local/git/log":
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            try:
                limit = int(qs.get("limit", ["200"])[0])
            except ValueError:
                limit = 200
            return self._json({"commits": git.log_graph(cwd, limit)})
        if path == "/local/git/incoming":
            # The GIT tab's COMING IN (origin's commits HEAD lacks) and, diverged,
            # the dry run the hero shows before you press Merge.
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            st = git.status(cwd)
            diverged = st.get("ahead", 0) > 0 and st.get("behind", 0) > 0
            return self._json({"commits": git.incoming(cwd) if st.get("behind") else [],
                               "clash": git.merge_check(cwd) if diverged else None})
        if path == "/local/git/ledger":
            # The GIT tab's line: commits only here, commits on origin the base
            # lacks, and how far the base moved. The base is your Target pick,
            # else the PR's, else the default branch; a branch is never its own.
            project, branch = qs.get("project", [None])[0], (qs.get("branch", [""])[0] or "").strip()
            cwd = _worktree_cwd(project, branch)
            abs_p = _abs_project(project)
            if cwd is None or abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            name = git.current_branch(cwd)
            picks = project_config.branch_targets(browser.rel(git.main_checkout(abs_p) or abs_p))
            base = {**prstatus.cached_bases(abs_p), **picks}.get(name)
            if base is None:
                base = git.default_branch(abs_p)
            return self._json({**git.ledger(cwd, "" if base == name else base),
                               "branches": [b for b in git.branches(abs_p) if b != name]})
        if path == "/local/git/show":
            # One commit from the graph: its changed files, or one file's diff.
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            sha = (qs.get("sha", [""])[0] or "").strip()
            fpath = qs.get("path", [""])[0]
            if fpath:
                return self._json({"path": fpath, "diff": git.show_file(cwd, sha, fpath)})
            if qs.get("info", [""])[0]:
                # The whole commit, for its own Main-area tab: message, people, parents, files.
                return self._json(git.commit_info(cwd, sha))
            return self._json(git.commit_files(cwd, sha))
        if path == "/local/git/all":
            seen, targets = set(), []
            for s in store.list_sessions_all(chat):
                rel = s["project"]
                if rel in seen:
                    continue
                seen.add(rel)
                abs_p = _abs_project(rel)
                if abs_p is not None:
                    targets.append((rel, abs_p))
            # ponytail: 8 threads, not one per repo — every badge is four git
            # subprocesses, so serial made this the slowest read on the page
            # (158ms). Raise the cap if someone tracks more than ~30 projects.
            with ThreadPoolExecutor(min(8, len(targets)) or 1) as pool:
                badges = list(pool.map(lambda t: git.badge(t[1]), targets))
            return self._json({"repos": {rel: b for (rel, _), b in zip(targets, badges)
                                         if b is not None}})
        if path == "/local/git/diff":
            project = qs.get("project", [None])[0]
            abs_p = _abs_project(project)
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            fpath = qs.get("path", [""])[0]
            base = (qs.get("base", [""])[0] or "").strip()
            head = (qs.get("head", [""])[0] or "").strip()
            if base and head:
                refs = set(git.branches(abs_p)) | {git.default_branch(abs_p)}
                if base not in refs or head not in refs:
                    return self._json({"error": "invalid ref"}, 400)
                return self._json({"path": fpath, "diff": git.diff_ref(abs_p, base, head, fpath)})
            # working-tree diff: target the selected branch's worktree
            cwd = _worktree_cwd(project, (qs.get("branch", [""])[0] or "").strip())
            return self._json({"path": fpath, "diff": git.diff(cwd, fpath)})
        if path in ("/local/complete/paths", "/local/complete/symbols"):
            # The composer's completions from disk (bridge/complete.py): this dashboard only.
            from bridge import complete
            cwd = _worktree_cwd(qs.get("project", [None])[0], (qs.get("branch", [""])[0] or "").strip())
            if path.endswith("/symbols"):
                return self._json({"symbols": complete.symbols(cwd) if cwd else []})
            return self._json({"paths": complete.paths(cwd or os.path.expanduser("~"), qs.get("prefix", [""])[0])})
        if path == "/local/files/tree":
            # EDITOR tab: the whole working tree of the selected branch/worktree
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            if "dir" in qs:     # FILES, a level at a time (git.list_dir); "/" is the root
                level = git.list_dir(cwd, qs["dir"][0])
                if level is None:
                    return self._json({"error": "invalid dir"}, 400)
                return self._json({**level, "dir": qs["dir"][0].strip("/"),
                                   "ignored": git.ignored_paths(cwd), "root": cwd})
            if qs.get("ignored", [""])[0] == "0":     # the composer's @ list
                return self._json({"files": git.list_tree(cwd, ignored=False), "root": cwd})
            return self._json({"files": git.list_tree(cwd),
                               "ignored": git.ignored_paths(cwd),
                               "root": cwd})   # absolute, for Show in Finder
        if path == "/local/files/read":
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            rel = qs.get("path", [""])[0]
            out = git.read_file(cwd, rel)
            if out.get("ok"):
                # Indent rules ride along with the content so the editor can
                # configure the buffer without a second round trip.
                out.update(fmt.indent_for(cwd, out.get("path") or rel))
                out["formatter"] = fmt.formatters_for(cwd, rel)[0] is not None
            return self._json(out)
        if path == "/local/files/head":
            # EDITOR: the open file as committed at HEAD
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            out = git.read_head(cwd, qs.get("path", [""])[0])
            return self._json(out, 200 if out["ok"] else 400)
        if path == "/local/files/grep":
            # EDITOR search-in-files (the palette's `#` mode, FILES' SEARCH); mode=word|def
            # backs find-references / go-to-definition
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            # FILES' search scope (git.grep): absent, its defaults
            scope = {k: qs[k][0] == "1" for k in ("hidden", "ignored", "deps") if qs.get(k)}
            # PROJECT ▸ Docs' Text search: only these files, one per line (git.grep paths)
            if qs.get("paths"):
                scope["paths"] = qs["paths"][0].split("\n")
            return self._json({"hits": git.grep(cwd, (qs.get("q", [""])[0] or "")[:200],
                                                mode=qs.get("mode", [""])[0], **scope)})
        if path == "/local/github/issues":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(github.issues(abs_p))
        if path == "/local/github/pr/status":
            # The chat header's PR chip (bridge/prstatus.py). The bridge caches it
            # for each (repo, branch), so every open tab polling it costs one gh call.
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(prstatus.snapshot(
                abs_p, (qs.get("branch", [""])[0] or "").strip(),
                force=qs.get("force", ["0"])[0] == "1",
                session=(qs.get("session", [""])[0] or "").strip()))
        if path == "/local/rivendell":
            live = rivendell.status()
            insts = [{**i, "status": live.get(i["id"], {"state": "off"})}
                     for i in rivendell_instances.instances()]
            return self._json({"instances": insts, "video": rivendell_video.tools()})
        if path == "/local/rivendell/devices":
            return self._json({"instances": _device_rows()})
        # TEAM (bridge/team.py): the roster, what was sent here, what you sent.
        if path == "/local/rivendell/team":
            return self._json(team.overview())
        if path == "/local/rivendell/team/preview":
            try:
                return self._json(team.preview((qs.get("session", [""])[0] or "").strip()))
            except team.TeamError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/rivendell/team/file":
            got = team.file_path((qs.get("id", [""])[0] or "").strip())
            return self._download(*got) if got else self._json({"error": "not found"}, 404)
        if path in ("/local/rivendell/team/transcript.md", "/local/rivendell/team/update.md"):
            # The whole session for CONTINUE HERE, or only what's new for CONTINUE IN YOURS.
            md = (team.transcript_md if path.endswith("/transcript.md") else team.update_md)(
                (qs.get("id", [""])[0] or "").strip())
            if md is None:
                return self._json({"error": "not found"}, 404)
            return self._send(md.encode(), 200, "text/markdown; charset=utf-8", "no-store")
        if path == "/local/rivendell/team/earlier":
            got = team.earlier((qs.get("id", [""])[0] or "").strip())
            return self._json(got) if got else self._json({"error": "not found"}, 404)
        if path == "/local/rivendell/queue":
            # One flat, oldest-first stream across every instance — the rows
            # held for a decision and the runs in flight, each with its
            # instance name so the PLUGINS and QUEUE panels can label it.
            names = {i["id"]: (i.get("name") or i["id"])
                     for i in rivendell_instances.instances()}
            rows = [{**item, "status": "held", "instance_id": wid, "instance": names.get(wid, wid)}
                    for wid, pending in rivendell.queue().items()
                    for item in pending]
            rows += [{**r, "status": "running", "instance": names.get(r["instance_id"], r["instance_id"])}
                     for r in rivendell.running()]
            rows.sort(key=lambda r: r["created_at"])
            return self._json({"queue": rows})
        if path == "/local/rivendell/tasks":
            # The RIVENDELL tab: open tasks for the repos this checkout's remotes
            # name — every remote, as the task check asks (an NR checkout's
            # board links its `nr` remote, not origin). No GitHub remote ->
            # nothing to ask Rivendell about.
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            slug, answer = rivendell._slug_answer(abs_p)
            # No project links this checkout (or it has no GitHub remote): the
            # tab shows the owner's tasks across every project instead.
            if slug is None or (answer.get("instances") and not answer.get("projects")
                                and not answer.get("errors")):
                return self._json({"slug": slug, "everywhere": True, **rivendell.everywhere()})
            return self._json({"slug": slug, **answer})
        if path == "/local/rivendell/taskstate":
            # The task tab (docs/superpowers/specs/rivendell-task-check.md): the
            # branch's Rivendell task, beside the branch in the prompt box and
            # in the GIT tab. A null task draws nothing.
            from bridge import aifeatures
            cwd = _worktree_cwd(qs.get("project", [None])[0], (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json({"task": rivendell.task_state(cwd) if aifeatures.enabled("rvtrack") else None})
        if path in ("/local/rivendell/task", "/local/rivendell/todolist"):
            # The RIVENDELL tab's peek (one task in full, and the spec its
            # description defers to) and NEXT UP (the project's todolist), both
            # read off Rivendell's /mcp with this bridge's token.
            iid = (qs.get("instance_id", [""])[0] or "").strip()
            key = "task_id" if path.endswith("/task") else "project_id"
            oid = (qs.get(key, [""])[0] or "").strip()
            if not iid or not oid:
                return self._json({"error": f"instance_id and {key} are required"}, 400)
            try:
                if path.endswith("/task"):
                    return self._json(rivendell.task_detail(iid, oid))
                return self._json({"todolist": rivendell.todolist(iid, oid)})
            except rivendell.TasksError as e:
                return self._json({"error": str(e), "code": e.code},
                                  502 if e.code == "unreachable" else 400)
        if path == "/local/project/settings":
            abs_p = (_abs_within((qs.get("cwd", [""])[0] or "").strip())
                     or _abs_project(qs.get("cwd_rel", [None])[0] or qs.get("project", [None])[0])
                     or state.project_dir(chat))
            rel = browser.rel(abs_p)
            branch = (qs.get("branch", [""])[0] or "").strip() or None
            return self._json({
                "scripts": project_config.package_scripts(abs_p),
                "run_cmd": project_config.run_cmd(rel, branch),
                "prod_url": project_config.prod_url(rel, branch),
                "design_project": project_config.design_project(rel, branch),
                "map": graphmap.repo_on(abs_p),
                "name": project_config.name(rel),
                "default_cmd": config.START_CMD,
                "log_path": devserver.DEV_LOG_REL,
            })
        if path == "/local/design/prompt":
            from bridge import designsync
            abs_p = (_abs_within((qs.get("cwd", [""])[0] or "").strip())
                     or _abs_project(qs.get("cwd_rel", [None])[0]
                                     or qs.get("project", [None])[0])
                     or state.project_dir(chat))
            rel = browser.rel(abs_p)
            branch = (qs.get("branch", [""])[0] or "").strip() or None
            kind = (qs.get("kind", [""])[0] or "").strip()
            if kind == "link":
                return self._json({"prompt": designsync.link_prompt(rel)})
            pid = project_config.design_project(rel, branch)
            if not pid:
                return self._json({"error": "no design project linked"}, 400)
            if kind == "pull":
                name = (qs.get("name", [""])[0] or "").strip()
                return self._json({"prompt": designsync.pull_prompt(
                    pid, rel, designsync.slug(name))})
            if kind == "push":
                return self._json({"prompt": designsync.push_prompt(pid, rel)})
            return self._json({"error": "unknown kind"}, 400)
        if path == "/local/shell":
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            return self._json(shell.snapshot(cursor))
        if path == "/local/terminals":
            # v2: TERMINALS' list (bridge/terminals.py): home terminals, `where`
            # and `title`, the replay, and terminals on a paired machine. A client
            # newer than the running bridge reads its absence as "press ⟳".
            return self._json({"terminals": terminals.info(qs.get("project", [None])[0], _via(self)), "v": 2})
        if path == "/local/servers":
            return self._json({"servers": devserver.list_servers()})
        if path == "/local/sysinfo":
            return self._json(sysinfo.host_stats())
        if path == "/local/weather":
            return self._json(weather.current())
        if path == "/local/weather/search":
            return self._json(weather.search((qs.get("q", [""])[0] or "")[:80]))
        if path == "/local/git/branches":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json({"branches": git.branches(abs_p),
                               "current": git.current_branch(abs_p),
                               "default": git.default_branch(abs_p)})
        if path == "/local/git/branchstatus":
            # The BRANCHES rail tab: every branch and checkout against where it goes.
            # A PR's base (cached, no gh here) sets that, and your Target ▸ pick beats it.
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            picks = project_config.branch_targets(browser.rel(git.main_checkout(abs_p) or abs_p))
            return self._json({**git.branch_status(abs_p, {**prstatus.cached_bases(abs_p), **picks}),
                               "picks": picks})
        if path == "/local/github/prs":
            # The BRANCHES tab's PR chips: one cached read per repo, no pings.
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json({"prs": prstatus.branch_prs(abs_p)})
        if path == "/local/git/worktrees":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            wts = git.worktrees(abs_p)
            for w in wts:
                w["rel"] = browser.rel(w["path"]) if browser.within_base(w["path"]) else None
            # Branch names, not per-worktree flags: the WORKTREES tab lists
            # branches without a worktree too, and marks both from one set.
            return self._json({"worktrees": wts, "merged": git.merged_branches(abs_p)})
        if path == "/local/git/since":
            # Drift since a checkpoint's commit (turns.sha).
            cwd = _worktree_cwd(qs.get("project", [None])[0],
                                (qs.get("branch", [""])[0] or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(git.since(cwd, (qs.get("sha", [""])[0] or "").strip()))
        if path == "/local/git/compare":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            base = (qs.get("base", ["main"])[0] or "main").strip()
            head = (qs.get("head", [""])[0] or git.current_branch(abs_p)).strip()
            three_dot = (qs.get("dots", ["3"])[0] or "3").strip() != "2"
            # Only real branches, as /local/git/diff: any page can fire this GET,
            # and `base=--output=<path>` once made git diff overwrite that file.
            refs = set(git.branches(abs_p)) | {git.default_branch(abs_p)}
            if base not in refs or head not in refs:
                return self._json({"error": "invalid ref"}, 400)
            return self._json(git.compare(abs_p, base, head, three_dot))
        if path in ("/local/team", "/local/team/agent"):
            # The Agents view (bridge/agent_team.py): a chat's Claude sub-agents as a tree, and one up close.
            from bridge import agent_team
            sid = qs.get("session", [""])[0]
            s = store.get_session(sid) if sid else None
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if path == "/local/team":
                return self._json(agent_team.team(s))
            one = agent_team.agent(s, qs.get("agent", [""])[0])
            return self._json(one) if one else self._json({"error": "not found"}, 404)
        if path == "/local/agents":
            sid = qs.get("session", [""])[0]
            s = store.get_session(sid) if sid else None
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            return self._json(agents.session_agents(s))
        if path == "/local/agents/activity":
            sid = qs.get("session", [""])[0]
            s = store.get_session(sid) if sid else None
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            return self._json(agents.agent_activity(s, qs.get("agent", [""])[0], cursor,
                                                    qs.get("workflow", [""])[0] or None))
        # Non-Claude ACP agent presets/accounts (bridge/acp_agents.py). Named
        # off "/local/agents" on purpose: that path above is the Claude
        # subagent viewer, an unrelated feature this must not shadow.
        if path == "/local/acp/agents":
            return self._json(acp_agents.api_info())
        if path == "/local/graph/install":
            return self._json(graphmap.install_state())
        if path == "/local/graph/state":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(graphmap.graph_state(abs_p))
        if path == "/local/graph/html":
            abs_p = _abs_project(qs.get("project", [None])[0])
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            fp = os.path.join(abs_p, graphmap.OUT_DIR, "graph.html")
            if not os.path.isfile(fp):
                # the MAP tab iframes this, so a JSON body renders as a raw blob
                return self._send(b"<!doctype html><body style='background:#0a0a0a;"
                                  b"color:#888;font:12px monospace;padding:14px'>"
                                  b"no map on disk - build one from the MAP tab.",
                                  404, "text/html; charset=utf-8")
            with open(fp, "rb") as f:
                return self._send(f.read(), 200, "text/html; charset=utf-8")
        if path == "/local/graph/explain":
            abs_p = _abs_project(qs.get("project", [None])[0])
            q = (qs.get("q", [""])[0] or "").strip()
            if abs_p is None or not q:
                return self._json({"error": "invalid project or query"}, 400)
            return self._json({"text": graphmap.explain(abs_p, q)})
        if path == "/local/learn":
            from bridge import learn
            project = qs.get("project", [None])[0]
            if project == "*":
                # ALL scope — every repo's lessons in one list. No single repo to
                # report a switch for, so the tab hides the per-repo toggle here.
                return self._json({"lessons": learn.all_lessons(), "repo_enabled": True})
            abs_p = _abs_project(project)
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            name = (qs.get("file", [""])[0] or "").strip()
            if name:
                body = learn.read(abs_p, name)
                if body is None:
                    return self._json({"error": "not found"}, 404)
                return self._json({"file": name, "body": body})
            return self._json({"lessons": learn.lessons(abs_p),
                               "repo_enabled": learn.repo_enabled(browser.rel(abs_p))})
        if path == "/local/inspector":
            from bridge import inspector
            return self._json({"on": inspector.running(),
                               "base_url": inspector.base_url(),
                               "entries": inspector.entries()})
        if path == "/local/toolsets":
            from bridge import toolsets
            return self._json({"builtins": toolsets.BUILTINS,
                               "servers": toolsets.servers(),
                               "default": store.default_disabled_tools()})
        if path == "/local/mcp":
            # refresh=1 re-runs the health check (seconds, all servers) — the
            # panel asks for it on demand, never on first paint.
            from bridge import mcp as mcpmod
            return self._json({"servers": mcpmod.servers(refresh=bool(_qs_int(qs, "refresh"))),
                               "pending": mcpmod.pending(),
                               "scopes": list(mcpmod.SCOPES),
                               "transports": list(mcpmod.TRANSPORTS)})
        if path == "/local/prompts":
            return self._json({"prompts": store.prompt_history()})
        if path == "/local/skills":
            # A blank/unknown project is fine — the system list still applies.
            return self._json({**skills.installed(_abs_project(qs.get("project", [None])[0])),
                               "catalog": skills.catalog()})
        if path == "/local/plugins":
            # Two `claude plugin` calls; slow enough to be worth its own fetch,
            # so the SKILLS panel paints before this lands.
            from bridge import plugins
            return self._json(plugins.listing())
        if path == "/local/commands":
            # What `/` offers in the composer — the project's, the user's, the
            # enabled plugins', the CLI's own. Blank/unknown project: the rest.
            from bridge import commands
            return self._json({"commands": commands.available(_abs_project(qs.get("project", [None])[0]))})
        if path == "/local/live":
            # the rail's ⟳: what's on disk but not running (no network, so it's polled)
            return self._json(selfupdate.live())
        if path == "/local/update":
            # the platform's own checkout — new commits waiting upstream? and, once
            # whatsnew has written it, what they bring (bridge/whatsnew.py preview).
            # Against the last fetch: the hourly watch fetches, UPDATE's pull too.
            from bridge import whatsnew
            info = selfupdate.check(fetch=False)
            whatsnew.preview(info)
            info["coming"] = notices.coming()
            return self._json(info)
        if path.startswith("/local/move/"):
            # MOVE: export/import this bridge (bridge/movejob.py). The plan runs
            # a few git reads per repo, so the panel asks for it on open only.
            from bridge import movejob
            what = path[len("/local/move/"):]
            if what == "plan":
                return self._json(movejob.plan())
            if what == "files":
                return self._json({"files": movejob.files()})
            if what == "jobs":
                return self._json({"jobs": movejob.jobs()})
            if what == "read":
                return self._json({"read": movejob.read_state()})
        return self._json({"error": "not found"}, 404)

    # --- POST control (Host + Origin + token gated) ---
    def _html_text(self, text: str):
        """A browser's landing page: one plain line, escaped."""
        body = ("<!doctype html><meta charset=utf-8><title>Mystical</title>"
                f"<p style='font:16px system-ui;padding:2em'>{html.escape(text)}</p>").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _post_api(self, path, body):
        if (owner := integrations.route_owner(path)) and not integrations.installed(owner):
            return self._json({"error": "not installed"}, 404)
        chat = _chat()
        if path == "/local/message-pins":
            from bridge import message_pins
            sid = body.get("session_id")
            s = store.get_session(sid) if isinstance(sid, str) else None
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                return self._json({"error": "not found"}, 404)
            turn, seq, pinned = body.get("turn"), body.get("seq"), body.get("pinned")
            if (not isinstance(turn, str) or not turn or type(pinned) is not bool
                    or "seq" not in body or (seq is not None and (type(seq) is not int or not 0 <= seq < 2**63))):
                return self._json({"error": "expected turn, event sequence or null, and pinned"}, 400)
            if not message_pins.set_pinned(s, turn, seq, pinned):
                return self._json({"error": "message not found"}, 404)
            return self._json({"ok": True})
        if path == "/local/chat-images/upload" and (via := _via(self)) \
                and not _via_owns(via, str(body.get("session_id") or "")):
            # Through the node port (node_run.carry_images, a node's composer): into a chat
            # that device may run, never this machine's owner's own.
            return self._json({"error": "upload into a session this device runs"}, 403)
        if path == "/local/locks/answer":
            if not (via := _via(self)):
                return self._json({"error": "not found"}, 404)
            from bridge import butler_locks_node
            return self._json(butler_locks_node.answer(via, body))
        if path.startswith("/local/butler/followup/") and not _via_owns(_via(self), str(body.get("session_id") or "")):
            return self._json({"error": "not found"}, 404)
        exact = None                        # who may, for the Retro a device was shown
        if (via := _via(self)) and path in ("/local/butler/respond", "/local/butler/reply", "/local/butler/tell",
                                            "/local/butler/retro/submit", "/local/butler/retro/dismiss",
                                            "/local/butler/retro/send", "/local/butler/retro/drop"):
            from bridge import butler_replies, experimental
            if not experimental.enabled():
                return self._json({"error": "EXPERIMENTAL is off"}, 409)
            s = store.get_session(str(body.get("session_id") or ""))
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            what = path[len("/local/butler/"):]

            def may(child):
                return _via_granted(via, "butler/" + what) and _via_may_reply(via, store.get_session(s["id"]), child)
            may.via = via               # an exact Retro is held to it until it starts (bridge/retro_hold.py)
            if path == "/local/butler/reply":
                return self._json(*butler_replies.post(s, body, may))
            if path.endswith("/dismiss"):       # closes the owner's drafts, and answers no card
                if not _via_may_reply(via, s):
                    return self._json({"error": "not found"}, 404)
            elif not path.endswith(("/send", "/drop")) and _via_butler_refused(
                    via, s, None if path.endswith("/submit") else str(body.get("task") or "")):
                return self._json({"error": "not found"}, 404)
            if what.startswith("retro/"):
                exact = may                 # asked again as it takes effect
        if via and path.startswith("/local/butler/") and ((act := path[len("/local/butler/"):]) in _BUTLER_ACTS or exact):
            from bridge import butler, experimental
            if not experimental.enabled():
                return self._json({"error": "EXPERIMENTAL is off"}, 409)
            s = store.get_session(str(body.get("session_id") or ""))
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            with _butler_reach(via, path):
                multi = butler.post("butler/" + act, body, s, exact or (lambda child, node="": _via_may_act(
                    via, act, store.get_session(s["id"]), child, node)))
            return self._json(*multi)
        with _butler_reach(via, path):
            multi = multi_api.post(path[len("/local/"):], body, chat)
        if multi is not None:
            return self._json(*multi)
        if path == "/local/notices":
            if body.get("op") == "read" and (body.get("all") is True or isinstance(body.get("ids"), list)):
                return self._json({"ok": True, "n": notices.mark_read(
                    None if body.get("all") is True else body["ids"])})
            if body.get("op") == "prefs" and isinstance(body.get("patch"), dict):
                return self._json({"prefs": notices.set_prefs(body["patch"])})
            if body.get("op") == "limit" and isinstance(body.get("session"), str):
                # The bell's LIMIT row: wait for the reset, or hand the work to
                # another login — the same two answers as Telegram's card.
                sess = store.get_session(body["session"])
                if not sess:
                    return self._json({"error": "no such session"}, 404)
                slot = body.get("slot")
                if slot is None:
                    from bridge import limits
                    limits.offer(sess["id"], None)    # answered: the chat's card stops asking
                    notices.emit("waiting", sess["id"], body="You chose to wait for the usage limit to reset.")
                    return self._json({"ok": True})
                if isinstance(slot, int) and not isinstance(slot, bool):
                    from bridge import ladder
                    rung = {"kind": "account", "slot": slot, "label": f"account {slot}"}
                    return self._json({"ok": bool(ladder.take(sess, sess["chat_id"], rung))})
            if body.get("op") == "unpark" and isinstance(body.get("session"), str):
                # The chat card's DON'T RESUME: drop the park, the session goes idle.
                # Its own op, so an older bridge answers 400 rather than reading it
                # as "wait" and resuming anyway.
                if not store.get_session(body["session"]):
                    return self._json({"error": "no such session"}, 404)
                from bridge import limits
                return self._json({"ok": limits.cancel(body["session"])})
            return self._json({"error": "op must be read (ids or all), prefs (patch), limit or unpark (session)"}, 400)
        if path == "/local/nodes" or path.startswith("/local/nodes/"):
            return self._nodes("POST", path, {}, body, chat)
        if path == "/local/run":
            return self._run(chat, body)
        if path == "/local/send":
            return self._send_held(chat, body)
        if path.startswith("/local/run/") and path.endswith("/respond"):
            return self._respond(path[len("/local/run/"):-len("/respond")], body)
        if path.startswith("/local/run/") and path.endswith("/interrupt"):
            return self._interrupt(path[len("/local/run/"):-len("/interrupt")], body)
        if path.startswith("/local/run/") and path.endswith("/steer"):
            return self._steer_job(path[len("/local/run/"):-len("/steer")], body)
        if path == "/local/graph/update":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            return self._json(graphmap.update_async(abs_p))
        if path == "/local/graph/install":
            return self._json(graphmap.install_async())
        if path == "/local/learn/toggle":
            from bridge import learn
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            on = learn.set_repo_enabled(browser.rel(abs_p), bool(body.get("on")))
            return self._json({"repo_enabled": on})
        if path.startswith("/local/queue/"):
            return self._queue(path[len("/local/queue/"):], chat, body)
        if path == "/local/shell":
            return self._json(shell.run(state.project_dir(chat), body.get("command", "")))
        if path == "/local/shell/kill":
            return self._json(shell.kill())
        if path == "/local/terminals":
            return self._json(*self._new_terminal(body))
        if path.startswith("/local/terminals/") and path.endswith("/close"):
            return self._json(terminals.close(path[len("/local/terminals/"):-len("/close")], _via(self)))
        if path == "/local/server":
            return self._server(chat, body)
        if path == "/local/preview/detect":
            return self._preview_detect(chat, body)
        if path == "/local/select":
            return self._select(chat, body)
        if path == "/local/sessions":
            project = (body.get("project") or "").strip()
            via = _via(self)
            if not via:
                # A chat whose turns run on another machine (named, or its project's
                # "always run on" pick): no folder here, the node has the project.
                from bridge import node_api
                try:
                    rs = node_api.create_remote_session(chat, body)
                except ValueError as e:
                    return self._json({"error": str(e)}, 400)
                if rs:
                    rs = _pre_title(rs, body.get("title"))
                    if body.get("butler"):
                        # A Butler whose turns run on another machine: this row says so, and its
                        # session there is made a Butler with its first turn (node_run).
                        store.set_session_field(rs["id"], "butler", json.dumps({"since": time.time(), "by": "you"}))
                        from bridge import butler
                        butler.placeholder(rs)
                        rs = store.get_session(rs["id"]) or rs
                    return self._json({"session": _session_brief(rs)})
            elif not _abs_project(project):
                return self._json({"error": "no such project on this machine"}, 404)
            # A worktree session runs in its own cwd (a linked worktree under
            # .worktrees) while still grouping under its logical project.
            wt = (body.get("cwd") or "").strip()
            wt_abs = os.path.realpath(wt) if wt else None
            if via and wt and not _abs_within(wt):
                # A paired machine named the folder (a helper's): never another one instead.
                return self._json({"error": f"no such folder there: {wt}"}, 404)
            # Or a branch names it (a failed push hands its branch to a new
            # session); _worktree_cwd falls back to the project checkout.
            branch = (body.get("branch") or "").strip()
            cwd = (wt_abs if wt_abs and browser.within_base(wt_abs)
                   and os.path.isdir(wt_abs) else None) \
                or (_worktree_cwd(project, branch) if branch else None) \
                or _abs_project(project) or state.project_dir(chat)
            # Bound to the project's default profile, as a session a run creates
            # is (runner._resolve_session) — and then with no seeded mode, so
            # the profile's applies.
            pid = profiles.project_default(project)
            # A paired device's chat (bridge/node_run.py) is marked as such: this
            # machine's Telegram stays out of its pings, its owner's machine sends them.
            if body.get("butler"):
                from bridge import butler
                if (why := butler.refusal({"id": "", "origin": "dashboard"})):
                    return self._json({"error": why}, 400)
            s = store.create_session(chat, project, origin=f"node:{via}" if via else "dashboard", cwd=cwd,
                                     permission_mode=None if pid else config.NEW_SESSION_PERMISSION_MODE,
                                     profile_id=pid)
            s = _pre_title(s, body.get("title"))
            if body.get("butler"):
                # A Butler chat (bridge/butler.py): picked on the new-chat screen, or sent by
                # another machine making its Butler's session here (node_run).
                from bridge import butler
                butler.elevate(s, by="you")
                butler.placeholder(s)
                s = store.get_session(s["id"]) or s
            return self._json({"session": _session_brief(s)})
        if path.startswith("/local/sessions/") and path.endswith("/archive"):
            sid = path[len("/local/sessions/"):-len("/archive")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            from bridge import limits
            store.archive(sid)
            limits.cancel(sid)          # or it goes on by itself, unseen, once its limit resets
            return self._json({"ok": True})
        if path.startswith("/local/sessions/") and path.endswith("/archive-unused"):
            # A path of its own, not a flag on archive: a bridge from before it answers 404 and
            # hides nothing, where it would have ignored the flag and hidden a working chat.
            sid = path[len("/local/sessions/"):-len("/archive-unused")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if not queue_manager.archive_unused(sid):
                return self._json({"error": "That session is in use, so it stays.", "why": "used"}, 409)
            return self._json({"ok": True})
        # "No" to a closing question: nothing to run, just stop the row asking.
        if path.startswith("/local/sessions/") and path.endswith("/dismiss-ask"):
            sid = path[len("/local/sessions/"):-len("/dismiss-ask")]
            return self._json({"ok": runner.dismiss_ask(sid)})
        if path == "/local/policy/default":
            from bridge import ladder
            try:
                return self._json({"ok": True,
                                   "policy": ladder.set_default_policy(
                                       body.get("policy") or None)})
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/accounts":
            from bridge import accounts
            action = (body.get("action") or "").strip()
            try:
                if action == "add":
                    return self._json({"ok": True, "slot": accounts.add()})
                # login_begin returns the URL to sign in at; the code the user
                # gets back comes to login_submit. Both are slow-ish (a child
                # process and an OAuth round-trip) but bounded by their timeouts.
                if action == "login_begin":
                    # With a slot the sign-in re-authenticates that account in
                    # place (an expired login); without one it adds a new one.
                    slot = body.get("slot")
                    return self._json({"ok": True, **accounts.begin_login(
                        slot=slot if isinstance(slot, int) else None)})
                if action == "login_submit":
                    slot = body.get("slot")
                    if not isinstance(slot, int):
                        return self._json({"error": "slot must be a number"}, 400)
                    return self._json({"ok": True, **accounts.submit_login_code(
                        slot, str(body.get("code") or ""))})
                if action == "login_cancel":
                    slot = body.get("slot")
                    if isinstance(slot, int):
                        accounts.cancel_login(slot)
                    return self._json({"ok": True})
                if action in ("remove", "disable", "enable"):
                    slot = body.get("slot")
                    if not isinstance(slot, int):
                        return self._json({"error": "slot must be a number"}, 400)
                    getattr(accounts, action)(slot)
                    return self._json({"ok": True})
                if action == "auto_switch":
                    slot, on = body.get("slot"), body.get("on")
                    if not isinstance(slot, int) or not isinstance(on, bool):
                        return self._json({"error": "slot must be a number and on true or false"}, 400)
                    accounts.set_auto_switch(slot, on)
                    return self._json({"ok": True})
                if action == "order":
                    slots = body.get("slots")
                    if not isinstance(slots, list) or not slots or \
                            not all(type(s) is int for s in slots):   # bool is an int subclass
                        return self._json({"error": "slots must be a list of slot numbers"}, 400)
                    accounts.set_order(slots)
                    return self._json({"ok": True})
            except accounts.NoLogin:
                return self._json({"error": "No login in ~/.claude to copy. Run "
                                            "`claude /login` in a terminal first."}, 400)
            except accounts.LoginFailed as e:
                return self._json({"error": str(e)}, 400)
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"error": f"unknown action {action!r}"}, 400)
        if path == "/local/mcp":
            # Every mutation is `claude mcp`, which owns validation and state;
            # we hand back its freshly health-checked list, so an add costs one
            # health check before the panel repaints.
            from bridge import mcp as mcpmod
            action = (body.get("action") or "").strip()
            name = str(body.get("name") or "")[:200]
            if action == "login_begin":
                got = mcpmod.begin_login(name)
                if got.get("error"):
                    return self._json(got, 400)
                return self._json({"ok": True, **got})
            if action == "login_submit":
                ok, err = mcpmod.submit_login(str(body.get("url") or ""))
                return self._json({"ok": ok, "error": err or None,
                                   "servers": mcpmod.servers()}, 200 if ok else 400)
            if action == "login_cancel":
                mcpmod.cancel_login()
                return self._json({"ok": True})
            acts = {
                "add": lambda: mcpmod.add(name, str(body.get("target") or ""),
                                          str(body.get("transport") or "http"),
                                          str(body.get("scope") or "user")),
                "remove": lambda: mcpmod.remove(name),
                "logout": lambda: mcpmod.logout(name),
            }
            if action not in acts:
                return self._json({"error": f"unknown action {action!r}"}, 400)
            ok, err = acts[action]()
            return self._json({"ok": ok, "error": err or None,
                               "servers": mcpmod.servers()}, 200 if ok else 400)
        if path == "/local/aifeatures":
            from bridge import aifeatures
            try:
                aifeatures.set_enabled(str(body.get("key") or ""), body.get("enabled"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            if body.get("key") in ("router", "ticketruns") and body.get("enabled"):
                # Switched back on: ticket sets carry on where they stopped (idempotent, as at a restart).
                from bridge import tickets
                threading.Thread(target=tickets.boot, daemon=True).start()
            return self._json({"ok": True, "features": aifeatures.state()})
        if path == "/local/flows":
            # The FLOWS sheet (the prompt box's gear): one change, a reset or a browser's
            # presets (bridge/flowsettings.py), answered with every setting.
            from bridge import flowsettings
            try:
                flowsettings.change(body)
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            if "reset" in body or body.get("value") is True and (body.get("key") == "tickets"
                                                                  or (body.get("key") == "on" and "flow" not in body)):
                # FLOWS or a flow's TICKETS back on, or a reset (it re-seeds TICKETS), which is what
                # tickets._on reads: ticket sets carry on
                # where they stopped (idempotent, as at a restart).
                from bridge import tickets
                threading.Thread(target=tickets.boot, daemon=True).start()
            return self._json(flowsettings.state())
        if path == "/local/route":
            # Asked after every typing pause (bridge/route.py), so anything that goes
            # wrong, in the body or in the rules, is "no route", never a 500.
            from bridge import aifeatures, commands, route
            picked = None
            if aifeatures.enabled("router"):
                try:
                    # The session's own checkout (a worktree's tickets are there), as _server_cwd reads it.
                    root = _abs_within((body.get("cwd") or "").strip()) or _abs_project(body.get("project"))
                    from bridge import paths   # the session's own overrides (the FLOW chip) win
                    sid = str(body.get("session") or "")
                    flow = paths.get(sid) or {}
                    own = flow.get("overrides") or {}
                    off = {k for k in route.SUBS if not own.get(k, aifeatures.enabled(k))}
                    from bridge import flowsettings   # TICKETS as the session's flow has it, BUILD's with none
                    ticketruns = flowsettings.tickets(paths.flow_id(flow.get("path")))
                    picked = route.pick(
                        body.get("text") or "",
                        prompts=[p for p in body.get("prompts") or [] if isinstance(p, str)],
                        last_status=body.get("last_status"), ctx_tokens=body.get("ctx_tokens"),
                        first=body.get("first") is True,
                        cmds={c["name"]: c["description"] for c in commands.available(root)},
                        root=root, off=frozenset(off), ticketruns=ticketruns,
                        flow_next=paths.pending(sid))
                except Exception:  # noqa: BLE001 — a body or a rule that fails is just "no route"
                    pass
            return self._json({"route": picked})
        if path == "/local/savers":
            from bridge import savers
            try:
                savers.set_mode(str(body.get("key") or ""), str(body.get("mode") or ""))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "savers": savers.state()})
        if path in ("/local/dictation", "/local/dictation/key", "/local/dictation/test", "/local/dictation/start", "/local/dictation/finish"):
            return self._dictation(path, body)
        if path == "/local/integrations":
            action = body.get("action")
            if action not in ("install", "remove"):
                return self._json({"error": "action must be install or remove"}, 400)
            try:
                integrations.set_installed(str(body.get("id") or ""), action == "install")
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            except integrations.IntegrationError as e:
                return self._json({"error": str(e)}, 409)
            return self._json({"ok": True, "plugins": integrations.state()})
        if path == "/local/envsettings":
            from bridge import envsettings
            try:
                # A missing "value" clears the override; an explicit null does too.
                envsettings.set_value(str(body.get("key") or ""), body.get("value"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "settings": envsettings.state()})
        if path == "/local/telegram/hold":
            # SYSTEM ▸ Telegram: which machine answers the bot (bridge/tghold.py).
            from bridge import tghold
            do = body.get("do")
            if do not in ("take", "hand"):
                return self._json({"error": "do must be take or hand"}, 400)
            return self._json(tghold.take() if do == "take" else tghold.hand_over())
        if path == "/local/usage-sharing":
            from bridge import usagesharing
            share = body.get("share")
            if not isinstance(share, bool):
                return self._json({"error": "share must be true or false"}, 400)
            return self._json({"share": usagesharing.set_answer(share)})
        if path == "/local/storage/clear":
            from bridge import storage
            items, moves = body.get("clear", []), body.get("move_files", [])
            if not (isinstance(items, list) and all(isinstance(i, dict) for i in items) and isinstance(moves, list)):
                return self._json({"error": "clear must be a list of projects, move_files a list of paths"}, 400)
            return self._json(storage.clear(items, moves))
        if path == "/local/startup":
            from bridge import startup
            try:
                st = startup.apply(bool(body.get("login")), bool(body.get("window")),
                                   body.get("profile") or None)
            except (RuntimeError, OSError, subprocess.SubprocessError) as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "startup": st})
        if path == "/local/next":
            # Scouts take a minute; answer now with the cached board and let the
            # client's poll pick up the new one. Concurrent refreshes of the same
            # (chat, project, kind) collapse.
            from bridge import nextup
            project = body.get("project") or None
            kind = str(body.get("kind") or "next")
            if kind not in nextup.KINDS:
                return self._json({"error": f"unknown kind: {kind}"}, 400)
            Thread(target=nextup.refresh, args=(chat, project, kind),
                   daemon=True).start()
            return self._json({"ok": True, **nextup.board(chat, project, kind)})
        if path == "/local/next/dismiss":
            from bridge import nextup
            item_id = str(body.get("id") or "")
            if not item_id:
                return self._json({"error": "id required"}, 400)
            nextup.dismiss(item_id)
            return self._json({"ok": True, **nextup.board(
                chat, body.get("project") or None, str(body.get("kind") or "next"))})
        if path.startswith("/local/sessions/") and path.endswith("/policy"):
            from bridge import ladder
            sid = path[len("/local/sessions/"):-len("/policy")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if profiles.claude_only_refusal(s, "policy"):
                return self._json({"error": profiles.claude_only_refusal(s, "policy")}, 409)
            policy = body.get("policy") or None
            if policy is not None and policy not in ladder.POLICIES:
                return self._json(
                    {"error": f"policy must be one of {ladder.POLICIES}"}, 400)
            store.set_fallback_policy(sid, policy)
            return self._json({"ok": True, "fallback_policy": policy})
        if path.startswith("/local/sessions/") and path.endswith("/autocompact"):
            from bridge.miniapp.server import normalize_autocompact
            sid = path[len("/local/sessions/"):-len("/autocompact")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if profiles.claude_only_refusal(s, "autocompact"):
                return self._json({"error": profiles.claude_only_refusal(s, "autocompact")}, 409)
            ok, value = normalize_autocompact(body.get("autocompact"))
            if not ok:
                return self._json(
                    {"error": "autocompact must be 'auto' or 100000-1000000"}, 400)
            store.set_autocompact(sid, value)
            return self._json({"ok": True, "autocompact": value})
        if path == "/local/session/settings":
            # A model/mode pick for a session: saved, and applied to its running
            # turn. Same body and answer as the Mini App's (save_run_settings).
            sid = (body.get("session_id") or "").strip()
            s = store.get_session(sid) if sid else None
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                # Through the node port (node_run's RemoteJob.set_run_settings, a pick
                # made on the hub mid-turn): only a session that device may run.
                return self._json({"error": "not found"}, 404)
            return self._json(*save_run_settings(s, body))
        if path == "/local/profiles":
            return self._post_profiles(chat, body)
        if path == "/local/session/profile":
            return self._post_session_profile(chat, body)
        if path == "/local/project/profile":
            return self._post_project_profile(chat, body)
        if path == "/local/provider/profile":
            sid = (body.get("session_id") or "").strip()
            s = store.get_session(sid) if sid else None
            if sid and (not s or s["chat_id"] != chat):
                return self._json({"error": "not found"}, 404)
            return self._json(*profiles.api_provider(body, s))
        if path == "/local/acp/accounts":
            return self._json(*acp_agents.api_account(body))
        if path == "/local/acp/test":
            return self._json(*acp_agents.api_test(body))
        if path == "/local/acp/login":
            return self._json(*acp_setup.api_login(body))
        if path == "/local/inspector":
            from bridge import inspector
            action = body.get("action")
            if action == "on":
                inspector.start()
            elif action == "off":
                inspector.stop()
            elif action == "clear":
                inspector.clear()
            else:
                return self._json({"error": "action must be on | off | clear"}, 400)
            # A turn already running keeps the base URL it was spawned with, so a
            # switch here lands on the next turn.
            return self._json({"ok": True, "on": inspector.running(),
                               "base_url": inspector.base_url()})
        if path == "/local/toolsets/default":
            from bridge import toolsets
            # What a session with no choice of its own runs with. Stored, so it
            # takes effect on the next turn rather than needing a restart.
            rules = toolsets.clean(body.get("disabled_tools"))
            store.set_setting(store.DEFAULT_TOOLS_KEY, json.dumps(rules))
            return self._json({"ok": True, "default": rules})
        if path == "/local/computer/call":
            # computer_mcp's relay: the session is the store id the bridge gave it.
            from bridge import computer
            return self._json(computer.call(str(body.get("session_id") or ""),
                                            str(body.get("name") or ""), body.get("arguments") or {}))
        if path == "/local/computer/app":
            # Mystical.app's pull: results and permissions in, the next orders out.
            from bridge import computer
            return self._json(computer.app_exchange(body))
        if path.startswith("/local/sessions/") and path.endswith("/computer"):
            from bridge import computer
            sid = path[len("/local/sessions/"):-len("/computer")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if body.get("stop"):
                computer.stop(sid, "you")
            elif isinstance(body.get("on"), bool):
                if body["on"] and not computer.available():
                    return self._json({"error": "computer use is Mac only"}, 409)
                computer.set_enabled(sid, body["on"])
            return self._json(computer.status(sid))
        if path.startswith("/local/sessions/") and path.endswith("/tools"):
            from bridge import toolsets
            sid = path[len("/local/sessions/"):-len("/tools")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if profiles.claude_only_refusal(s, "tools"):
                return self._json({"error": profiles.claude_only_refusal(s, "tools")}, 409)
            rules = toolsets.clean(body.get("disabled_tools"))
            store.set_disabled_tools(sid, rules)
            return self._json({"ok": True, "disabled_tools": rules})
        if path in ("/local/tickets/retry", "/local/tickets/cleanup", "/local/tickets/build", "/local/tickets/approve",
                    "/local/tickets/decline", "/local/tickets/go"):
            from bridge import tickets
            folder = body.get("folder")
            if not isinstance(folder, str) or folder not in {r.get("folder") for r in tickets.sets()} \
                    or (store.get_session(tickets.load(folder).get("parent_session") or "") or {}).get("chat_id") != chat:
                return self._json({"error": "not a registered ticket set"}, 404)
            if path == "/local/tickets/approve":
                try:
                    return self._json({"text": tickets.approve(folder) or "Building."})
                except Exception as e:  # noqa: BLE001
                    return self._json({"error": f"{type(e).__name__}: {e}"}, 400)
            if path == "/local/tickets/decline":   # Not now on a set waiting for Approve & build
                try:
                    return self._json({"text": tickets.decline(folder) or "Stopped."})
                except Exception as e:  # noqa: BLE001
                    return self._json({"error": f"{type(e).__name__}: {e}"}, 400)
            if path == "/local/tickets/build":   # a stopped set, once what stopped it is fixed
                try:
                    return self._json({"text": tickets.start_build(tickets.load(folder).get("parent_session") or "",
                                                                   folder) or "Building."})
                except Exception as e:  # noqa: BLE001
                    return self._json({"error": f"{type(e).__name__}: {e}"}, 400)
            if path in ("/local/tickets/retry", "/local/tickets/go"):   # go: a ticket of yours is done
                n = body.get("n")
                if not isinstance(n, str) or not n:
                    return self._json({"error": "n is required"}, 400)
                try:
                    if path == "/local/tickets/go":
                        return self._json({"text": tickets.go(folder, n) or "Done."})
                    return self._json({"text": tickets.retry(folder, n) or "Started."})
                except Exception as e:  # noqa: BLE001
                    return self._json({"error": f"{type(e).__name__}: {e}"}, 400)
            try:
                removed, skipped = tickets.cleanup(folder)
            except Exception as e:  # noqa: BLE001
                return self._json({"error": f"{type(e).__name__}: {e}"}, 400)
            return self._json({"removed": removed, "skipped": skipped})
        if path in ("/local/flow/settings", "/local/flow/step"):
            # The prompt box's FLOW chip: this session's overrides of three SETTINGS
            # switches, and skipping steps (bridge/paths.py). Answers carry the flow.
            from bridge import paths
            sid = str(body.get("session") or "")
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not paths.get(sid):
                return self._json({"error": "not found"}, 404)
            if path == "/local/flow/step":
                err = paths.skip_to(sid, str(body.get("to") or ""))
                if err:
                    return self._json({"error": err}, 400)
            elif body.get("reset"):
                paths.reset(sid)
            else:
                on = body.get("on")
                try:
                    paths.set_option(sid, str(body.get("key") or ""), None if on is None else bool(on))
                except ValueError as e:
                    return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "flow": paths.get(sid)})
        if path in ("/local/flow/set", "/local/flow/done", "/local/flow/auto", "/local/flow/review"):
            # The goals MCP's SetPath / StepDone (bridge/goal_mcp.py), and the dashboard's
            # auto switch (bridge/paths.py) and Skip on a REVIEW (bridge/tickets.py).
            # Answers to Claude are text.
            from bridge import paths
            if path in ("/local/flow/auto", "/local/flow/review"):
                sid = str(body.get("session") or "")
                s = store.get_session(sid)
                if not s or s["chat_id"] != chat:
                    return self._json({"error": "not found"}, 404)
                if path == "/local/flow/review":
                    from bridge import tickets
                    return self._json({"ok": tickets.skip_review(sid)})
                paths.set_auto(sid, bool(body.get("on")))
                return self._json({"ok": True})
            s = store.get_by_claude_session_id(str(body.get("claude_session_id") or ""))
            if not s or s["chat_id"] != chat:
                return self._json({"text": "No session is bound to this tool, so it can't set a path."})
            if path == "/local/flow/set":
                p = str(body.get("path") or "")
                from bridge import flowsettings
                name = paths.OLD.get(p, p).removesuffix("-here")
                if not paths.on():
                    return self._json({"text": "Path not recorded: FLOWS is off in the prompt box's gear. Start nothing."})
                if name in flowsettings.FLOWS and not flowsettings.flow_on(name):
                    return self._json({"text": f"Path not recorded: {name.upper()} is switched off in FLOWS. "
                                               "Pick another path, or start nothing."})
                try:
                    f = paths.claude_path(s["id"], p, str(body.get("why") or ""), str(body.get("skill") or "") or None,
                                          store.running_turn_id(s["id"]) or store.latest_turn_id(s["id"]) or "")
                except ValueError as e:   # an HTTP error would reach Claude as "Could not reach the bridge"
                    return self._json({"text": f"Path not recorded: {e}."})
                if (why := paths.repo_unclear(s["id"])):
                    return self._json({"text": f"Path recorded: {f['path']}. But the build can't start: {why}. "
                                               "Call StepDone with repo, the folder of the repo to build in, "
                                               "then end your turn. If you don't know which, ask the user."})
                if (f["next"] or {}).get("station") == "build-here":   # BUILD with its grill off
                    return self._json({"text": f"Path recorded: {f['path']}. End your turn now: the build "
                                               "starts on its own branch when it ends."})
                return self._json({"text": f"Path recorded: {f['path']}."})   # an old name: its flow's
            if not paths.get(s["id"]):
                return self._json({"text": "No path is running in this session."})
            turn = store.running_turn_id(s["id"]) or store.latest_turn_id(s["id"]) or ""
            choice = body.get("choice")
            before = paths.get(s["id"])
            nxt = paths.step_done(s["id"], turn, choice if choice in ("here", "tickets") else None,
                                  str(body.get("branch") or ""), str(body.get("repo") or ""))
            after = paths.get(s["id"])
            if (why := paths.repo_unclear(s["id"])):
                return self._json({"text": f"Next: {nxt}, but it can't start: {why}. Call StepDone again with repo, "
                                           "the folder of the repo to build in. If you don't know which, ask the user."})
            if after["done"] == before["done"]:   # said again, or by a prompt whose step was already done
                moved = [f"The choice is now {choice}."] if after["path"] != before["path"] else []
                if after["branch"] != before["branch"]:
                    moved.append(f"The branch is now {after['branch'] or 'unnamed'}.")
                if after["repo"] != before["repo"]:
                    moved.append(f"The build works in {after['repo']}.")
                return self._json({"text": "This step was already marked done"
                                   + (f". {' '.join(moved)} " if moved else ", so nothing changed. ")
                                   + (f"The next one, {nxt}, is already lined up. End your turn now: "
                                      f"{nxt} does its own work." if nxt else "End your turn now.")})
            return self._json({"text": f"Step done. Next: {nxt}, which starts when this turn ends. "
                               f"Make this your last tool call: {nxt} does its own work."
                               if nxt else "Step done. That was the last step."})
        if path == "/local/wait":
            # The goals MCP's WaitForSession (bridge/goal_mcp.py). Every answer,
            # a refusal too, is text for Claude.
            from bridge import waits
            s = store.get_by_claude_session_id(str(body.get("claude_session_id") or ""))
            if not s or s["chat_id"] != chat:
                return self._json({"text": "No session is bound to this tool, so it can't wait."})
            return self._json({"text": waits.add(chat, s["id"], str(body.get("session") or ""),
                                                 str(body.get("then") or ""))})
        if path == "/local/rivendell/work":
            # The goals MCP's ListRivendellTasks / CreateRivendellTask
            # (bridge/goal_mcp.py, bridge/rivendell.py work_list/work_create).
            # Every answer, a refusal too, is text for Claude, as /local/wait's
            # are. The folder is the session's own (the worktree its shell moved
            # into, else where it started); `repo` is read against it.
            s = store.get_by_claude_session_id(str(body.get("claude_session_id") or ""))
            if not s or s["chat_id"] != chat:
                return self._json({"text": "No session is bound to this tool, so it can't reach Rivendell."})
            if str(s.get("origin") or "").startswith("rivendell"):
                return self._json({"text": "Rivendell's own runs don't file tasks: this run already has its job."})
            base = (_abs_within(s.get("work_cwd") or "") or _abs_within(s.get("cwd") or "")
                    or _abs_project(s["project"]))
            repo = str(body.get("repo") or "").strip()
            d = _abs_within(os.path.join(base or "", os.path.expanduser(repo))) if repo else base
            if d is None:
                return self._json({"text": f"{repo or 'This session’s folder'} isn't a folder inside the workspace."})
            if body.get("action") == "create":
                return self._json({"text": rivendell.work_create(
                    d, str(body.get("title") or ""), str(body.get("description") or ""),
                    str(body.get("board") or ""))})
            return self._json({"text": rivendell.work_list(d)})
        if path == "/local/rivendell/taskstate":
            # The task tab's NOT A TASK: this branch's pushes stop asking (taskcheck).
            from bridge import taskcheck
            branch = str(body.get("branch") or "").strip()
            cwd = _worktree_cwd(body.get("project"), branch)
            if cwd is None or body.get("state") != "skip":
                return self._json({"error": "invalid project or state"}, 400)
            top = taskcheck.toplevel(cwd)
            if not branch or taskcheck.branch(top) != branch:
                return self._json({"error": f"{branch or 'that branch'} isn't checked out here"}, 409)
            taskcheck.record(top, branch, "skip")
            return self._json({"task": rivendell.task_state(cwd)})
        if path == "/local/checks/cancel":
            # The task this chat ran was cancelled on the machine that keeps it (bridge/check_waits.py
            # _ask): its checks, and whatever else it waits for here (bridge/wakes.py). The same say as a Stop: only over a chat that device may run turns in.
            from bridge import check_waits
            sid = str(body.get("session") or "")
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat or not _via_owns(_via(self), sid):
                return self._json({"error": "not a chat this device may stop"}, 403)
            ago, turn = body.get("ago"), body.get("turn")
            if isinstance(ago, bool) or not isinstance(ago, (int, float)) or not 0 <= ago < float("inf"):
                return self._json({"error": "ago is seconds since the cancel"}, 400)
            checks = check_waits.cancel_from(sid, ago, turn if isinstance(turn, str) and turn else None)
            return self._json({"ok": True, "checks": checks, "waits": (check_waits.cut(sid) or {}).get("waits") or []})
        if path.startswith("/local/sessions/") and path.endswith("/wait"):
            from bridge import waits
            sid = path[len("/local/sessions/"):-len("/wait")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            act = body.get("action")
            if act not in ("resume", "cancel"):
                return self._json({"error": "action is resume or cancel"}, 400)
            return self._json({"ok": waits.resume(sid) if act == "resume" else waits.drop(sid)})
        if path.startswith("/local/council/"):
            from bridge import council
            sid = path[len("/local/council/"):]
            if sid == "settings":
                s = council.save_settings(body)
                return self._json({**s, "accounts": council.candidates(s["reviewers"])})
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "no such session"}, 404)
            act = body.get("action")
            try:
                if act == "run":
                    cwd = team._session_dir(s)  # noqa: SLF001 - as the GET above
                    if not os.path.isdir(cwd):
                        return self._json({"error": "the session has no checkout"}, 400)
                    return self._json(council.start(s, cwd))
                return self._json(council.act(s, act, body.get("key") or ""))
            except ValueError as e:     # running | busy | nothing | action
                return self._json({"error": str(e)}, 409)
        if path.startswith("/local/sessions/") and path.endswith(("/goal", "/goal/act")):
            from bridge import goals
            act_path = path.endswith("/goal/act")
            sid = path[len("/local/sessions/"):-len("/goal/act" if act_path else "/goal")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if not act_path:
                # /goal: an objective sets it, a blank one clears it (goals.set_by_user,
                # as on every surface).
                goal, refusal = goals.set_by_user(s, body.get("objective") or "")
                if refusal:
                    return self._json({"error": refusal}, 409)
                return self._json({"ok": True, "goal": goals.brief(goal)})
            # The goal sheet's buttons (GoalPill). Their own path, so a bridge
            # older than the dashboard 404s instead of reading {action} as a
            # blank /goal and clearing it.
            act = body.get("action")
            if act == "keep" and profiles.claude_only_refusal(s, "goal"):
                return self._json({"error": profiles.claude_only_refusal(s, "goal")}, 409)
            if act == "done":
                goal = goals.mark(sid, goals.COMPLETE, "Marked done by you.")
            elif act == "keep":                 # Keep going, on a met, stalled or capped goal
                goal = goals.rearm(sid)
                goals.kick(sid)
            elif act == "edit":
                goal = goals.edit(sid, (body.get("objective") or "")[:2000])
            else:
                return self._json({"error": "action is done, keep or edit"}, 400)
            if not goal:
                return self._json({"error": "this session has no goal"}, 409)
            return self._json({"ok": True, "goal": goals.brief(goals.get(sid))})
        if path.startswith("/local/sessions/") and path.endswith("/lifecycle"):
            sid = path[len("/local/sessions/"):-len("/lifecycle")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            lc = body.get("lifecycle") or None
            if lc is not None and lc not in store.LIFECYCLES:
                return self._json(
                    {"error": f"lifecycle must be one of {store.LIFECYCLES}"}, 400)
            store.set_lifecycle(sid, lc)
            if lc:
                from bridge import limits
                limits.cancel(sid)      # as archive does
            return self._json({"ok": True, "lifecycle": lc})
        if path.startswith("/local/sessions/") and path.endswith("/retitle"):
            sid = path[len("/local/sessions/"):-len("/retitle")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if team.refusal(s["origin"]):
                # Titling sends the prompt and reply to a model on this account.
                return self._json({"error": team.refusal(s["origin"])}, 409)
            title = (body.get("title") or "").strip()
            if title:
                store.rename(sid, title[:80])      # a rename sticks: title_source=manual
                return self._json({"ok": True, "session": _session_brief(store.get_session(sid))})
            # No title given: hand it back to the model. Runs in a thread and
            # lands on the next session poll, like the automatic titling does.
            if not titler.regenerate(chat, s):
                return self._json({"error": "nothing to title yet"}, 400)
            return self._json({"ok": True, "generating": True})
        if path.startswith("/local/sessions/") and path.endswith("/share"):
            sid = path[len("/local/sessions/"):-len("/share")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if body.get("revoke"):
                return self._json({"ok": True, "revoked": store.revoke_shares(sid),
                                   "shares": []})
            if team.refusal(s["origin"]):
                # A link would show the teammate's work, their code and .env values among it, to whoever holds it.
                return self._json({"error": team.refusal(s["origin"])}, 409)
            row = store.create_share(sid, int(body.get("days") or 7))
            store.prune_shares()
            return self._json({"ok": True, "token": row["token"],
                               "expires": row["expires"],
                               "url": f"/share/{row['token']}"})
        if path.startswith("/local/sessions/") and path.endswith("/duplicate"):
            sid = path[len("/local/sessions/"):-len("/duplicate")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if profiles.claude_only_refusal(s, "duplicate"):
                return self._json({"error": profiles.claude_only_refusal(s, "duplicate")}, 409)
            if team.refusal(s["origin"]):
                # The copy would be an ordinary session, carrying the teammate's work on under this account.
                return self._json({"error": team.refusal(s["origin"])}, 409)
            copy = store.duplicate(sid)
            return self._json({"ok": True, "session": _session_brief(copy)})
        if path.startswith("/local/sessions/") and path.endswith("/move"):
            # MOVE TO PROJECT: a session whose project folder is gone (browser.gone) into one of
            # yours, its folder and the paths in its transcript with it (store.relocate).
            sid = path[len("/local/sessions/"):-len("/move")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            if team.refusal(s["origin"]):
                return self._json({"error": team.refusal(s["origin"])}, 409)
            dest = _abs_project(body.get("project")) if isinstance(body.get("project"), str) else None
            if not dest or not browser.project_exists(browser.rel(dest)):
                return self._json({"error": "That isn't one of your projects."}, 400)
            if state.is_running(sid):
                return self._json({"error": "It has a turn running: move it when that ends."}, 409)
            store.relocate(sid, dest, project=browser.rel(dest))
            return self._json({"ok": True, "session": _session_brief(store.get_session(sid))})
        if path.startswith("/local/sessions/") and path.endswith("/relocate"):
            sid = path[len("/local/sessions/"):-len("/relocate")]
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return self._json({"error": "not found"}, 404)
            # Same containment rule as every other path the dashboard accepts —
            # relocating is not a way to point a session outside BASE_PATH.
            dest = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if dest is None:
                return self._json({"error": "invalid project"}, 400)
            rewritten = store.relocate(sid, dest)
            return self._json({"ok": True, "cwd": dest, "rewritten": rewritten,
                               "session": _session_brief(store.get_session(sid))})
        if path == "/local/git/commit":
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            msg = (body.get("message") or "").strip()[:2000]
            if not msg:
                return self._json({"error": "empty commit message"}, 400)
            paths = body.get("paths")
            if isinstance(paths, list) and paths:
                ok, output = git.commit_paths(cwd, msg, [str(p) for p in paths][:500])
            else:
                ok, output = git.commit(cwd, msg)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/op":
            # CHANGES panel — stage / unstage / discard working-tree paths.
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            fn = {"stage": git.stage, "unstage": git.unstage,
                  "discard": git.discard}.get((body.get("op") or "").strip())
            if fn is None:
                return self._json({"error": "unknown op"}, 400)
            paths = [str(x) for x in (body.get("paths") or [])][:500]
            ok, output = fn(cwd, paths)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/commit-message":
            return self._commit_message(chat, body)
        if path == "/local/git/push":
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.push(cwd)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/fetch":
            # the GIT tab's ⟳: behind is only as true as the last fetch
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.fetch(cwd)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/pull":
            # fast-forward only — a diverged or dirty tree fails with git's
            # own message rather than merging behind the user's back.
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.pull(cwd)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/update-base":
            # The ledger's Update: the base merged into this branch, as Merge does
            # with the upstream (dry run first; a clash changes nothing).
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            ref = git.base_ref(cwd, (body.get("base") or "").strip()) if cwd else ""
            if not ref:
                return self._json({"error": "invalid project or base"}, 400)
            ok, output, clash = git.merge_upstream(cwd, ref)
            return self._json({"ok": ok, "output": output, "clash": clash})
        if path == "/local/git/undo-commit":
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.undo_commit(cwd)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/merge-upstream":
            # The GIT tab's Merge on a diverged branch: a merge commit, never a
            # rebase; a clash changes nothing and names its files.
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output, clash = git.merge_upstream(cwd)
            return self._json({"ok": ok, "output": output, "clash": clash})
        if path == "/local/update":
            # pull the platform's new commits; on success the bridge restarts
            # shortly after this response flushes.
            ok, output, pulled = selfupdate.update()
            return self._json({"ok": ok, "output": output, "pulled": pulled})
        if path == "/local/update/publish":
            return self._publish_update(chat)
        if path.startswith("/local/move/"):
            from bridge import movejob
            got = movejob.post(path[len("/local/move/"):], body)
            err = got.get("error")
            return self._json(got, 404 if err == "not found" else 400 if err else 200)
        if path == "/local/live/build":
            # one step of going live: rebuild one web app ("miniapp" | "dashboard")
            return self._json(selfupdate.build(str(body.get("ui") or "")))
        if path == "/local/live/after":
            # AFTER N TURNS: go live once the turns running now end; cancel drops it
            selfupdate.after(cancel=bool(body.get("cancel")))
            return self._json({"ok": True})
        if path == "/local/restart":
            # no pull, no rebuild — just re-exec the bridge (and with it this
            # dashboard) so code already on disk becomes the code running.
            selfupdate.restart()
            return self._json({"ok": True})
        if path == "/local/claude/update":
            # the same re-exec, with `claude update` run while the bridge is down
            selfupdate.update_claude()
            return self._json({"ok": True})
        if path == "/local/files/write":
            # EDITOR tab :w / Ctrl-S — save a working-tree file to disk
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            rel = (body.get("path") or "").strip()
            if not rel:
                return self._json({"error": "no path"}, 400)
            content = body.get("content")
            if not isinstance(content, str):
                return self._json({"error": "content must be a string"}, 400)
            if len(content) > 5_000_000:
                return self._json({"error": "file too large"}, 413)
            ok, output = git.write_file(cwd, rel, content)
            return self._json({"ok": ok} if ok else {"ok": False, "error": output})
        if path == "/local/files/format":
            # EDITOR Shift-Alt-F — run the project's own formatter over the
            # buffer. Nothing is written; the editor swaps the text and the
            # user still saves explicitly.
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            rel = (body.get("path") or "").strip()
            content = body.get("content")
            if not rel or not isinstance(content, str):
                return self._json({"error": "path and content required"}, 400)
            if len(content) > 5_000_000:
                return self._json({"ok": False, "error": "file too large to format"}, 413)
            return self._json(fmt.format_source(cwd, rel, content))
        if path == "/local/files/op":
            # EDITOR explorer file management — new file/folder, rename, delete
            cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
            if cwd is None:
                return self._json({"error": "invalid project"}, 400)
            rel = (body.get("path") or "").strip()
            op = (body.get("op") or "").strip()
            if not rel:
                return self._json({"error": "no path"}, 400)
            if op == "new" or op == "newdir":
                ok, output = git.create_path(cwd, rel, directory=op == "newdir")
            elif op == "rename":
                ok, output = git.rename_path(cwd, rel, (body.get("to") or "").strip())
            elif op == "delete":
                ok, output = git.delete_path(cwd, rel)
            else:
                return self._json({"error": "unknown op"}, 400)
            return self._json({"ok": ok, "path": output} if ok else {"ok": False, "error": output})
        if path == "/local/files/reveal":
            # Right-click › Show in Finder: a file the dashboard shows, in the OS file manager
            real = _reveal_target(body.get("path"))
            if real is None:
                return self._json({"error": "no such file in the workspace"}, 404)
            subprocess.Popen(_reveal_argv(real), start_new_session=True, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env=wsl.windows_env())    # Explorer, in WSL, needs a socket to Windows
            return self._json({"ok": True})
        if path == "/local/github/issue":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            title = (body.get("title") or "").strip()[:256]
            if not title:
                return self._json({"error": "empty title"}, 400)
            body_text = (body.get("body") or "")[:65536]
            ok, output = github.create_issue(abs_p, title, body_text)
            return self._json({"ok": ok, "output": output})
        if path == "/local/project/settings":
            # The sidebar's virtual groups (lib/jobs JOBS_REL, lib/team SHARED_REL)
            # have no folder: HIDE is the one setting they take.
            if body.get("project") in ("rivendell:jobs", "team:shared") and "hidden" in body:
                return self._json({"ok": True, "hidden": project_config.set_hidden(
                    body["project"], bool(body.get("hidden")))})
            abs_p = (_abs_within((body.get("cwd") or "").strip())
                     or _abs_project(body.get("cwd_rel") or body.get("project")))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            rel = browser.rel(abs_p)
            branch = (body.get("branch") or "").strip() or None
            out: dict = {"ok": True}
            if "run_cmd" in body:
                out["run_cmd"] = project_config.set_run_cmd(rel, (body.get("run_cmd") or "")[:1000], branch)
            if "prod_url" in body:
                out["prod_url"] = project_config.set_prod_url(rel, (body.get("prod_url") or "")[:1000], branch)
            if "design_project" in body:
                out["design_project"] = project_config.set_design_project(
                    rel, (body.get("design_project") or "")[:200], branch)
            if "name" in body:
                out["name"] = project_config.set_name(rel, (body.get("name") or "")[:60])
            if "hidden" in body:
                out["hidden"] = project_config.set_hidden(rel, bool(body.get("hidden")))
            if "map" in body:   # one switch per repo: a worktree sets its project's
                out["map"] = project_config.set_map(
                    browser.rel(git.main_checkout(abs_p) or abs_p), bool(body.get("map")))
            if "mark" in body:
                try:
                    out["mark"] = projectmarks.set_mark(rel, body.get("mark"), body.get("logo_data"))
                except ValueError as e:
                    return self._json({"error": str(e)}, 400)
            return self._json(out)
        if path == "/local/rivendell":
            op = body.get("op")
            if body.get("share_device") is not None and not isinstance(body.get("share_device"), bool):
                return self._json({"error": "share_device must be true or false"}, 400)   # bool("false") is True
            fields = {
                "name": (body.get("name") or "")[:60],
                "enable": body.get("enable", True),
                "api_url": (body.get("api_url") or "")[:400],
                "token": (body.get("token") or "")[:2000],
                "ws_url": body["ws_url"][:400] if isinstance(body.get("ws_url"), str) else None,
                "model": (body.get("model") or "")[:60],
                "workdir": (body.get("workdir") or "")[:1000],
                "review_timeout": body.get("review_timeout"),
                "impl_timeout": body.get("impl_timeout"),
                "share_device": body.get("share_device"),
            }
            try:
                if op == "add":
                    inst = rivendell_instances.add_instance(**fields)
                elif op == "update":
                    inst = rivendell_instances.update_instance(
                        (body.get("id") or "").strip(), **fields)
                elif op == "remove":
                    gone = rivendell_instances.remove_instance((body.get("id") or "").strip())
                    rivendell.reconfigure()
                    return self._json({"ok": gone})
                else:
                    return self._json({"error": "op must be add, update or remove"}, 400)
            except rivendell_instances.RivendellError as e:
                return self._json({"error": str(e)}, 400)
            # A saved add/update takes effect now: the worker manager diffs the
            # store and starts/stops/rewires to match.
            rivendell.reconfigure()
            return self._json({"ok": True, "instance": inst})
        if path == "/local/tabs":
            # A window changed the strip: the whole strip, on the version it read.
            try:
                return self._json(tabs.save(body.get("base"), body.get("tabs"), _chat()))
            except tabs.Stale as e:
                return self._json({"error": str(e), **e.current}, 409)
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/git-level":
            # One scope's pick: {scope: machine|project|chat, key, level (null clears)}.
            via = _via(self)
            chats = [body.get("key")] if body.get("scope") == "chat" else []
            chats += [body["session"]] if body.get("session") else []      # the answer tells of this one
            if via and not (_via_granted(via, "git-level") and (body.get("scope") == "chat" or _owner_admin(via))
                            and all(_via_controls(via, str(c or ""), "git-level") for c in chats)):
                # Through the node port: a hub sets the level of its own chat's session here
                # (node_run.push_git_level). This machine's and its projects' levels are its
                # owner's, so only from one of the owner's own devices at admin. A chat's, whoever
                # asks, only when it's this owner's and the device may act on it (_via_controls).
                return self._json({"error": "only a chat-scope level for a session this device runs"}, 403)
            if not via and (far := _git_level_far(body.get("session"), "POST", body)) is not None:
                return self._json(*far)
            try:
                gitlevel.put(str(body.get("scope") or ""), body.get("key"), body.get("level"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            if body.get("scope") == "chat":
                from bridge import butler
                butler.sync_levels(str(body.get("key") or ""))   # a Butler's pick holds for its tasks
            if not via:
                # A turn running on a paired node right now is gated by the node's hooks:
                # tell it, so the switch holds there from the agent's next command too.
                from bridge import node_run
                node_run.push_git_level()
            sid = body.get("session") or None
            row = store.get_session(sid) if sid else None
            project = (row or {}).get("project") or body.get("project") or None
            return self._json({**gitlevel.state(sid if row else None, project), "project_key": project})
        if path == "/local/workspaces/prefs":
            # A window switched workspace, or the switch's look changed.
            try:
                return self._json(workspaces.set_prefs(body.get("last"), body.get("display"),
                                                       body.get("snoozed"), body.get("declined")))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/workspaces":
            # The WORKSPACES settings tab saves the whole set at once.
            try:
                return self._json(workspaces.save(body.get("workspaces"), body.get("assign"),
                                                  body.get("images"), body.get("folders")))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/project-mark/pick":
            # PICK LOGOS on the Projects page, and its Undo (bridge/projectmarks.py).
            act = body.get("action")
            if act == "pick":
                return self._json(projectmarks.pick_all())
            if act == "undo":
                return self._json(projectmarks.undo_picks())
            return self._json({"error": "action must be pick or undo"}, 400)
        if path == "/local/project-mark/style":
            # STYLE WITH AI: start a run over the page's contact sheet, stop it, or undo it (bridge/logostyle.py).
            act = body.get("action")
            if act == "start":
                try:
                    return self._json(logostyle.start(body.get("sheet") or "", str(body.get("sig") or ""),
                                                      body.get("hashes"), body.get("account")))
                except ValueError as e:
                    return self._json({"error": str(e)}, 400)
                except RuntimeError as e:
                    return self._json({"error": str(e)}, 409)
            if act == "stop":
                return self._json(logostyle.stop())
            if act == "undo":
                rel = None
                if body.get("project"):
                    abs_p = _abs_project(body.get("project"))
                    if abs_p is None:
                        return self._json({"error": "invalid project"}, 400)
                    rel = browser.rel(abs_p)
                return self._json(projectmarks.undo_style(rel))
            return self._json({"error": "action must be start, stop or undo"}, 400)
        if path == "/local/rivendell/queue":
            # Accept/reject one pending request. A stale click (already
            # accepted/rejected, or the worker gone) simply returns ok:false.
            op = body.get("op")
            iid = (body.get("instance_id") or "").strip()
            key = (body.get("key") or "").strip()
            if op == "accept":
                return self._json({"ok": rivendell.accept(iid, key)})
            if op == "reject":
                return self._json({"ok": rivendell.reject(iid, key)})
            return self._json({"error": "op must be accept or reject"}, 400)
        if path == "/local/rivendell/implement":
            # IMPLEMENT on the RIVENDELL tab: Rivendell creates the request and
            # sends it back to this bridge; the queue takes it from there. An
            # optional `note` rides along to the run (rivendell.implement).
            iid = (body.get("instance_id") or "").strip()
            tid = (body.get("task_id") or "").strip()
            if not iid or not tid:
                return self._json({"error": "instance_id and task_id are required"}, 400)
            try:
                return self._json({"ok": True, "request": rivendell.implement(
                    iid, tid, str(body.get("note") or ""))})
            except rivendell.TasksError as e:
                return self._json({"error": str(e), "code": e.code},
                                  502 if e.code == "unreachable" else 400)
        if path == "/local/rivendell/again":
            # RUN AGAIN on a failed job's bar: the same job, filed afresh in the
            # Rivendell it came from, which sends it back here (rivendell.rerun).
            sid = (body.get("session_id") or "").strip()
            if not sid:
                return self._json({"error": "session_id is required"}, 400)
            try:
                return self._json({"ok": True, "request": rivendell.rerun(sid)})
            except rivendell.TasksError as e:
                return self._json({"error": str(e), "code": e.code},
                                  502 if e.code == "unreachable" else 400)
        if path == "/local/rivendell/test":
            # TEST LINK (Settings ▸ PLUGINS, and the RIVENDELL tab's TOKEN
            # REJECTED banner): a round trip on the live socket, or a re-dial.
            res = rivendell.test_link((body.get("instance_id") or "").strip(),
                                      job=bool(body.get("job")))
            if res is None:
                return self._json({"error": "that Rivendell connection is off"}, 409)
            return self._json(res)
        if path == "/local/rivendell/devices":
            # DEVICE RUNS: Share this device, and the Claude account the runs you send use.
            # A real boolean (bool("false") is True), and one of this Mystical's account
            # slots or null for the default login. A field left out (a null share_device too) is kept.
            from bridge import accounts
            share, acct = body.get("share_device"), body.get("device_account")
            if share is not None and not isinstance(share, bool):
                return self._json({"error": "share_device must be true or false"}, 400)
            if acct is not None and (type(acct) is not int
                                     or acct not in {a["slot"] for a in accounts.list_accounts()}):
                return self._json({"error": "device_account must be one of this Mystical's Claude accounts, "
                                            "or null for the default login"}, 400)
            fields = {"share_device": share} if share is not None else {}
            if "device_account" in body:
                fields["device_account"] = acct
            try:
                rivendell_instances.update_device(str(body.get("id") or ""), **fields)
            except rivendell_instances.RivendellError as e:
                return self._json({"error": str(e)}, 400)
            rivendell.reconfigure()      # a changed instance redials, as after any save
            return self._json({"ok": True, "instances": _device_rows()})
        if path == "/local/rivendell/team/send":
            # A session, a picture (in the upload folder) or a file picked in the Files tab.
            kind, where = body.get("kind"), body.get("path")
            if kind == "file":
                cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
                where = os.path.realpath(os.path.join(cwd, str(body.get("file") or ""))) if cwd else ""
                if not cwd or not where.startswith(os.path.realpath(cwd) + os.sep):
                    return self._json({"error": "That file isn't in this project."}, 400)
            try:
                share = team.send(kind, body.get("to"), body.get("note") or "", session_id=body.get("session"),
                                  pictures=body.get("pictures") is not False, code=body.get("code") is True,
                                  path=where if kind in ("picture", "file") else None,
                                  title=body.get("title") if isinstance(body.get("title"), str) else None,
                                  when="end" if body.get("when") == "end" else None)
            except team.TeamError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "share": share})
        if path in ("/local/rivendell/team/continue", "/local/rivendell/team/clone", "/local/rivendell/team/install",
                    "/local/rivendell/team/unpack", "/local/rivendell/team/state", "/local/rivendell/team/adopt"):
            share_id = str(body.get("id") or "")
            try:
                if path.endswith("/adopt"):      # CONTINUE HERE: their session as yours, its history on screen
                    sid = team.adopt(share_id, str(body.get("project") or ""),
                                     body.get("cwd") if isinstance(body.get("cwd"), str) else None)
                    return self._json({"ok": True, "session": _session_brief(store.get_session(sid))})
                if path.endswith("/continue"):
                    return self._json(team.continue_plan(share_id, into="yours" if body.get("into") == "yours" else None,
                                                          project=body.get("project") if isinstance(body.get("project"), str) else None))
                if path.endswith("/clone"):      # CLONE & INSTALL: minutes on a big repository, answered when done
                    rel = team.clone(share_id)
                    return self._json({"ok": True, "project": rel, "path": os.path.join(config.BASE_PATH, rel.lstrip("/"))})
                if path.endswith("/install"):
                    return self._json({"ok": True, "steps": team.install(share_id, str(body.get("cwd") or ""))})
                if path.endswith("/unpack"):
                    return self._json({"ok": True, "files": team.unpack(share_id, str(body.get("cwd") or ""))})
                team.mark(share_id, str(body.get("state") or ""),
                          session=body.get("session") if isinstance(body.get("session"), str) else None)
                return self._json({"ok": True})
            except team.TeamError as e:
                return self._json({"error": str(e)}, 400)
        if path == "/local/rivendell/devices/setup":
            # SET UP / REMOVE: one macOS password prompt, then setup.sh or remove.sh
            # as root (bridge/device_setup.py, up to 15 minutes), one at a time.
            # Then, whatever came of it, the device is probed afresh and each link
            # whose offer changed redials: reconfigure() would see no instance change.
            action = body.get("action")
            if action not in ("setup", "remove"):
                return self._json({"error": "action must be setup or remove"}, 400)
            if device_share.device_facts() is None:
                return self._json({"error": "Set up and Remove are for macOS only."}, 400)
            if not _setup_lock.acquire(blocking=False):
                return self._json({"error": "Set up or Remove is already running."}, 409)
            # Set up proves the pf wall round the run's user again and may take it down for a
            # moment; Remove deletes that user: neither under a teammate's run. Looked for with
            # the lock held, while the device takes no run (device_side.headers), so a run is
            # either seen here or never claimed.
            # shortcut: a run taken back after a restart is in neither _adopted nor _device_run
            # for the instant between take_adopted and _adopt_device_run; take both under one
            # lock if that ever shows.
            if _run_going():
                _setup_lock.release()
                return self._json({"error": "A teammate's run is going on this device. Set up when it ends."}, 409)
            try:
                r = device_setup.run(action, getpass.getuser())
            finally:
                try:
                    device_share.refresh()
                    rivendell.redial()
                finally:
                    _setup_lock.release()      # the panel's WAITING… lasts until the device was looked at again
            return self._json({"ok": bool(r.get("ok")), "error": r.get("error"), "instances": _device_rows()})
        if path == "/local/device-runs/stop":
            # STOP RUN, from the device's owner, on the run going here (its read-only session).
            # The helper's stop can take up to 60 s, so it goes on a thread and the answer doesn't wait.
            sid = body.get("session")
            going = device_view.running_session()
            if going is None or sid != going:
                return self._json({"error": "not a device run going on this device"}, 404)
            rid = store.get_session(sid)["ref"].removeprefix(device_view.ORIGIN + ":")
            threading.Thread(target=device_side.stop_by_owner, args=(rid,), daemon=True).start()
            return self._json({"ok": True})
        if path in ("/local/device-runs/list", "/local/device-runs/start", "/local/device-runs/cancel"):
            # The verify MCP's ListDevices, RunOnDevice and CancelDeviceRun: the
            # Rivendell token and the session's checkout are the bridge's
            # (bridge/device_ask.py). Every answer, a refusal too, is text for Claude.
            from bridge import device_ask
            csid = str(body.get("claude_session_id") or "")
            if path.endswith("/list"):
                text = device_ask.list_text()
            elif path.endswith("/start"):
                r = device_ask.start(csid, body.get("request"), body.get("task"), body.get("pullRequest"),
                                     body.get("device"), body.get("folder"))
                text = r["sentence"] + (f"\nid: {r['id']}" if r["id"] else "")
            else:
                text = device_ask.cancel(body.get("run"), csid)["sentence"]
            return self._json({"text": text})
        if path == "/local/git/checkout":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.checkout(abs_p, (body.get("ref") or "").strip())
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/branch/target":
            # Target ▸: the branch this one goes into ("" none, null back to the guess),
            # kept per repo, so every worktree of it agrees.
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            branch, target = (body.get("branch") or "").strip(), body.get("target")
            names = set(git.branches(abs_p))
            if branch not in names or (target is not None and not isinstance(target, str)):
                return self._json({"error": "unknown branch"}, 400)
            target = target.strip() if isinstance(target, str) else None
            if target and (target == branch or target not in names):
                return self._json({"error": "unknown target"}, 400)
            rel = browser.rel(git.main_checkout(abs_p) or abs_p)
            return self._json({"targets": project_config.set_branch_target(rel, branch, target)})
        if path == "/local/git/branch/delete":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            ok, output = git.delete_branch(abs_p, (body.get("name") or "").strip(),
                                           force=bool(body.get("force")))
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/merge":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            branch = (body.get("branch") or "").strip()
            into = (body.get("into") or "").strip()
            if into and into != git.current_branch(abs_p):
                ok, output = git.checkout(abs_p, into)
                if not ok:
                    return self._json({"ok": False, "output": output})
            ok, output = git.merge(abs_p, branch)
            return self._json({"ok": ok, "output": output})
        if path == "/local/git/worktree":
            return self._worktree(body)
        if path == "/local/git/worktree/remove":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            wt = os.path.realpath((body.get("path") or "").strip())
            if not browser.within_base(wt):
                return self._json({"error": "invalid path"}, 400)
            if store.running_in(wt):
                return self._json({"ok": False, "output": "A session is working in that worktree, so it stays."})
            # archive: its git-ignored scratch (.mystical, .superpowers) moves to the repo's archive first
            kept = git.archive_scratch(abs_p, wt) if body.get("archive") else ""
            ok, output = git.worktree_remove(abs_p, wt)
            if ok and body.get("delete_branch") and body.get("branch"):
                git.delete_branch(abs_p, (body.get("branch") or "").strip(), force=True)
            return self._json({"ok": ok, "output": output, "kept": kept})
        if path == "/local/github/pr":
            abs_p = _abs_project(body.get("project"))
            if abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            head = (body.get("head") or git.current_branch(abs_p)).strip()
            base = (body.get("base") or git.default_branch(abs_p)).strip()
            title = (body.get("title") or "").strip()[:256] or f"Merge {head} into {base}"
            ok, info = github.create_pr(abs_p, head, base, title, (body.get("body") or "")[:65536])
            return self._json({"ok": ok, **info})
        if path == "/local/projects/open":
            # A project head's OPEN ON COMPUTER: its folder in the desktop's file manager
            # (chat_files' opener, in its own scope so a bridge restart leaves it open).
            from bridge import chat_files
            d = _project_dir(body.get("project"))
            if d is None:
                return self._json({"error": "that project has no folder on this machine"}, 404)
            cmd = chat_files._command(d)
            if cmd is None:
                return self._json({"error": "no file manager to open it with"}, 501)
            err = chat_files._spawn(cmd)
            return self._json({"error": err}, 500) if err else self._json({"ok": True})
        if path == "/local/projects/create":
            if body.get("node") and not _via(self):
                return self._create_node_project(chat, body)
            return self._create_project(chat, body)
        if path == "/local/roots/remove":
            # Stop allowing a folder outside BASE_PATH. Nothing on disk changes.
            # Named by its project key, the way every other project route is.
            from bridge import roots
            rel = str(body.get("project") or "")
            ok = roots.remove(os.path.join(config.BASE_PATH, rel.lstrip("/"))) if rel else False
            return self._json({"ok": ok, "roots": roots.listing()})
        if path == "/local/weather/unit":
            return self._json(weather.set_unit((body.get("unit") or "")[:20]))
        if path == "/local/weather/place":
            return self._json(weather.set_place(body.get("lat"), body.get("lon"), body.get("name")))
        if path == "/local/skills/check":
            # Network sweep (one request per installed catalog skill), so it is
            # a POST behind the token rather than a free GET.
            return self._json(skills.check_updates(_abs_project(body.get("project"))))
        if path in ("/local/skills/install", "/local/skills/remove"):
            scope = body.get("scope")
            if scope not in ("project", "system"):
                return self._json({"error": "bad scope"}, 400)
            abs_p = _abs_project(body.get("project"))
            if scope == "project" and abs_p is None:
                return self._json({"error": "invalid project"}, 400)
            act = skills.install if path.endswith("/install") else skills.remove
            ok, err = act(str(body.get("id", ""))[:100], scope, abs_p)
            return self._json({"ok": ok, "error": err or None,
                               **skills.installed(abs_p)}, 200 if ok else 400)
        if path.startswith("/local/plugins/"):
            # Marketplace and plugin mutations. Every one runs `claude plugin`,
            # which owns validation and state; we return its fresh listing.
            from bridge import plugins
            action = path[len("/local/plugins/"):]
            name = str(body.get("id", ""))[:200]
            acts = {
                "market/add": lambda: plugins.add_marketplace(name),
                "market/remove": lambda: plugins.remove_marketplace(name),
                "install": lambda: plugins.install(name, str(body.get("scope") or "user")),
                "uninstall": lambda: plugins.uninstall(name),
                "update": lambda: plugins.update(name),
                "enable": lambda: plugins.set_enabled(name, bool(body.get("enabled"))),
            }
            if action not in acts:
                return self._json({"error": "not found"}, 404)
            ok, err = acts[action]()
            return self._json({"ok": ok, "error": err or None, **plugins.listing()},
                              200 if ok else 400)
        return self._json({"error": "not found"}, 404)

    def _worktree(self, body):
        """Create (or reuse) a git worktree for a branch and return its path so the
        client can start a session in it. `create` makes a new branch from `parent`;
        otherwise an existing branch is checked out into the worktree."""
        project = (body.get("project") or "").strip()
        abs_p = _abs_project(project)
        if abs_p is None:
            return self._json({"error": "invalid project"}, 400)
        branch = (body.get("branch") or "").strip()
        if not branch or branch in (".", ".."):
            return self._json({"error": "invalid branch"}, 400)
        # Ask git where the branch lives before trusting our own naming: the branch
        # may be checked out somewhere else entirely (git would refuse a second
        # worktree for it), and the dir named after it may have been switched to
        # another branch from inside a session — reusing that hands back the wrong
        # tree, which is how a session opens on a branch you didn't pick.
        existing = _worktree_for_branch(abs_p, branch)
        if existing is not None:
            return self._json({"ok": True, "path": existing,
                               "rel": browser.rel(existing), "branch": branch,
                               "output": f"branch already checked out at {existing}"})
        wt = git.worktree_path_for(project, branch, free=True)   # taken by another branch → -2, -3
        rel = browser.rel(wt)
        os.makedirs(os.path.dirname(wt), exist_ok=True)
        parent = (body.get("parent") or git.current_branch(abs_p) or "main").strip()
        create = body.get("create", True)
        ok, output = git.worktree_add(abs_p, wt, branch, parent, create=bool(create))
        if not ok:
            return self._json({"ok": False, "output": output})
        # .env above all is missing from a fresh worktree; without it this repo's own
        # bin/mystical dies on every command, so a worktree session isn't born broken.
        # ponytail: .env only. node_modules is a build concern — symlink the launch
        # checkout's if you must build inside the worktree.
        if (err := git.copy_env(abs_p, wt)):
            output = f"{output}\n{err}".strip()
        # Real, as a session's cwd is kept: a paired machine compares the two (node_run._new_remote_session).
        return self._json({"ok": True, "path": os.path.realpath(wt), "rel": rel, "branch": branch,
                           "output": output})

    def _commit_message(self, chat, body):
        """Generate a commit message for the selected files via a one-shot headless
        Claude run over their diff (same pattern as preview_detect)."""
        cwd = _worktree_cwd(body.get("project"), (body.get("branch") or "").strip())
        if cwd is None:
            return self._json({"error": "invalid project"}, 400)
        paths = body.get("paths")
        paths = [str(p) for p in paths][:500] if isinstance(paths, list) else []
        if not paths:
            return self._json({"error": "no files selected"}, 400)
        from bridge import aifeatures
        if not aifeatures.enabled("commitmsg"):
            return self._json({"error": "commit messages are switched off in the AI tab"}, 403)
        diff = git.diff_multi(cwd, paths)
        if not diff.strip():
            return self._json({"error": "no changes to describe"}, 400)
        result, _sid, _cost, is_error = runner.run_blocking(
            chat, _COMMIT_MSG_PROMPT + diff, cwd=cwd, timeout=120,
            model="haiku", skip_pack=True)
        if is_error or not (result or "").strip():
            return self._json({"error": "could not generate message"}, 502)
        return self._json({"message": git.clean_commit_message(result)})

    def _publish_update(self, chat):
        """The header button's other half: commit the platform checkout's own work
        with a generated message (same one-shot as the git tab) and push it."""
        from bridge import aifeatures
        st = git.status(selfupdate.REPO)
        message = ""
        if st["dirty"]:
            paths = [f["path"] for f in st["files"]][:500]
            if not aifeatures.enabled("commitmsg"):
                # Switched off, SHIP still ships — it just says what moved.
                message = _plain_commit_message(paths)
            else:
                diff = git.diff_multi(selfupdate.REPO, paths)
                result, _sid, _cost, is_error = runner.run_blocking(
                    chat, _COMMIT_MSG_PROMPT + diff, cwd=selfupdate.REPO, timeout=180,
                    model="haiku", skip_pack=True)
                message = "" if is_error else git.clean_commit_message(result)
                if not message:
                    return self._json({"ok": False, "message": "",
                                       "output": "could not generate a commit message"})
        ok, output = selfupdate.publish(message)
        return self._json({"ok": ok, "output": output, "message": message})

    def _create_project(self, chat, body):
        """NEW PROJECT: a fresh repo, a folder you name, a clone or a chat
        (bridge/newproject.py), then a session on it with your first instruction
        streaming in. A step that needs your yes comes back as `confirm`, with
        nothing done."""
        from bridge import newproject
        try:
            got = newproject.prepare(body)
        except newproject.Refused as e:
            return self._json({"error": str(e)}, e.code)
        if "confirm" in got:
            return self._json(got)
        rel, dest = got["rel"], got["cwd"]
        if _via(self):
            # Asked for by a paired device (_create_node_project there): the project
            # only. Its chat lives on that device, which makes its session here
            # (origin node:<device>) with its first turn, as any of its chats.
            return self._json({"project": {"rel": rel, "name": got["name"]},
                               "notes": got["notes"]})
        prompt = (body.get("prompt") or "").strip()
        # Bound like /local/sessions, but keeping the seeded mode: its first
        # turn starts here, with no picks from a composer to fill one in.
        s = store.create_session(chat, rel, origin="dashboard", cwd=dest,
                                 permission_mode=config.NEW_SESSION_PERMISSION_MODE,
                                 profile_id=profiles.project_default(rel))
        job_id = None
        if prompt:
            job = runner.start_streaming_job(chat, prompt, [], dest,
                                             session_id=s["id"], origin="dashboard", sent_by="dashboard")
            job_id = job.id if job else None
        return self._json({"project": {"rel": rel, "name": got["name"]},
                           "session": _session_brief(store.get_session(s["id"])),
                           "job_id": job_id, "notes": got["notes"]})

    def _create_node_project(self, chat, body):
        """NEW PROJECT on another machine's list: the node makes the folder (its own
        /local/projects/create, which through the node port does the project only),
        then the chat is this machine's, running there, as NEW SESSION on a node
        makes one (node_api.create_remote_session), with the first turn sent there.
        shortcut: the node port gives its own dashboard 120 s, so a clone longer
        than that reads as failed here while it finishes there; the project then
        shows up on that machine's list at the next poll."""
        from bridge import node_api, node_client, node_trust
        node = str(body.get("node") or "")
        if not node_trust.remote(node):
            return self._json({"error": "that node isn't paired"}, 404)
        fwd = {k: v for k, v in body.items() if k not in ("node", "prompt")}
        try:
            got = node_client.api(node, "POST", "/local/projects/create", fwd, timeout=125)
        except node_client.NodeError as e:
            code = e.status if 400 <= e.status < 500 else 502
            return self._json({"error": str(e) or "that machine didn't answer"}, code)
        if "confirm" in got:
            return self._json(got)
        rel = str((got.get("project") or {}).get("rel") or "")
        if not rel:
            return self._json({"error": "that machine made no project"}, 502)
        # The key its projects list under here (lib/nodescope keyOfNode): a folder
        # outside its projects root as it is, any other as "@<node>/<path>".
        key = rel if rel.startswith("~") else f"@{node}{rel if rel.startswith('/') else '/' + rel}"
        try:
            s = node_api.create_remote_session(chat, {"project": key, "node": node,
                                                      "node_project": rel})
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        job_id = None
        if s and (prompt := (body.get("prompt") or "").strip()):
            job = runner.start_streaming_job(chat, prompt, [], None,
                                             session_id=s["id"], origin="dashboard", sent_by="dashboard")
            job_id = job.id if job else None
        return self._json({"project": {"rel": key, "name": (got.get("project") or {}).get("name") or ""},
                           "session": _session_brief(store.get_session(s["id"])) if s else None,
                           "job_id": job_id, "notes": got.get("notes") or []})

    def _send_held(self, chat, body):
        """POST /local/send: a plain message to an existing chat, run where `target` says it was shown
        to run, or refused (bridge/run_target.py). Never queued, steered in or taken as an answer."""
        from bridge import run_target
        via, sid = _via(self), body.get("session_id")
        try:
            run_target.plain(body)
            target = run_target.Bound(chat, sid if isinstance(sid, str) else "", body.get("target"), via,
                                      lambda s: _via_owns(via, s), body.get("relayed") is True)
            target.depends(body)
            run_target.same_settings(body, target.check().session)
            run_target.refuse_busy(target.sid)
            target.check_there()
            if body.get("relayed") is True:
                target.settle = lambda: _mark_locks(via, target.sid, body)
        except run_target.Refused as e:
            return self._json(e.body(), e.code)
        return self._run(chat, body, target)

    def _run(self, chat, body, target=None):
        from bridge import run_target
        try:
            # Through the node port a turn runs in a session that device made here
            # (POST /local/sessions first), never a fresh one with this machine's
            # origin, nor one of this machine's own chats. Before anything below is written.
            paired = _Paired(chat, via, body) if (via := _via(self)) and target is None else None
        except run_target.Refused as e:
            return self._json(e.body(), e.code)
        if via and (there := str(body.get("cwd") or "")) and not _abs_within(there):
            # A helper whose folder here is gone (its worktree removed): a turn would fall back
            # to the project's own checkout (runner._finalize_run_context).
            return self._json({"error": f"its folder {there} is gone there"}, 410)
        prompt = (body.get("prompt") or "").strip()
        images = body.get("images") or []
        if not prompt and not images:
            return self._json({"error": "empty prompt"}, 400)
        if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
            return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
        project_path = _abs_project(body.get("project")) if target is None else None
        session_id = (body.get("session_id") or "").strip() or None
        profile_id = (body.get("profile_id") or "").strip() or None
        # Checked for the agent this run lands on: the session it would resume,
        # else the profile a fresh one gets (profiles.agent_for).
        proj = browser.rel(project_path or state.project_dir(chat))
        row = store.resolve_session(chat, proj, session_id)
        if via and target is None and row and profile_id not in (None, row.get("profile_id")):
            row = None       # on the login it brings, bound to it as it starts (_Paired)
        agent = profiles.agent_for(row, profile_id, proj)
        err, model, permission_mode, effort = profiles.run_values(
            body.get("model"), body.get("permission_mode"), body.get("effort"), agent)
        if err:
            return self._json({"error": err}, 400)
        try:
            # A lit flow's Output style, for this prompt only: the session's own is its STYLE pick.
            style = outputstyles.clean(body.get("style"))
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        ponytail = runner.normalize_ponytail(body.get("ponytail"))
        try:
            from bridge import ladder
            account_slot, runtime = ladder.resolve_agent(body.get("agent") or "")
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        if agent != profiles.CLAUDE and (account_slot is not None or runtime):
            return self._json({"error": profiles.claude_account_refusal(agent)}, 400)
        # Hold a prompt that doesn't belong in the session it would resume; the
        # client re-sends with force=true (or against a fresh session). Before
        # _save_images so a held prompt writes nothing.
        from bridge import paths as flows   # `paths` below is the image paths
        flow = body.get("flow") or None
        bold = body.get("bold") is True   # BOLD: this DESIGN send's design is a Bold run
        if (flow or bold) and (why := flows.flow_refusal(str(flow or ""), str(body.get("by") or ""), prompt, agent, bold)):
            return self._json({"error": why}, 400)
        t = time.monotonic()
        held = relevance.gate(chat, project_path, session_id, prompt,
                              bool(body.get("force")))
        if self._t0 is not None:   # the guard's model call is long by design: untimed, as reports.UNTIMED
            self._t0 += time.monotonic() - t
        if held:
            return self._json(held)
        job_id = uuid.uuid4().hex
        try:
            paths = _save_images(job_id, images) if images else []
        except ValueError as e:
            runner._cleanup_uploads(job_id)
            return self._json({"error": str(e)}, 413)
        # Esc took an auto-applied skill out of this prompt: tell the run there is no path.
        # After the gate and the empty check, so neither sees the prefix.
        if prompt and body.get("no_path") is True and not flow and not prompt.startswith("/"):
            prompt = flows.NO_PATH + prompt
        # The hub's Butler checking in through its chat here (node_run._run). Only a paired
        # machine may say so: it hides the prompt and the quiet marker.
        follow = bool(via) and body.get("butler_follow") is True
        said_by = (run_target.sender_of(body, prompt, via) if target and via
                   else "mystical:butler-follow" if follow else _said_by(self, body, prompt))
        started = None
        try:
            job = runner.start_streaming_job(chat, prompt, paths, project_path, job_id=job_id,
                                             sent_by=said_by, **_said_at(self, body),
                                             model=model, effort=effort,
                                             permission_mode=permission_mode,
                                             session_id=session_id, profile_id=profile_id,
                                             origin="dashboard",
                                             ponytail=ponytail, account_slot=account_slot,
                                             runtime=runtime, flow=flow, bold=bold,
                                             flow_by=body.get("by") if flow else None, style=style,
                                             **({"target": target} if target else {"cause": ""}),
                                             **({"only_session": paired, "may": paired.still} if paired else {}))
            if job and target:
                t = time.monotonic()
                try:
                    started = run_target.outcome(job, run_target.REMOTE_WAIT_S if getattr(job, "node", "")
                                                 else run_target.STARTED_WAIT_S)
                finally:
                    if self._t0 is not None:     # waiting for the start is long by design, as the check above
                        self._t0 += time.monotonic() - t
        except run_target.Refused as e:
            runner._cleanup_uploads(job_id)
            return self._json(e.body(), e.code)
        if job is None:
            runner._cleanup_uploads(job_id)
            if paired and not paired.still():
                return self._json({"error": "this device may not run here any more"}, 403)
            return self._json({"error": "busy", **({"why": "busy"} if target else {})}, 409)
        from bridge import butler
        butler.user_spoke(job.store_session_id, prompt or "(pictures)", via, body.get("auto") is True)
        # The picks this prompt was sent with are the session's now, on every
        # surface. After the start, so the row is the one the run resolved for
        # this chat (a fresh session is created by this very call) — through
        # save_pick, so a pick that matches the bound profile follows it
        # instead of pinning an override.
        s = store.get_session(job.store_session_id) or {"id": job.store_session_id}
        # pick_once: a kind's preset is for that prompt only; the session's own picks change only by hand.
        # A held message that may yet be refused leaves them as they are.
        for field, value in (() if body.get("pick_once") is True or target and not started else
                             (("model", model), ("permission_mode", permission_mode),
                              ("effort", effort))):
            profiles.save_pick(s, field, value)
            s = store.get_session(job.store_session_id) or s
        self._json({"job_id": job.id, "session_id": job.store_session_id,
                    **({"started": started} if target else {})})

    def _nodes(self, method, path, qs, body, chat):
        """Settings ▸ Nodes and the way through to another node (bridge/node_api.py)."""
        from bridge import node_api, node_client
        via = _via(self) or None
        if path == "/local/nodes":
            if method == "GET":
                return self._json(node_api.overview(via))
            return self._json(*node_api.post(body or {}, chat, via))
        if path == "/local/nodes/projects" and method == "GET":
            if via:   # one hop: this machine's nodes aren't the device's to list
                return self._json({"nodes": {}})
            return self._json(node_api.projects())
        rest = path[len("/local/nodes/"):]
        nid, _, after = rest.partition("/")
        if after.startswith("sync/"):
            # That node's uncommitted work, brought here to try (bridge/node_sync.py).
            if via:   # one hop
                return self._json({"error": "not through another node"}, 403)
            from bridge import node_sync
            b = body or {}
            one = lambda k: (qs.get(k) or [""])[0] if method == "GET" else str(b.get(k) or "")  # noqa: E731
            try:
                if method == "GET" and after == "sync/plan":
                    return self._json(node_sync.plan(nid, one("project"), one("session")))
                if method == "POST" and after == "sync/start":
                    return self._json(node_sync.start(nid, one("project"), one("session"), one("action")))
                if method == "POST" and after == "sync/undo":
                    return self._json(node_sync.undo(nid, one("project")))
                if method == "POST" and after == "sync/remove":
                    return self._json(node_sync.remove(nid, one("project")))
            except node_sync.SyncError as e:
                return self._json({"error": str(e)}, 400)
            except node_client.NodeError as e:
                return self._json({"error": str(e), "offline": True}, 502 if not e.status else e.status)
            return self._json({"error": "not found"}, 404)
        if method == "GET" and after.startswith("image/") and not via:
            # A node's project logo or workspace picture, drawn here (node_api.image).
            sub = after[len("image/"):]
            try:
                got = node_api.image(nid, sub)
            except node_client.NodeError:
                got = None
            if got is None:
                return self._json({"error": "no such image"}, 404)
            return self._send_image(*got, "private, max-age=86400")
        nid, sep, sub = rest.partition("/api/")
        if not sep or not nid or not sub:
            return self._json({"error": "not found"}, 404)
        if via:
            # One hop only: a device reaching this machine through its node port
            # doesn't get to go on from here to the nodes *this* machine paired with.
            return self._json({"error": "not through another node"}, 403)
        from urllib.parse import urlencode
        query = urlencode(qs, doseq=True) if qs else ""
        try:
            status, data, ctype = node_client.call(
                nid, method, "/node/api/" + sub,
                json.dumps(body).encode() if body is not None else b"", timeout=60, query=query)
        except node_client.NodeError as e:
            return self._json({"error": str(e), "offline": True}, 502 if not e.status else e.status)
        if method == "POST" and sub == "nodes" and status == 200:
            node_client.forget(nid)   # its name may be what changed: the next look asks it
        # Another machine's bytes on this origin, which holds the dashboard token: never a
        # page that runs here. Sandboxed and never sniffed, like _send_image's SVG, and an
        # HTML/SVG/XML/script type goes as text, so even a link opened on its own can't run.
        ctype = ctype or "application/json"
        if re.search(r"html|xml|svg|javascript|ecmascript", ctype, re.I):
            ctype = "text/plain; charset=utf-8"
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return None

    def _post_profiles(self, chat, body):
        self._json(*profiles.api_write(body))

    def _post_session_profile(self, chat, body):
        sid = (body.get("session_id") or "").strip()
        s = store.get_session(sid) if sid else None
        if not s or s["chat_id"] != chat:
            return self._json({"error": "not found"}, 404)
        from bridge import node_run
        # A chat whose turns run on a paired node runs on that node's logins: the pick
        # is one of its profiles, kept here and sent with each turn.
        out, code = node_run.bind_profile(s, body.get("profile_id")) or \
            profiles.bind(s, body.get("profile_id"), str(body.get("scope") or "whole"))
        if code == 200:
            out["session"] = _session_brief(store.get_session(sid))
        self._json(out, code)

    def _post_project_profile(self, chat, body):
        try:
            profiles.set_project_default(str(body.get("project") or ""),
                                         (body.get("profile_id") or "").strip() or None)
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        self._json({"ok": True, "project_defaults": profiles.api_list()["project_defaults"]})

    def _respond(self, job_id, body):
        job = runner.get_job(job_id)
        if not job or not _via_controls(_via(self), job.store_session_id, f"run/{job_id}/respond"):
            return self._json({"error": "not found"}, 404)
        rid = (body.get("request_id") or "").strip()
        if not rid:
            return self._json({"error": "missing request_id"}, 400)
        reply = body.get("reply")       # the exact card (bridge/cardbind.py), when the caller names it
        if reply is not None and (not isinstance(reply, str) or not reply
                                  or body.get("behavior") not in ("allow", "deny")):
            return self._json({"error": "`reply` is the card's, and goes with a `behavior`"}, 400)
        behavior = "deny" if body.get("behavior") == "deny" else "allow"
        # A deny can say what to do instead (the prompt box under the card);
        # `noted` tells the client the words reached the model with it.
        note = (body.get("message") or "").strip()[:4000] if behavior == "deny" else ""
        # Files pasted in the box go with the answer, saved the way a steer's are (_shots_of).
        images = body.get("images") or []
        if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
            return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
        card = next((p.get("kind") for p in list(job.pending) if p.get("request_id") == rid), None)
        shot_id = _shots_of(job, card == "question" or card == "permission" and behavior == "deny")
        try:
            paths = _save_images(shot_id, images) if images else []
        except ValueError as e:
            runner._cleanup_uploads(shot_id)
            return self._json({"error": str(e)}, 413)
        except OSError:
            runner._cleanup_uploads(shot_id)      # a full disk: not some of them
            raise
        if not _via_controls(_via(self), job.store_session_id, f"run/{job_id}/respond"):
            runner._cleanup_uploads(shot_id)      # taken back while the pictures were saved
            return self._json({"error": "not found"}, 404)
        from bridge import cardbind, sender
        by = _said_by(self, body)       # an automatic message can answer a card from another machine (node_run._join)
        took = job.respond(rid, behavior=behavior, answers=body.get("answers"), message=note or None,
                           images=paths or None, **({"expect": reply} if reply is not None else {}),
                           **({"sent_by": by} if by and not sender.person(by) else {}))
        if not took:
            runner._cleanup_uploads(shot_id)
            if took is cardbind.UNKNOWN:
                return self._json(*cardbind.lost())
            return self._json({"error": "no such pending request"}, 409)
        from bridge import butler
        if words := butler.typed(body.get("answers"), note):
            butler.user_spoke(job.store_session_id, words, _via(self), body.get("auto") is True)
        self._json({**job.snapshot(_cursor(body)), "noted": bool(note or paths) and job.takes_notes})

    def _interrupt(self, job_id, body):
        job = runner.get_job(job_id)
        if not job or not _via_controls(_via(self), job.store_session_id, f"run/{job_id}/interrupt"):
            return self._json({"error": "not found"}, 404)
        if not job.interrupt():
            return self._json({"error": "not running"}, 409)
        self._json(job.snapshot(_cursor(body)))

    def _steer_job(self, job_id, body):
        """A steer into one job's running turn, by job id: how a hub whose chat
        runs here steers it (node_run's RemoteJob.steer). The queue's op=steer is
        by session, which a hub at "run" access can't reach and needn't know."""
        job = runner.get_job(job_id)
        if not job or not _via_controls(_via(self), job.store_session_id, f"run/{job_id}/steer"):
            return self._json({"error": "not found"}, 404)
        text = (body.get("text") or "").strip()
        if not text:
            return self._json({"error": "empty prompt"}, 400)
        images = body.get("images") or []
        if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
            return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
        shot_id = _shots_of(job, job.status == "running")
        try:
            paths = _save_images(shot_id, images) if images else []
        except ValueError as e:
            runner._cleanup_uploads(shot_id)
            return self._json({"error": str(e)}, 413)
        except OSError:
            runner._cleanup_uploads(shot_id)      # a full disk: not some of them
            raise
        if not _via_controls(_via(self), job.store_session_id, f"run/{job_id}/steer"):
            runner._cleanup_uploads(shot_id)      # taken back while the pictures were saved
            return self._json({"error": "not found"}, 404)
        # runner.steer finds the session's live job: only while this one runs, so
        # it lands in the turn the hub is following.
        if job.status != "running" or not runner.steer(job.store_session_id, text, paths,
                                                           sent_by=_said_by(self, body, text), **_said_at(self, body)):
            runner._cleanup_uploads(shot_id)
            return self._json({"error": "nothing running"}, 409)
        from bridge import butler
        butler.user_spoke(job.store_session_id, text, _via(self), body.get("auto") is True)
        self._json(job.snapshot(_cursor(body)))

    def _queue(self, op, chat, body):
        """Per-session prompt queue. Runs are keyed by the store session id —
        the same key the run slot uses — so queued prompts serialise with normal
        chat runs in that session and run strictly one at a time."""
        sid = (body.get("session_id") or "").strip()
        if (via := _via(self)) and not (_via_queues(via, chat, sid)
                                        and (op != "move" or _via_queues(via, chat, str(body.get("to") or "").strip()))):
            return self._json({"error": "not found"}, 404)
        if op == "enqueue":
            if not sid:
                return self._json({"error": "session required"}, 400)
            text = (body.get("text") or "").strip()
            prompt = (body.get("prompt") or text).strip()
            if not prompt:
                return self._json({"error": "empty prompt"}, 400)
            images = body.get("images") or []
            if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
                return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
            # A plain prompt takes the session's model and mode when it starts, so a
            # pick made while it waits still applies; a kind prompt carries its own.
            _ok, _model, effort = normalize_model_effort(None, body.get("effort"))
            model = permission_mode = None
            if body.get("model") or body.get("permission_mode"):
                err, model, permission_mode, _e = profiles.run_values(
                    body.get("model"), body.get("permission_mode"), None)
                if err:
                    return self._json({"error": err}, 400)
            try:
                style = outputstyles.clean(body.get("style"))     # a kind prompt's, like its model
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            from bridge import paths as flows   # `paths` below is the image paths
            flow = body.get("flow") or None
            bold = body.get("bold") is True
            if (flow or bold) and (why := flows.flow_refusal(
                    str(flow or ""), str(body.get("by") or ""), prompt,
                    profiles.agent_for(store.get_session(sid)), bold)):
                return self._json({"error": why}, 400)
            agent = (body.get("agent") or "").strip()
            try:
                from bridge import ladder
                ladder.resolve_agent(agent)      # reject a dead pick at enqueue time
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            run_job_id = uuid.uuid4().hex
            try:
                paths = _save_images(run_job_id, images) if images else []
            except ValueError as e:
                runner._cleanup_uploads(run_job_id)
                return self._json({"error": str(e)}, 413)
            sel = body.get("sel") if isinstance(body.get("sel"), list) else []
            try:
                width = int(body.get("width") or 0)
            except (ValueError, TypeError):
                width = 0
            item_id = queue_manager.enqueue(
                sid, text=(text or prompt), prompt=prompt, images=paths, model=model,
                effort=effort, permission_mode=permission_mode, width=width, sel=sel,
                surface=(body.get("surface") or "dashboard"), chat_id=chat,
                project=_abs_project(body.get("project")), run_job_id=run_job_id,
                agent=agent or None, flow=flow, flow_by=body.get("by") if flow else None, style=style, bold=bold,
                sent_by=_said_by(self, body, prompt))
            from bridge import butler
            butler.user_spoke(sid, prompt, _via(self))
            return self._json({"item_id": item_id, **queue_manager.snapshot(sid)})
        if not sid:
            return self._json({"error": "session required"}, 400)
        if op == "steer" and body.get("item_id"):
            # A queued prompt sent now: into the running turn, or as the next turn
            # when nothing runs. Refused, it keeps its place and the reply says why.
            ok, why = queue_manager.steer(sid, str(body["item_id"]).strip())
            if not ok:
                return self._json({"error": _STEER_REFUSED.get(why, _STEER_REFUSED["busy"]), "why": why}, 409)
            return self._json({"sent": why, **queue_manager.snapshot(sid)})
        if op == "steer":
            # Not a queue op: goes straight into the running turn (see runner.steer).
            text = (body.get("text") or "").strip()
            if not text:
                return self._json({"error": "empty prompt"}, 400)
            images = body.get("images") or []
            if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
                return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
            # A dir of their own: the steer can arrive after that turn's uploads were written.
            shot_id = _shots_of(runner.live_job(sid), True)
            try:
                paths = _save_images(shot_id, images) if images else []
            except ValueError as e:
                runner._cleanup_uploads(shot_id)
                return self._json({"error": str(e)}, 413)
            except OSError:
                runner._cleanup_uploads(shot_id)      # a full disk: not some of them
                raise
            if not runner.steer(sid, text, paths, sent_by=_said_by(self, body, text), **_said_at(self, body)):
                runner._cleanup_uploads(shot_id)
                return self._json({"error": "nothing running"}, 409)
            from bridge import butler
            butler.user_spoke(sid, text, _via(self))
            return self._json(queue_manager.snapshot(sid))
        item_id = (body.get("item_id") or "").strip()
        why = None      # an op on one row says why it did nothing (QueueItem.refusal)
        if op == "remove":
            why = queue_manager.remove(sid, item_id)
        elif op == "rewrite":
            return self._json(*queue_manager.edit_request(sid, body))
        elif op == "reorder":
            why = queue_manager.reorder(sid, (body.get("from") or "").strip(),
                                        (body.get("to") or "").strip())
        elif op == "bump":
            why = queue_manager.bump(sid, item_id)
        elif op == "move":
            why = queue_manager.move(sid, item_id, (body.get("to") or "").strip())
        elif op == "pause":
            queue_manager.pause(sid)
        elif op == "resume":
            queue_manager.resume(sid)
        elif op == "cancel":
            why = queue_manager.cancel(sid, item_id)
        elif op == "retry":
            via = _via(self)

            def may(child):
                return _via_granted(via, "butler/retro/send") and _via_may_reply(via, store.get_session(sid), child)
            may.via = via
            why = queue_manager.retry(sid, item_id, may if via else None)
            if isinstance(why, queue_manager.Unsent):
                return self._json({"error": why, "why": "pictures", **queue_manager.snapshot(sid)}, 409)
        elif op == "clear-done":
            queue_manager.clear_done(sid)
        else:
            return self._json({"error": "unknown queue op"}, 404)
        # A Butler update refuses every one of them. Your own prompt that already ran just left the
        # list, which the snapshot shows; but a session made for it would be left empty, unsaid.
        if why == "automatic" or why and op == "move":
            return self._json({"error": _STEER_REFUSED[why], "why": why}, 409)
        return self._json(queue_manager.snapshot(sid))

    def _server(self, chat, body):
        # A dev server targets one run directory (a project, or a linked worktree
        # with its own branch), so several can run concurrently on their own
        # ports. The caller names the cwd/branch; we fall back to the active one.
        cwd = _server_cwd(chat, body)
        rel = browser.rel(cwd)
        branch = (body.get("branch") or "").strip()
        action = body.get("action", "start")
        if action == "stop":
            msg = devserver.stop(cwd)
        else:
            cmd = ((body.get("cmd") or "").strip()
                   or project_config.run_cmd(rel, branch or None)
                   or config.START_CMD)
            msg = devserver.start(cwd, cmd, project=(body.get("project") or rel), branch=branch)
        self._json({"server": devserver.state_for(cwd),
                    "servers": devserver.list_servers(), "message": msg})

    def _preview_detect(self, chat, body):
        # Learn how to start this project (heuristic, falling back to Claude for
        # ambiguous repos), persist the chain per project+branch, and return it.
        cwd = _server_cwd(chat, body)
        rel = browser.rel(cwd)
        branch = (body.get("branch") or "").strip() or None
        res = preview_detect.detect(cwd, chat)
        cmd = (res.get("command") or "").strip()
        if cmd:
            project_config.set_run_cmd(rel, cmd, branch)
        self._json({"command": cmd, "source": res.get("source"),
                    "explanation": res.get("explanation", "")})

    def _select(self, chat, body):
        d = (body.get("dir") or "").strip()
        cand = os.path.realpath(os.path.join(config.BASE_PATH, d.lstrip("/")))
        if not browser.within_base(cand) or not os.path.isdir(cand):
            return self._json({"error": "invalid dir"}, 400)
        state.active[chat] = cand
        self._json({"project": {"rel": browser.rel(cand), "name": project_config.name(browser.rel(cand), os.path.basename(cand))}})

    # --- terminals (bridge/terminals.py) ---
    def _new_terminal(self, body) -> tuple:
        """A terminal in a project's checkout (its branch's worktree), or with `home` in
        the home folder. The file window's drawer names the checkout itself (cwd_rel).
        Through the node port, the device that asked owns it (terminals.may). Its shell
        starts at the size of the window that asked, once that window says it (wait)."""
        try:
            cols, rows = int(body.get("cols", 80)), int(body.get("rows", 24))
        except (ValueError, TypeError):
            cols, rows = 80, 24
        owner = terminals.owner_for(_via(self))
        if body.get("home") is True:
            return (terminals.create(terminals.home_dir(), "", cols, rows, owner=owner, home=True, wait=True),)
        project = str(body.get("project") or "")
        branch = str(body.get("branch") or "").strip()
        cwd = (_abs_project(body["cwd_rel"]) if body.get("cwd_rel")
               else _worktree_cwd(project, branch))
        if cwd is None:
            return {"error": "invalid directory"}, 400
        return (terminals.create(cwd, project, cols, rows, owner=owner, branch=branch, wait=True),)

    # --- terminal websocket (Host + Origin + ?token= gated) ---
    def _terminal_ws(self, qs):
        """Upgrade to a websocket bound to terminal `id` and hand it to term_stream: pumped
        to the PTY here, or with `node` relayed to that paired machine's. A terminal that
        is gone is told in the socket's close code (GONE), not a 404 the page can't read."""
        if self.headers.get("Upgrade", "").lower() != "websocket":
            return self._json({"error": "expected websocket"}, 400)
        if not _ws_authorized(self.headers.get("Host", ""),
                              self.headers.get("Origin", ""),
                              qs.get("token", [""])[0]):
            return self._json({"error": "unauthorized"}, 401)
        tid = qs.get("id", [""])[0]
        node = qs.get("node", [""])[0]
        if not re.fullmatch(r"[0-9a-f]{6,32}", tid) or (node and not node.isalnum()):
            return self._json({"error": "no such terminal"}, 404)
        key = self.headers.get("Sec-WebSocket-Key", "")
        if not key:
            return self._json({"error": "missing key"}, 400)

        self.close_connection = True
        # This server speaks HTTP/1.0, and WebKit (the Linux window's WebKitGTK, Safari)
        # drops a websocket whose 101 says so (close 1006); Chrome doesn't mind.
        self.protocol_version = "HTTP/1.1"
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", wsutil.accept_key(key))
        self.end_headers()
        try:
            self.wfile.flush()
        except OSError:
            return
        from bridge import term_stream
        replay = qs.get("replay", [""])[0] == "1"
        if node:
            return term_stream.relay(self.rfile, self.connection, node, tid, replay)
        term_stream.serve(tid, self.rfile, self.connection, replay=replay)

    def _browser_ws(self, qs):
        """The design browser's socket (bridge/design_browser.py): frames and input for the
        streamed engine, orders and answers for a native view. Same gate as the terminal's."""
        if self.headers.get("Upgrade", "").lower() != "websocket":
            return self._json({"error": "expected websocket"}, 400)
        if not _ws_authorized(self.headers.get("Host", ""), self.headers.get("Origin", ""),
                              qs.get("token", [""])[0]):
            return self._json({"error": "unauthorized"}, 401)
        sid = qs.get("session", [""])[0]
        s = store.get_session(sid) if re.fullmatch(r"[\w-]{4,80}", sid) else None
        from bridge import chat_images
        root = chat_images.root_of(s.get("cwd")) if s else None
        key = self.headers.get("Sec-WebSocket-Key", "")
        if not root or not key:
            return self._json({"error": "no such chat"}, 404)
        self.close_connection = True
        self.protocol_version = "HTTP/1.1"
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", wsutil.accept_key(key))
        self.end_headers()
        try:
            self.wfile.flush()
        except OSError:
            return
        from bridge import design_browser
        design_browser.serve(s.get("parent_session") or sid, root, self.rfile, self.connection)

    # --- SSE live streams (?token= gated) ---
    def _stream(self, rest, qs):
        if not _tok_ok(qs.get("token", [""])[0]):
            return self._json({"error": "unauthorized"}, 401)
        if rest.startswith("session/"):
            sid = rest[len("session/"):].split("/")[0]
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            self._sse(f"session:{sid}", lambda c: store.transcript(sid, c)["events"], cursor)
        elif rest == "logs":
            self._sse("logs", lambda c: [{"line": ln} for ln in devserver.log_tail(200)], 0)
        elif rest.startswith("queue/"):
            sid = rest[len("queue/"):].split("/")[0]
            try:
                cursor = int(qs.get("cursor", ["0"])[0])
            except ValueError:
                cursor = 0
            self._sse(f"queue:{sid}", lambda c: queue_manager.backfill(sid, c), cursor)
        else:
            self._json({"error": "not found"}, 404)

    def _sse(self, topic, backfill, cursor):
        self.close_connection = True   # close-delimited framing, no keep-alive reuse
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
        except (BrokenPipeError, ConnectionResetError):
            return
        q = pubsub.subscribe(topic)    # subscribe FIRST, then backfill, dedupe by seq
        last = cursor - 1
        try:
            ok, last = self._emit_backfill(backfill, cursor, last)
            if not ok:
                return
            try:
                self.connection.settimeout(120)
            except OSError:
                pass
            while True:
                try:
                    item = q.get(timeout=15)
                except queue.Empty:
                    if not self._comment("keepalive"):
                        return
                    continue
                if item is pubsub.SHUTDOWN:
                    return
                if item is pubsub.RESYNC:
                    for ev in backfill(last + 1):
                        last = self._max_seq([ev], last)
                        if not self._frame(ev):
                            return
                    continue
                if isinstance(item, dict) and "seq" in item:
                    if item["seq"] <= last:
                        continue
                    last = item["seq"]
                if not self._frame(item):
                    return
        finally:
            pubsub.unsubscribe(topic, q)

    def _emit_backfill(self, backfill, cursor, last):
        """Emit the backfill in ONE pass and return (ok, max_seq_emitted). A single
        backfill() call closes the window where an event published between two
        calls would bump `last` without ever being framed (then get deduped away)."""
        for ev in backfill(cursor):
            last = self._max_seq([ev], last)
            if not self._frame(ev):
                return False, last
        return True, last

    @staticmethod
    def _max_seq(evs, last):
        for ev in evs:
            if isinstance(ev, dict) and "seq" in ev:
                last = max(last, ev["seq"])
        return last

    def _frame(self, obj) -> bool:
        try:
            self.wfile.write(f"data: {json.dumps(obj)}\n\n".encode())
            self.wfile.flush()
            return True
        except (BrokenPipeError, ConnectionResetError, OSError):
            return False

    def _comment(self, txt) -> bool:
        try:
            self.wfile.write(f": {txt}\n\n".encode())
            self.wfile.flush()
            return True
        except (BrokenPipeError, ConnectionResetError, OSError):
            return False

    # --- static (SPA) ---
    def _share(self, token: str):
        """A shared session's page. Unknown, revoked and expired tokens are one
        answer — 404 — so a probe learns nothing from the difference."""
        page = share.render((token or "").strip("/").split("/")[0])
        if page is None:
            return self._send(b"Not found or expired.", 404, "text/plain; charset=utf-8",
                              cache="no-store")
        self._send(page.encode(), 200, "text/html; charset=utf-8", cache="no-store")

    def _attachment(self, p: str):
        """Serve one uploaded screenshot back to the transcript, so a rehydrated
        turn shows the image instead of a chip. Confined to UPLOAD_DIR (the paths
        _save_images wrote) — nothing else on disk is readable through this. A run
        cleans its uploads up when it ends, so a miss is normal: the transcript
        falls back to the chip when the image 404s."""
        up = os.path.realpath(config.UPLOAD_DIR)
        fp = os.path.realpath(p or "")
        ctype = mimetypes.guess_type(fp)[0] or ""
        if (not fp.startswith(up + os.sep) or not os.path.isfile(fp)
                or not ctype.startswith(_SERVABLE)):
            return self._json({"error": "not found"}, 404)
        with open(fp, "rb") as f:
            self._send(f.read(), 200, ctype, cache="private, max-age=300")

    def _change_media(self, name: str):
        """A change note's picture or clip (bridge/whatsnew.py CHANGES_DIR), from this
        checkout: one file name, no path, so nothing else on disk is readable through this.
        It answers Range, which WebKit's player asks before it plays a clip."""
        from bridge import whatsnew
        base = os.path.realpath(os.path.join(selfupdate.REPO, whatsnew.CHANGES_DIR))
        fp = os.path.realpath(os.path.join(base, name))
        if not whatsnew.MEDIA_NAME.fullmatch(name) or os.path.dirname(fp) != base or not os.path.isfile(fp):
            return self._json({"error": "not found"}, 404)
        size = os.path.getsize(fp)
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        part = bool(rng and (rng[1] or rng[2]))
        a, b = 0, size - 1
        if part:
            a, b = ((int(rng[1]), min(int(rng[2] or size - 1), size - 1)) if rng[1]
                    else (max(0, size - int(rng[2])), size - 1))
            if a > b:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
        with open(fp, "rb") as f:
            f.seek(a)
            data = f.read(b - a + 1)
        self.send_response(206 if part else 200)
        self.send_header("Content-Type", whatsnew.MEDIA_TYPES[os.path.splitext(name)[1]])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Accept-Ranges", "bytes")
        if part:
            self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
        self.send_header("Cache-Control", "private, max-age=3600")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return None

    def _manifest(self):
        """The PWA manifest, built here rather than shipped in dist/ so start_url
        carries the live DASH_TOKEN — an installed app then always launches
        authenticated, and a rotated token is picked up next load (hence
        no-cache) instead of going stale in a file on disk.

        Handing out the token is safe exactly where the read GETs above are: the
        Host allow-list has already run (so DNS-rebinding is out), the bind is
        loopback, and a cross-origin fetch can't read the response because
        nothing here sends CORS headers.

        `id` pins the installed app's identity to the origin, not to start_url,
        so a rotated token updates the app instead of orphaning it. The
        window-controls-overlay override is the Linux window (linux/, `mystical
        app`): Chrome drops its title bar and the HUD's caps take its place
        (lib/wco.ts); browsers without it fall back to standalone."""
        start = f"/?token={quote(config.DASH_TOKEN, safe='')}" if config.DASH_TOKEN else "/"
        body = json.dumps({
            "id": "/",
            "name": "mystical//assistant",
            "short_name": "mystical",
            "description": "A full desktop Claude client for the mystical-assistant bridge.",
            "start_url": start,
            "scope": "/",
            "display": "standalone",
            "display_override": ["window-controls-overlay"],
            "background_color": "#060a0a",
            "theme_color": "#060a0a",
            "icons": [
                {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
                {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png"},
                {"src": "/icon-512-maskable.png", "sizes": "512x512", "type": "image/png",
                 "purpose": "maskable"},
            ],
        }).encode()
        self._send(body, 200, "application/manifest+json")

    def _static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB_DIR, path.lstrip("/")))
        if fp != WEB_DIR and not fp.startswith(WEB_DIR + os.sep):
            return self._send(b"forbidden", 403, "text/plain")
        cache = "no-cache"
        if not os.path.isfile(fp) and path.startswith("/assets/"):
            # A piece an in-place build deleted: the page as script would fail as
            # a MIME error, which the router's reload-once guard doesn't know.
            return self._send(b"not found", 404, "text/plain")
        if not os.path.isfile(fp):
            fp = os.path.join(WEB_DIR, "index.html")
            if not os.path.isfile(fp):
                return self._send(
                    b"Dashboard not built. Run: npm --prefix bridge/dashboard/web ci "
                    b"&& npm --prefix bridge/dashboard/web run build", 503, "text/plain")
        elif "/assets/" in path:
            cache = "public, max-age=31536000, immutable"
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        with open(fp, "rb") as f:
            data = f.read()
        if os.path.basename(fp) == "index.html":
            # Tell the SPA whether the ?token= gate is live so it only nags about
            # a missing token when one is actually required (not when DASH_TOKEN="").
            flag = b"true" if config.DASH_TOKEN else b"false"
            data = data.replace(
                b"<head>", b"<head><script>window.__DASH_AUTH_REQUIRED__=" + flag + b"</script>", 1)
        self._send(data, 200, ctype, cache=cache)


def _cursor(body) -> int:
    try:
        return int(body.get("cursor") or 0)
    except (ValueError, TypeError):
        return 0


_httpd: ThreadingHTTPServer | None = None


class _Server(ThreadingHTTPServer):
    # socketserver's default listen queue is 5, and macOS answers a connection
    # past a full queue with a reset. A page opening a dozen calls at once
    # against a busy bridge (its accept loop waiting on the GIL) lost some of
    # them, ECONNRESET: a boot that lost /local/profiles drew no PROFILE pill.
    request_queue_size = 128


def start() -> ThreadingHTTPServer:
    global _httpd
    from bridge import newproject
    newproject.ensure_general()
    from bridge import site_browser
    site_browser.serve_if_used()      # a Mystical browser left open keeps reaching its chats
    _httpd = _Server((config.DASH_HOST, config.DASH_PORT), Handler)
    Thread(target=_httpd.serve_forever, daemon=True).start()
    return _httpd


def stop():
    global _httpd
    if _httpd is not None:
        _httpd.shutdown()
        _httpd = None
