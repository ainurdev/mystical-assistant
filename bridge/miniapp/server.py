"""HTTP server for the Telegram Mini App.

Serves the built React app (web/dist) and a small JSON API. Every /api/* request
must carry a valid, signed Telegram `initData` (header X-Telegram-Init-Data) for a
user in ALLOWED_CHAT_IDS — the same trust boundary as the bot's chat-id gate.
"""

import base64
import binascii
import functools
import hashlib
import hmac
import json
import mimetypes
import os
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

from bridge import (accounts, agent_caps, agents, browser, butler_activity, butler_quiet, channel, config, devserver, experimental, gitlevel,
                    git, github, goals, multi_api,
                    httpgz, integrations, models, native, once, outputstyles, profiles, project_config,
                    projectmarks, relevance, reports, runner, state, store, transcript_jsonl,
                    transcript_page, usage, workspaces)

WEB_DIR = os.path.join(os.path.dirname(__file__), "web", "dist")

_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg",
        "image/webp": "webp", "image/gif": "gif",
        "video/webm": "webm", "video/mp4": "mp4", "video/quicktime": "mov"}

# What the two attachment routes will hand back. Images and video only: the
# upload dir is reachable by path from the browser, so widening this to
# "anything" would turn a screenshot cache into a file server. Attaching a .csv
# still works — the model reads it off disk by path; it just never streams back
# to the browser, so the composer shows it as a chip rather than a thumbnail.
_SERVABLE = ("image/", "video/")


def validate_init_data(init_data: str) -> int | None:
    """Verify Telegram WebApp initData. Returns the user id if valid+allowed, else None."""
    if not init_data:
        return None
    data: dict[str, str] = {}
    for pair in init_data.split("&"):
        if not pair:
            continue
        k, _, v = pair.partition("=")
        data[k] = unquote(v)
    recv_hash = data.pop("hash", None)
    if not recv_hash:
        return None
    check = "\n".join(f"{k}={data[k]}" for k in sorted(data))
    secret = hmac.new(b"WebAppData", config.TOKEN.encode(), hashlib.sha256).digest()
    calc = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(calc, recv_hash):
        return None
    try:
        if time.time() - int(data.get("auth_date", "0")) > 86400:
            return None
    except ValueError:
        return None
    try:
        uid = int(json.loads(data.get("user", "{}")).get("id"))
    except (ValueError, TypeError, json.JSONDecodeError):
        return None
    # Fail closed: this server is reachable from the public internet through the
    # public tunnel, and an empty allowlist must never mean "allow anyone".
    if not config.ALLOWED_CHAT_IDS or uid not in config.ALLOWED_CHAT_IDS:
        return None
    return uid


def normalize_model_effort(model, effort) -> tuple[bool, str | None, str | None]:
    """Validate a run's requested model/effort. Returns (ok, model, effort):
    ok=False means an unknown model (the caller should 400). A blank model or
    effort becomes None (use the CLI default); an unknown effort is dropped."""
    m = (model or "").strip() or None
    e = (effort or "").strip() or None
    if (m is not None and m not in models.model_ids()
            and m not in config.MINIAPP_MODELS and not m.startswith("claude-")):
        return False, None, None
    if e is not None and e not in config.MINIAPP_EFFORTS:
        e = None
    return True, m, e


def normalize_permission_mode(mode) -> str | None:
    """Validate a run's requested permission/operating mode. Unknown or blank ->
    None, so the caller falls back to config.MINIAPP_PERMISSION_MODE."""
    m = (mode or "").strip() or None
    if m is not None and m not in config.MINIAPP_PERMISSION_MODES:
        return None
    return m


def styles_for(session: "dict | None") -> dict:
    """GET /api/styles and /local/styles: the Output styles the STYLE pickers offer in
    this session's folder (bridge/outputstyles.py). No session (a profile, a flow):
    Claude's and yours, no folder's."""
    cwd = session and (session.get("cwd")
                       or os.path.join(config.BASE_PATH, (session.get("project") or "").lstrip("/")))
    return {"styles": outputstyles.available(cwd or None)}


def save_run_settings(session: dict, body: dict) -> "tuple[dict, int]":
    """POST /api/session/settings and /local/session/settings: one function, so
    both servers take and answer exactly the same.

    Saves the pickers' model, permission mode and effort to the session — the
    picks they show, so a session that never ran keeps what its picker showed —
    and its Output style (the STYLE picker sends it alone; bridge/outputstyles.py),
    and switches the session's running turn (runner.apply_run_settings) to the
    one half the body names in `pick`: "model", "permission_mode", "effort" or "style".
    Only an explicit mode pick switches the mode, so only that can turn Bypass
    on and approve a waiting card; a model pick sent beside a mode the picker
    merely showed (this device's default on a never-run session, a stale one on
    a lagging client) leaves the turn's mode alone, and a mode pick its model.
    There is no live effort or style switch (runner.apply_run_settings doesn't
    take one): both apply from the next turn.
    A pick saved through profiles.save_pick, so a value that matches a bound
    session's profile follows it (stored NULL) instead of pinning an override.
    Only the knobs present in the body are touched: omitting a key leaves it
    alone; sending it blank clears an override back to following the profile.
    Anything invalid is a 400 with nothing saved and nothing switched: every
    surface now runs what this row says, so a bad value would follow the
    session everywhere. Valid means valid for the session's agent: another
    agent takes its own ids, never a Claude model. Returns (json, status)."""
    m, p, e, pick = (body.get("model"), body.get("permission_mode"),
                     body.get("effort"), body.get("pick"))
    if not all(v is None or isinstance(v, str) for v in (m, p, e)):
        return {"error": "model, permission_mode and effort must be strings"}, 400
    if pick not in (None, "model", "permission_mode", "effort", "style"):
        return {"error": "pick must be 'model', 'permission_mode', 'effort' or 'style'"}, 400
    err, model, mode, effort = profiles.run_values(m, p, e, profiles.agent_for(session))
    if err:
        return {"error": err}, 400
    try:
        style = outputstyles.clean(body.get("style"))
    except ValueError as ex:
        return {"error": str(ex)}, 400
    for field, value in (("model", model), ("permission_mode", mode), ("effort", effort),
                         ("style", style)):
        if field in body:
            profiles.save_pick(session, field, value)
            session = store.get_session(session["id"]) or session
    runner.apply_run_settings(session["id"],
                              model=model if pick == "model" else None,
                              permission_mode=mode if pick == "permission_mode" else None)
    b = profiles.brief(store.get_session(session["id"]) or session)
    return {"ok": True, "model": b["model"], "permission_mode": b["permission_mode"],
            "effort": b["effort"], "style": b["style"], "overrides": b["overrides"]}, 200


AUTOCOMPACT_MIN, AUTOCOMPACT_MAX = 100_000, 1_000_000


