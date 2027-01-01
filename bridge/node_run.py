"""A chat's turn run on another machine (a paired node), kept here.

The chat stays on this machine (the hub): its journal, its Telegram pings, its
Mini App page. Only the turn runs on the node, with the node's own logins, in the
node's own copy of the project. So every surface that starts a turn goes through
runner.start_streaming_job as before, and that hands a session whose node is
another machine to start() here.

A message a paired device sent through /local/send is held to one session there
(bridge/run_target.py): never a new session, a turn that runs there (_join) or `run`.

How a turn goes:
  1. The node has a session of its own for this chat (created on its first turn
     there, origin `node:<this machine's id>`), so it resumes its own agent session
     turn after turn. Its id is kept in the hub session's `node` column, one per
     node, so moving a chat back to a node it ran on resumes that session.
  2. What it missed (turns that ran here or on another node since it last ran) goes
     in front of the prompt as text (catch_up), the way bridge/handoff.py tells a new
     provider. The same text goes the other way when a chat comes back to this
     machine (local_prefix, called by start_streaming_job).
  3. POST /local/run on the node, through node_client: the node's own run route,
     with its own model check and profile.
  4. Then poll the node's GET /local/run/<job>?cursor=N (its Job.snapshot), and add
     each new event to a RemoteJob registered here, which journals and publishes it
     like any turn's. Its pending cards become this job's pending cards: answering
     one here forwards it (RemoteJob.respond), Stop forwards an interrupt, and a
     steer goes to the node's job (RemoteJob.steer; its steer event comes back).
  5. When the node's job stops running, finish the turn here: store.finish_turn,
     the run slot, the queue, and the DONE/FAILED ping (runner._announce_end).
     Not while it waits there on a background command that can wake it (its
     snapshot's `waiting`): the turn reads done here too and is still followed,
     as a turn here keeps its child and slot for one. A new prompt ends that wait
     on the node (RemoteJob.end_wait, through runner.end_bg_wait). Nor while its
     child is still up there for a background agent (its snapshot's `exited`):
     done here and followed too, but a new prompt is busy, as it is for a turn here.
  A node session that's gone (deleted there, the node reset) is found by the
  probe below, or, at "run" access that can't read sessions, by the node
  refusing the run: either way a new one is made and told the whole chat.

Images a tool returned on the node are fetched through the node's /local/attachment
and saved beside this job's uploads, so the transcript shows them.

A node that stops answering mid-turn is retried for NODE_GRACE seconds (a laptop
lid, a Wi-Fi blip), then the turn ends here as an error. The node's turn may still
finish there: the next turn on that node resumes its session and sees it.

This machine going down mid-turn doesn't stop the node's turn: it is the node's own
job, and nothing there waits on being followed. So the follow survives it: the
turn's row keeps `follow` {node, job, cursor} (its own column: the session's node
meta has other writers, and a read-modify-write there would lose their changes), the
cursor saved on the journal thread past events already stored (runner.journal_then),
and boot recovery
calls reattach() for a turn it claimed with one: the turn reads running again, takes
its slot, and _follow picks up at that cursor. What the node said meanwhile lands
then, the turn ends here as it ended there, and its DONE ping goes out. A node that
no longer has the job (it restarted too, or evicted it) ends the turn as an error
that says so; its next turn there still resumes the node's session.
Not followed across: a card that waited there while this machine was down was
answerable only from the node; Stop pressed here before the restart that the node
never got.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import sys
import threading
import time
import uuid

from bridge import askcmd, cardbind, cmdexplain, config, node_client, node_content, node_trust, run_target, sender, state, store

NODE_GRACE = 300
END_WAIT_S = 30  # a new prompt waits this long for the node to end a background wait
POLL_FAST = 0.35
POLL_SLOW = 1.0


# ── the session's node ───────────────────────────────────────────────────────


def meta(session: "dict | None") -> dict:
    raw = (session or {}).get("node")
    try:
        d = (
            json.loads(raw)
            if isinstance(raw, str) and raw
            else (raw if isinstance(raw, dict) else {})
        )
    except ValueError:
        d = {}
    if not isinstance(d, dict):
        d = {}
    d.setdefault("id", "")
    if not isinstance(d.get("project"), dict):
        d["project"] = {}
    if not isinstance(d.get("remote"), dict):
        d["remote"] = {}
    if not isinstance(d.get("profile"), dict):
        d["profile"] = {}
    return d


def current(session: "dict | None") -> str:
    """The node this chat's next turn runs on; "" = this machine."""
    if not (session or {}).get("node"):
        return ""
    nid = meta(session)["id"]
    return "" if not nid or nid == node_trust.node_id() else nid


def remote_of(session: "dict | None") -> "tuple[str, str] | None":
    """(node id, the project's path on it) when the next turn runs elsewhere."""
    m = meta(session)
    nid = current(session)
    if not nid:
        return None
    return nid, str(m["project"].get(nid) or (session or {}).get("project") or "")


def is_remote_project(project: str) -> bool:
    """A project key for a project only another node has: '@<node>/<rel>'."""
    return isinstance(project, str) and project.startswith("@")


def split_remote_project(project: str) -> "tuple[str, str]":
    nid, _, rel = project[1:].partition("/")
    return nid, "/" + rel


def set_node(session: dict, node: str, project: "str | None" = None) -> dict:
    """Run this chat's next turn on `node` ("" or this machine's id = here)."""
    m = meta(session)
    me = node_trust.node_id()
    node = "" if node in ("", me) else node
    if node and not node_trust.remote(node):
        raise ValueError("that node isn't paired")
    if not node and is_remote_project(session.get("project") or ""):
        raise ValueError("this project is only on another machine")
    if node and project:
        project = project if project.startswith("/") else "/" + project
        if m["project"].get(node, project) != project and (m.get("mirror") or {}).get("node") != node:
            # Another folder there: the session it had sits in the old one, and would run there.
            m["remote"].pop(node, None)
            (m.get("cwd") or {}).pop(node, None)
        m["project"][node] = project
    if node and not m["project"].get(node):
        if is_remote_project(session.get("project") or ""):
            pn, rel = split_remote_project(session["project"])
            if pn != node:
                raise ValueError("this project isn't on that machine")
            m["project"][node] = rel
        else:
            m["project"][node] = session.get("project") or "/"
    m["id"] = node
    store.set_node(session["id"], m if (node or m["remote"]) else None)
    if not node and not session.get("cwd"):
        # Made for a node (node_api.create_remote_session: no cwd). Its own folder
        # here, or runner._finalize_run_context falls back to the caller's project
        # dir (Telegram's, the Mini App's active project) and the turn runs in
        # another project's folder.
        own = os.path.realpath(
            os.path.join(
                config.BASE_PATH, str(session.get("project") or "").lstrip("/")
            )
        )
        from bridge import browser

        if browser.within_base(own) and os.path.isdir(own):
            store.set_cwd(session["id"], own)
    if not node and not (
        session.get("cwd")
        or session.get("permission_mode")
        or session.get("profile_id")
    ):
        # A chat that has never had a home here (node_api.create_remote_session makes
        # it with no cwd, mode or profile) gets what a new chat here gets (the
        # dashboard's POST /local/sessions), not the CLI's ask-for-everything mode.
        # Claude's profile only: its history so far is Claude's, from the node.
        from bridge import profiles

        pid = profiles.claude_default(session.get("project") or "")
        if pid:
            store.set_session_field(session["id"], "profile_id", pid)
        else:
            store.set_permission_mode(session["id"], config.NEW_SESSION_PERMISSION_MODE)
    return m


