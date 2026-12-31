"""Following a spin-off: the chat that spun work off hears back when it ends, stalls or asks.

GLOSSARY: Spin-off; ADR 0007. A card's START opens each row's session in its own project
(bridge/spinoffs.py, bridge/worklist.py _launch), and that session carries `spun_from`
({session, keys, card}) back to the chat whose card started it. Before this, nothing flowed
back: the source chat heard "started" once (spinoffs.pop_line) and then had to dig through
bridge.db and transcripts by hand to answer "what's the update?". The user picked "wake up and
check" (2026-12-11): the source chat keeps tracking what it spun off.

Three readers, one set of facts (`facts`): per child, its title, project, state (working, needs
you, parked on a limit, done, failed), branch and checkout, commits ahead of the base branch, its
PR and checks (gh), and the tail of its last message.

- The follow turn (`turn_ended`, `asked`): when a child's turn ends and nothing carries it on (a
  flow's next step or a goal's next turn does), or it parks on a limit, or it raises an Ask, ONE
  short turn is queued in the source chat, debounced (DEBOUNCE_S) so children finishing close
  together make one turn. It is an ordinary queued turn (sent_by mystical:spinoff-follow): it
  waits behind the chat's own turn and parks on a usage limit like any other. Its prompt has the
  facts and asks the agent to check them (own branch? not the default branch? checks green? what
  does it ask?) and tell the user in a line per child. Off per card (`spinoffs` card `follow`).
- The live card (spinoffs._row_view): a started row's state, branch, PR and last line.
- spinoff_status, a tool: the same facts, so the agent answers from them, not from bridge.db.

Why the source chat's agent and not a template: "done" from the bridge means the turn ended; only
an agent can tell whether a branch it never saw holds the work, a red check matters, or a question
is the user's to answer. Why not every turn end: a flow chains turns (paths, goals, council), and a
wake per step would bury the chat; only a stop that a person would want to hear about counts.

Not built: the pending set and the told-already memory are this process's; a restart inside the
debounce window drops that follow-up, and the next stop of the same child tells it again. A
child's own children don't climb two levels at once: each chat follows its own spin-offs.
Best-effort throughout: nothing here raises into a turn's end. Stdlib only.
"""

import json
import os
import re
import subprocess
import sys
import threading
import time

from bridge import butler_quiet, store

DEBOUNCE_S = 45.0
PR_TTL = 90.0
TAIL = 1200        # characters of the child's last message in the follow prompt
LINE = 200         # ...and on the card
SENT_BY = "mystical:spinoff-follow"
_lock = threading.Lock()
_pending: "dict[str, set]" = {}     # source session -> children to tell about
_timers: "dict[str, threading.Timer]" = {}
_told: "dict[str, tuple]" = {}      # child -> what was told last, so one stop is told once
_asks: "dict[str, str]" = {}        # child -> what its open Ask asks
_prs: "dict[tuple, tuple]" = {}     # (cwd, branch, head) -> (at, pr or None)
_pr_busy: set = set()


def spun(s: "dict | None") -> dict:
    """The {session, keys, card} a spin-off's session carries; {} for any other session."""
    raw = (s or {}).get("spun_from")
    if isinstance(raw, dict):
        return raw
    try:
        got = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return got if isinstance(got, dict) and got.get("session") else {}


# ------- the facts ----------------------------------------------------------------

def _git(cwd: str, *args: str) -> str:
    from bridge import git
    rc, out, _ = git._run(cwd, *args)  # noqa: SLF001
    return out.strip() if rc == 0 else ""


def _checks(rollup) -> dict:
    """{passed, failed, pending} of a PR's statusCheckRollup."""
    out = {"passed": 0, "failed": 0, "pending": 0}
    for c in rollup or []:
        verdict = str(c.get("conclusion") or c.get("state") or "").upper()
        if verdict in ("SUCCESS", "NEUTRAL", "SKIPPED"):
            out["passed"] += 1
        elif verdict in ("FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"):
            out["failed"] += 1
        else:
            out["pending"] += 1
    return out


