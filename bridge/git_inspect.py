"""Read-only Git views anchored to a chat or one of its Butler tasks.

Follow the checkout the shell actually entered. Never guess a worktree from a
branch or silently replace a missing one with main. The board asks once per
checkout, separately from Butler's fast poll. File stats, history and tool
receipts are only read on demand. Counts belong to a checkout, not an author.
"""

import json
import os
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from urllib.parse import urlencode

from bridge import browser, butler, git, once, project_config, prstatus, store

_TASKS = "/local/git/tasks"
_INSPECT = "/local/git/inspect"
_MISSING = {"error": "Checkout unavailable. It may have moved or been removed."}


def _checkout(s):
    path = s.get("work_cwd") or s.get("cwd")
    if not path:
        return None
    cwd = os.path.realpath(path)
    if not browser.within_base(cwd) or not os.path.isdir(cwd):
        return None
    # A remembered worktree is always its root. If .git went away, walking
    # upwards might land us in a parent repo (e.g. .mystical/scratch).
    if s.get("work_cwd") and not os.path.exists(os.path.join(cwd, ".git")):
        return None
    while not os.path.exists(os.path.join(cwd, ".git")):
        parent = os.path.dirname(cwd)
        if parent == cwd or not browser.within_base(parent):
            return ""
        cwd = parent
    return cwd


def _target(cwd, branch):
    main = git.main_checkout(cwd)
    picks = project_config.branch_targets(browser.rel(main))
    base = {**prstatus.cached_bases(main), **picks}.get(branch)
    if base is None:
        base = git.default_branch(main)
    return "" if base == branch else base


def _state(cwd, detail=False):
    if detail:
        st = git.status(cwd)
        if not st["is_repo"] or not st["branch"]:
            return _MISSING
    else:
        raw = git._porcelain(cwd)
        if raw is None:
            return _MISSING
        parsed = git._parse(raw)
        branch, upstream, ahead, behind, entries = parsed
        st = dict(branch=branch, upstream=upstream, ahead=ahead, behind=behind, dirty=len(entries))
    branch = st["branch"]
    base = _target(cwd, branch)
    book = git.ledger(cwd, base, limit=50 if detail else 0)
    summary = dict(tree=browser.rel(cwd), main=git.main_checkout(cwd) == cwd, branch=branch,
                   dirty=st["dirty"], upstream=st["upstream"], behind=st["behind"],
                   local=st["ahead"] if st["upstream"] else book["ahead"],
                   shipped=book["shipped_n"], base=book["ref"])
    if not st["upstream"] and not book["ref"] and branch != "(detached)":
        # A local default branch has no comparison base. Only call commits
        # unpublished if the repo actually has remote-tracking refs.
        _, refs, _ = git._run(cwd, "for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes")
        if refs.strip():
            summary["local"] = git._unpublished(cwd) or 0
            if detail and summary["local"]:
                book["local"] = git.outgoing(cwd, 50)
    if not detail:
        summary["_parsed"] = parsed      # for the overlap check; every caller takes it off again
    if detail:
        summary.update(files=st["files"], commits=book["local"], published=book["shipped"],
                       recent=git._commits(cwd, "HEAD", 20) if not book["local"] and not book["shipped"] else [])
    return summary


def _forward(remote, path, params, via):
    from bridge import node_client
    node, sid = remote
    if via or not sid:
        return {"error": "Checkout unavailable on this device."}, 409
    name = butler._node_name(node)
    try:
        result = node_client.api(node, "GET", path, query=urlencode({**params, "session": sid}), timeout=12)
    except node_client.NodeError as e:
        if e.status == 404:
            return {"error": f"Git view unavailable on {name}. Check its Mystical version."}, 404
        if e.status and 400 <= e.status < 500:
            return {"error": str(e)}, e.status
        return {"error": f"{name} offline"}, 503
    if not result and params.get("summary"):
        return {}, 200
    return {**result, "node": name}, 200