def node_profile(session: "dict | None", node: str) -> str:
    """The node's own profile this chat runs on there ("" = the node's default)."""
    return str(meta(session)["profile"].get(node) or "")


def set_node_profile(session: dict, pid: str) -> dict:
    """Pick the profile the chat's turns run on, on the node it runs on now.

    A profile id is the node's (its profiles.json), checked against its list: this
    machine's profiles and logins mean nothing there. Kept per node, beside the
    session there, and sent with every turn (the node binds its session to it).
    Raises ValueError for a chat that runs here or a profile the node hasn't got."""
    nid = current(session)
    if not nid:
        raise ValueError("this chat runs on this machine")
    pid = (pid or "").strip()
    if pid:
        got = node_client.api(nid, "GET", "/local/profiles")
        if not any(isinstance(p, dict) and p.get("id") == pid
                   for p in (got or {}).get("profiles") or []):
            raise ValueError("that machine has no such profile")
    m = meta(session)
    if pid:
        m["profile"][nid] = pid
    else:
        m["profile"].pop(nid, None)
    store.set_node(session["id"], m)
    return m


def shown_knobs(session: "dict | None") -> dict:
    """model, permission_mode and effort as this machine's pickers show them for the
    chat: a pick made in it, else its profile's (profiles.effective). Sent with a turn
    on a node, so the turn runs with what you see here. Before, only the row's own
    columns went, and a chat that followed its profile (mode `auto`, say) ran on the
    node with the node's defaults instead: cards for what the mode would have let through.
    A profile here on another agent lends nothing: its ids aren't Claude's, and a turn
    on a node is Claude's. Nothing set anywhere stays None: the node's own default then,
    not this machine's, as a chat listed from the node (node_mirror) has its own there."""
    s = session or {}
    try:
        from bridge import profiles
        e = profiles.effective(s)
        if e.get("agent") != profiles.CLAUDE:
            e = {k: s.get(k) for k in ("model", "permission_mode", "effort")}
    except Exception as ex:  # noqa: BLE001 — a bad profiles.json never stops a turn
        print(f"[node_run] knobs: {ex!r}", file=sys.stderr)
        e = s
    return {k: e.get(k) or None for k in ("model", "permission_mode", "effort")}


def git_level(session: "dict | None") -> "str | None":
    """The git level in force for this chat here (bridge/gitlevel.py: the chat's, its
    project's, this machine's). The node's own hooks gate its turn, reading the node's
    own file, so this goes with every turn and with a change mid-turn (push_git_level),
    and the node keeps it as its session's chat-scope level. None when unreadable."""
    try:
        from bridge import gitlevel
        s = session or {}
        return gitlevel.resolve(s.get("id"), s.get("project") or None)[0]
    except Exception as ex:  # noqa: BLE001
        print(f"[node_run] git level: {ex!r}", file=sys.stderr)
        return None


def push_git_level(session_id: "str | None" = None) -> int:
    """Send the level now in force to the node of every live turn on one (or one chat's):
    a GIT switch flipped here mid-turn holds from the agent's next command there, as it
    does here. Returns how many nodes took it. Best-effort, and a thread per node."""
    if _JOB_CLS is None:
        return 0
    runner = _runner()
    with runner._jobs_lock:
        jobs = [j for j in runner._jobs.values()
                if isinstance(j, _JOB_CLS) and j.status == "running" and getattr(j, "remote_sid", None)
                and (session_id is None or j.store_session_id == session_id)]
    n = 0
    for j in jobs:
        lvl = git_level(store.get_session(j.store_session_id))
        if not lvl:
            continue
        n += 1
        threading.Thread(target=_send_level, args=(j.node, j.remote_sid, lvl), daemon=True,
                         name="node-git-level").start()
    return n


def _send_level(node: str, rsid: str, level: str) -> None:
    try:
        node_client.api(node, "POST", "/local/git-level",
                        {"scope": "chat", "key": rsid, "level": level, "session": rsid}, timeout=20)
    except node_client.NodeError as e:
        print(f"[node_run] git level to {node}: {e}", file=sys.stderr)


def bind_profile(session: dict, pid: "str | None") -> "tuple[dict, int] | None":
    """profiles.bind's answer for a chat that runs on a paired node (set_node_profile),
    for every surface's PROFILE pick; None for a chat that runs here (bind it here)."""
    if not current(session):
        return None
    try:
        set_node_profile(session, str(pid or ""))
    except ValueError as e:
        return {"error": str(e)}, 400
    except node_client.NodeError as e:
        return {"error": f"couldn't reach that machine: {e}"}, 502
    return {"ok": True, "profile_id": (pid or "").strip() or None}, 200


def remember_remote(session_id: str, node: str, remote_sid: str) -> None:
    s = store.get_session(session_id) or {}
    m = meta(s)
    m["remote"][node] = remote_sid
    store.set_node(session_id, m)


# ── catching up ──────────────────────────────────────────────────────────────


def _where(turn: dict) -> str:
    r = turn.get("runtime") or ""
    return r[5:] if r.startswith("node:") else ""


def catch_up(
    session: dict,
    target: str,
    current_turn: "str | None" = None,
    has_session: bool = True,
    budget_chars: int = 60_000,
) -> str:
    """What `target` ("" = here) hasn't seen of this chat, as text for the prompt.

    The turns since the last one that ran on `target`; all of them when it has no
    session of its own for this chat yet. Newest kept when it's too long."""
    from bridge import handoff

    turns = [t for t in store.turns_of(session["id"]) if t["id"] != current_turn]
    if not turns:
        return ""
    last = -1
    if has_session:
        for i, t in enumerate(turns):
            # A turn that failed there may never have reached it (the node was
            # offline, a refusal before the run): it doesn't count as seen, or the
            # turns before it would never be told. One that did reach it is told
            # again at worst.
            if _where(t) == target and t.get("status") != "error":
                last = i
    # Without a session there it saw none of them, even its own (a session lost
    # with a reinstall); with one, the turns since its last.
    missed = (
        turns
        if not has_session
        else [t for t in turns[last + 1 :] if _where(t) != target]
    )
    if not missed:
        return ""
    blocks = []
    for t in missed:
        try:
            blocks.append(handoff._turn_block(session, t, tools=False))
        except Exception as e:  # noqa: BLE001 — history is best-effort, the turn isn't
            print(f"[node_run] history block: {e!r}", file=sys.stderr)
    kept, size = [], 0
    for b in reversed(blocks):
        if size + len(b) > budget_chars:
            break
        kept.insert(0, b)
        size += len(b)
    if not kept:
        return ""
    head = (
        "This chat also ran on another machine. What happened there since you last "
        "saw it" + (" (oldest part dropped)" if len(kept) < len(blocks) else "") + ":"
    )
    return head + "\n\n" + "\n\n".join(kept) + "\n\n---\n\n"


def local_prefix(session: dict, current_turn: "str | None" = None) -> str:
    """For a turn starting here: the turns it ran on other nodes since its last one here."""
    if not session.get("node"):
        # Never ran anywhere else (the node column stays set once it has): no read of
        # every turn on every turn of a chat that never left this machine.
        return ""
    if not any(_where(t) for t in store.turns_of(session["id"])):
        return ""
    return catch_up(session, "", current_turn, has_session=True)


# ── the job ──────────────────────────────────────────────────────────────────


def _runner():
    from bridge import runner

    return runner


_JOB_CLS = None