def normalize_autocompact(value) -> "tuple[bool, str | None]":
    """Validate a session's auto-compact window: "auto", a token count inside the
    100k–1M range `claude --autocompact` accepts, or None to pass no flag at all.

    Returns (ok, value). A bad value is rejected rather than coerced — a typo that
    silently moved the compaction point would be invisible until a session
    compacted at the wrong time. Counts are normalized to digits so the CLI never
    has to parse "150k"."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return True, None
    v = str(value).strip().lower()
    if v == "auto":
        return True, "auto"
    if v.endswith("k") and v[:-1].isdigit():
        v = str(int(v[:-1]) * 1000)
    if not v.isdigit() or not AUTOCOMPACT_MIN <= int(v) <= AUTOCOMPACT_MAX:
        return False, None
    return True, str(int(v))


def _ctx_ceiling(autocompact) -> int:
    """What the context meter counts up to. A session pinned to a token count
    compacts *there*, not at the end of the window, so that number is the honest
    denominator — the meter is read to decide whether to compact, and a
    percentage of a ceiling nothing ever reaches answers a question nobody asked.
    "auto" and unset leave the CLI's own trigger, which is unpublished, so those
    fall back to the window."""
    return int(autocompact) if str(autocompact or "").isdigit() else config.CONTEXT_WINDOW


def _run_slot(s: dict, run: dict) -> "int | None":
    """The Claude login this session is spending right now, so the usage meters
    belong to it. That is the turn in flight's login, because a fallback-ladder
    handover moves the turn off the profile's account. With no turn in flight it
    is the login the next turn will take: the profile's, else the default one.
    None when the session runs on another agent, which has no Claude quota."""
    job = runner.live_job(s["id"])
    if job is not None:
        if (job.runtime or "").startswith("acp:"):
            return None
        return job.account_slot or accounts.DEFAULT_SLOT
    if run["agent"] != profiles.CLAUDE:
        return None
    return profiles.claude_slot(run) or accounts.DEFAULT_SLOT


def _multi_brief(s: dict, run: dict) -> dict:
    """The EXPERIMENTAL switch's part of a brief: nothing while it's off, so the payload
    is what it was. What this agent can do, and this chat's helper limits."""
    if not experimental.enabled():
        return {}
    return {"caps": agent_caps.caps(run.get("agent")), "helpers": channel.config_for(s),
            "parent_session": s.get("parent_session"),
            "member": store.parse_member(s.get("member"))}


from bridge import node_run as _node_run  # noqa: E402 — beside its one use


def _node_brief(s: dict) -> dict:
    nid, path = _node_run.remote_of(s)
    rsid = _node_run.meta(s)["remote"].get(nid)
    return {"node_project": path, **({"node_session": rsid} if rsid else {}),
            # Its profile there (the node's id; "" = the node's default).
            "node_profile": _node_run.node_profile(s, nid)}


def _mirror_brief(s: dict) -> dict:
    node = s["origin"][len("mirror:"):]
    m = _node_run.meta(s)
    return {"node": node, "origin": (m.get("mirror") or {}).get("origin"),
            "project": m["project"].get(node) or ""}


def _butler_of(sid: str) -> "dict | None":
    from bridge import butler
    return butler.children().get(sid)


def _mirror_butler_of(s: dict) -> "dict | None":
    mi = _node_run.meta(s).get("mirror")
    bo = mi.get("butler_of") if isinstance(mi, dict) else None
    return bo if isinstance(bo, dict) else None


def _session_brief(s: dict, default_tools: "list | None" = None, gone=None) -> dict:
    # A list passes default_tools, read once: per session it was a SQLite connection each.
    # And its browser.gone, which looks at each project's folder once.
    cwd = s.get("cwd")
    # The branch the session is *working* on: the worktree its shell moved into
    # (runner._note_work_cwd) before its own checkout. A recorded worktree that
    # has since been removed reports no branch, so the checkout answers instead —
    # and work_cwd goes out as None, so nothing labels a branch as a worktree it
    # can no longer see.
    wt = s.get("work_cwd") or ""
    wt_branch = git.current_branch_cached(wt) if wt else ""
    # …and which tree that branch is checked out in, when it isn't the project's
    # own checkout. A session created onto a worktree has that path as its cwd —
    # work_cwd only catches a shell that *moved* — so the name comes from the
    # working path either way.
    work = wt if wt_branch else (cwd or "")
    run = profiles.brief(s, default_tools)
    return {"id": s["id"], "title": s["title"], "project": s["project"],
            # Its project's folder is gone (moved, renamed, deleted): MOVE TO PROJECT puts it in one of yours.
            "missing": False if str(s["project"] or "").startswith("@") else (gone or browser.gone)(s["project"]),
            # The paired node its next turn runs on ("" = this machine; bridge/node_run.py).
            "node": _node_run.current(s) if s.get("node") else "",
            # Its project's path on that node, and its own session there: where its
            # files, git and docs are, for the right sidebar (web lib/machine.ts). Only
            # while it runs on one; no session there before its first turn there.
            **(_node_brief(s) if s.get("node") and _node_run.current(s) else {}),
            # Another machine's chat listed here (bridge/node_mirror.py): that machine,
            # the origin it has there (a Rivendell job, an automation) and its project
            # there, for the lists: grouped and named the way that machine does.
            **({"mirror": _mirror_brief(s)}
               if str(s.get("origin") or "").startswith("mirror:") else {}),
            # A Butler chat (bridge/butler.py): the board shows above its transcript. A Butler's
            # task carries its Butler, so its chat links back. Looked up for those only.
            "butler": bool(s.get("butler")),
            **({"butler_of": _butler_of(s["id"])} if s.get("origin") == "butler" else {}),
            # Another machine's task chat (bridge/node_mirror.py): its Butler as that machine said.
            **({"butler_of": _mirror_butler_of(s)} if str(s.get("origin") or "").startswith("mirror:")
               and '"butler_of"' in str(s.get("node") or "") else {}),
            "created": s.get("created"), "updated": s["updated"], "archived": s["archived"],
            "asked": s.get("asked"),           # its last prompt's time; None before the first
            "origin": s.get("origin"), "cwd": cwd,
            "fallback_policy": s.get("fallback_policy"),
            "ctx_tokens": s.get("ctx_tokens"),
            "ctx_window": _ctx_ceiling(s.get("autocompact")),
            "autocompact": s.get("autocompact"),
            # The session's effective run settings (profile + hand-set
            # overrides, defaults filled in) — both composers load these.
            **run,
            # Whether its turns take that style: a chat you drive, on Claude (bridge/outputstyles.py).
            "takes_style": outputstyles.attended(s) and run["agent"] == profiles.CLAUDE,
            "slot": _run_slot(s, run),
            "goal": goals.brief(store.parse_goal(s.get("goal"))),
            **_multi_brief(s, run),
            # A Rivendell job's kind and facts (rivendell_jobs): its tag, plate and bar.
            "job": store.parse_job(s.get("job")),
            # A teammate's device run: who asked, for what, how it ended (None = not one).
            "device": store.parse_device(s.get("device")),
            # A session a teammate sent: who, when, their note (None = not one).
            "team": store.parse_team(s.get("team")),
            # A spin-off's way back: the chat whose card started it, and the keys it came with (None = not one).
            "spun_from": store.parse_json(s.get("spun_from")) or None,
            "lifecycle": s.get("lifecycle"),
            # How its newest turn ended — "failed", "interrupted" or None (store.ending):
            # the row's chip and edge until the next turn.
            "ended": store.ending(s),
            "work_cwd": wt if wt_branch else None,
            "worktree": git.worktree_name(work),
            "branch": wt_branch or (git.current_branch_cached(cwd) if cwd else "")}


