"""The council: reviewers rate the work a push would send (1-10) and list
findings; the session that wrote the code fixes them until the score passes.

This module owns all of it: settings, what a push would send, the reviewer
seats, merging their findings, and the round loop with the tab's actions.
Spec: docs/superpowers/specs/council-tab.md.

Design choices (the why):
- Reviewers are accounts (2026-11-17): each Claude login and each Codex, Gemini,
  Kimi and opencode account has its own switch, keyed "<agent>:<account>" (a
  Claude slot; "" for an agent's machine login), so two Claude logins can read the
  same round. There is no "the session's own login" reviewer: the settings name
  exactly who reads. The two old switches moved once, and are saved: Claude's to
  the login new sessions start on, Codex's to its first account. Any account
  added later starts off, and removing one drops its switch, since a new login
  can take a removed one's Claude slot.
- A reviewer whose account is out of usage, signed out or not installed sits
  the round out with its reason (by its tokens and last usage reading, never a
  new one), and never moves to another account: the round is who you picked.
  Each runs its agent's default model and effort; there is no picker per row.
- Kimi may review although Kimi Code's terms call a subscription "for interactive
  use only": the user's explicit choice on 2026-11-17, made knowing that. Revisit
  it if Moonshot enforces that line.
- Client code stays with Claude: an outside agent reads only the projects listed
  for it (projects[agent]; Codex's old list carried over), Claude logins read all.
- One rubric prompt with a JSON answer serves every seat, so their scores share
  a scale. `/code-review` and Codex's `/review` give free text or their own format.
- Merging is code, no chairman model: two findings are the same when they share
  a file and their lines are within NEAR (or, with no line, the same title).
  Severity is the higher of the two.
- A must finding blocks a pass only when more than half of the reviewers that
  answered flag it (1 of 1, 2 of 2, 2 of 3, 3 of 4): one reviewer's hunch can't
  hold a push hostage, and with many no lone holdout waves one through. The
  score is the plain average of those that answered. Prompts say "2 of 3", not
  who: a key means nothing to the session.
- The fix turn objects to a wrong finding on its own line, "N. NO: <why>".
- State is one JSON column, sessions.council, like sessions.goal.

- Reviewers are read-only and get the diff in the prompt: Claude runs in plan
  mode with no pack; every outside agent over ACP with every permission request
  denied, in an asking mode its live session must take before the prompt goes
  (run_turn's "must"), never the default it falls back to: Codex's read-only
  mode (bridge/providers.py), Gemini's and Kimi's "default". opencode asks
  by its preset's OPENCODE_PERMISSION instead. One whose mode won't take hold
  sends no prompt and sits the round out. A watchdog owns hangs, since ACP's
  session/prompt has no timeout of its own.
- What a push would send is base..HEAD plus uncommitted and untracked work. The
  base is the upstream; with none, the local default branch, then origin's: a
  worktree branch's own commits are what its session wrote, and local master
  may be far ahead of origin. On the default branch itself, origin's first.
- A diff over DIFF_CAP drops whole-file sections, never cuts one mid-file, and
  names what it left out so the reviewer knows its view is partial. The cap
  counts bytes and each list in the prompt shows its first 50: the Claude seat
  gets the prompt as one argv string, which Linux caps at 128 KiB.
- A flow's review passes its Base branch (git.base_branch): the work since the
  branch left it, never what a push would send (ADR 0008). The tab passes none.
  Those commits can be on the upstream already: the reviewers see them marked
  (pushed) and are told not to flag their messages, and the fix prompt names the
  base, so a session isn't asked to reword what only a force-push could change.
- Every prompt carries the repo's CODING_STANDARDS.md when there is one, cut at
  STANDARDS_CAP with a note; what it takes comes out of the diff's DIFF_CAP.

The loop: start -> _round -> fixing -> after_turn -> _round ...
- A round runs on a thread of its own (_spawn), its seats side by side on
  threads joined against one deadline, so a reviewer that never answers costs
  the round that seat, never the round.
- A failed round queues one prompt on the session's own queue, as a goal nudge
  does, so it waits behind what you type and keeps pause, reorder and steer.
  runner._continue_after_turn asks after_turn before paths and goals; True
  there (the next round started) skips that turn's DONE, flow step and goal
  nudge: the verdict is the news, and one turn end never queues two.
- Which turn end counts. The queue keeps an item that ran, done or failed with
  its job_id, until you clear it, and notify_job_done runs before
  _continue_after_turn. So the fix turn is the job that ran the item. An item
  already done counts too: an auto-resume ends that turn without asking us, and
  the resumed turn carries the fix on. One gone from the queue counts only if
  this turn took it as a steer (a steer event with its text); otherwise you
  removed or moved it, and the run stops there, this turn keeping its DONE.
  Queued, or running under another job (your turn ended and the queue just
  started the fix), means wait.
- One lock guards every read-modify-write of a run, and seats never read under
  it. A round lands only if the run is still on it (since, round), so a Stop or
  a new run while the seats read is never written over. Every turn end in the
  bridge calls after_turn, so it looks first without the lock and goes on only
  for a run that is fixing; a round can hold the lock across an enqueue. That
  is safe because "fixing" is saved before any fix prompt is enqueued, and the
  item id lands under the same lock: a fix turn that ends at once (a refused
  run) still finds the run waiting on it.
- Restarts: the state outlives the process, its threads don't. The bridge
  restarts by os.execv in place (selfupdate.exec_self), so the pid survives;
  each run carries the _BOOT token minted at import instead. "reviewing" from
  another boot is stopped as "interrupted by a restart"; so is "fixing" from
  another boot whose item the persisted queue no longer has. One whose item
  survived goes on when it runs.
- A run that passes or stops says so once (council_passed / council_stopped),
  and wakes the sessions waiting on this one (waits.target_ended): the turn end
  that would have woken them led into the council. Your Stop wakes no one, as
  waits keeps the waiters of a turn you stopped; a failed fix turn's own end
  wakes them. A seat still reading when a run stops reads "stopped".
- "2 more rounds" after a stop that left findings unsent (no gain, the cap, a
  failed fix turn) sends them first: the same code read again scores the same.
- Findings you side with the session on are marked dismissed and left out of
  fix prompts and advice, not only out of blocking.
- A flow's REVIEW step starts a run by itself, in a ticket set's merge session
  once MERGE ends (tickets.start_review), or on the here paths and FIX in the
  flow's own session against its Base branch (tickets.review_here); a pass ends
  that step (_ended, tickets.council_passed). Nothing else differs for such a run.

Find, refute, gate, post (R2 of the 2026-12 workflow benchmark; evidence in
.mystical/docs/research_notes/AI dev workflow benchmark/review_qa.md):
- Another model reads (cross_family). Model families agree with themselves, so a
  reviewer from the author's family shares its blind spots; Codex reviewing had
  the best precision in Entelligence's 2026 table. While a reviewer of another
  family is on, ones of the author's family sit the round out and say so. With
  none on, they read: some review beats none. opencode counts as its own family.
- Every finding must survive a refutation (refute; Refute-or-Promote, arXiv
  2604.19049). The seats that answered get the merged findings in one fresh
  prompt and try to refute each by reading the code. A finding is judged by the
  seats that didn't raise it (by all, when each did), and goes only when more
  than half of those that judged it refute it: a tie keeps it. A refuted one
  stays on the round, marked, out of blocking, fix prompts and advice, as a
  dismissed one is. One prompt per seat, not one per finding: a round costs two
  reads per seat, never 1+N. A seat that fails the refute read doesn't judge;
  with none left, every finding stands (shortcut: unrefuted, not refuted).
- Only P0/P1 block (severity_gate). "must" is P0/P1. A pass is no blocking must
  left; the score stays on screen but no longer gates, should and nit are
  advice, and a fix prompt sends only the blocking ones. A run stalls when a
  round leaves as many blocking as the one before. Off, the bar gates as before.
- The verdict lands on the PR as a GitHub review (post_review, off by default:
  it writes on GitHub as you, and client repos have outside readers). When a run
  ends with a round read and the branch has an open PR: REQUEST_CHANGES with
  blocking findings, else COMMENT; never APPROVE (an agent's approval mustn't
  count). Blocking findings go inline when the PR's head is the reviewed HEAD,
  the rest fold into the body's one <details>. GitHub refuses REQUEST_CHANGES on
  your own PR and inline lines outside the diff (422), so it steps down to
  COMMENT, then to no inline comments. One post per verdict (since, rounds,
  status); you stopping the run posts nothing.

Not built: a chairman model, a push gate (RUN and a flow's REVIEW step are the
only starts), a model per reviewer, live updates over SSE, the Mini App and the bot; cancelling a
reviewer still reading when you Stop (its answer is dropped), and
council_stopped in the live NEEDS YOU list (it is in the bell and Telegram).
"""
import json
import math
import os
import re
import sys
import threading
import time
import types