def _job_class():
    """runner.Job's subclass for a turn on a node, made once and lazily: runner
    imports this module, so it can't be a base at import time."""
    global _JOB_CLS
    if _JOB_CLS is not None:
        return _JOB_CLS
    runner = _runner()

    class _RemoteJob(runner.Job):
        takes_notes = True

        def __init__(self, *a, node: str = "", **kw):
            super().__init__(*a, **kw)
            self.node = node
            self.remote_job: "str | None" = None
            self.remote_sid: "str | None" = None
            self.resolved: "set[str]" = set()
            # request id -> the node's own event of an answer, that came by while ours was on its way.
            self.crossed: "dict[str, dict]" = {}
            # (text, sent_by, said_at) of steers sent there and not back yet: this machine knows
            # both best, and a node from before steers carried them echoes neither (_mirror).
            self.said: "list[tuple]" = []
            self.stop_asked = False
            self.stop_sent = (
                False  # the node took the interrupt (else _follow retries it)
            )
            # The node's turn answered and waits there on a background command that
            # can wake it (its snapshot's `waiting`): done here too, still followed.
            self.waiting = False
            # The node's turn answered but its child lives on without a background
            # command (a background agent that wakes the model in the same turn, or
            # the moment before it lets go): done here too, the slot held, so a new
            # prompt is busy as it would be for a turn here, and still followed.
            self.lingering = False

        def bg_waiting(self) -> bool:
            return self.waiting and not self.exited.is_set()

        def end_wait(self) -> bool:
            """runner.end_bg_wait for a turn on a node: a new prompt here ends the
            node's wait, as it would a turn's here. The node is told to stop its
            child, and _follow finishes this turn at its next look (or at once when
            the node doesn't answer, rather than after NODE_GRACE: the new prompt
            may be for another machine), so the run slot comes free. Not marked
            interrupted: it ended for a new prompt, not a Stop."""
            self.stop_asked = True
            self.send_stop()
            deadline = time.monotonic() + END_WAIT_S
            while (
                state.is_running(self.store_session_id) and time.monotonic() < deadline
            ):
                time.sleep(0.1)
            return not state.is_running(self.store_session_id)

        def activity(self) -> dict:
            # Job.activity counts bg_tasks for a waiting turn, and those are the
            # node's: none here, which read "waiting on 0 background command".
            if self.bg_waiting() and not self.pending:
                return {
                    "state": "background",
                    "tools": sum(
                        1 for e in list(self.events) if e.get("type") == "tool"
                    ),
                    "label": "waiting on a background command there",
                }
            return super().activity()

        def interrupt(self) -> bool:
            if (
                self.status != "running"
                and not self.bg_waiting()
                and not (self.lingering and not self.exited.is_set())
            ):
                return False
            self.interrupted = True
            self.stop_asked = True
            self.send_stop()
            return True

        def send_stop(self) -> None:
            if not self.remote_job or self.stop_sent:
                return
            try:
                node_client.api(
                    self.node, "POST", f"/local/run/{self.remote_job}/interrupt", {}
                )
                self.stop_sent = True
            except node_client.NodeError as e:
                if e.status == 409:  # "not running": it ended there already
                    self.stop_sent = True
                print(f"[node_run] interrupt: {e}", file=sys.stderr)

        def respond(
            self,
            request_id: str,
            *,
            behavior: str = "allow",
            message: "str | None" = None,
            answers: "list | None" = None,
            images: "list | None" = None,
            sent_by: "str | None" = None,
            expect: "str | None" = None,
        ) -> "bool | cardbind._Unknown":
            """runner.Job.respond's, or cardbind.UNKNOWN: the node didn't say whether it took it."""
            if not self.remote_job:
                return False
            body = {"request_id": request_id, "behavior": behavior}
            if message:
                body["message"] = message
            if answers is not None:
                body["answers"] = answers
            if images:
                body["images"] = [_data_url(p) for p in images if os.path.isfile(p)]
            if sent_by:
                body.update(sent_by=sent_by, auto=True)
            card = not request_id.startswith("bg:")
            if expect is not None and not card:
                return False
            with self._lock:
                entry = next(
                    (p for p in self.pending if p.get("request_id") == request_id), None
                )
                # Already on its way: the card stays pending until the node took the
                # answer, and a second press would send another. Marked before the
                # call, not after: _follow can read the node's copy of this answer
                # while the call is still returning, and would store it beside ours below.
                if card and (entry is None or request_id in self.resolved
                             or not cardbind.fits(self, entry, expect)):
                    return False
                if card and entry.get("reply"):
                    body["reply"] = entry["reply"]     # its own name for this card: checked there too
                if card:
                    self.resolved.add(request_id)
            try:
                node_client.api(
                    self.node, "POST", f"/local/run/{self.remote_job}/respond", body
                )
            except node_client.NodeError as e:
                print(f"[node_run] respond: {e}", file=sys.stderr)
                with self._lock:
                    self.resolved.discard(request_id)
                    ev = self.crossed.pop(request_id, None)
                if ev and (ev := _mirror(self, ev)):
                    self.add(ev)      # answered there, by this or by someone else: its record is the one there is
                # No status: nothing came back. A 5xx: its node port lost its own dashboard, or that failed midway.
                return cardbind.UNKNOWN if not e.status or e.status >= 500 else False
            if not card:
                return True
            with self._lock:
                self.crossed.pop(request_id, None)
                self.pending = [
                    p for p in self.pending if p.get("request_id") != request_id
                ]
            shots = {"images": list(images)} if images else {}
            if entry.get("kind") == "question":
                self.add(
                    {
                        "type": "question_answered",
                        "request_id": request_id,
                        "answers": answers or [],
                        **shots,
                        **({"sent_by": sent_by} if sent_by else {}),
                    }
                )
            else:
                self.add(
                    {
                        "type": "permission_resolved",
                        "request_id": request_id,
                        "behavior": "allow" if behavior == "allow" else "deny",
                        **shots,
                    }
                )
            return True

        def steer(self, text: str, images: "list | None" = None, sent_by: "str | None" = None,
                  said_at: "float | str | None" = sender.NOW) -> bool:
            """runner.steer for a turn on a node: the message goes to the node's
            job, which folds it into its child's turn. Only while the turn runs
            there: a turn done here but waiting or lingering there would take it
            as a new turn there that this one no longer follows. No steer event
            is added here: the node's own comes back on _follow's next poll, so
            it is stored once. cardbind.UNKNOWN, which is false too: it was sent and
            no answer came back, so the node may have it."""
            if not self.remote_job or self.status != "running" or self.stop_asked:
                return False
            said_at = sender.stamp(said_at)
            body = {"text": text, **sender.ago(said_at)}
            from bridge import butler
            if not butler.from_user(sent_by, text):
                body["auto"] = True      # as in _run: it brings back no dismissed Butler there
            if sent_by:
                body["sent_by"] = sent_by
            ours = (text.strip(), sent_by, said_at)
            self.said.append(ours)     # first: _follow can read the echo before this returns
            if images:
                body["images"] = [_data_url(p) for p in images if os.path.isfile(p)]
            try:
                node_client.api(
                    self.node, "POST", f"/local/run/{self.remote_job}/steer", body,
                    timeout=60,
                )
            except node_client.NodeError as e:
                print(f"[node_run] steer: {e}", file=sys.stderr)
                if ours in self.said:
                    self.said.remove(ours)
                # A 5xx: its node port lost its own dashboard, or that failed midway.
                return cardbind.UNKNOWN if not e.unsent and (not e.status or e.status >= 500) else False
            return True

        def set_run_settings(self, model=None, permission_mode=None) -> bool:
            """A model or mode picked here mid-turn: the node's own settings route for
            its session, which saves it there and switches its running child, as a pick
            does here. Its answer is the node's: False when it couldn't take it (the
            node is offline, or runs a Mystical from before this route was open to it),
            and the pick lands on the next turn, which sends it anyway."""
            if not self.remote_sid or self.status != "running" or not (model or permission_mode):
                return False
            body = {"session_id": self.remote_sid,
                    "pick": "model" if model else "permission_mode"}
            if model:
                body["model"] = model
            if permission_mode:
                body["permission_mode"] = permission_mode
            try:
                got = node_client.api(self.node, "POST", "/local/session/settings", body, timeout=20)
            except node_client.NodeError as e:
                print(f"[node_run] settings: {e}", file=sys.stderr)
                return False
            return bool((got or {}).get("ok"))

        def background(self, task_id, *, stop=False, notify=None) -> bool:
            return False

    _JOB_CLS = _RemoteJob
    return _JOB_CLS