def _pre_title(s: dict, title) -> dict:
    """Name a freshly created, still-empty session (the relevance guardrail routes
    a split-off task into one pre-titled). Marks it manual so the auto-titler
    won't overwrite the name after the first turn."""
    title = " ".join(str(title or "").split())[:60]
    if not title:
        return s
    store.rename(s["id"], title)
    return store.get_session(s["id"])


def _qs_int(qs: dict, name: str) -> int | None:
    """Optional int query param; absent or malformed -> None."""
    try:
        v = qs.get(name, [None])[0]
        return int(v) if v is not None else None
    except (ValueError, TypeError):
        return None


def transcript_part(session: dict, part: str) -> dict:
    """What a lean page (transcript_for) left for later: `outline`, every turn's sum, or
    `prompts`, the check-ins' prompts whole."""
    sid = session["id"]
    if part == "prompts":
        return {"prompts": store.prompts(sid)}
    data = butler_activity.past(session, store.transcript_index(sid))
    data = transcript_page.outline(sid, data, lambda seqs: store.event_payloads(sid, seqs))
    return {"sums": {t["id"]: t["sum"] for t in data["turns"]}}


def _stored_page(session: dict, tail: int, before: "int | None", lean: bool, rev: "str | None",
                 upto: "str | None") -> dict:
    """A tailed page of a stored chat, reading the payloads of the events it ships and, for the
    outline, of the turns that changed since the last one. {} for a chat with no turns here."""
    sid = session["id"]

    def read(seqs):
        return store.event_payloads(sid, seqs)
    data = store.transcript_index(sid, have=transcript_page.rev_seq(rev) if lean else None)
    if not data["turns"]:
        return {}
    data = butler_activity.linked(session, butler_activity.past(session, data))
    quiet: list = []
    if lean:
        tail, quiet = transcript_page.reach(data, tail, before, upto, read)
        # The newest turn goes whole, quiet or not: a card can still join it.
        quiet = [t for t in quiet if t != data["turns"][-1]["id"]]
    else:
        data = transcript_page.outline(sid, data, read)
    data = transcript_page.tail_slice(data, tail, before)
    events = [e for e in data["events"] if e["turn_id"] not in set(quiet)]
    whole = read([e["seq"] for e in events if isinstance(e["seq"], int) and e["type"] != butler_activity.TYPE])
    data["events"] = [whole.get(e["seq"], e) for e in events]
    if lean:
        data["quiet"] = quiet
        data["turns"], data["turns_rev"] = transcript_page.lean_rows(data["turns"], rev)
    return data


def _lean_poll(session: dict, cursor: int, rev: "str | None") -> dict:
    """What is new since `cursor`, with only the turn rows that moved since `rev`."""
    sid = session["id"]
    data = store.transcript_index(sid, cursor, have=transcript_page.rev_seq(rev))
    if not data["turns"]:
        return {}
    whole = store.event_payloads(sid, [e["seq"] for e in data["events"]])
    data["events"] = [whole.get(e["seq"], e) for e in data["events"]]
    # A page left a quiet check-in's events out. More of one, a card above all, puts it on
    # screen, so it comes with what it had. The newest turn's were sent.
    follows = {t["id"] for t in data["turns"][:-1] if t.get("sent_by") == butler_quiet.FOLLOW_SENT_BY}
    more = [t for t in dict.fromkeys(e["turn_id"] for e in data["events"]) if t in follows]
    if more:
        data["events"] = store.turn_events_before(sid, more, cursor) + data["events"]
    data = butler_activity.linked(session, data)
    data["turns"], data["turns_rev"] = transcript_page.lean_rows(data["turns"], rev)
    return data


def transcript_for(session: dict, cursor: int = 0,
                   tail: int | None = None, before: int | None = None, *, lean: bool = False,
                   rev: "str | None" = None, upto: "str | None" = None) -> dict:
    """Unified transcript loader. A session that still lives only as native JSONL
    (started in VSCode and not yet continued through the bridge) renders from that
    JSONL on demand; everything else renders from the store. Same shape either way.
    `tail`/`before` window the events to the last N event-bearing turns
    (transcript_page.tail_slice) — turns and next_cursor always ship whole, so
    forward polling is unaffected — and outline every turn first
    (transcript_page.summarize), events cut or not. Without `tail` the shape is
    unchanged: a poll carries only new events, too few to outline anything.

    `lean`: the client takes a stored chat in parts, for one with a thousand turns. `turns` holds
    only the rows it doesn't have (`rev`, its last `turns_rev`), without the prompts it has; a
    check-in's prompt comes cut (`prompt_cut`); a page has `tail` turns that show, names the ones
    that don't (`quiet`) and leaves their events out; `upto` stretches it back to a turn; the
    outline is a read of its own (transcript_part). A chat read from a JSONL answers as ever,
    with no `turns_rev`, as a bridge from before this does."""
    def page(d: dict, cut: bool = True) -> dict:
        d = transcript_page.tail_slice(transcript_page.summarize(d), tail, before) if cut and tail is not None else d
        # A turn that has spawned but not yet spoken shows an empty stream, which
        # reads as a hang. Say what it is waiting on — live, so it disappears on
        # the first token rather than being journaled into the transcript.
        boot = runner.boot_phase(session["id"])
        if experimental.enabled() and isinstance(d.get("session"), dict):
            # A helper is in no list, so this is the only place a client hears what it
            # runs on and what it can do (the same fields a brief carries).
            run = profiles.brief(session)
            d = {**d, "session": {**d["session"], "agent": run.get("agent"), **_multi_brief(session, run)}}
        return {**d, "boot": boot} if boot else d
    if session.get("origin") in ("vscode", "terminal"):
        path = transcript_jsonl.find_transcript(session.get("claude_session_id"))
        data = (transcript_jsonl.parse_jsonl(path, cursor) if path
                else {"turns": [], "events": [], "next_cursor": cursor})
        return page({"session": session, **data})
    if tail is not None and not cursor:
        data = _stored_page(session, tail, before, lean, rev, upto)
        if data:
            return page(data, cut=False)
    elif lean and cursor:
        data = _lean_poll(session, cursor, rev)
        if data:
            return page(data)
    data = store.transcript(session["id"], cursor)
    if not cursor:      # a whole read: a poll carries only what is new, and that is recorded
        data = butler_activity.past(session, data)
    data = butler_activity.linked(session, data)
    # Fallback: a bridge row whose conversation actually lives in the native JSONL
    # (shares a claude_session_id but was never journaled) -> render from JSONL.
    if not data["turns"] and session.get("claude_session_id"):
        path = transcript_jsonl.find_transcript(session["claude_session_id"])
        if path:
            jdata = transcript_jsonl.parse_jsonl(path, cursor)
            if jdata["turns"]:
                return page({"session": session, **jdata})
    return page(data)