from . import accounts, acp_agents, git, github, limits, native, profiles, providers, queue_manager, runner, state, store, usage, waits

DEFAULTS = {"bar": 9.0, "max_rounds": 5, "stop_early": True, "reviewers": [], "projects": {},
            "cross_family": True, "refute": True, "severity_gate": True, "post_review": False}
_SWITCHES = ("stop_early", "cross_family", "refute", "severity_gate", "post_review")
# shortcut: by agent, not model. opencode runs whatever its preset names, so it is its own family.
# The families live in bridge/providers.py; opencode's is "" there, so it falls back to its id.
NEAR = 3
SEAT_TIMEOUT = 900
DIFF_CAP = 100_000      # bytes: the whole prompt stays under ~120 KB (see the docstring)
STANDARDS_CAP = 20_000  # bytes of CODING_STANDARDS.md; they come out of DIFF_CAP
_SEV = ("must", "should", "nit")


def _first_reviewers(old: dict) -> list:
    """Before reviewers per account there were two switches, both on unless saved
    off: Claude's sits on the login new sessions start on, Codex's on its first account."""
    slot = profiles.claude_slot(profiles.effective({"profile_id": profiles.default_profile()}))
    return ([f"claude:{slot or accounts.DEFAULT_SLOT}"] if old.get("claude", True) else []) \
        + ([f"codex:{_codex_acct()}"] if old.get("codex", True) else [])


def settings() -> dict:
    s = dict(DEFAULTS)
    try:
        saved = json.loads(store.get_setting("council") or "{}")
    except ValueError:
        saved = {}
    saved = saved if isinstance(saved, dict) else {}
    if "reviewers" not in saved:    # once, and saved: a new default login later doesn't move them
        saved = {k: v for k, v in saved.items() if k in DEFAULTS} | {
            "reviewers": _first_reviewers(saved), "projects": {"codex": saved.get("codex_projects") or []}}
        store.set_setting("council", json.dumps(saved))
    s.update({k: v for k, v in saved.items() if k in DEFAULTS})
    return s


def save_settings(patch: dict) -> dict:
    s = settings()
    try:    # a bad value keeps the current setting; this sits behind an HTTP route
        bar = float(patch["bar"])
        if math.isfinite(bar):
            s["bar"] = round(min(10.0, max(1.0, bar)) * 2) / 2
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
    try:
        s["max_rounds"] = min(10, max(1, int(patch["max_rounds"])))
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
    for k in _SWITCHES:
        if k in patch:
            s[k] = bool(patch[k])
    if isinstance(patch.get("reviewers"), list):
        s["reviewers"] = [k for k in dict.fromkeys(patch["reviewers"]) if isinstance(k, str) and _exists(k)]
    if isinstance(patch.get("projects"), dict):
        s["projects"] = {a: [p for p in v if isinstance(p, str)] for a, v in patch["projects"].items()
                         if acp_agents.preset(a) and isinstance(v, list)}
    store.set_setting("council", json.dumps(s))
    return settings()


def forget(key: str) -> None:
    """An account was removed: its reviewer goes too, so a login that takes its
    Claude slot later starts off. Best-effort: the removal stands either way."""
    try:
        s = settings()
        if key in s["reviewers"]:
            store.set_setting("council", json.dumps(dict(s, reviewers=[k for k in s["reviewers"] if k != key])))
    except Exception as e:  # noqa: BLE001
        print(f"[council] couldn't drop reviewer {key}: {e}", file=sys.stderr)


def _exists(key: str) -> bool:
    """A reviewer key ("claude:<slot>", "<agent>:<account id>", "<agent>:" for the
    agent's machine login) whose account is there now."""
    agent, _, acct = key.partition(":")
    if agent == "claude":       # slot 1 is the machine's own login: signed out, list_accounts leaves it out
        return acct.isdigit() and (int(acct) == accounts.DEFAULT_SLOT
                                   or any(a["slot"] == int(acct) for a in accounts.list_accounts()))
    p = acp_agents.preset(agent)
    return bool(p) and (not p["key_required"] if acct == "" else (acp_agents.account(acct) or {}).get("agent") == agent)


def parse_review(text: str) -> "dict | None":
    dec, last, i = json.JSONDecoder(), None, text.find("{")
    while i != -1:
        try:
            obj, _ = dec.raw_decode(text, i)
            if isinstance(obj, dict) and "score" in obj:
                last = obj
        except (ValueError, RecursionError):
            pass
        i = text.find("{", i + 1)
    if last is None:
        return None
    score = last["score"]
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not 1 <= score <= 10:
        return None
    findings = []
    raw = last.get("findings")
    for f in raw if isinstance(raw, list) else []:
        if not isinstance(f, dict) or not f.get("title"):
            continue
        line = f.get("line")
        findings.append({"sev": f.get("sev") if f.get("sev") in _SEV else "should",
                         "file": str(f.get("file") or ""),
                         "line": line if isinstance(line, int) and not isinstance(line, bool) else None,
                         "title": str(f["title"]), "why": str(f.get("why") or "")[:400]})
    return {"score": round(float(score), 1), "summary": str(last.get("summary") or ""),
            "findings": findings}


def parse_verdicts(text: str) -> "dict | None":
    """A refute read's answer: {"verdicts": {n: {"holds", "why"}}}, the last JSON
    object with a verdicts list. One without a boolean holds is no verdict."""
    dec, last, i = json.JSONDecoder(), None, text.find("{")
    while i != -1:
        try:
            obj, _ = dec.raw_decode(text, i)
            if isinstance(obj, dict) and isinstance(obj.get("verdicts"), list):
                last = obj
        except (ValueError, RecursionError):
            pass
        i = text.find("{", i + 1)
    if last is None:
        return None
    out = {}
    for v in last["verdicts"]:
        n = v.get("n") if isinstance(v, dict) else None
        if isinstance(n, int) and not isinstance(n, bool) and isinstance(v.get("holds"), bool):
            out[n] = {"holds": v["holds"], "why": str(v.get("why") or "")[:300]}
    return {"verdicts": out}


def same(a: dict, b: dict) -> bool:
    if a["file"] != b["file"]:
        return False
    if a["line"] is None or b["line"] is None:
        return a["title"].lower() == b["title"].lower()
    return abs(a["line"] - b["line"]) <= NEAR


def merge(by_seat: dict) -> list:
    out = []
    for seat, review in by_seat.items():
        for f in review["findings"]:
            for m in out:
                if same(m, f):
                    if seat not in m["by"]:
                        m["by"].append(seat)
                    if _SEV.index(f["sev"]) < _SEV.index(m["sev"]):
                        m["sev"] = f["sev"]
                    break
            else:
                # A line-less finding's id carries its title (same() tells them apart by it), so siding against one leaves the rest.
                fid = f"{f['file']}:{f['line']}" if f["line"] is not None else f"{f['file']}:0:{f['title'].lower()}"
                out.append({"id": fid, "sev": f["sev"],
                            "file": f["file"], "line": f["line"], "title": f["title"], "why": f.get("why") or "",
                            "by": [seat], "state": "open", "answer": ""})
    out.sort(key=lambda f: (_SEV.index(f["sev"]), f["file"], f["line"] or 0))
    return out