CARRY_MAX = 20   # images one turn copies to the node


def carry_images(job, session: dict, text: str, rsid: str) -> str:
    """The images a turn's text shows (`![image](.mystical/images/…png)`, bridge/chat_images.py),
    copied into the node's copy of the project under the same name, so the address in the
    text reads there too: for the agent, and for whatever it hands that address to (a
    Butler's task brief). Returns the text, with an address changed only where the node
    had to keep a copy under another name.

    2026-12-14: a new chat that runs on another machine saves its pasted images on this
    one (the composer has no session to send them to yet; once it has one, it uploads to
    the node itself). They never reached the node, and the Butler's task that needed one
    stopped. Best-effort: a picture that won't copy leaves the text as it was, and the
    turn goes anyway."""
    from bridge import chat_images
    try:
        addrs = chat_images.embeds(text)
    except Exception:  # noqa: BLE001
        return text
    if not addrs:
        return text
    root = chat_images.root_of(session.get("cwd")) or _local_root(session)
    done: "dict[str, str]" = {}
    for a in addrs[:CARRY_MAX * 2]:
        if a in done or len(done) >= CARRY_MAX or os.path.isabs(a):
            continue
        real = chat_images.resolve(a, root)
        if not real:
            continue
        try:
            got = node_client.api(job.node, "POST", "/local/chat-images/upload",
                                  {"session_id": rsid, "data": _data_url(real).replace(
                                      f";name={_quote(os.path.basename(real))}", ""),
                                   "name": os.path.basename(real)}, timeout=60)
            done[a] = str((got or {}).get("path") or a)
        except node_client.NodeError as e:
            print(f"[node_run] image {a} to {job.node[:8]}: {e}", file=sys.stderr)
            done[a] = a
    for a, there in done.items():
        if there != a:
            text = text.replace(f"]({a})", f"]({there})").replace(f"](<{a}>)", f"](<{there}>)")
    return text


def _quote(name: str) -> str:
    from urllib.parse import quote
    return quote(name, safe="")


def _local_root(session: dict) -> "str | None":
    rel = str(session.get("project") or "").lstrip("/")
    if not rel or is_remote_project(session.get("project") or ""):
        return None
    d = os.path.realpath(os.path.join(config.BASE_PATH, rel))
    return d if os.path.isdir(d) else None


def _data_url(path: str) -> str:
    """An upload here as the data URL the node's run and respond routes save
    (miniapp.server._save_images). With its name: the node types a file by the
    URL's mime and keeps only image/video extensions, so a .csv or .pdf sent
    without one lands there as shotN.png and the agent reads it as a picture.
    The "N-" this machine put in front comes off; the node puts its own."""
    from urllib.parse import quote

    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    base = os.path.basename(path)
    head, sep, rest = base.partition("-")
    name = rest if sep and head.isdigit() and rest else base
    with open(path, "rb") as f:
        data = base64.b64encode(f.read()).decode()
    return f"data:{mime};name={quote(name, safe='')};base64," + data


def start(
    chat_id: int,
    session: dict,
    prompt: str,
    image_paths: "list[str]",
    *,
    job_id: "str | None",
    model: "str | None",
    effort: "str | None",
    permission_mode: "str | None",
    sent_by: "str | None",
    sent_why: "str | None",
    skip_pack: bool = False,
    said_at: "float | str | None" = sender.NOW,
    target=None,
    only_session: bool = False,
):
    """Start a turn on the session's node. The caller holds the run slot; this
    owns it from here and releases it when the turn ends. `target`
    (bridge/run_target.py): only into the session there it names, as a turn of its own.
    That goes for what follows from such a message by itself too, so that machine compares again.
    `only_session`: a paired device's `run`, so only the session this chat has there. When that machine
    doesn't have it or refuses it, that is the end: a new one, told the whole chat, is for whoever sits
    at this one. A chat that was never there still gets its first."""
    runner = _runner()
    if target is not None and not target.by_itself:
        target.check_there(busy_ok=True)       # before the turn is written down here
    node, project = remote_of(session)
    cls = _job_class()
    job = cls(job_id or uuid.uuid4().hex, chat_id, session["id"], node=node)
    job.model = model
    job.sent_by = sent_by
    job.said_at = said_at = sender.stamp(said_at)
    job.runtime = f"node:{node}"
    job.target = target
    job.only_session = only_session
    if not node_trust.remote(node):
        job.refusal = "This chat runs on a machine that isn't paired any more. Pick another in the model menu."
    elif skip_pack:
        # runner's skip_pack: untrusted text for a run with no tools. The node's run
        # route always has tools, so it never goes there.
        # A locked run comes here as skip_pack too: the node's run has no sandbox.
        job.refusal = "A turn with no tools, or a locked-down one, doesn't run on another machine."
    runner._register(job)
    if target is not None:
        run_target.keep(session["id"], job.id, target)
    store.start_turn(
        session["id"],
        job.id,
        prompt,
        [os.path.basename(p) for p in image_paths],
        model=model,
        runtime=job.runtime,
        sha=None,
        effort=effort or "auto",
        permission_mode=permission_mode,
        sent_by=sent_by,
        sent_why=sent_why,
        said_at=said_at,
    )
    from bridge import butler

    butler.turn_began(session["id"], prompt, sent_by)
    try:
        from bridge import titler

        titler.kick(chat_id, session, job.id)
    except Exception as e:  # noqa: BLE001
        print(f"[node_run] title: {e!r}", file=sys.stderr)
    runner._ensure_journal_thread()
    threading.Thread(
        target=_run,
        args=(
            job,
            session,
            project,
            prompt,
            image_paths,
            model,
            effort,
            permission_mode,
        ),
        daemon=True,
        name=f"node-run-{job.id[:8]}",
    ).start()
    return job


def _mirror(job, ev: dict, their_now: "float | None" = None) -> "dict | None":
    """A node's event as this machine stores it, or None to drop it. `their_now`: the node's clock
    as it answered."""
    if not isinstance(ev, dict) or not ev.get("type"):
        return None
    if ev["type"] in ("question_answered", "permission_resolved"):
        with job._lock:
            if ev.get("request_id") in job.resolved:
                job.crossed[ev["request_id"]] = ev      # ours is stored by respond, or this if ours fails
                return None
    ev = cmdexplain.strip(dict(ev))      # explained here, by this machine's switch and logins
    ev.pop("seq", None)
    if ev["type"] == "steer":
        ours = next((s for s in job.said if s[0] == str(ev.get("text") or "").strip()), None)
        if ours:
            job.said.remove(ours)
            ev.update(sent_by=ours[1] or ev.get("sent_by"), said_at=ours[2])
        else:
            ev["said_at"] = sender.here(ev.get("said_at"), their_now)     # typed there: its clock
        ev = {k: v for k, v in ev.items() if v is not None or k not in ("sent_by", "said_at")}
    if isinstance(ev.get("images"), list):
        # The node's paths, marked with the node: drawn from there when shown, never
        # copied here (bridge/node_content.py).
        ev["images"] = [node_content.mark(job.node, p) for p in ev["images"][:12] if isinstance(p, str) and p]
    if isinstance(ev.get("clip"), dict):
        ev.pop("clip", None)  # a recording stays on the node: too big to pull per turn
    return ev