def _upload_name(i: int, name: str, ext: str) -> str:
    """What an attachment is called on disk. `shot3.png` unless the client sent
    the original filename in the data URL's `name=` parameter — a .csv the model
    is meant to read has to keep its extension, and `budget.csv` tells it more
    than `shot3` does. The index stays in front so two files of the same name in
    one message don't overwrite each other.

    Sanitised hard, because this lands on disk straight out of a browser POST:
    basename only, and only these characters survive."""
    base = re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(name)).strip("._")[:80]
    return f"{i + 1}-{base}" if base else f"shot{i + 1}.{ext}"


def _save_images(job_id: str, images: list) -> list[str]:
    paths: list[str] = []
    d = os.path.join(config.UPLOAD_DIR, job_id)
    os.makedirs(d, exist_ok=True)
    for i, durl in enumerate(images):
        if not isinstance(durl, str) or "," not in durl:
            continue
        header, _, b64 = durl.partition(",")
        mime = "image/png"
        name = ""
        if header.startswith("data:") and ";" in header:
            parts = header[5:].split(";")
            mime = parts[0] or "image/png"
            for prm in parts[1:]:
                if prm.startswith("name="):
                    name = unquote(prm[5:])
        ext = _EXT.get(mime, "png")
        try:
            raw = base64.b64decode(b64)
        except (binascii.Error, ValueError):
            continue
        if len(raw) > config.UPLOAD_MAX_MB * 1024 * 1024:
            raise ValueError(f"attachment {i + 1} exceeds {config.UPLOAD_MAX_MB} MB")
        p = os.path.join(d, _upload_name(i, name, ext))
        with open(p, "wb") as f:
            f.write(raw)
        paths.append(p)
    return paths