def _from_id(i: str) -> dict:
    file, _, line = i.rpartition(":")
    return {"file": file, "line": int(line) or None if line.isdigit() else None, "title": ""}


def _gone(f: dict, dismissed: list) -> bool:
    # A line-less finding (id file:0:<title>) is dismissed only by its own id.
    return f["id"] in dismissed or any(g["line"] and same(f, g) for g in map(_from_id, dismissed))


def blocking(findings: list, ran: list, dismissed: list) -> list:
    """The must-fixes more than half of the reviewers that answered flag: 1 of 1, 2 of 2, 2 of 3, 3 of 4."""
    return [f for f in findings
            if f["sev"] == "must" and not f.get("refuted") and 2 * sum(s in f["by"] for s in ran) > len(ran) and not _gone(f, dismissed)]


def _sev_gate(c: dict) -> bool:
    return c.get("gate") == "severity"      # a run from before R2 has no gate: the bar


def passes(c: dict, rnd: dict) -> bool:
    return not rnd["blocking"] and (_sev_gate(c) or rnd["score"] >= c["bar"])


def decide(c: dict) -> str:
    last = c["rounds"][-1]
    if passes(c, last):
        return "passed"
    if c["round"] >= c["max_rounds"]:
        return "stopped:max_rounds"
    if c["stop_early"] and len(c["rounds"]) > 1 and (
            last["blocking"] >= c["rounds"][-2]["blocking"] if _sev_gate(c)
            else last["score"] <= c["rounds"][-2]["score"]):
        return "stopped:stalled"
    return "fixing"


def _todo(rnd: dict, c: "dict | None" = None) -> list:
    """(index, finding) for what a fix prompt sends: open, and not one you dismissed
    or a refute read threw out. Under the severity gate, only the blocking ones."""
    keep = [id(f) for f in _blocks(c, rnd)] if c and _sev_gate(c) else None
    return [(i, f) for i, f in enumerate(rnd["findings"])
            if f.get("state") == "open" and not f.get("dismissed") and not f.get("refuted")
            and (keep is None or id(f) in keep)]


def _at(f: dict) -> str:
    return f"{f['file']}:{f['line']}" if f["line"] is not None else f["file"]


def _line(n: int, f: dict, ran: int) -> str:
    """One finding as the session reads it, with how many of the `ran` reviewers that answered flagged it."""
    return f"{n}. {f['sev'].upper()} · {_at(f)} · {len(f['by'])} of {ran} · {f['title']}"


def fix_prompt(c: dict) -> str:
    last = c["rounds"][-1]
    what = f"the work since this branch left `{c['base']}`" if c.get("base") else "what a push would send"
    lines = [f"[council {c['round']}/{c['max_rounds']}] {last['score']:.1f} of {c['bar']:.1f}",
             f"The council reviewed {what}, and it isn't ready yet. "
             "Fix each finding below. If one is wrong, answer it on its own line as "
             '"<number>. NO: <why>". Don\'t push; when you finish, the council reviews again.',
             ""]
    lines += [_line(n, f, len(_ran(last))) for n, (_, f) in enumerate(_todo(last, c), 1)]
    return "\n".join(lines)


def answers(text: str) -> dict:
    return {int(m.group(1)): m.group(2).strip()
            for m in re.finditer(r"^[ \t]*(\d+)[.)][ \t]*NO\b(?:[ \t]*[:-][ \t]*|[ \t]+)(\S.*)$", text, re.M)}


def _out(cwd: str, *args, **kw) -> str:
    """A git call's output. A failed one raises: it is not "nothing to review"."""
    rc, out, err = git._run(cwd, *args, **kw)
    if rc != 0:
        raise RuntimeError(f"git {args[0]}: {err.strip() or rc}")
    return out


def counts(cwd: str, base: str = "") -> "dict | None":
    """What a push from `cwd` would send, without the diff text: its base, the
    commits, numstat's totals and the untracked files. None when that's nothing.
    The tab's idle poll reads only this; material() adds the diff. A given `base`
    (a flow's Base branch) replaces the push base: the work since it left that."""
    rc, head, _ = git._run(cwd, "rev-parse", "HEAD")
    if rc != 0:
        return None
    head = head.strip()
    given = base
    cands = [base, f"origin/{base}"] if base else []
    base = ""
    rc, _, _ = git._run(cwd, "rev-parse", "--verify", "-q", "@{upstream}")
    if not cands and rc == 0:
        cands = ["@{upstream}"]
    if not cands:
        # What this branch added to the local default (master may be far ahead of
        # origin). On the default itself that is HEAD: then what origin lacks.
        d = git.default_branch(cwd)
        on_d = git._run(cwd, "rev-parse", "--abbrev-ref", "HEAD")[1].strip() == d
        cands = [f"origin/{d}", d] if on_d else [d, f"origin/{d}"]
    for c in cands:
        rc, out, _ = git._run(cwd, "merge-base", "HEAD", c)
        if rc == 0 and out.strip():
            base = out.strip()
            break
    if given and not base:  # a wrong or deleted Base branch must not read as "nothing to review"
        raise RuntimeError(f"base branch {given} is not here or on origin")
    base = base or head     # shortcut: no base found reviews only uncommitted work
    log = _out(cwd, "log", "--format=%h%x00%s", f"{base}..HEAD")
    commits = [l.split("\0", 1) for l in log.splitlines() if "\0" in l]
    # Read against a Base branch, some commits may be on the upstream already: only a force-push rewords them.
    local = None
    if given and git._run(cwd, "rev-parse", "-q", "--verify", "@{upstream}")[0] == 0:
        local = set(_out(cwd, "log", "--format=%h", "@{upstream}..HEAD").split())
    pushed = [sha for sha, _ in commits if local is not None and sha not in local]
    stat = _out(cwd, "diff", "--numstat", base, timeout=60, errors="replace")
    nums = [l.split("\t", 2) for l in stat.splitlines() if l.count("\t") == 2]
    un = _out(cwd, "ls-files", "--others", "--exclude-standard", errors="replace")
    untracked = [u for u in un.splitlines() if u]
    if not (commits or nums or untracked):
        return None
    return {"base": base, "head": head, "commits": commits, "pushed": pushed, "files": len(nums),
            "add": sum(int(n[0]) for n in nums if n[0].isdigit()),
            "del": sum(int(n[1]) for n in nums if n[1].isdigit()), "untracked": untracked}


def material(cwd: str, base: str = "", cap: int = DIFF_CAP) -> "dict | None":
    """counts() and the diff: whole-file sections up to `cap` bytes."""
    m = counts(cwd, base)
    if m is None:
        return None
    diff = _out(cwd, "diff", m["base"], timeout=60, errors="replace")
    kept, left_out, size = [], [], 0
    for sec in re.split(r"(?m)^(?=diff --git )", diff):
        n = len(sec.encode())
        if not n:
            continue
        if size + n <= cap:
            kept.append(sec)
            size += n
        else:
            f = re.match(r"diff --git a/(.*?) b/", sec)
            left_out.append(f.group(1) if f else "?")
    return {**m, "diff": "".join(kept), "truncated": bool(left_out), "left_out": left_out}


def _few(lines: list, n: int = 50) -> list:
    """The first n, then how many more: no list can push the prompt past the argv cap."""
    return lines[:n] + [f"and {len(lines) - n} more"] * (len(lines) > n)