# Past the node's own hold on a finished turn: its answer is in (done here, the slot
# here free, a queued prompt sent at once), but its child can stay up for a background
# shell until runner.BG_SHELL_GRACE (15 s) and INTERRUPT_KILL end it, its slot held.
BUSY_RETRY_S = 30


def _post_run(job, body: dict) -> dict:
    """POST /local/run on the node. A 409 (busy) is retried for BUSY_RETRY_S: a turn
    that was waiting there on a background command is still letting go of its slot
    when the prompt that ended the wait arrives (end_wait), and one that answered may
    keep it while its child winds down (BUSY_RETRY_S)."""
    t0 = time.time()
    until = t0 + BUSY_RETRY_S
    asked = False
    while True:
        try:
            return node_client.api(
                job.node, "POST", "/local/run",
                {**body, "force": True, **sender.ago(getattr(job, "said_at", None))}, timeout=60
            )
        except node_client.NodeError as e:
            if e.status != 409 or time.time() >= until or job.stop_asked:
                raise
            if not asked and time.time() - t0 >= 3:
                # A turn there that waits on you won't wind down by itself: stop waiting,
                # the caller puts the message into it (_join).
                asked = True
                if _waits_on_you(job.node, body.get("session_id") or ""):
                    raise
            time.sleep(0.5)


def _waits_on_you(node: str, rsid: str) -> bool:
    try:
        got = node_client.api(node, "GET", "/local/running", timeout=10)
    except node_client.NodeError:
        return False
    return any(isinstance(j, dict) and j.get("session_id") == rsid
               and ((j.get("activity") or {}).get("state") == "awaiting")
               for j in (got or {}).get("jobs") or [])


def _run(
    job,
    session: dict,
    project: str,
    prompt: str,
    image_paths: "list[str]",
    model,
    effort,
    perm,
) -> None:
    runner = _runner()
    sid = session["id"]
    try:
        if job.refusal:
            job.add({"type": "error", "message": job.refusal})
            job.status = "error"
            job.error_msg = job.refusal
            return
        m = meta(store.get_session(sid) or session)
        rsid = m["remote"].get(job.node)
        target = getattr(job, "target", None)
        if target is not None:
            rsid = target.check().there       # that machine asks for itself (send_there)
        elif rsid:
            try:  # still there? (deleted on the node, or the node was reset)
                node_client.api(
                    job.node, "GET", f"/local/sessions/{rsid}", query="tail=1"
                )
            except node_client.NodeError as e:
                if e.status == 404:
                    if getattr(job, "only_session", False):
                        raise _not_there(job) from e
                    rsid = None
                elif e.status == 403:
                    pass  # "run" access can't read sessions; trust the id
                else:
                    raise
        if not rsid:
            rsid = _new_remote_session(job, sid, project)
            had = False
        else:
            had = True
        job.remote_sid = rsid
        if (store.get_session(sid) or {}).get("butler") and target is None:
            _butler_there(job, rsid)
        history = catch_up(
            store.get_session(sid) or session, job.node, job.id, has_session=had
        )
        body = {"prompt": history + prompt, "session_id": rsid, "project": project}
        if there := (m.get("cwd") or {}).get(job.node):
            body["cwd"] = there      # a helper's folder: the node refuses the turn when it is gone
        if model:
            body["model"] = model
        if effort:
            body["effort"] = effort
        if perm:
            body["permission_mode"] = perm
        # The node's own profile picked for this chat (set_node_profile): its login
        # runs the turn there. None picked: the node's default, as before.
        if pid := m["profile"].get(job.node):
            body["profile_id"] = pid
        # This chat's git level here: the node's hooks gate the turn, reading its own
        # file, where the node keeps this as its session's chat-scope level (git_level).
        if lvl := git_level(store.get_session(sid) or session):
            body["git_level"] = lvl
        # Nobody typed this one: a Butler dismissed there stays dismissed (butler.user_spoke).
        from bridge import butler
        if job.sent_by != run_target.PAIRED and not butler.from_user(job.sent_by, prompt):
            body["auto"] = True
        if job.sent_by:
            body["sent_by"] = job.sent_by
        if job.sent_by == butler.FOLLOW_SENT_BY:
            body["butler_follow"] = True    # its check-in there too: the node hides its quiet marker
        from bridge import butler_locks
        if (task := butler_locks.owner(store.get_session(sid))) is not None:
            body["butler_locks"] = True     # a Butler's task: its agent there gets use_lock, answered here
            body["butler_tests"] = butler_locks.limited(task["butler"])     # what its run_checks does while we're away
        if image_paths:
            body["images"] = [_data_url(p) for p in image_paths if os.path.isfile(p)]
        body["prompt"] = carry_images(job, store.get_session(sid) or session, body["prompt"], rsid)
        try:
            if target is not None:
                # That machine has the folder and compares it, and a sender it can't check says nothing there.
                for claim in ("project", "cwd", "butler_follow", *(() if job.sent_by == run_target.PAIRED else ("sent_by",))):
                    body.pop(claim, None)
                r = target.send_there({**body, "force": True, **sender.ago(job.said_at)},
                                      lambda: job.stop_asked, BUSY_RETRY_S)
                job.placed.set()
            else:
                r = _post_run(job, body)
        except node_client.NodeError as e:
            if e.status == 409 and (r := _join(job, rsid, prompt, body.get("images") or [], auto=body.get("auto") is True)):
                pass     # its own turn there took the message: followed below like ours
            elif not (had and e.status == 403):
                raise
            elif getattr(job, "only_session", False):
                raise _not_there(job) from e
            else:
                r = None
        if r is None:
            # The node refuses to run in that session: it is gone there (deleted, or
            # the node was reset), and "run" access couldn't ask above. A new one,
            # told the whole chat, once.
            rsid = _new_remote_session(job, sid, project)
            history = catch_up(
                store.get_session(sid) or session, job.node, job.id, has_session=False
            )
            body.update(prompt=carry_images(job, store.get_session(sid) or session, history + prompt, rsid),
                        session_id=rsid)
            r = _post_run(job, body)
        job.remote_job = r.get("job_id")
        if not job.remote_job:
            raise node_client.NodeError(
                str(r.get("error") or "the node didn't start the turn")
            )
        _keep(job, 0)
        # Another machine's chat listed here (bridge/node_mirror.py): its copy must
        # not bring this turn in a second time.
        from bridge import node_mirror

        node_mirror.link(sid, job.remote_job)
        if job.stop_asked:  # Stop pressed before the node had a job to stop
            job.send_stop()
        _follow(job)
    except run_target.Refused as e:
        job.refused = e
        _failed(job, str(e))
    except node_client.NodeError as e:
        msg = f"The node didn't run this turn: {e}"
        if e.status == 409:
            msg = "That machine is already running a turn in this chat. Try again when it's done."
        _failed(job, msg)
    except Exception as e:  # noqa: BLE001
        _failed(job, str(e))
    finally:
        _finish(job, runner)