class Handler(BaseHTTPRequestHandler):
    server_version = "ClaudeBridgeMiniApp"

    # --- low-level helpers ---------------------------------------------------
    def _send_bytes(self, data: bytes, code: int, ctype: str, cache: str = "no-cache"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj: dict, code: int = 200):
        raw, zipped = httpgz.maybe_gzip(
            json.dumps(obj).encode(), self.headers.get("Accept-Encoding", ""))
        if not zipped:
            return self._send_bytes(raw, code, "application/json")
        # Inlined _send_bytes plus the one extra header (it has no header hook).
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
            length = int(self.headers.get("Content-Length", 0) or 0)
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw or b"{}")
        except (ValueError, json.JSONDecodeError):
            return None

    def _auth(self) -> int | None:
        return validate_init_data(self.headers.get("X-Telegram-Init-Data", ""))

    def do_GET(self):
        try:
            u = urlparse(self.path)
            path, qs = u.path, parse_qs(u.query)
            if path.startswith("/api/"):
                chat_id = self._auth()
                if chat_id is None:
                    return self._json({"error": "unauthorized"}, 401)
                if (owner := integrations.route_owner(path)) and not integrations.installed(owner):
                    return self._json({"error": "not installed"}, 404)
                if path == "/api/state":
                    return self._api_state(chat_id)
                if path == "/api/projects":
                    return self._api_projects(qs)
                if path.startswith("/api/project-mark/logo/"):
                    return self._api_project_logo(path[len("/api/project-mark/logo/"):])
                if path == "/api/history":
                    return self._api_history(chat_id, qs)
                if path == "/api/running":
                    return self._api_running(chat_id)
                if path == "/api/chat-images/file":
                    got = multi_api.image_file(qs, chat_id)
                    if not got:
                        return self._json({"error": "not found"}, 404)
                    return self._send_bytes(got[0], 200, got[1], cache="private, max-age=3600")
                if path == "/api/dictation":
                    return self._api_dictation("", None)
                if (multi := multi_api.get(path[len("/api/"):], qs, chat_id)) is not None:
                    return self._json(*multi)
                if path == "/api/agents":
                    return self._api_agents(chat_id, qs)
                if path == "/api/agents/activity":
                    return self._api_agent_activity(chat_id, qs)
                if path == "/api/usage":
                    return self._json(usage.shown() or usage.get_usage())
                if path == "/api/provider-usage":
                    from bridge import providers
                    return self._json({"providers": providers.usage_all()})
                if path == "/api/accounts":
                    # Read-only: adding and removing logins stays on the
                    # dashboard and the bot.
                    return self._json({"accounts": accounts.with_meters()})
                if path == "/api/profiles":
                    return self._api_profiles(chat_id)
                if path == "/api/styles":
                    sid = qs.get("session", [""])[0]
                    s = self._owned_session(chat_id, sid)
                    if sid and not s:
                        return self._json({"error": "not found"}, 404)
                    return self._json(styles_for(s))
                if path == "/api/github/issues":
                    return self._json(github.issues(state.project_dir(chat_id)))
                if path == "/api/git-level":
                    return self._api_git_level(chat_id, qs.get("session", [""])[0], None)
                if path == "/api/queue":
                    return self._api_queue_get(chat_id)
                if path == "/api/commands":
                    return self._api_commands(chat_id)
                if path == "/api/nextup":
                    from bridge import nextup
                    return self._json(nextup.board(chat_id))
                if path == "/api/goal":
                    return self._api_goal(chat_id, qs)
                if path == "/api/files":
                    return self._json(
                        {"files": git.list_tree(state.project_dir(chat_id))})
                if path == "/api/files/read":
                    return self._json(git.read_file(state.project_dir(chat_id),
                                                    qs.get("path", [""])[0]))
                if path == "/api/attachment":
                    return self._api_attachment(qs.get("path", [""])[0])
                if path == "/api/sessions":
                    return self._api_sessions_list(chat_id, qs)
                if path.startswith("/api/sessions/"):
                    return self._api_session_get(
                        chat_id, path[len("/api/sessions/"):], qs)
                if path.startswith("/api/run/"):
                    return self._api_run_poll(chat_id, path[len("/api/run/"):], qs)
                return self._json({"error": "not found"}, 404)
            self._serve_static(path)
        except Exception as e:  # noqa: BLE001
            self._safe_500(e)

    def do_POST(self):
        try:
            path = urlparse(self.path).path
            if not path.startswith("/api/"):
                return self._json({"error": "not found"}, 404)
            chat_id = self._auth()
            if chat_id is None:
                return self._json({"error": "unauthorized"}, 401)
            if (owner := integrations.route_owner(path)) and not integrations.installed(owner):
                return self._json({"error": "not installed"}, 404)
            if path == "/api/dictation/transcribe":
                return self._api_dictation("transcribe", None)      # a recording's bytes, not JSON
            body = self._read_json()
            if body is None:
                return self._json({"error": "bad json"}, 400)
            if path in ("/api/dictation/start", "/api/dictation/finish"):
                return self._api_dictation(path[len("/api/dictation/"):], body)
            if path == "/api/git-level":
                return self._api_git_level(chat_id, str(body.get("session") or ""), body)
            if path == "/api/hooks":
                # A hook is a shell command that runs on every tool call: dashboard only.
                return self._json({"error": "Change hooks on the dashboard."}, 403)
            if (multi := multi_api.post(path[len("/api/"):], body, chat_id)) is not None:
                return self._json(*multi)
            if path == "/api/select":
                return self._api_select(chat_id, body)
            if path == "/api/sessions":
                return self._api_sessions_create(chat_id, body)
            if path.startswith("/api/sessions/") and path.endswith("/archive"):
                return self._api_session_archive(
                    chat_id, path[len("/api/sessions/"):-len("/archive")], body)
            # "No" to a closing question: nothing to run, just stop the row asking.
            if path.startswith("/api/sessions/") and path.endswith("/dismiss-ask"):
                return self._json({"ok": runner.dismiss_ask(
                    path[len("/api/sessions/"):-len("/dismiss-ask")])})
            if path.startswith("/api/sessions/") and path.endswith("/policy"):
                return self._api_session_policy(
                    chat_id, path[len("/api/sessions/"):-len("/policy")], body)
            if path.startswith("/api/sessions/") and path.endswith("/goal"):
                return self._api_session_goal(
                    chat_id, path[len("/api/sessions/"):-len("/goal")], body)
            if path.startswith("/api/sessions/") and path.endswith("/autocompact"):
                return self._api_session_autocompact(
                    chat_id, path[len("/api/sessions/"):-len("/autocompact")], body)
            if path == "/api/session/settings":
                return self._api_session_settings(chat_id, body)
            if path == "/api/session/profile":
                return self._api_session_profile(chat_id, body)
            if path == "/api/provider/profile":
                sid = (body.get("session_id") or "").strip()
                s = self._owned_session(chat_id, sid) if sid else None
                if sid and not s:
                    return self._json({"error": "not found"}, 404)
                return self._json(*profiles.api_provider(body, s))
            if path.startswith("/api/run/") and path.endswith("/respond"):
                return self._api_run_respond(
                    chat_id, path[len("/api/run/"):-len("/respond")], body)
            if path.startswith("/api/run/") and path.endswith("/interrupt"):
                return self._api_run_interrupt(
                    chat_id, path[len("/api/run/"):-len("/interrupt")], body)
            if path == "/api/run":
                return self._api_run(chat_id, body)
            if path == "/api/server":
                return self._api_server(chat_id, body)
            if path == "/api/files/write":
                return self._api_file_write(chat_id, body)
            if path == "/api/queue":
                return self._api_queue_post(chat_id, body)
            if path == "/api/nextup/refresh":
                from bridge import nextup
                threading.Thread(target=nextup.refresh, args=(chat_id,),
                                 daemon=True).start()
                return self._json(nextup.board(chat_id))
            return self._json({"error": "not found"}, 404)
        except Exception as e:  # noqa: BLE001
            self._safe_500(e)

    def _safe_500(self, e: Exception):
        if not isinstance(e, (BrokenPipeError, ConnectionResetError)):   # a page that hung up isn't a fault
            reports.request_crash("miniapp", self.command, self.path, e)
        try:
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)
        except Exception:  # noqa: BLE001
            pass

    # --- API handlers --------------------------------------------------------
    def _api_state(self, chat_id: int):
        pd = state.project_dir(chat_id)
        self._json({
            "project": {"rel": browser.rel(pd), "name": project_config.name(browser.rel(pd), os.path.basename(pd))} if pd else None,
            "busy": state.any_running(),
            "server": devserver.server_state(pd),
            "permission_mode": config.MINIAPP_PERMISSION_MODE,
            "models": models.get_models(),
            "plugins": integrations.flags(),
        })

    def _api_projects(self, qs):
        relp = (qs.get("dir", [""])[0] or "").strip()
        if relp in ("", "/"):
            cur = config.BASE_PATH
        else:
            cur = os.path.realpath(os.path.join(config.BASE_PATH, relp.lstrip("/")))
        if not browser.within_base(cur) or not os.path.isdir(cur):
            cur = config.BASE_PATH
        real = os.path.realpath(cur)
        # A folder ruled Hidden (bridge/workspaces.py) lists nowhere, here included.
        wsd = workspaces.listing()
        projects = [p for p in browser.list_projects()
                    if workspaces.resolve(p, workspaces.project_folder(p), wsd) != workspaces.HIDDEN]
        self._json({
            "rel": browser.rel(cur),
            "at_base": real == config.BASE_PATH,
            "can_up": real != config.BASE_PATH,
            "dirs": browser.list_dirs(cur),
            "projects": projects,
            # What the dashboard's sidebar draws a project with: its display
            # name, its tile (logo / colour), and the ones hidden from the lists.
            "names": project_config.names(),
            "marks": projectmarks.marks(projects),
            "hidden": project_config.hidden_projects(),
        })

    def _api_project_logo(self, name: str):
        """A project tile's logo (bridge/projectmarks.py), for the CHATS screen.
        Behind init-data like the rest of /api, so the phone fetches it as a
        blob rather than an <img src>; projectmarks.logo only answers to a
        hash-shaped name, so nothing else on disk is reachable through it."""
        got = projectmarks.logo(name)
        if got is None:
            return self._json({"error": "no such logo"}, 404)
        self._send_bytes(got[0], 200, got[1], cache="private, max-age=86400")

    def _api_select(self, chat_id: int, body: dict):
        d = (body.get("dir") or "").strip()
        cand = os.path.realpath(os.path.join(config.BASE_PATH, d.lstrip("/")))
        if not browser.within_base(cand) or not os.path.isdir(cand):
            return self._json({"error": "invalid dir"}, 400)
        state.active[chat_id] = cand
        self._json({"project": {"rel": browser.rel(cand), "name": project_config.name(browser.rel(cand), os.path.basename(cand))}})

    def _api_run(self, chat_id: int, body: dict):
        prompt = (body.get("prompt") or "").strip()
        images = body.get("images") or []
        if not prompt and not images:
            return self._json({"error": "empty prompt"}, 400)
        if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
            return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
        project_path = None
        project = body.get("project")
        if project:
            cand = os.path.realpath(os.path.join(config.BASE_PATH, str(project).lstrip("/")))
            if browser.within_base(cand) and os.path.isdir(cand):
                project_path = cand
        session_id = (body.get("session_id") or "").strip() or None
        profile_id = (body.get("profile_id") or "").strip() or None
        # Checked for the agent this run lands on: the session it would resume,
        # else the profile a fresh one gets (profiles.agent_for).
        proj = browser.rel(project_path or state.project_dir(chat_id))
        err, model, permission_mode, effort = profiles.run_values(
            body.get("model"), body.get("permission_mode"), body.get("effort"),
            profiles.agent_for(store.resolve_session(chat_id, proj, session_id),
                               profile_id, proj))
        if err:
            return self._json({"error": err}, 400)
        ponytail = runner.normalize_ponytail(body.get("ponytail"))
        # Hold a prompt that doesn't belong in the session it would resume; the
        # client re-sends with force=true (or against a fresh session). Before
        # _save_images so a held prompt writes nothing.
        held = relevance.gate(chat_id, project_path, session_id, prompt,
                              bool(body.get("force")))
        if held:
            return self._json(held)
        job_id = uuid.uuid4().hex
        try:
            paths = _save_images(job_id, images) if images else []
        except ValueError as e:
            runner._cleanup_uploads(job_id)
            return self._json({"error": str(e)}, 413)
        job = runner.start_streaming_job(chat_id, prompt, paths, project_path,
                                         job_id=job_id, model=model, effort=effort,
                                         permission_mode=permission_mode,
                                         session_id=session_id, profile_id=profile_id,
                                         origin="miniapp", ponytail=ponytail, sent_by="miniapp")
        if job is None:
            runner._cleanup_uploads(job_id)
            return self._json({"error": "busy"}, 409)
        from bridge import butler
        butler.user_spoke(job.store_session_id, prompt or "(pictures)")
        # The picks this prompt was sent with are the session's now, on every
        # surface. After the start, so the row is the one the run resolved for
        # this chat (a fresh session is created by this very call) — through
        # save_pick, so a pick that matches the bound profile follows it
        # instead of pinning an override.
        s = store.get_session(job.store_session_id) or {"id": job.store_session_id}
        for field, value in (("model", model), ("permission_mode", permission_mode),
                             ("effort", effort)):
            profiles.save_pick(s, field, value)
            s = store.get_session(job.store_session_id) or s
        self._json({"job_id": job.id, "session_id": job.store_session_id})

    def _owned_job(self, chat_id: int, job_id: str):
        """Fetch a job only if it belongs to this chat. On the public miniapp,
        another allowed user must not poll/answer/interrupt someone else's run."""
        job = runner.get_job(job_id)
        if not job or job.chat_id != chat_id:
            return None
        return job

    def _api_run_poll(self, chat_id: int, job_id: str, qs):
        try:
            cursor = int(qs.get("cursor", ["0"])[0])
        except ValueError:
            cursor = 0
        job = self._owned_job(chat_id, job_id)
        if not job:
            return self._json({"error": "not found"}, 404)
        self._json(job.snapshot(cursor))

    def _api_history(self, chat_id: int, qs):
        native.refresh(chat_id)            # surface VSCode sessions in the history view
        archived = qs.get("archived", ["0"])[0] == "1"
        self._json({"sessions": profiles.history(chat_id, include_archived=archived)})

    def _api_running(self, chat_id: int):
        self._json(runner.running_snapshot(chat_id))

    def _agents_session(self, chat_id: int, qs):
        sid = qs.get("session", [""])[0]
        s = store.get_session(sid) if sid else None
        if not s or s["chat_id"] != chat_id:
            return None
        return s

    def _api_agents(self, chat_id: int, qs):
        s = self._agents_session(chat_id, qs)
        if not s:
            return self._json({"error": "not found"}, 404)
        self._json(agents.session_agents(s))

    def _api_agent_activity(self, chat_id: int, qs):
        s = self._agents_session(chat_id, qs)
        if not s:
            return self._json({"error": "not found"}, 404)
        try:
            cursor = int(qs.get("cursor", ["0"])[0])
        except ValueError:
            cursor = 0
        self._json(agents.agent_activity(s, qs.get("agent", [""])[0], cursor,
                                          qs.get("workflow", [""])[0] or None))

    @once.build()
    def _api_sessions_list(self, chat_id: int, qs):
        native.refresh(chat_id)            # surface VSCode sessions started since last poll
        project = (qs.get("project", [""])[0] or "").strip()
        rows = (store.list_sessions(chat_id, project) if project
                else store.list_sessions_all(chat_id))    # no project -> all sessions
        # Sessions of a since-deleted dir (e.g. a removed worktree checkout)
        # stay out of the lists; their transcripts remain viewable by id.
        # Plugin-worker sessions are exempt (their workdir may be BASE_PATH
        # itself, whose rel "/" is never a project) — see dashboard/server.py.
        exists, gone = functools.cache(browser.project_exists), functools.cache(browser.gone)
        rows = [r for r in rows if integrations.is_plugin_origin(r.get("origin"))
                or exists(r["project"]) or gone(r["project"])]
        wsd = workspaces.listing()          # a folder ruled Hidden lists nowhere
        rows = [r for r in rows if workspaces.row_workspace(r, wsd) != workspaces.HIDDEN]
        dt = store.default_disabled_tools()
        self._json({"sessions": [_session_brief(s, dt, gone) for s in rows]})

    def _api_sessions_create(self, chat_id: int, body: dict):
        project = (body.get("project") or "").strip()
        # An explicit cwd wins over the project dir, so a session split off from a
        # worktree session runs on that worktree's branch instead of landing in the
        # main checkout (mirrors the dashboard's /local/sessions).
        cand = [os.path.realpath(p) for p in
                ((body.get("cwd") or "").strip(),
                 os.path.join(config.BASE_PATH, project.lstrip("/"))) if p]
        cwd = next((p for p in cand if browser.within_base(p) and os.path.isdir(p)),
                   state.project_dir(chat_id))
        # The project's default profile, with no seeded mode (as the dashboard's).
        pid = profiles.project_default(project)
        if body.get("butler"):
            from bridge import butler
            if (why := butler.refusal({"id": "", "origin": "miniapp"})):
                return self._json({"error": why}, 400)
        s = store.create_session(chat_id, project, origin="miniapp", cwd=cwd,
                                 permission_mode=None if pid else config.NEW_SESSION_PERMISSION_MODE,
                                 profile_id=pid)
        s = _pre_title(s, body.get("title"))
        if body.get("butler"):   # a Butler chat (bridge/butler.py), picked on the new-chat screen
            from bridge import butler
            butler.elevate(s, by="you")
            butler.placeholder(s)
            s = store.get_session(s["id"]) or s
        self._json({"session": _session_brief(s)})

    def _api_session_get(self, chat_id: int, rest: str, qs):
        sid = rest.split("/")[0]
        s = store.get_session(sid)
        if not s or s["chat_id"] != chat_id:
            return self._json({"error": "not found"}, 404)
        if rest.endswith("/breakdown"):
            from bridge import attribution
            return self._json(attribution.breakdown(sid))
        try:
            cursor = int(qs.get("cursor", ["0"])[0])
        except ValueError:
            cursor = 0
        butler_activity.pull(s, wait=0 if cursor else 1)
        self._json(transcript_for(s, cursor,
                                  tail=_qs_int(qs, "tail"), before=_qs_int(qs, "before")))

    def _api_session_archive(self, chat_id: int, sid: str, body: dict):
        s = store.get_session(sid)
        if not s or s["chat_id"] != chat_id:
            return self._json({"error": "not found"}, 404)
        from bridge import limits
        store.archive(sid)
        limits.cancel(sid)          # or it goes on by itself, unseen, once its limit resets
        self._json({"ok": True})

    def _api_session_policy(self, chat_id: int, sid: str, body: dict):
        """Set what a usage-limit death does to this session (ask/auto/wait);
        null clears back to the configured default."""
        from bridge import ladder
        s = store.get_session(sid)
        if not s or s["chat_id"] != chat_id:
            return self._json({"error": "not found"}, 404)
        if profiles.claude_only_refusal(s, "policy"):
            return self._json({"error": profiles.claude_only_refusal(s, "policy")}, 409)
        policy = body.get("policy") or None
        if policy is not None and policy not in ladder.POLICIES:
            return self._json({"error": f"policy must be one of {ladder.POLICIES}"}, 400)
        store.set_fallback_policy(sid, policy)
        self._json({"ok": True, "fallback_policy": policy})

    def _api_session_autocompact(self, chat_id: int, sid: str, body: dict):
        """Set the window size at which this session auto-compacts; null leaves
        claude's own default. Takes effect on the next turn."""
        s = store.get_session(sid)
        if not s or s["chat_id"] != chat_id:
            return self._json({"error": "not found"}, 404)
        if profiles.claude_only_refusal(s, "autocompact"):
            return self._json({"error": profiles.claude_only_refusal(s, "autocompact")}, 409)
        ok, value = normalize_autocompact(body.get("autocompact"))
        if not ok:
            return self._json({"error": "autocompact must be 'auto' or 100000-1000000"}, 400)
        store.set_autocompact(sid, value)
        self._json({"ok": True, "autocompact": value})

    def _api_session_settings(self, chat_id: int, body: dict):
        """A model/mode pick for a session: saved, and applied to its running
        turn (save_run_settings)."""
        s = self._owned_session(chat_id, (body.get("session_id") or "").strip())
        if not s:
            return self._json({"error": "not found"}, 404)
        self._json(*save_run_settings(s, body))

    def _api_profiles(self, chat_id: int):
        self._json(profiles.api_list())

    def _api_session_profile(self, chat_id: int, body: dict):
        """Bind (or "" unbind) a session's profile (profiles.bind)."""
        s = self._owned_session(chat_id, (body.get("session_id") or "").strip())
        if not s:
            return self._json({"error": "not found"}, 404)
        # A chat on a paired node picks among that node's profiles (node_run.bind_profile).
        out, code = _node_run.bind_profile(s, body.get("profile_id")) or \
            profiles.bind(s, body.get("profile_id"), str(body.get("scope") or "whole"))
        if code == 200:
            out["session"] = _session_brief(store.get_session(s["id"]))
        self._json(out, code)

    def _api_run_respond(self, chat_id: int, job_id: str, body: dict):
        """Answer a pending permission (Allow/Deny) or AskUserQuestion for a job."""
        job = self._owned_job(chat_id, job_id)
        if not job:
            return self._json({"error": "not found"}, 404)
        request_id = (body.get("request_id") or "").strip()
        if not request_id:
            return self._json({"error": "missing request_id"}, 400)
        behavior = "deny" if body.get("behavior") == "deny" else "allow"
        note = (body.get("message") or "").strip()[:4000] if behavior == "deny" else ""
        ok = job.respond(request_id, behavior=behavior, answers=body.get("answers"), message=note or None)
        if not ok:
            return self._json({"error": "no such pending request"}, 409)
        from bridge import butler
        if words := butler.typed(body.get("answers"), note):
            butler.user_spoke(job.store_session_id, words)
        try:
            cursor = int(body.get("cursor") or 0)
        except (ValueError, TypeError):
            cursor = 0
        self._json({**job.snapshot(cursor), "noted": bool(note) and job.takes_notes})

    def _api_run_interrupt(self, chat_id: int, job_id: str, body: dict):
        """Stop a running turn. The session is preserved, so the next message
        resumes the conversation."""
        job = self._owned_job(chat_id, job_id)
        if not job:
            return self._json({"error": "not found"}, 404)
        if not job.interrupt():
            return self._json({"error": "not running"}, 409)
        try:
            cursor = int(body.get("cursor") or 0)
        except (ValueError, TypeError):
            cursor = 0
        self._json(job.snapshot(cursor))

    def _api_server(self, chat_id: int, body: dict):
        pd = state.project_dir(chat_id)
        action = body.get("action", "start")
        if action == "stop":
            msg = devserver.stop_server(pd)
        else:
            cmd = ((body.get("cmd") or "").strip()
                   or project_config.run_cmd(state.project_key(chat_id))
                   or config.START_CMD)
            msg = devserver.start_server(cmd, pd)
        self._json({"server": devserver.server_state(pd), "message": msg})

    def _api_file_write(self, chat_id: int, body: dict):
        """Save an edit from the Mini App's file view. git.write_file rejects
        anything outside the project, so a crafted path can't escape it."""
        content = body.get("content")
        if not isinstance(content, str):
            return self._json({"error": "content must be a string"}, 400)
        ok, res = git.write_file(state.project_dir(chat_id),
                                 str(body.get("path") or ""), content)
        self._json({"ok": ok, "path": res} if ok else {"error": res}, 200 if ok else 400)

    # --- queue / next up / goal (the WORK tab + the chat's goal pill) --------
    def _api_session_goal(self, chat_id: int, sid: str, body: dict):
        """/goal typed in the Mini App's composer: an objective sets the goal (and
        starts on it when nothing runs), a blank one clears it — goals.set_by_user,
        the same as the dashboard and the bot."""
        s = self._owned_session(chat_id, sid)
        if not s:
            return self._json({"error": "not found"}, 404)
        goal, refusal = goals.set_by_user(s, body.get("objective") or "")
        if refusal:
            return self._json({"error": refusal}, 409)
        self._json({"ok": True, "goal": goals.brief(goal)})

    def _api_git_level(self, chat_id: int, sid: str, body: "dict | None"):
        """The run settings' GIT row (bridge/gitlevel.py), as the dashboard's session
        popover has it: the level in force for this chat and each scope's pick. A
        POST sets this chat's or its project's level ({scope, level}, null clears);
        the key comes from the session, never the phone. This machine's own level
        stays on the dashboard."""
        s = self._owned_session(chat_id, sid)
        if not s:
            return self._json({"error": "not found"}, 404)
        project = s.get("project") or None
        if body is not None:
            scope = body.get("scope")
            key = sid if scope == "chat" else project if scope == "project" else None
            if not key:
                return self._json({"error": "scope must be chat or project"}, 400)
            try:
                gitlevel.put(scope, key, body.get("level"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            from bridge import butler, node_run
            if scope == "chat":
                butler.sync_levels(sid)        # a Butler's pick holds for its tasks
            node_run.push_git_level()          # a turn on a paired node holds it from its next command
        return self._json({**gitlevel.state(sid, project), "project_key": project})

    def _api_dictation(self, verb: str, body):
        """Voice input (bridge/dictation.py) for the message box, in the shapes of the
        dashboard's routes. This computer's key and limits, whatever machine the chat runs on,
        and always batch: the user's live setting is the dashboard's. No verb "" but the read,
        so neither the key nor a setting can be changed from a phone, and the state is the one
        without the key's last characters."""
        from bridge import dictation as d
        try:
            if not verb:
                return self._json(d.state(private=False))
            if verb == "transcribe":
                size = self.headers.get("Content-Length") or ""
                n = int(size) if size.isascii() and size.isdigit() else 0
                if not 0 < n <= (d.LENT_S + 1) * d.BYTES_PER_S:
                    self.close_connection = True
                    raise d.DictationError("too_long", "That recording is empty or too long.", 413)
                q = parse_qs(urlparse(self.path).query)
                pcm = self.rfile.read(n)
                if len(pcm) != n:       # a phone's connection broke: half a recording isn't one
                    raise d.DictationError("cut", "Only part of the recording arrived.", 400)
                got = d.transcribe((q.get("id") or [""])[0], pcm, q.get("clean") == ["1"])
                return self._json({**got, "usage": d.usage()})
            if not isinstance(body, dict):
                raise d.DictationError("bad", "Expected an object", 400)
            rid = body.get("id") or ""
            if verb == "finish":
                return self._json({"usage": d.finish(rid, body.get("seconds"), body.get("left") is True)})
            if not isinstance(rid, str):
                raise d.DictationError("bad", "That isn't an id for a recording", 400)
            # `lent` holds one recording to LENT_S: more wouldn't fit an upload through the tunnel (100 MB).
            return self._json(d.start(body.get("clean") is True, {"live": False}, rid, lent=True,
                                      edit=body.get("edit") is True))
        except d.DictationError as e:
            return self._json(e.body(), e.status)

    def _owned_session(self, chat_id: int, sid: str):
        s = store.get_session(sid) if sid else None
        return s if s and s["chat_id"] == chat_id else None

    def _api_attachment(self, p: str):
        """Serve one screenshot a tool handed back, so the phone shows the image
        instead of nothing (the dashboard has served these from /local/attachment
        for a while). Confined to UPLOAD_DIR — the only paths _save_result_images
        writes — so nothing else on disk is readable through it. A run deletes its
        uploads when it ends, so a miss is normal and the card just drops the
        image."""
        up = os.path.realpath(config.UPLOAD_DIR)
        fp = os.path.realpath(p or "")
        ctype = mimetypes.guess_type(fp)[0] or ""
        if (not fp.startswith(up + os.sep) or not os.path.isfile(fp)
                or not ctype.startswith(_SERVABLE)):
            return self._json({"error": "not found"}, 404)
        with open(fp, "rb") as f:
            self._send_bytes(f.read(), 200, ctype, cache="private, max-age=300")

    def _api_commands(self, chat_id: int):
        """What `/` offers in the composer, for the chat's active project."""
        from bridge import commands
        self._json({"commands": commands.available(state.project_dir(chat_id))})

    def _api_queue_get(self, chat_id: int):
        """Every queue of this chat that still holds something. The phone's WORK
        tab lists prompts across chats, so it asks for all of them at once."""
        from bridge import queue_manager
        out = []
        for sid in queue_manager.sessions():
            s = self._owned_session(chat_id, sid)
            if not s:
                continue
            snap = queue_manager.snapshot(sid)
            out.append({**snap, "title": s.get("title"), "project": s.get("project")})
        self._json({"queues": out})

    def _api_queue_post(self, chat_id: int, body: dict):
        from bridge import queue_manager
        op = (body.get("op") or "").strip()
        sid = (body.get("session_id") or "").strip()
        s = self._owned_session(chat_id, sid)
        if not s:
            return self._json({"error": "not found"}, 404)
        if op == "enqueue":
            prompt = (body.get("prompt") or body.get("text") or "").strip()
            if not prompt:
                return self._json({"error": "empty prompt"}, 400)
            # No model or mode: a queued prompt runs on the session's when it
            # starts, so a pick made while it waits still applies.
            _ok, _model, effort = normalize_model_effort(None, body.get("effort"))
            images = body.get("images") or []
            if not isinstance(images, list) or len(images) > config.UPLOAD_MAX_COUNT:
                return self._json({"error": f"too many images (max {config.UPLOAD_MAX_COUNT})"}, 413)
            project = os.path.realpath(
                os.path.join(config.BASE_PATH, str(s.get("project") or "").lstrip("/")))
            run_job_id = uuid.uuid4().hex
            try:
                paths = _save_images(run_job_id, images) if images else []
            except ValueError as e:
                runner._cleanup_uploads(run_job_id)
                return self._json({"error": str(e)}, 413)
            queue_manager.enqueue(
                sid, text=prompt, prompt=prompt, images=paths, model=None, effort=effort,
                permission_mode=None,
                width=0, sel=[], surface="miniapp", chat_id=chat_id,
                project=project if browser.within_base(project) else None,
                run_job_id=run_job_id, sent_by="miniapp")
            from bridge import butler
            butler.user_spoke(sid, prompt)
        elif op in ("pause", "resume", "clear_done", "clear_updates"):
            getattr(queue_manager, op)(sid)
        elif op == "rewrite":
            return self._json(*queue_manager.edit_request(sid, body))
        elif op in ("remove", "bump", "cancel", "retry"):
            item_id = (body.get("item_id") or "").strip()
            if not item_id:
                return self._json({"error": "item required"}, 400)
            why = getattr(queue_manager, op)(sid, item_id)
            if isinstance(why, queue_manager.Unsent):
                return self._json({"error": why, "why": "pictures", **queue_manager.snapshot(sid)}, 409)
            if why == "automatic":
                return self._json({"error": "That's a Butler update: Mystical queued it for the Butler, and it "
                                            "goes there by itself.", "why": "automatic"}, 409)
        else:
            return self._json({"error": "unknown queue op"}, 404)
        self._json(queue_manager.snapshot(sid))

    def _api_goal(self, chat_id: int, qs):
        """The session's objective, for the chat header's goal strip (the model
        owns the verdict — see goals.py)."""
        s = self._owned_session(chat_id, qs.get("session", [""])[0])
        if not s:
            return self._json({"error": "not found"}, 404)
        self._json({"goal": goals.brief(goals.get(s["id"])), "max_iter": goals.MAX_ITER})

    # --- static (SPA) --------------------------------------------------------
    def _serve_static(self, path: str):
        if path in ("", "/"):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB_DIR, path.lstrip("/")))
        if fp != WEB_DIR and not fp.startswith(WEB_DIR + os.sep):
            return self._send_bytes(b"forbidden", 403, "text/plain")
        cache = "no-cache"
        if not os.path.isfile(fp):
            fp = os.path.join(WEB_DIR, "index.html")  # SPA fallback
            if not os.path.isfile(fp):
                return self._send_bytes(
                    b"Mini App not built. Run: "
                    b"npm --prefix bridge/miniapp/web ci && "
                    b"npm --prefix bridge/miniapp/web run build",
                    503, "text/plain")
        else:
            if "/assets/" in path:
                cache = "public, max-age=31536000, immutable"
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        with open(fp, "rb") as f:
            self._send_bytes(f.read(), 200, ctype, cache=cache)


_httpd: ThreadingHTTPServer | None = None


def web_built() -> bool:
    return os.path.isfile(os.path.join(WEB_DIR, "index.html"))


def start() -> ThreadingHTTPServer:
    """Start the HTTP server thread on 127.0.0.1:MINIAPP_PORT."""
    global _httpd
    os.makedirs(config.UPLOAD_DIR, exist_ok=True)
    _httpd = ThreadingHTTPServer(("127.0.0.1", config.MINIAPP_PORT), Handler)
    threading.Thread(target=_httpd.serve_forever, daemon=True).start()
    return _httpd


def stop():
    global _httpd
    if _httpd is not None:
        _httpd.shutdown()
        _httpd = None