def standards(cwd: str) -> str:
    """The repo's CODING_STANDARDS.md, "" with none; past STANDARDS_CAP bytes it is cut,
    with a note saying so. A round's diff gets what the standards leave of DIFF_CAP."""
    root = git._run(cwd, "rev-parse", "--show-toplevel")[1].strip() or cwd
    try:
        with open(os.path.join(root, "CODING_STANDARDS.md"), "rb") as f:
            raw = f.read(STANDARDS_CAP + 1)
    except OSError:
        return ""
    text = raw[:STANDARDS_CAP].decode(errors="ignore")
    return text + "\n(CODING_STANDARDS.md was cut for size here; read the rest in the file.)" * (len(raw) > STANDARDS_CAP)


def review_prompt(m: dict, settled: list, answered: list, base: str = "", rules: str = "") -> str:
    what = f"the work since it left `{base}`" if base else "which a push would send"
    out = [native.INTERNAL_ONESHOT_TAG,
           f"You are a code reviewer. Rate the work below, {what}, "
           "from 1 to 10 and list what is wrong.",
           "Score: 10 = ship as is; 9 = nits only; 7-8 = should-fix issues; "
           "5-6 = a must-fix; below 5 = several must-fix, or broken.",
           "Severity: must = P0/P1: a real bug, data loss, a security hole or broken behaviour "
           "you can point to at a line; should = worth fixing before the push; nit = taste.",
           "For each finding, say in why the concrete case that breaks: the input, the path, what goes wrong. "
           "Another reviewer will try to refute each one by reading the code.",
           "Reply with ONLY this JSON, in a ```json block, and nothing after it:",
           '{"score": n, "summary": "<one line, your words>", '
           '"findings": [{"sev": "must|should|nit", "file": "<path>", "line": n, "title": "<what is wrong>", '
           '"why": "<the case that breaks>"}]}']
    if rules:
        out += ["", "This repo's coding standards (CODING_STANDARDS.md); a break of one is a finding:", rules]
    if settled:
        out += ["", "Settled by the user, do not raise:", *settled]
    if answered:
        out += ["", "The author answered these last round; raise one again only if the answer is wrong:",
                *answered]
    return "\n".join(out + _work(m))


def _work(m: dict) -> list:
    """The commits, untracked files and diff, as every prompt shows them."""
    pushed = set(m.get("pushed") or ())
    out = ["", "Commits:", *(_few([f"{sha} {'(pushed) ' * (sha in pushed)}{subj}"
                                   for sha, subj in m["commits"]]) or ["(none)"])]
    if pushed:
        out.append("Commits marked (pushed) are on the remote already, and only a force-push "
                   "can change them: don't flag their messages.")
    if m["untracked"]:
        out += ["", "Untracked files (not in the diff; read them):", *_few(m["untracked"])]
    out += ["", "Diff:", m["diff"]]
    if m["truncated"]:
        out.append("The diff was cut for size. Left out, read these yourself: " + ", ".join(_few(m["left_out"])))
    return out


def refute_prompt(m: dict, found: list, base: str = "", rules: str = "") -> str:
    """The refute read: every merged finding, numbered, against the same work."""
    what = f"the work since it left `{base}`" if base else "which a push would send"
    out = [native.INTERNAL_ONESHOT_TAG,
           f"Other reviewers raised the findings below on the work that follows, {what}. "
           "Try to refute each one. Read the code it points at and what calls it. Refute it when the code "
           "doesn't do what it claims, the case can't happen, something else already handles it, or it is "
           "taste dressed as a bug. It holds only when you can confirm the problem is real and reachable.",
           "Reply with ONLY this JSON, in a ```json block, and nothing after it, one verdict per finding:",
           '{"verdicts": [{"n": 1, "holds": true|false, "why": "<one line: what you checked>"}]}', "", "Findings:"]
    out += [f"{n}. {f['sev'].upper()} · {_at(f)} · {f['title']}" + (f" — {f['why']}" if f.get("why") else "")
            for n, f in enumerate(found, 1)]
    if rules:
        out += ["", "This repo's coding standards (CODING_STANDARDS.md); a break of one is a finding:", rules]
    return "\n".join(out + _work(m))


def _result(text: str, err: bool, parse=parse_review) -> dict:
    r = None if err else parse(text or "")
    if r:
        return {"ok": True, **r}
    return {"ok": False, "error": (text or "failed")[:300] if err else
            "no score in the reviewer's answer" if parse is parse_review else "no verdicts in the reviewer's answer"}


def seat_claude(prompt: str, cwd: str, chat_id: int, slot, parse=parse_review) -> dict:
    try:
        text, _sid, _cost, err = runner.run_blocking(
            chat_id, prompt, cwd=cwd, timeout=SEAT_TIMEOUT, skip_pack=True,
            permission_mode="plan", new_session=True, account_slot=slot)
        return _result(text, err, parse)
    except Exception as e:  # noqa: BLE001 - a seat never raises into the round
        return {"ok": False, "error": str(e)}


def _codex_acct() -> str:
    """Where the old Codex switch moves: the first Codex account, else the CLI's own login."""
    return next((a["id"] for a in acp_agents.accounts("codex")), "")


class _Awaiting(dict):
    def __call__(self, kind):     # acp calls job.awaiting(kind) when a card is raised
        pass


def _read_only_mode(agent: str, acct) -> "str | None":
    """The mode that keeps a seat from acting. A provider whose modes Mystical
    defines (Codex: providers.CODEX_MODES) names it outright. Otherwise the agent's
    cached list must offer it (the cache only names it; the seat's run_turn must
    apply it on the live session or sends no prompt)."""
    p = providers.get(agent)
    if p.modes or p.read_only:
        return p.read_only
    modes = acp_agents.options_for(agent, acct).get("mode") or []
    return next((m["value"] for m in modes if "read" in m["value"].lower()), None)


def _ask(agent: str, acct: str) -> "dict | None":
    """run_turn's opts that keep an outside reviewer read-only, or None while
    there's no way yet. Its asking mode must take hold before the prompt goes,
    and the watchdog refuses every ask: the provider's read-only mode
    (bridge/providers.py: Codex's read-only, Gemini's and Kimi's "default", ask
    first). opencode asks by its preset's OPENCODE_PERMISSION, so it has no mode to set."""
    if agent == "opencode":
        return {}
    mode = _read_only_mode(agent, acct)
    return {"permission_mode": mode, "must": ("permission_mode",)} if mode else None


def seat_agent(agent: str, acct: str, prompt: str, cwd: str, timeout: float = SEAT_TIMEOUT, parse=parse_review,
               *, cancel=None, model=None) -> dict:
    try:
        return _seat_agent(agent, acct, prompt, cwd, timeout, parse, cancel, model)
    except Exception as e:  # noqa: BLE001 - a seat never raises into the round
        return {"ok": False, "error": str(e)}


def _seat_agent(agent: str, acct: str, prompt: str, cwd: str, timeout: float, parse=parse_review,
                cancel=None, model=None) -> dict:
    p, opts = acp_agents.preset(agent), _ask(agent, acct)
    if opts is None:
        return {"ok": False, "error": f"{p['label']} has no read-only mode yet: run TEST on it in Settings", "out": True}
    if model:
        opts["model"] = model
    job = types.SimpleNamespace(
        events=[], pending=[], texts=[], todos=[], awaiting=_Awaiting(), awaited=[],
        ctx_tokens=None, cost=None, result=None, error_msg=None, elapsed=None,
        status="running", boot="starting", model=None, interrupted=False, timed_out=False,
        agent_session_id=None, conn=None, turn=None, _interrupt_timer=None, needs_login=False)
    job.started = job.last_at = time.time()
    job.add = job.events.append
    job.add_pending = job.pending.append
    job.clear_pending = lambda: job.pending.clear()
    done, cut = threading.Event(), []

    def watch():
        end = time.monotonic() + timeout
        while not done.wait(0.1):
            for rid in [c["request_id"] for c in list(job.pending)] + list(job.awaiting):
                drv.answer(job, rid, False)
            if time.monotonic() >= end or (cancel is not None and cancel.is_set()):
                cut.append(1)
                if drv.cancel(job, 5) or job.conn is not None:
                    return
    drv = providers.driver(agent)
    threading.Thread(target=watch, daemon=True).start()
    try:
        drv.run_turn(job, argv=acp_agents.argv(p), env=acp_agents.env_for(p, acct), cwd=cwd,
                     label=p["label"], login_hint=acp_agents.login_hint(p, acct),
                     auth_method=acp_agents.auth_method(p, acct), text=prompt,
                     agent_session_id=None, opts=opts)
    finally:
        done.set()
    if cut:
        return {"ok": False, "error": "stopped" if cancel is not None and cancel.is_set() else "timed out"}
    r = _result(job.error_msg if job.status != "done" else job.result, job.status != "done", parse)
    # The prompt never went (its mode wouldn't take hold, no login, no start): it sat out, it didn't fail a read.
    return r if r["ok"] else dict(r, out=not getattr(job.turn, "sid", None))