@once.build()
def _board(s, q, via):
    # seqs are a display filter only. Include hidden siblings when deciding
    # whether counts are shared, but never scan a whole shelf of folded work.
    visible = set(q["visible"].split(",")) if q.get("visible") else None
    groups = defaultdict(list)
    with closing(store._connect()) as db:
        rows = db.execute("SELECT t.id AS task, t.seq, s.id, s.origin, s.node, s.cwd, s.work_cwd "
                          "FROM butler_tasks t JOIN sessions s ON s.id=t.session "
                          "WHERE t.butler=? AND t.cleared=0 AND s.chat_id=? ORDER BY t.seq",
                          (s["id"], s["chat_id"]))
        for row in rows:
            child = dict(row)
            remote = butler._remote(child)
            groups[remote or _checkout(child)].append(child)

    if visible:
        groups = {k: v for k, v in groups.items() if any(str(c["seq"]) in visible for c in v)}

    seen = {}      # what this read already knows, for butler_overlap

    def read(key):
        if isinstance(key, tuple):
            seen[key] = got = _forward(key, _INSPECT, {"summary": "1", "changes": "1"}, via)[0]
            return {k: v for k, v in got.items() if k != "changes"}
        if key is None:
            return _MISSING
        if not key:
            return {}
        state = _state(key)
        if "_parsed" in state:
            seen[key] = state.pop("_parsed")
        return state

    # Remote children may point at the same tree via different sessions.
    by_tree = defaultdict(list)
    out = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key, state in zip(groups, pool.map(once.shared(read), groups)):
            if not state:
                continue
            for child in groups[key]:
                out[child["task"]] = state
                if state.get("tree"):
                    device = key[0] if isinstance(key, tuple) else ""
                    by_tree[device, state["tree"]].append(child)
    for children in by_tree.values():
        if len(children) > 1:
            shared = sorted(c["seq"] for c in children)
            for child in children:
                out[child["task"]]["shared"] = shared
    if visible:
        out = {c["task"]: out[c["task"]] for children in groups.values() for c in children
               if str(c["seq"]) in visible and c["task"] in out}
    from bridge import butler_overlap
    return {"tasks": out, "overlap": butler_overlap.safe(s, via=via, seen=seen)}, 200


def _receipt(sid, cwd):
    """Only credit a task for an action with a matching Bash call and Git output."""
    with closing(store._connect()) as db:
        rows = db.execute("SELECT turn_id, type, payload, ts FROM events WHERE session_id=? "
                          "AND type IN ('tool','tool_done') ORDER BY seq DESC LIMIT 200", (sid,))
        done = {}
        for row in rows:
            ev = json.loads(row["payload"])
            if not ev.get("id"):
                continue
            key = row["turn_id"], ev["id"]
            if row["type"] == "tool_done":
                if not ev.get("is_error"):
                    done[key] = (ev.get("output") or "", row["ts"])
                continue
            if ev.get("name") != "Bash" or key not in done:
                continue
            out, ts = done.pop(key)
            cmd = ev.get("detail") or ev.get("summary") or ""
            if re.search(r"\bgit\b[^\n]*\bpush\b", cmd):
                push = re.search(r"^\s*([0-9a-f]{7,40}\.\.[0-9a-f]{7,40})\s+\S+ -> \S+", out, re.M)
                if push:
                    rc, n, _ = git._run(cwd, "rev-list", "--count", push[1])
                    if not rc and n.strip().isdigit():
                        return dict(kind="push", count=int(n), ts=ts)
            if re.search(r"\bgit\b[^\n]*\bcommit\b", cmd):
                commit = re.search(r"^\[[^\n]+ ([0-9a-f]{7,40})\] .*\n\s*(\d+) files? changed", out, re.M)
                if commit:
                    return dict(kind="commit", count=int(commit[2]), sha=commit[1], ts=ts)
    return None