def _not_there(job) -> "run_target.Refused":
    name = (node_trust.remote(job.node) or {}).get("name") or job.node[:8]
    return run_target.Refused("no_chat", f"{name} doesn't have this chat any more, or doesn't let this machine into it. "
                              "Nothing ran there. Send its next message from the desktop to start it there again.")


def _join(job, rsid: str, text: str, images: list, auto: bool = False) -> "dict | None":
    """The node's session is in a turn this machine didn't start (a Butler's own follow-up
    there, when a task stopped or asked; a turn sent from the node's own dashboard): put
    the message into that turn instead of failing, and follow it as this turn, so what it
    says lands here. A question it waits on takes the message as its answer (the user's
    words, none of the options); otherwise the message is steered in. {"job_id": its id},
    or None when there's no such turn or it won't take the message (the 409 stands).

    2026-12-14: a Butler run on a node asked a question in its own turn there, which this
    machine never shows; the next message here got "already running a turn in this chat",
    and the Butler stayed blocked on a question nobody could see."""
    name = (node_trust.remote(job.node) or {}).get("name") or job.node[:8]
    said_at = getattr(job, "said_at", None)
    named = {**({"auto": True} if auto else {}), **({"sent_by": job.sent_by} if job.sent_by else {})}
    try:
        got = node_client.api(job.node, "GET", "/local/running", timeout=15)
        jid = next((j.get("job_id") for j in (got or {}).get("jobs") or []
                    if isinstance(j, dict) and j.get("session_id") == rsid and j.get("job_id")), None)
        if not jid:
            return None
        snap = node_client.api(job.node, "GET", f"/local/run/{jid}", query="cursor=0", timeout=20)
        q = next((p for p in (snap or {}).get("pending") or []
                  if isinstance(p, dict) and p.get("kind") == "question"), None)
        if q:
            qs = q.get("questions") or [{}]
            answers = [{"header": (qs[0] or {}).get("header") or (qs[0] or {}).get("question") or "",
                        "labels": [], "notes": text}]
            node_client.api(job.node, "POST", f"/local/run/{jid}/respond",
                            {"request_id": q.get("request_id"), "behavior": "allow", "answers": answers,
                             **({"images": images} if images else {}), **named}, timeout=30)
            how = "answered the question it was waiting on with your message"
        else:
            job.said.append((text.strip(), job.sent_by, said_at))
            node_client.api(job.node, "POST", f"/local/run/{jid}/steer",
                            {"text": text, **({"images": images} if images else {}), **named, **sender.ago(said_at)},
                            timeout=60)
            how = "passed your message into it"
    except node_client.NodeError as e:
        print(f"[node_run] join {rsid[:8]} on {job.node[:8]}: {e}", file=sys.stderr)
        job.said.clear()        # it wasn't taken: no echo comes back for it
        return None
    job.add({"type": "log", "src": "node", "label": name,
             "text": f"{name} was already in a turn of its own in this chat: {how}. Its turn follows here."})
    return {"job_id": jid}


def _butler_there(job, rsid: str) -> None:
    """A Butler chat (bridge/butler.py) whose turns run on that machine is only a Butler if that
    machine's Mystical knows what one is, and has its session marked. One that doesn't would take
    the work on itself as an ordinary chat (2026-12-13: a Butler made here ran on a node still on
    the code from before Butlers, and started building instead of filing tasks). So: mark it there
    when it can be, and say so in the chat when it can't. Never stops the turn."""
    try:
        got = node_client.api(job.node, "GET", "/local/butler", query=f"session={rsid}", timeout=8)
        if isinstance(got, dict) and got.get("butler") is None:
            node_client.api(job.node, "POST", "/local/butler/elevate", {"session_id": rsid}, timeout=8)
        return
    except node_client.NodeError as e:
        name = (node_trust.remote(job.node) or {}).get("name") or job.node[:8]
        if e.status == 404:
            why = (f"{name} runs a Mystical from before Butlers, so this chat runs there as an ordinary chat: "
                   f"it won't file tasks and may do the work itself. Update {name} (⟳ on its dashboard).")
        elif e.status == 409:
            why = f"EXPERIMENTAL is off on {name}, so this chat runs there as an ordinary chat, not a Butler."
        else:
            return   # offline or refused: the turn itself says so
    except Exception:  # noqa: BLE001 — a check, never the turn
        return
    job.add({"type": "log", "src": "butler", "label": "Butler", "text": why, "error": True})


def _failed(job, msg: str) -> None:
    job.add({"type": "error", "message": msg})
    job.status, job.error_msg = "error", msg


# ── across a restart here ────────────────────────────────────────────────────


def _keep(job, cursor: "int | None") -> None:
    """Remember where this turn's follow is, for reattach() after a restart here;
    None forgets it. On the journal thread, behind the events already queued: the
    saved cursor never runs ahead of what the store has."""
    follow = None if cursor is None else {"node": job.node, "job": job.remote_job, "cursor": cursor}
    _runner().journal_then(lambda: store.set_turn_follow(job.id, follow))


def reattach(turn: dict) -> bool:
    """Boot recovery: follow again a turn on a node that this machine's restart cut
    (`turn` is a store.claim_orphaned_turns row). False when there's nothing to
    follow: no `follow` for that turn, the node unpaired, or the slot taken."""
    sid = turn["session_id"]
    try:
        f = json.loads(turn.get("follow") or "null")
    except ValueError:
        f = None
    if not isinstance(f, dict):
        return False
    node, rjob = str(f.get("node") or ""), str(f.get("job") or "")
    if not node or not rjob or not node_trust.remote(node):
        return False
    s = store.get_session(sid)
    if not state.acquire_run(sid, turn["chat_id"]):
        return False
    store.reopen_turn(turn["turn_id"])
    runner = _runner()
    job = _job_class()(turn["turn_id"], turn["chat_id"], sid, node=node)
    job.runtime = turn.get("runtime") or f"node:{node}"
    job.model = turn.get("model")
    job.remote_job = rjob
    job.remote_sid = meta(s)["remote"].get(node)
    runner._register(job)
    runner._ensure_journal_thread()
    threading.Thread(target=_resume, args=(job, int(f.get("cursor") or 0)),
                     daemon=True, name=f"node-follow-{job.id[:8]}").start()
    return True


ADOPT_MAX = 16                     # turns of the nodes' own followed here at once
_followed: "dict[str, float]" = {}   # node job ids a RemoteJob here follows or followed
_adopt_lock = threading.Lock()


def _note_followed(remote_job: "str | None") -> None:
    if not remote_job:
        return
    with _adopt_lock:
        _followed[remote_job] = time.time()
        if len(_followed) > 2000:
            for k, _ in sorted(_followed.items(), key=lambda kv: kv[1])[:500]:
                _followed.pop(k, None)