SIGNED_OUT = "not signed in"        # the dashboard offers Sign in on this one


def _claude_why(a: "dict | None") -> str:
    """Why this Claude login can't review now, "" when it can: what is known
    without asking, its tokens and its last usage reading, never a new one."""
    if a is None:
        return "account removed"
    if a.get("disabled"):
        return "turned off in Accounts"
    path = accounts.credentials_path(a["slot"])
    if not usage.has_token(path) or a["slot"] in runner._auth_dead:    # noqa: SLF001 - as accounts.meter
        return SIGNED_OUT
    # As limits._reset_epoch, from the cache: the latest reset of a spent window, only while it's ahead.
    # A reading from before a window rolled over (an idle login's meter can't refresh) no longer counts.
    m = usage.cached(path)
    back = max((usage.resets_epoch(w.get("resets_at")) or 0 for w in (m.get("five_hour"), m.get("seven_day"))
                if isinstance(w, dict) and (w.get("percent") or 0) >= accounts.EXHAUSTED), default=0)
    return f"out of usage · back at {limits.when_str(back)}" if back > time.time() else ""


def _agent_why(p: "dict | None", acct: str) -> str:
    """The same for an outside agent's account, as its last TEST or turn found it.
    shortcut: no usage check, since ACP reports no quota (usage_update is context and
    cost); a spent account answers with its CLI's error and reads "didn't answer".
    Check one here once an agent reports its limits."""
    if p is None or (p["key_required"] if not acct else (acp_agents.account(acct) or {}).get("agent") != p["id"]):
        return "account removed"
    if not p["installed"]:
        return "not installed"
    if acp_agents.options_for(p["id"], acct).get("signed_in") is not True:
        return SIGNED_OUT
    return "" if _ask(p["id"], acct) is not None else f"no read-only mode yet: run TEST on {p['label']} in Settings"


def _who(key: str, logins: dict, agents: dict) -> tuple:
    """(agent, label, why) for one reviewer, the project rule aside. The label
    names the account, as the dashboard's shortLogin does; "" for an agent's own
    machine login, which the dashboard calls by the agent's name."""
    agent, _, acct = key.partition(":")
    if agent == "claude":
        a = logins.get(int(acct)) if acct.isdigit() else None
        if a is None and acct == str(accounts.DEFAULT_SLOT):
            return agent, "", SIGNED_OUT        # listed only while its tokens read
        name = a and (a.get("alias") or (a.get("email") or "").split("@")[0] or f"account {a['slot']}")
        return agent, name or "", _claude_why(a)
    return agent, (acp_agents.account(acct) or {}).get("label", "") if acct else "", _agent_why(agents.get(agent), acct)


def seats_for(session: dict, s: dict) -> dict:
    """Each reviewer that is on, before it reads: "on", or "out" and why it sits
    this round out. Never moved to another account. An outside agent reads only
    the projects listed for it; Claude logins read every one."""
    project = (session or {}).get("project")
    logins = {a["slot"]: a for a in accounts.list_accounts()}
    agents = {p["id"]: p for p in acp_agents.available()}
    out = {}
    for key in s["reviewers"]:
        agent, label, why = _who(key, logins, agents)
        if agent != "claude" and project not in s["projects"].get(agent, []):
            why = "this project isn't on its list"
        out[key] = dict(_seat("out" if why else "on", error=why), agent=agent, label=label)
    if s.get("cross_family") and session:
        return _other_family(out, profiles.effective(session)["agent"])
    return out


def family(agent: str) -> str:
    return providers.family(agent) or agent


def _other_family(seats: dict, author: str) -> dict:
    """While a reviewer of another model family is on, those of the author's sit out."""
    mine = family(author)
    if not any(v["state"] == "on" and family(v["agent"]) != mine for v in seats.values()):
        return seats
    why = f"same model family as the author ({mine}): another reads"
    return {k: dict(v, state="out", error=why) if v["state"] == "on" and family(v["agent"]) == mine else v
            for k, v in seats.items()}


def candidates(on: list) -> list:
    """Every account that could review, for Settings ▸ Council's + Add a reviewer:
    each Claude login (the machine's own even signed out), then each installed
    agent's machine login and every account added for it, then any reviewer in
    `on` not listed yet (an agent since uninstalled). `status` says why it can't
    sit now, else how it signs in; `signin`, that signing in fixes it."""
    logins = {a["slot"]: a for a in accounts.list_accounts()}
    agents = {p["id"]: p for p in acp_agents.available()}
    keys = [(f"claude:{n}", "") for n in sorted({accounts.DEFAULT_SLOT, *logins})]
    for p in agents.values():
        if p["installed"] and not p["key_required"]:
            keys.append((f"{p['id']}:", ""))
        keys += [(f"{p['id']}:{a['id']}", a.get("kind")) for a in acp_agents.accounts(p["id"])]
    keys += [(k, "") for k in on if k not in {k for k, _ in keys}]
    rows = []
    for key, kind in keys:
        agent, label, why = _who(key, logins, agents)
        rows.append({"key": key, "agent": agent, "label": label, "ok": not why, "signin": why == SIGNED_OUT,
                     "status": why or ("API key" if kind == "key" else "signed in")})
    return rows


# --- the loop ------------------------------------------------------------

_lock = threading.Lock()
# This boot of the bridge. A restart execs in place and keeps the pid; this doesn't survive it.
_BOOT = f"{os.getpid()}:{time.time_ns()}"


def _spawn(fn, *args) -> None:
    threading.Thread(target=fn, args=args, daemon=True).start()


def _seat(st: str, score=None, summary: str = "", error: str = "") -> dict:
    return {"state": st, "score": score, "summary": summary, "error": error}


def _seats(session: dict, s: dict) -> dict:
    """Each seat before its answer: running, or out and why it sits this one out."""
    return {k: dict(v, state="running") if v["state"] == "on" else v for k, v in seats_for(session, s).items()}


def _queued(sid: str, item_id) -> "dict | None":
    return next((i for i in queue_manager.snapshot(sid).get("items") or [] if i.get("id") == item_id), None)


def _busy(c) -> bool:
    return bool(c) and c.get("status") in ("reviewing", "fixing")


def _stop(c: dict, reason: str) -> dict:
    """Stopped, with no seat left spinning: one still reading says "stopped"."""
    c.update(status="stopped", reason=reason, at=time.time(),
             seats={k: dict(v, state="stopped") if v.get("state") == "running" else v
                    for k, v in (c.get("seats") or {}).items()})
    return c


def _settle(sid: str) -> "dict | None":
    """The stored run with the restart rules applied and saved. Under _lock."""
    c = store.get_council(sid)
    if c and c.get("boot") != _BOOT and (
            c.get("status") == "reviewing"
            or c.get("status") == "fixing" and _queued(sid, c.get("item")) is None):
        store.set_council(sid, _stop(c, "interrupted by a restart"))
        _spawn(_ended, sid, dict(c))    # its notice and wake, as any stop sends; off _lock
    return c


def get(sid: str) -> "dict | None":
    with _lock:
        return _settle(sid)