def _choices(cwd):
    trees = [w for w in git.worktrees(cwd)
             if browser.within_base(w["path"]) and os.path.exists(os.path.join(w["path"], ".git"))]
    taken = {"refs/heads/" + w["branch"] for w in trees}
    _, raw, _ = git._run(cwd, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")
    refs = [r for r in raw.splitlines() if r not in taken and not r.endswith("/HEAD")]
    return trees, refs


def _pane(cwd, path, base, tip=None, old=None):
    """Both sides for the editor's inline diff. A missing side is an addition or
    deletion. Only a working-tree comparison may read the file on disk. `old` is
    where a moved file was at `base`; the answer then names both paths."""
    def read(rev, path):
        if rev is None:
            if not os.path.exists(os.path.join(cwd, path)):
                return None
            file = git.read_file(cwd, path)
            if not file["ok"]:
                raise ValueError("Couldn't read this file.")
            if file["binary"] or file["too_large"]:
                raise ValueError("Binary or too large to display.")
            return file["content"]
        if not rev:
            return None
        obj = f"{rev}:./{path}"
        rc, size, _ = git._run(cwd, "cat-file", "-s", obj)
        if rc:
            return None
        if int(size) > git._MAX_FILE:
            raise ValueError("File too large to display.")
        rc, text, _ = git._run(cwd, "cat-file", "blob", obj, errors="replace")
        if rc or "\x00" in text:
            raise ValueError("No text available for this file.")
        return text

    try:
        before, after = read(base, old or path), read(tip, path)
    except ValueError as e:
        return {"error": (f"Moved from {old}. " if old else "") + str(e)}, 422
    if before is None and after is None:
        return {"error": "File unavailable in this comparison."}, 409
    return {"before": before or "", "after": after or "",
            **({"path": path, "old_path": old} if old else {})}, 200


def _inspect(s, q):
    home = _checkout(s)
    if not home:
        if home == "" and q.get("summary"):
            return {}, 200
        return (_MISSING if home is None else {"error": "This project has no Git repository."}), 409
    if q.get("summary"):
        state = _state(home)
        parsed = state.pop("_parsed", None)
        if q.get("changes") and parsed:
            from bridge import butler_overlap
            state["changes"] = butler_overlap.public(s, home)
        return state, 200
    if q.get("receipt"):
        return {"receipt": _receipt(s["id"], home)}, 200
    tree, ref = q.get("tree"), q.get("ref")
    trees, refs = _choices(home)
    if ref and (tree or ref not in refs):
        return {"error": "Branch unavailable. Choose a branch again."}, 409
    cwd = home
    if tree:
        cwd = next((w["path"] for w in trees if browser.rel(w["path"]) == tree), None)
        if not cwd:
            return _MISSING, 409
        if _checkout({"work_cwd": cwd}) != cwd or git.main_checkout(cwd) != git.main_checkout(home):
            return _MISSING, 409
    selected = next((w for w in trees if w["path"] == cwd), None)
    if not selected:
        return _MISSING, 409
    if q.get("expected") and (selected["branch"] or "(detached)") != q["expected"]:
        return {"error": "This checkout changed branches. Reopen it from the board."}, 409

    path, sha = q.get("path"), q.get("sha")
    if sha and not git._SHA_RE.fullmatch(sha):
        return {"error": "Invalid commit."}, 400
    if path and ("\x00" in path or git._mutable_path(cwd, path) != path):
        return {"error": "Invalid file."}, 400
    pane = q.get("pane") == "1"
    if sha:
        if path and pane:
            rc, line, _ = git._run(cwd, "rev-list", "--parents", "-1", sha, "--")
            parents = line.split()
            if rc or not parents:
                return {"error": "Commit unavailable."}, 409
            # A merge's combined diff cannot be represented by one parent.
            if len(parents) <= 2:
                if len(parents) == 1:
                    return _pane(cwd, path, "", parents[0])
                return _pane(cwd, path, parents[1], parents[0],
                             git.renames(cwd, "diff", parents[1], parents[0]).get(path))
        if path:
            return {"diff": git.show_file(cwd, sha, path)}, 200
        return git.commit_files(cwd, sha), 200

    public = [{**w, "path": browser.rel(w["path"])} for w in trees]
    common = dict(trees=public, refs=refs, home=browser.rel(home))
    if ref:
        branch = ref.split("/", 2)[2]
        base = git.base_ref(home, _target(home, branch))
        rc, fork, _ = git._run(home, "merge-base", base, ref) if base else (1, "", "")
        if path:
            if rc:
                return {"error": "No common base."}, 409
            if pane:
                return _pane(home, path, fork.strip(), ref,
                             git.renames(home, "diff", fork.strip(), ref).get(path))
            return {"diff": git.diff_ref(home, fork.strip(), ref, path)}, 200
        changes = git.compare(home, base, ref) if not rc else {}
        return {**common, "branch": branch, "ref": ref, "base": base if not rc else "",
                "comparison": changes.get("files", []), "count": changes.get("ahead"),
                "recent": git._commits(home, f"{base}..{ref}" if not rc else ref, 50)}, 200
    if path:
        if pane:
            # Either end of a move opens the move, not a whole file added or deleted.
            old, new = git.move_of(cwd, path) or (None, path)
            return _pane(cwd, new, "HEAD", old=old)
        return {"diff": git.diff(cwd, path)}, 200
    state = _state(cwd, detail=True)
    return {**common, **state}, 409 if state.get("error") else 200


def get(s, path, q, via=None):
    if remote := butler._remote(s):
        return _forward(remote, path, q, via)
    if path == _TASKS:
        return _board(s, q, via)
    if tid := q.get("task"):
        task = butler.task(tid)
        child = store.get_session(task["session"]) if task and task["butler"] == s["id"] else None
        if not child or child["chat_id"] != s["chat_id"]:
            return {"error": "Task unavailable."}, 404
        return get(child, path, {k: v for k, v in q.items() if k != "task"}, via)
    return _inspect(s, q)