def adopt(sid: str, node: str, rsid: str, rjob: str) -> bool:
    """Follow, as a turn of this chat here, a turn the node runs in it that this machine
    didn't send: a Butler's own follow-up there, a task its Butler started there, a turn
    sent from the node's own dashboard. Its events land here as they happen, its question
    and permission cards are this chat's cards (answering one forwards it, RemoteJob.respond),
    Stop and a steer forward, and the chat reads busy. False when it's followed already,
    this machine is running a turn in the chat, or the run slot is taken.

    2026-12-14: a Butler on arda asked a question in a turn of its own; this machine showed
    nothing (only turns it sent were followed), and the person couldn't see or answer it.

    A listed chat (bridge/node_mirror.py) may have copied part of the turn already: the
    follow picks up after the events it has, into the same turn row. No DONE ping from
    here (_finish): the node pings for a turn it started."""
    from bridge import node_mirror
    s = store.get_session(sid)
    if not s or not rjob or not node_trust.remote(node):
        return False
    runner = _runner()
    with _adopt_lock:
        if rjob in _followed or sum(1 for j in list(runner._jobs.values())
                                    if getattr(j, "adopted", False) and j.status == "running") >= ADOPT_MAX:
            return False
        if runner.live_job(sid) or state.is_running(sid):
            return False
        if not state.acquire_run(sid, s["chat_id"]):
            return False
        _followed[rjob] = time.time()
    try:
        prompt, sent_by, sent_why, model, said_at = _their_turn(node, rsid, rjob)
        have = store.turn_session(rjob)
        if have and have != sid:
            raise RuntimeError("that turn id belongs to another chat here")
        cursor = 0
        if have:
            cursor = len(store.events_of_turn(sid, rjob))
            store.set_turn_running(rjob)
        else:
            store.start_turn(sid, rjob, prompt, [], model=model, runtime=f"node:{node}",
                             sent_by=sent_by, sent_why=sent_why, said_at=said_at)
        job = _job_class()(rjob, s["chat_id"], sid, node=node)
        job.runtime = f"node:{node}"
        job.model = model
        job.remote_job = rjob
        job.remote_sid = rsid
        job.adopted = True
        runner._register(job)
        node_mirror.link(sid, rjob)
        from bridge import butler
        from bridge import check_waits
        butler.turn_began(sid, prompt, sent_by)
        if check_waits.stops(sid, node, prompt, sent_by):
            job.interrupt()
    except Exception as e:  # noqa: BLE001
        print(f"[node_run] adopt {rjob[:8]} in {sid[:8]}: {e!r}", file=sys.stderr)
        state.release_run(sid)
        return False
    runner._ensure_journal_thread()
    threading.Thread(target=_resume, args=(job, cursor), daemon=True,
                     name=f"node-adopt-{job.id[:8]}").start()
    return True


def take_checks_turn(sid: str, node: str) -> bool:
    """The turn a verdict started there (bridge/check_waits.py), when it was over before this
    machine looked: adopt() only follows a turn that still runs, and its Butler here waits for
    what it said. Copied once, by the node's turn id. False when there's none to copy."""
    s = store.get_session(sid)
    rsid = meta(s)["remote"].get(node) if s else None
    if not rsid:
        return False
    d = node_client.api(node, "GET", f"/local/sessions/{rsid}", query="tail=1", timeout=10) or {}
    t = next(iter(reversed(d.get("turns") or [])), None)
    if (not t or t.get("status") == "running" or not str(t.get("sent_by") or "").startswith("mystical:checks-")
            or store.turn_session(t["id"])):
        return False
    store.start_turn(sid, t["id"], t.get("prompt") or "", [], model=t.get("model"), runtime=f"node:{node}",
                     sent_by=t["sent_by"], sent_why=t.get("sent_why"), said_at=sender.here(t.get("said_at"), d.get("now")))
    for ev in d.get("events") or []:
        if ev.get("turn_id") == t["id"]:
            clean = {k: v for k, v in ev.items() if k not in ("seq", "turn_id", "at", "said_at")}
            if at := sender.here(ev.get("said_at"), d.get("now")):
                clean["said_at"] = at           # that machine's clock, as _mirror reads it
            store.append_event(sid, t["id"], clean)
    store.finish_turn(t["id"], t.get("status") or "done", t.get("cost"), t.get("elapsed"))
    return True


def _their_turn(node: str, rsid: str, rjob: str) -> tuple:
    """(prompt, sent_by, sent_why, model, said_at) of a turn the node runs, as its chat there says."""
    name = (node_trust.remote(node) or {}).get("name") or node[:8]
    try:
        d = node_client.api(node, "GET", f"/local/sessions/{rsid}", query="tail=3", timeout=15)
        t = next((t for t in (d or {}).get("turns") or [] if t.get("id") == rjob), None)
        if t:
            by = t.get("sent_by")
            if sender.person(by) and (node_trust.peer(node) or {}).get("kind") != "mine":
                by = None       # a person, but on somebody else's machine: not you
            return (t.get("prompt") or f"(a turn {name} started)", by or f"node:{name}",
                    t.get("sent_why") or f"started on {name}", t.get("model"),
                    sender.here(t.get("said_at"), d.get("now")))
    except node_client.NodeError:
        pass
    return f"(a turn {name} started)", f"node:{name}", f"started on {name}", None, None


def _resume(job, cursor: int) -> None:
    runner = _runner()
    try:
        _follow(job, cursor)
    except node_client.NodeError as e:
        msg = f"Lost this turn on the node: {e}"
        if e.status == 404:
            msg = ("This machine restarted while the turn ran there, and the node no longer "
                   "has it to show the rest. The next turn there resumes its session and sees what it did.")
        _failed(job, msg)
    except Exception as e:  # noqa: BLE001
        _failed(job, str(e))
    finally:
        _finish(job, runner)


def _new_remote_session(job, sid: str, project: str) -> str:
    """The node's own session for this chat, made there and remembered here."""
    body = {"project": project}
    # A helper's own folder there (bridge/node_helpers.py): a worktree the node made for it.
    cwd = (meta(store.get_session(sid)).get("cwd") or {}).get(job.node)
    if isinstance(cwd, str) and cwd:
        body["cwd"] = cwd
    if (store.get_session(sid) or {}).get("butler"):
        body["butler"] = True   # a Butler chat (bridge/butler.py): its session there is the one that runs
    name = (node_trust.remote(job.node) or {}).get("name") or job.node[:8]
    try:
        r = node_client.api(job.node, "POST", "/local/sessions", body)
    except node_client.NodeError as e:
        if e.status != 404:
            raise
        raise node_client.NodeError(f"{name} has no folder for it: {body.get('cwd') or project} isn't there, or Mystical "
                                    "may not use it there", 404) from e
    s = r.get("session") or {}
    rsid = s.get("id") or None
    if not rsid:
        raise node_client.NodeError("the node didn't make a session for this chat")
    if body.get("cwd") and s.get("cwd") != body["cwd"]:
        # An older node takes a folder it can't use as "none given" and picks one itself.
        raise node_client.NodeError(f"{name} opened {s.get('cwd') or 'another folder'} instead of {body['cwd']}, so nothing ran")
    remember_remote(sid, job.node, rsid)
    job.remote_sid = rsid
    return rsid