def _ran(rnd: dict) -> list:
    return [k for k, v in rnd["seats"].items() if v["state"] == "done"]


def _blocks(c: dict, rnd: dict) -> list:
    return blocking(rnd["findings"], _ran(rnd), c["dismissed"])


def _enqueue(sid: str, text: str, cause: str = "") -> str:
    sess = store.get_session(sid) or {}
    return queue_manager.enqueue(
        sid, text=text, prompt=text, images=[], model=None, effort=None,
        permission_mode=None, width=None, sel=[], surface="council",
        chat_id=sess.get("chat_id"), project=sess.get("project") or "", sent_by="mystical:council", cause=cause)


def _fix(sid: str, c: dict, text: str = "", sent: "list | None" = None) -> None:
    """Queue a fix prompt, the last round's open findings unless given, and wait
    on it; `sent` keeps which findings, in the prompt's numbering, for
    after_turn. Under _lock. "fixing" is saved before the enqueue, so
    after_turn's unlocked first look sees it even for a turn that ends at once."""
    c.update(status="fixing", reason="", item=None, boot=_BOOT, at=time.time(),
             sent=[i for i, _ in _todo(c["rounds"][-1], c)] if sent is None else sent)
    store.set_council(sid, c)
    try:
        c["item"] = _enqueue(sid, text or fix_prompt(c), c.get("cause") or "")
    except Exception as e:  # noqa: BLE001 - a fix that never queued can't be waited on
        _stop(c, f"couldn't queue the fix: {e}")


def start(session: dict, cwd: str, base: str = "", cause: str = "") -> dict:
    """RUN: review what a push from `cwd` would send, or with `base` (a flow's Base
    branch) the work since it left that, then loop. `cause`: the held turn whose flow
    step this is (bridge/run_target.py), for its fixes."""
    sid = session["id"]
    if state.is_running(sid):
        raise ValueError("running")
    if _busy(get(sid)):
        raise ValueError("busy")
    try:
        if counts(cwd, base) is None:
            raise ValueError("nothing")
    except RuntimeError:
        pass                        # a git failure is the round's to report, as its stop reason
    s, now = settings(), time.time()
    c = {"status": "reviewing", "round": 1, "rounds": [], "boot": _BOOT, "cwd": cwd, "base": base,
         "bar": s["bar"], "max_rounds": s["max_rounds"], "stop_early": s["stop_early"],
         "gate": "severity" if s["severity_gate"] else "score", "refute": s["refute"], "post": s["post_review"],
         "dismissed": [], "item": None, "since": now, "at": now, "seats": _seats(session, s),
         **({"cause": cause} if cause else {})}
    with _lock:
        if _busy(_settle(sid)):
            raise ValueError("busy")            # a second tap on RUN
        store.set_council(sid, c)
    _spawn(_round, sid)
    return brief(sid)


def _mine(sid: str, key: tuple) -> "dict | None":
    """The run, if it is still on round `key` (its start, its number). Under _lock."""
    c = store.get_council(sid)
    return c if c and c.get("status") == "reviewing" and (c.get("since"), c.get("round")) == key else None


def _land(sid: str, key: tuple, stop: str = "", **kw) -> None:
    """Write onto round `key` if the run is still on it; with `stop`, the run ends there."""
    with _lock:
        c = _mine(sid, key)
        if not c:
            return
        c.update(kw, at=time.time())
        if stop:
            _stop(c, stop)
        store.set_council(sid, c)
    if stop:
        _ended(sid, c)


def _told(c: dict) -> tuple:
    """What the reviewers hear: what you settled, and the author's answers last round."""
    seen = {f["id"]: f for r in c["rounds"] for f in r["findings"]}
    settled = [f"{_at(seen[d])} · {seen[d]['title']}" if d in seen else d for d in c["dismissed"]]
    last = c["rounds"][-1]["findings"] if c["rounds"] else []
    return settled, [f"{_at(f)} · {f['title']} — {f['answer']}" for f in last if f["state"] == "answered"]


def _sit(on: list, prompt: str, cwd: str, session: dict, parse=parse_review) -> dict:
    """Every seat at once, against one deadline: one still reading at it timed out."""
    def read(key):
        agent, _, acct = key.partition(":")
        return (seat_claude(prompt, cwd, session.get("chat_id"), int(acct), parse=parse) if agent == "claude"
                else seat_agent(agent, acct, prompt, cwd, parse=parse))
    got = {}
    ts = [threading.Thread(target=lambda k=k: got.update({k: read(k)}), daemon=True) for k in on]
    for t in ts:
        t.start()
    end = time.monotonic() + SEAT_TIMEOUT + 30
    for t in ts:
        t.join(max(0.0, end - time.monotonic()))
    return {k: got.get(k) or {"ok": False, "error": "timed out"} for k in on}


def refute(found: list, got: dict) -> None:
    """Mark each finding the refute reads threw out (f["refuted"] = why). `got` is
    each seat's read; a seat judges the findings it didn't raise, or all when it
    raised each one, and a finding goes when more than half of its judges refute it."""
    ok = [k for k, r in got.items() if r.get("ok")]
    for n, f in enumerate(found, 1):
        said = [v for v in (got[k]["verdicts"].get(n) for k in [k for k in ok if k not in f["by"]] or ok) if v]
        no = [v for v in said if not v["holds"]]
        if said and 2 * len(no) > len(said):
            f["refuted"] = no[0]["why"] or "refuted"


def _round(sid: str) -> None:
    """One review round, on its own thread."""
    c = get(sid)
    if not c or c.get("status") != "reviewing":
        return
    key = (c.get("since"), c["round"])
    try:
        session = store.get_session(sid) or {}
        seats = _seats(session, settings())
        _land(sid, key, seats=seats)
        rules, base = standards(c["cwd"]), c.get("base") or ""
        m = material(c["cwd"], base, DIFF_CAP - len(rules.encode()))
        if m is None:               # pushed or committed elsewhere while the loop ran
            return _land(sid, key, stop="nothing left to review")
        on = [k for k, v in seats.items() if v["state"] == "running"]
        got = _sit(on, review_prompt(m, *_told(c), base, rules), c["cwd"], session)
        for k in on:
            r = got[k]
            seats[k] = {**seats[k], **(_seat("done", r["score"], r["summary"]) if r["ok"]
                                       else _seat("out" if r.get("out") else "error", error=r["error"]))}
        ran = [k for k in on if got[k]["ok"]]
        if not ran:                 # each failed or sat out: the first one's why
            why = next((v["error"] for v in seats.values() if v["error"]), "")
            return _land(sid, key, seats=seats, stop=f"no reviewer answered: {why}" if why else "no reviewer is switched on")
        findings = merge({k: got[k] for k in ran})
        live = [f for f in findings if not _gone(f, c["dismissed"])]
        if c.get("refute") and live:
            _land(sid, key, seats=seats, phase="refuting")
            refute(live, _sit(ran, refute_prompt(m, live, base, rules), c["cwd"], session, parse_verdicts))
        with _lock:
            c = _mine(sid, key)
            if not c:
                return              # stopped, or a new run, while the seats read
            for f in findings:
                if _gone(f, c["dismissed"]):
                    f["dismissed"] = True
            c["rounds"].append({"n": key[1], "score": round(sum(got[k]["score"] for k in ran) / len(ran), 1),
                                "blocking": len(blocking(findings, ran, c["dismissed"])),
                                "seats": seats, "findings": findings, "at": time.time()})
            c["seats"], c["phase"] = seats, ""
            v = decide(c)
            if v == "fixing" and not _todo(c["rounds"][-1], c):
                _stop(c, "under the bar, but they listed nothing to fix")     # never an empty fix prompt
            elif v == "fixing":
                _fix(sid, c)
            elif v == "passed":
                c.update(status="passed", reason="", at=time.time())
            else:
                _stop(c, {"stopped:max_rounds": f"it used all {c['max_rounds']} rounds",
                          "stopped:stalled": f"round {key[1]} didn't raise the score"}[v])
            store.set_council(sid, c)
        if c["status"] != "fixing":
            _ended(sid, c)
    except Exception as e:  # noqa: BLE001 - material's git failure is the reason; nothing stays "reviewing"
        _land(sid, key, stop=str(e) or type(e).__name__)