def _gh_pr(cwd: str, branch: str) -> "dict | None":
    try:
        p = subprocess.run(["gh", "pr", "view", branch, "--json", "number,url,state,isDraft,statusCheckRollup"],
                           cwd=cwd, capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None
    if p.returncode != 0:
        return None
    try:
        d = json.loads(p.stdout)
    except ValueError:
        return None
    return {"number": d.get("number"), "url": d.get("url") or "", "state": str(d.get("state") or "").lower(),
            "draft": bool(d.get("isDraft")), "checks": _checks(d.get("statusCheckRollup"))}


def _pr(cwd: str, branch: str, head: str, wait: bool) -> "dict | None":
    """The branch's PR, cached PR_TTL per head commit. wait=False never blocks: a miss is looked up
    in a thread and shows on the next read (the card is polled, gh can take seconds)."""
    key = (cwd, branch, head)
    hit = _prs.get(key)
    if hit and time.time() - hit[0] < PR_TTL:
        return hit[1]

    def look() -> None:
        try:
            _prs[key] = (time.time(), _gh_pr(cwd, branch))
        finally:
            _pr_busy.discard(key)
    if wait:
        look()
        return _prs[key][1]
    if key not in _pr_busy:
        _pr_busy.add(key)
        threading.Thread(target=look, daemon=True).start()
    return hit[1] if hit else None


def _state(sid: str, chat_id, last: dict, live: "dict | None") -> str:
    """working, needs (an Ask or a stop only you can clear), parked (a usage limit), done or failed."""
    from bridge import limits
    if live is None:
        from bridge import runner
        live = runner.bridge_status(chat_id).get(sid) or {}
    st = live.get("state")
    if st in ("awaiting", "asking", "credits"):
        return "needs"
    if parked := live if st == "parked" else limits.parked().get(sid):      # a lost connection is tried again in minutes
        return "working" if parked.get("kind") == "server" else "parked"
    if st in ("working", "background", "waiting", "checking", "live"):
        return "working"
    if not last or last.get("status") == "running":
        return "working"
    return "failed" if last.get("status") == "error" else "done"


def _tail(text: str, n: int) -> str:
    text = (text or "").strip()
    return text if len(text) <= n else "…" + text[-n:].lstrip()


def facts(sid: str, wait: bool = True, live: "dict | None" = None) -> "dict | None":
    """One spin-off as it stands. wait=False (the card) never waits on gh. `live` is the session's
    entry of the status map when the caller has it."""
    from bridge import git
    s = store.get_session(sid)
    if not s:
        return None
    last = store.last_turn(sid) or {}
    said = last.get("result") or ""
    if last.get("sent_by") == butler_quiet.FOLLOW_SENT_BY:    # one that became a Butler
        said = butler_quiet.strip(said)
    state = _state(sid, s.get("chat_id"), last, live)
    cwd = s.get("work_cwd") or s.get("cwd") or ""
    out = {"session": sid, "title": s.get("title") or "", "project": s.get("project") or "", "state": state,
           "turn": last.get("status") or "", "cwd": cwd, "branch": "", "base": "", "ahead": None,
           "own_checkout": None, "pr": None, "asks": _asks.get(sid, "") if state == "needs" else "",
           "last": _tail(said, TAIL), "line": "", "outcome": (last.get("outcome") or {}).get("label", "")
           if isinstance(last.get("outcome"), dict) else ""}
    lines = [x for x in out["last"].splitlines() if x.strip()]
    out["line"] = _tail(lines[-1].strip(), LINE) if lines else ""
    if cwd and os.path.isdir(cwd):
        try:
            branch = git.current_branch_cached(cwd)
            main = git.main_checkout(cwd) or cwd
            base = git.default_branch(main)
            head = _git(cwd, "rev-parse", "HEAD")
            ahead = _git(cwd, "rev-list", "--count", f"{base}..HEAD") if base and branch and branch != base else ""
            out.update(branch=branch, base=base, ahead=int(ahead) if ahead.isdigit() else (0 if branch == base else None),
                       own_checkout=os.path.realpath(cwd) != os.path.realpath(main))
            if branch and branch != base:
                out["pr"] = _pr(cwd, branch, head, wait)
        except Exception as e:  # noqa: BLE001 — a repo git can't read leaves the rest
            print(f"[spinoff_follow] git at {cwd}: {e!r}", file=sys.stderr)
    return out


def children(source: str) -> list:
    """Every session spun off from `source`, oldest first."""
    return [x for x in (facts(sid, wait=False) for sid in store.spun_off_from(source)) if x]


# ------- telling the source chat -------------------------------------------------

_WORD = {"working": "still working", "needs": "needs the user", "parked": "parked on a usage limit",
         "done": "its turn ended", "failed": "its turn failed"}


def describe(f: dict) -> str:
    """One child, as the follow prompt and the tool say it."""
    head = f"“{f['title'] or f['session'][:8]}” in {os.path.basename((f['project'] or '').rstrip('/')) or 'a chat'}: {_WORD.get(f['state'], f['state'])}"
    if f.get("asks"):
        head += f". It asks: {f['asks'][:600]}"
    if f.get("outcome") and f["state"] == "failed":
        head += f" ({f['outcome']})"
    bits = [f"session {f['session']}"]   # whole: the dashboard reads it to tag the answer (lib/spinsource followed)
    if f.get("branch"):
        where = "its own worktree" if f.get("own_checkout") else "the project's main checkout"
        on = f"branch {f['branch']}" + (f" (the default branch, {f['base']})" if f["branch"] == f.get("base") else "")
        bits.append(f"{on} in {where}, {f['cwd']}")
        if f.get("ahead") is not None and f["branch"] != f.get("base"):
            bits.append(f"{f['ahead']} commit{'s' if f['ahead'] != 1 else ''} ahead of {f['base']}")
    elif f.get("cwd"):
        bits.append(f"in {f['cwd']}, no branch read")
    pr = f.get("pr")
    if pr:
        c = pr["checks"]
        checks = ", ".join(f"{n} {k}" for k, n in c.items() if n) or "no checks"
        bits.append(f"PR #{pr['number']} {pr['state']}{' draft' if pr.get('draft') else ''} ({checks}) {pr['url']}")
    elif f.get("branch") and f["branch"] != f.get("base"):
        bits.append("no PR")
    said = f"\n   Its last message ends: {f['last']}" if f.get("last") else ""
    return f"{head}\n   " + " · ".join(bits) + said


def prompt(rows: list) -> str:
    listed = "\n\n".join(f"{i}. {describe(f)}" for i, f in enumerate(rows, 1))
    return (f"[mystical] {'A spin-off' if len(rows) == 1 else f'{len(rows)} spin-offs'} from this chat stopped:\n\n{listed}\n\n"
            "Check each against what it was for: is it on its own branch and worktree, not the default branch or a shared "
            "checkout? Are its tests and checks green? If it waits on the user, what for? Then tell the user in one short line "
            "per spin-off, like “done on branch X, PR #N, checks green” or “blocked: it asks Y”, and flag anything off. "
            "Don't do its work here. spinoff_status gives the same facts fresh.")


def _following(source: str, card: str) -> bool:
    from bridge import spinoffs
    try:
        c = next((c for c in spinoffs._load(source)["cards"] if c.get("id") == card), None)  # noqa: SLF001
    except Exception:  # noqa: BLE001 — no card file: nothing turned it off
        return True
    return not c or c.get("follow", True) is not False


def _queue(child: str, why: str) -> None:
    s = store.get_session(child)
    came = spun(s)
    source = came.get("session") or ""
    if not source or source == child or not _following(source, str(came.get("card") or "")):
        return
    with _lock:
        _pending.setdefault(source, set()).add(child)
        if source not in _timers:
            t = threading.Timer(DEBOUNCE_S, _fire, args=(source,))
            t.daemon = True
            _timers[source] = t
            t.start()
    print(f"[spinoff_follow] {child[:8]} {why}: {source[:8]} hears in {DEBOUNCE_S:.0f}s", file=sys.stderr)


def turn_ended(job, resumed: bool) -> None:
    """A turn's end. A spin-off's turn that nothing carries on (or that parked on a limit) is news
    for the chat it came from. One you stopped isn't: you were there."""
    try:
        sid = job.store_session_id
        if not sid or job.interrupted:
            return
        if resumed:
            from bridge import limits
            if sid not in limits.parked():
                return
        _asks.pop(sid, None)
        _queue(sid, "stopped")
    except Exception as e:  # noqa: BLE001 — nothing raises into a turn's end
        print(f"[spinoff_follow] turn_ended: {e!r}", file=sys.stderr)


def asked(sid: "str | None", body: str) -> None:
    """A spin-off raised an Ask (a question or an approval) mid-turn."""
    try:
        if sid:
            _asks[sid] = " ".join(str(body or "").split())[:600] or "a question"
            _queue(sid, "asks")
    except Exception as e:  # noqa: BLE001
        print(f"[spinoff_follow] asked: {e!r}", file=sys.stderr)


def _fire(source: str) -> None:
    with _lock:
        kids = _pending.pop(source, set())
        _timers.pop(source, None)
    try:
        src = store.get_session(source)
        from bridge import wakes
        if not src or src.get("archived") or not kids or wakes.still(source):   # a cancelled task follows nothing
            return
        rows, marks = [], {}
        for child in sorted(kids):
            f = facts(child, wait=True)
            if not f or f["state"] == "working":    # carried on since: its next stop tells it
                continue
            mark = (f["state"], f["turn"], f.get("asks"), (store.last_turn(child) or {}).get("id"))
            if _told.get(child) == mark:
                continue
            rows.append(f)
            marks[child] = mark
        if not rows:
            return
        from bridge import queue_manager
        text = prompt(rows)
        names = ", ".join(f"“{f['title'] or f['session'][:8]}”" for f in rows)
        queue_manager.enqueue(source, text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                              width=None, sel=[], surface="carry-on", chat_id=src["chat_id"],
                              project=src.get("cwd") or src.get("project") or "", sent_by=SENT_BY, cause="",
                              sent_why=f"the spin-off{'s' if len(rows) > 1 else ''} {names} stopped, and this chat follows them")
        _told.update(marks)
        if wakes.still(source):
            wakes.clear(source)
    except Exception as e:  # noqa: BLE001 — a timer thread: said, never raised
        print(f"[spinoff_follow] fire {source[:8]}: {e!r}", file=sys.stderr)


# ------- the tool ------------------------------------------------------------------

_STATUS_WORD = re.compile(r"^(working|needs|parked|done|failed)$")


def tool(s: dict, a: dict) -> str:
    """spinoff_status: every spin-off of this chat, or the ones whose title or session matches `which`."""
    want = str((a or {}).get("which") or "").strip().lower()
    sids = store.spun_off_from(s["id"])
    if not sids:
        return "Nothing has been spun off from this chat and started yet."
    rows = []
    for sid in sids:
        f = facts(sid, wait=True)
        if f and (not want or want in f["title"].lower() or sid.startswith(want)
                  or (_STATUS_WORD.match(want) and f["state"] == want)):
            rows.append(f)
    if not rows:
        return f"No spin-off of this chat matches “{want}”."
    return "\n\n".join(f"{i}. {describe(f)}" for i, f in enumerate(rows, 1))