def _follow(job, cursor: int = 0) -> None:
    _note_followed(job.remote_job)   # adopt() never follows it a second time
    from bridge import butler_locks_node
    butler_locks_node.follow(job)
    down_since = None
    seen_pending: "set[str]" = set()
    told: "set[str]" = set()         # cards whose event came by here, so with its command
    blank = 0
    while True:
        try:
            snap = node_client.api(
                job.node,
                "GET",
                f"/local/run/{job.remote_job}",
                query=f"cursor={cursor}",
                timeout=20,
            )
            down_since = None
        except node_client.NodeError as e:
            if e.status == 404:
                raise node_client.NodeError("the node lost this turn (it restarted?)", 404)
            if e.status in (401, 403, 495):
                raise
            if job.stop_asked:
                # Stop, and the node isn't answering: the turn ends here now rather
                # than after NODE_GRACE. The node's turn may still finish there; the
                # next turn there resumes its session.
                job.status = "done"
                job.lost = True      # its work there may go on (butler_locks.turn_over says so)
                return
            down_since = down_since or time.time()
            if time.time() - down_since > NODE_GRACE:
                job.lost = True
                if job.waiting or job.lingering:
                    return  # it had answered: done, whatever its wait came to there
                raise node_client.NodeError(f"no answer for {NODE_GRACE // 60} minutes")
            time.sleep(3)
            continue
        if job.stop_asked and not job.stop_sent:
            job.send_stop()  # the first try didn't reach it
        events = snap.get("events") or []
        fresh = []
        for ev in events:
            out = _mirror(job, askcmd.backfill(ev, snap.get("pending") or []) if isinstance(ev, dict) else ev, snap.get("now"))
            if out is None:
                continue
            if out.get("type") == "permission":
                told.add(out.get("request_id"))
                # Claimed as its event comes by, so a card met again after a restart isn't paid for twice.
                card = next((p for p in snap.get("pending") or [] if isinstance(p, dict)
                             and p.get("request_id") == out.get("request_id")), None)
                if card and card.get("request_id") not in job.resolved:
                    fresh.append(cmdexplain.claim(job, cmdexplain.strip(askcmd.told(card))))
            if out.get("type") == "text" and out.get("text"):
                job.texts.append(out["text"])
            job.add(out)
        was, cursor = cursor, int(snap.get("next_cursor") or cursor + len(events))
        if cursor != was:
            _keep(job, cursor)
        pend = [
            cmdexplain.mark(job, cmdexplain.strip(askcmd.told(p)))
            for p in (snap.get("pending") or [])
            if isinstance(p, dict) and p.get("request_id") not in job.resolved
        ]
        with job._lock:
            job.pending = pend
        for p in fresh:
            cmdexplain.start(job, p)
        for p in pend:
            rid = p.get("request_id")
            if rid and rid not in seen_pending:
                seen_pending.add(rid)
                if p.get("kind") == "permission" and rid not in told:
                    # Its event was stored before this follow (a restart, a copied chat).
                    store.amend_card(job.store_session_id, job.id, rid, lambda ev, p=p: askcmd.backfill(ev, [p]))
                _awaiting(job, p)
        if job.boot != snap.get("boot"):
            job.boot = snap.get("boot")
        status = snap.get("status")
        # An answer with no status isn't a turn this follows: a node that keeps
        # giving one (a broken or foreign server) ends the turn instead of polling forever.
        blank = 0 if status else blank + 1
        if blank >= 30:
            raise node_client.NodeError(
                "the node keeps answering without the turn's status"
            )
        if status == "running":
            # A background command or agent woke it.
            job.status, job.waiting, job.lingering = "running", False, False
        elif status and snap.get("waiting") and not job.stop_asked:
            # Answered, and waiting there on a background command that can wake it:
            # done here as a turn here would read, and still followed, so what it
            # says when it wakes lands in this chat. A new prompt ends the wait
            # (end_wait); Stop ends it too.
            job.result, job.cost = snap.get("result"), snap.get("cost")
            job.status = "error" if status == "error" else "done"
            job.waiting, job.lingering = True, False
        elif status and snap.get("exited") is False and not job.stop_asked:
            # Answered, and its child still up there with no background command: a
            # background agent that wakes the model in this same turn (runner.
            # _watchdog waits for it), or the moment before the child exits. Done
            # here, the slot kept and still followed, as a turn here: ending here
            # would miss what it says when it wakes and leave its slot there held
            # against the next prompt. A node that doesn't say: over at its answer.
            job.result, job.cost = snap.get("result"), snap.get("cost")
            job.status = "error" if status == "error" else "done"
            job.waiting, job.lingering = False, True
        elif status:
            job.waiting = job.lingering = False
            job.result = snap.get("result")
            job.cost = snap.get("cost")
            job.elapsed = snap.get("elapsed")
            job.status = "error" if status == "error" else "done"
            if status == "error" and not job.error_msg:
                job.error_msg = next(
                    (
                        e.get("message")
                        for e in reversed(events)
                        if isinstance(e, dict) and e.get("type") == "error"
                    ),
                    None,
                )
            return
        time.sleep(POLL_FAST if events else POLL_SLOW)


def _awaiting(job, p: dict) -> None:
    runner = _runner()
    kind = "question" if p.get("kind") == "question" else "permission"
    body = ""
    if kind == "question":
        qs = p.get("questions") or []
        body = (qs[0].get("question") if qs and isinstance(qs[0], dict) else "") or ""
    else:
        body = str(p.get("summary") or p.get("tool_name") or "")
    try:
        runner.notify_awaiting(
            job.chat_id,
            job.store_session_id,
            kind,
            body,
            job_id=job.id,
            request_id=p.get("request_id"),
        )
    except Exception as e:  # noqa: BLE001 — a ping never breaks the turn
        print(f"[node_run] awaiting ping: {e!r}", file=sys.stderr)


def _finish(job, runner) -> None:
    if state.shutting_down and job.remote_job:
        # This machine is going down, not the turn: it stays running here, its
        # `follow` kept, and boot recovery follows it again (reattach).
        return
    _keep(job, None)
    if job.elapsed is None:
        job.elapsed = int(time.time() - job.started)
    if job.status == "running":
        job.status = "error"
    if job.interrupted and job.status != "error":
        job.add({"type": "stopped"})
    sid = job.store_session_id
    try:
        runner._stored()    # noqa: SLF001 — before the end is, as in _run_streaming
        store.finish_turn(job.id, job.status, job.cost, job.elapsed)
    except Exception as e:  # noqa: BLE001
        print(f"[node_run] finish_turn: {e!r}", file=sys.stderr)
    job.clear_pending()
    # Over here, whatever state _follow left it in (it gives up on a node that stopped
    # answering mid-wait without clearing these): the prompt the queue starts below
    # must not read this turn as still waiting and send an interrupt to a gone node.
    job.waiting = job.lingering = False
    state.release_run(sid)
    try:
        from bridge import queue_manager

        queue_manager.notify_job_done(
            sid,
            job.id,
            job.status,
            job.result,
            job.cost,
            job.elapsed,
            error=job.error_msg,
            unsent=run_target.no_start(job),
        )
    except Exception:  # noqa: BLE001 — never let the queue break a run
        pass
    job.exited.set()
    from bridge import goals

    goals.held_back(job)      # that machine's no blocks the goal here, before the bell reads it below
    # A helper's turn reports to its chat, and the chat's waiting messages go out, as a
    # turn here does (runner._multi_agent_turn_end). Its own thread: it can start a turn.
    from bridge import channel

    threading.Thread(target=channel.on_turn_end, args=(job,), daemon=True).start()
    # A Butler's task on a node stopped: its Butler hears and a slot frees (bridge/butler.py).
    from bridge import butler

    threading.Thread(target=butler.turn_ended, args=(job, False), daemon=True).start()
    # The title's second try, with the reply, as a turn here gets (runner's turn end). Only the
    # start's try ran for a turn on a node, so one failed call left a new chat on its
    # placeholder for good (2026-12-14: a Butler stayed "Butler · apex").
    try:
        from bridge import titler

        session = store.get_session(sid)
        if session and job.status == "done":
            titler.kick(job.chat_id, session, job.id)
    except Exception as e:  # noqa: BLE001
        print(f"[node_run] title: {e!r}", file=sys.stderr)
    if not job.interrupted and not getattr(job, "adopted", False):
        threading.Thread(target=runner._announce_end, args=(job,), daemon=True).start()