def after_turn(job, gone: str = "") -> bool:
    """A turn ended. If it ran the council's fix prompt, its answers go on the
    last round and the next round starts: True, so that turn's DONE waits for
    the verdict. `gone`: why no round may follow. Best-effort: never raises into the turn's end."""
    try:
        sid = job.store_session_id
        c = store.get_council(sid) if sid else None
        if not c or c.get("status") != "fixing":
            return False            # nearly every turn: no lock, so none waits on a round's enqueue
        with _lock:
            c = _settle(sid)
            if not c or c.get("status") != "fixing":
                return False
            it = _queued(sid, c.get("item"))
            if it and it.get("job_id") != job.id and it.get("status") in ("queued", "running"):
                return False        # another turn: the fix waits, or has only just begun
            if it is None and not any(e.get("type") == "steer" and str(e.get("text") or "").startswith("[council")
                                      for e in list(job.events)):
                _stop(c, "the fix prompt left the queue")       # removed or moved: this turn isn't the fix
            elif gone or job.status != "done" or job.interrupted:
                _stop(c, gone or "the fix turn stopped")
            else:
                said = answers("\n".join(job.texts) or job.result or "")   # an objection may come mid-turn
                found = c["rounds"][-1]["findings"]
                for n, i in enumerate(c.get("sent") or [], 1):     # the prompt's numbering
                    found[i]["state"], found[i]["answer"] = (
                        ("answered", said[n]) if n in said else ("fixed", ""))
                c.update(status="reviewing", round=c["round"] + 1, boot=_BOOT, item=None, sent=[],
                         at=time.time())
            store.set_council(sid, c)
        if c["status"] == "stopped":
            _spawn(_ended, sid, c, False)   # False below: the turn's own end wakes its waiters
            return False
        _spawn(_round, sid)
        return True
    except Exception as e:  # noqa: BLE001 - never raise into the turn lifecycle
        print(f"[council] after_turn failed: {e}", file=sys.stderr)
        return False


def act(session: dict, action: str, key: str = "") -> dict:
    """A tap in the tab: stop | more | side | fix | advice."""
    sid = session["id"]
    if action == "more" and state.is_running(sid):
        raise ValueError("running")     # it may read at once, and like RUN never mid-turn
    with _lock:
        c, then = _act(sid, action, key)
    if then == "round":
        _spawn(_round, sid)
    elif then == "tell":
        _spawn(_ended, sid, c)
    return brief(sid)


def _act(sid: str, action: str, key: str) -> tuple:
    """act()'s change, under _lock: the saved run, and what follows it."""
    c = _settle(sid)
    last = ((c or {}).get("rounds") or [None])[-1]
    then, was = None, (c or {}).get("status")
    if c and action in ("more", "side", "fix"):
        c.pop("cause", None)        # you say to go on, from here
    if action == "stop":
        if not _busy(c):
            return c, None          # nothing to stop: a second tap
        it = _queued(sid, c.get("item"))
        if it and it.get("status") == "queued":
            queue_manager.remove(sid, it["id"])
        _stop(c, "you stopped it")
    elif action == "advice":
        if _busy(c):
            raise ValueError("busy")
        blocked = _blocks(c, last) if last else []
        tips = [f for f in last["findings"] if f not in blocked and not f.get("dismissed") and not f.get("refuted")] if last else []
        if not tips:
            raise ValueError("nothing")
        _enqueue(sid, "\n".join(["[council advice]"] + [_line(n, f, len(_ran(last))) for n, f in enumerate(tips, 1)]))
        c["advice_sent"] = True
    elif action not in ("more", "side", "fix") or (c or {}).get("status") != "stopped":
        raise ValueError("action")
    elif action == "more":
        c["max_rounds"] += 2
        if last and _todo(last, c):
            _fix(sid, c)            # its findings were never sent: send them, then read again
        else:
            c.update(status="reviewing", reason="", round=c["round"] + 1, boot=_BOOT)
            then = "round"
    else:
        i = next((i for i, f in enumerate(last["findings"]) if f["id"] == key), None) if last else None
        if i is None:
            raise ValueError("action")
        if action == "side":
            c["dismissed"].append(key)
            for f in last["findings"]:
                if _gone(f, c["dismissed"]):
                    f["dismissed"] = True
            last["blocking"] = len(_blocks(c, last))
            if passes(c, last):
                c.update(status="passed", reason="")
                then = "tell"
        else:
            c["max_rounds"] += 1
            _fix(sid, c, f"[council {c['round']}/{c['max_rounds']}] the user wants this fixed\n"
                 + _line(1, last["findings"][i], len(_ran(last))), [i])
    if c["status"] != was:
        c["at"] = time.time()       # `at` is when the status moved: a passed run's elapsed stays put
    store.set_council(sid, c)
    return c, then


def _stuck(c: dict) -> "dict | None":
    """The blocking finding they keep raising: it matches one in each of the k
    rounds before the last (k >= 2), with the session's latest answer to it."""
    rs, best = c["rounds"], None
    for f in _blocks(c, rs[-1]) if rs else []:
        k, answer = 0, ""
        for r in reversed(rs[:-1]):
            g = next((g for g in r["findings"] if same(f, g)), None)
            if g is None:
                break
            k, answer = k + 1, answer or g["answer"]
        if k >= 2 and (best is None or k > best["rounds"]):
            best = {"finding": dict(f, blocking=True), "rounds": k, "answer": answer}
    return best


def ledger(c: dict) -> dict:
    """The run's findings as one list, for the tab: what is still to fix, what was
    fixed, and what the session answered (or you settled), each finding once as
    its latest round left it, most urgent first: an agreed must-fix, then by
    severity, then by how many flagged it. One the last round raised again is
    still to fix, whatever the fix turn before said; an open one a later round
    didn't raise again was let go, and leaves the list."""
    rs, out, seen, agreed = c["rounds"], {"to_fix": [], "fixed": [], "answered": []}, [], set()
    blocked = _blocks(c, rs[-1]) if rs else []
    for r in reversed(rs):
        agreed.update((r["n"], f["id"]) for f in blocking(r["findings"], _ran(r), []))    # as its own round saw it
        for f in r["findings"]:
            if any(same(f, g) for g in seen):
                continue
            seen.append(f)
            k = ("answered" if f.get("dismissed") or f.get("refuted") or f["state"] == "answered" else "fixed" if f["state"] == "fixed"
                 else "to_fix" if r is rs[-1] else None)
            if k:
                out[k].append(dict(f, round=r["n"], blocking=f in blocked))
    for v in out.values():
        v.sort(key=lambda f: ((f["round"], f["id"]) not in agreed, _SEV.index(f["sev"]), -len(f["by"]), -f["round"]))
    return out


def brief(sid: str, cwd: "str | None" = None, full: bool = False) -> dict:
    """What the tab draws: the run, or before one the settings and seats. Never stored."""
    c = get(sid)
    if c:
        rs = c["rounds"]
        last = rs[-1] if rs else None
        out = {"status": c["status"], "reason": c.get("reason") or "", "round": c["round"],
               "max_rounds": c["max_rounds"], "bar": c["bar"], "score": last["score"] if last else None,
               "rounds": [{"n": r["n"], "score": r["score"], "blocking": r["blocking"], "ran": _ran(r)} for r in rs],
               "seats": c["seats"], "stuck": _stuck(c), **ledger(c),
               "advice_sent": bool(c.get("advice_sent")), "gate": "severity" if _sev_gate(c) else "score",
               "phase": c.get("phase") or "", "posted": c.get("posted"),
               "elapsed": int((time.time() if _busy(c) else c["at"]) - c["since"])}
    else:
        s = settings()
        out = {"status": "idle", "reason": "", "round": 0, "max_rounds": s["max_rounds"], "bar": s["bar"],
               "gate": "severity" if s["severity_gate"] else "score", "phase": "", "posted": None,
               "score": None, "rounds": [], "stuck": None, "to_fix": [], "fixed": [], "answered": [],
               "advice_sent": False, "elapsed": 0, "seats": seats_for(store.get_session(sid) or {}, s)}
    if full and cwd:
        try:
            m = counts(cwd)
            out["material"] = {k: m[k] for k in ("commits", "files", "add", "del")} if m else None
        except RuntimeError:
            pass                    # not "nothing to review": no material, so the tab keeps its last
    return out


def _ended(sid: str, c: dict, wake: bool = True) -> None:
    """A run passed or stopped: one notice through the house notifier (Telegram
    follows NOTIFY's choices), then the sessions waiting on this one are woken,
    since the turn end that would have woken them led into the council. A pass
    in a merge session also ends its flow's REVIEW step. Best-effort."""
    rs = c.get("rounds") or []
    score = rs[-1]["score"] if rs else None
    passed = c.get("status") == "passed"
    rounds = f"{len(rs)} round{'s' * (len(rs) != 1)}"
    try:
        label = runner._session_label(sid)                                  # noqa: SLF001
        chat = (store.get_session(sid) or {}).get("chat_id")
        if passed:
            body = f"{score:.1f} of {c['bar']:.1f} in {rounds}"
            runner._notify(chat, f"⚖ Council passed — {label}\n{body}", None,       # noqa: SLF001
                           kind="council_passed", sid=sid, body=body, meta={"score": score})
        else:
            runner._notify(chat, f"⚖ Council needs you — {label}\n{c['reason']}", None,   # noqa: SLF001
                           kind="council_stopped", sid=sid, body=c["reason"], meta={"score": score})
    except Exception as e:  # noqa: BLE001 - the verdict stands either way
        print(f"[council] notice failed: {e}", file=sys.stderr)
    if c.get("post"):
        try:
            post_review(sid, c)
        except Exception as e:  # noqa: BLE001 - the verdict stands either way
            print(f"[council] review post failed: {e}", file=sys.stderr)
    if passed:
        try:
            from . import tickets  # local import: tickets reaches back here (start_review)
            tickets.council_passed(sid)     # this may end a flow's REVIEW step
        except Exception as e:  # noqa: BLE001
            print(f"[council] flow step failed: {e}", file=sys.stderr)
    if not wake:
        return
    try:
        said = f"Council passed · {score:.1f} in {rounds}" if passed else f"Council stopped · {c['reason']}"
        waits.target_ended(types.SimpleNamespace(store_session_id=sid, status="done", result=said,
                                                 texts=[], elapsed=int(time.time() - c["since"])))
    except Exception as e:  # noqa: BLE001
        print(f"[council] wake failed: {e}", file=sys.stderr)


# --- the verdict as a GitHub review ----------------------------------------

def _name(seat: dict) -> str:
    agent = seat.get("agent") or ""
    return agent.capitalize() + (f" ({seat['label']})" if seat.get("label") else "")


def review_body(c: dict) -> tuple:
    """(event, body, inline) for the run's last round: blocking findings inline
    and listed, everything else folded into one <details>."""
    last = c["rounds"][-1]
    blocked = _blocks(c, last)
    rest = [f for f in last["findings"] if f not in blocked and not f.get("dismissed") and not f.get("refuted")]
    refuted = [f for f in last["findings"] if f.get("refuted")]
    ran = [_name(c["seats"].get(k) or last["seats"][k]) for k in _ran(last)]
    rounds = f"{len(c['rounds'])} round{'s' * (len(c['rounds']) != 1)}"
    head = (f"**Council: passed** · {last['score']:.1f} · {rounds}" if c.get("status") == "passed"
            else f"**Council: needs work** · {last['score']:.1f} · {rounds} · {c.get('reason') or ''}".rstrip(" ·"))
    item = lambda f: f"- **{f['sev'].upper()}** `{_at(f)}` {f['title']}" + (f" — {f['why']}" if f.get("why") else "")
    out = [head, ""]
    if blocked:
        out += [f"### Blocking (P0/P1) · {len(blocked)}", *map(item, blocked), ""]
    if rest:
        out += [f"<details><summary>Advisory · {len(rest)}</summary>", "", *map(item, rest), "", "</details>", ""]
    if not blocked and not rest:
        out += ["Nothing left to raise.", ""]
    out.append(f"<sub>Reviewed by {', '.join(ran) or 'no one'}"
               + (f" · {len(refuted)} finding{'s' * (len(refuted) != 1)} refuted before posting" if refuted else "")
               + " · posted by the Mystical council</sub>")
    inline = [{"path": f["file"], "line": f["line"], "side": "RIGHT", "body": item(f)[2:]}
              for f in blocked if f["file"] and f["line"]]
    return ("REQUEST_CHANGES" if blocked else "COMMENT"), "\n".join(out), inline


def _gh_post(slug: str, number: int, payload: dict) -> "tuple[int, str, str]":
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
        json.dump(payload, fh)
    try:
        return github._run("gh", "api", "-X", "POST", f"repos/{slug}/pulls/{number}/reviews",
                           "--input", fh.name, timeout=30)
    finally:
        os.unlink(fh.name)


def post_review(sid: str, c: dict) -> "dict | None":
    """Post the run's verdict on the branch's open PR, once per verdict. What
    happened lands on the run as `posted` ({url} or {error}); None when there was
    nothing to post to (no round, your stop, no GitHub remote, no open PR)."""
    if not c.get("rounds") or c.get("reason") == "you stopped it" or not _ran(c["rounds"][-1]):
        return None
    mark = [c.get("since"), len(c["rounds"]), c.get("status")]
    if (c.get("posted") or {}).get("mark") == mark:
        return None
    cwd = c["cwd"]
    branch = git.current_branch(cwd)
    slug = github.remote_slug(cwd) if branch and branch != git.default_branch(cwd) else None
    if not slug or re.fullmatch(r"#?\+?\d+", branch):    # gh reads "59" as PR 59 (prstatus._slug_for)
        return None
    rc, out, _ = github._run("gh", "pr", "view", "-R", slug, "--json", "number,state,headRefOid,url", "--", branch, timeout=20)
    try:
        pr = json.loads(out) if rc == 0 else None
    except ValueError:
        pr = None
    if not pr or pr.get("state") != "OPEN":
        return None
    event, body, inline = review_body(c)
    rc, head, _ = git._run(cwd, "rev-parse", "HEAD")
    head = head.strip() if rc == 0 else ""
    if head != pr.get("headRefOid"):
        inline = []         # the lines read are not the PR's: no inline comment could land right
        body += f"\n<sub>Read at local {head[:7] or '?'}; the PR's head is {str(pr.get('headRefOid'))[:7]}.</sub>"
    tries = [(event, inline), ("COMMENT", inline), ("COMMENT", [])]
    err = ""
    for ev, com in [t for i, t in enumerate(tries) if t not in tries[:i]]:
        payload = {"event": ev, "body": body, **({"commit_id": head, "comments": com} if com else {})}
        rc, out, e = _gh_post(slug, pr["number"], payload)
        if rc == 0:
            try:
                url = json.loads(out).get("html_url") or pr.get("url")
            except ValueError:
                url = pr.get("url")
            res = {"mark": mark, "url": url, "event": ev, "number": pr["number"]}
            break
        err = (e or out).strip()[:300]
    else:
        res = {"mark": mark, "error": err or "gh failed", "number": pr["number"]}
    with _lock:
        cur = store.get_council(sid)
        if cur and cur.get("since") == c.get("since"):
            cur["posted"] = res
            store.set_council(sid, cur)
    c["posted"] = res
    return res
