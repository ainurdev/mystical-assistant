"""A chat's uncommitted work on another machine, brought to this one to try (docs/superpowers/specs/node-sync.md).

A chat runs on a paired node and leaves uncommitted changes there. You look at it from another
machine and want to run that work here (a phone is plugged in here, say) without committing,
pushing and pulling. This module is both halves:

  * **There** (the machine with the work), behind GET /local/sync/* and so the node port at
    `work`: `status` (cheap: the tree the work would be, its diff counts), `snapshot` (that
    tree as a commit on the hidden ref refs/mystical/snap), `bundle` + `part` (the commits
    the other machine lacks, as a git bundle, in pieces), and for a folder that isn't a git
    repo `manifest` + `blob`.
  * **Here** (the machine you use), behind /local/nodes/<id>/sync/*: `plan` (which buttons
    apply), `start` (one sync, in a thread), `undo` and `remove`.

What it builds here is the exact state there: the same commit checked out, the same branch name
when that branch points there, and the same uncommitted changes, untracked files included and
ignored ones left out. The buttons, by what this machine has:

  project here         -> a worktree of it ("worktree"), or your checkout matched ("match")
  not here, a remote   -> cloned with this machine's own git login, then matched ("clone")
  not here, no remote  -> the repo comes as a bundle into a new folder ("copy")
  not a git repo       -> the files that differ, one by one ("files")

Why a snapshot commit rather than a patch: a patch needs the same base here, can't carry binary
files or new history, and applying it can half-fail. A commit whose parent is HEAD carries all of
it, and git's own bundle sends only what this machine lacks. The snapshot uses a temporary index
(GIT_INDEX_FILE), so the branch, the index and the files there never change.

Why the bundle comes in parts: the node port answers whole bodies and never forwards a stream
(node_peer), so a big first copy goes PART bytes per signed request.

Safety:
  * Nothing goes the other way and nothing is pushed: this machine asks, the node answers (one
    hop holds, node_peer). The node's routes only read.
  * "match" sets your own uncommitted work aside first (a stash named for the sync) and notes
    where you were. Your branch moves only forward (when it is behind the commit there, as a
    pull would), else the commit is checked out detached; `undo` puts it back, after setting the synced state aside too, so nothing is
    lost either way. It refuses while a turn runs in that checkout.
  * A path from the other machine that would land outside the target (absolute, "..") is
    refused, and so is a symlink there that leads out of its project.
  * Syncing writes files only; nothing synced runs until you run it.

Not built, on purpose: sending changes back (the user doesn't want it), a live mirror during a
turn (half-written files), and merging into your own edits (match sets them aside instead).
shortcut: a worktree's RE-SYNC replaces it whole; edits you made in a sync worktree go with it.

Stdlib only.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

from bridge import config

SNAP_REF = "refs/mystical/snap"
PART = 8 * 1024 * 1024
BUNDLE_KEEP_S = 1800
STATUS_CACHE_S = 6.0
MAX_FILES = 20000
MAX_BYTES = 2 * 1024 * 1024 * 1024
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", "target", ".next",
             ".turbo", ".cache", ".mystical", ".worktrees"}
_GIT_ENV = {"GIT_TERMINAL_PROMPT": "0", "GIT_AUTHOR_NAME": "Mystical sync", "GIT_AUTHOR_EMAIL": "sync@mystical.invalid",
            "GIT_COMMITTER_NAME": "Mystical sync", "GIT_COMMITTER_EMAIL": "sync@mystical.invalid"}


class SyncError(Exception):
    """A sentence for the card: what went wrong, what to do."""


def _git(cwd: str, *args: str, env: "dict | None" = None, timeout: float = 120,
         stdin: "str | None" = None) -> "tuple[int, str, str]":
    try:
        p = subprocess.run(["git", "-C", cwd, *args], capture_output=True, text=True, timeout=timeout,
                           input=stdin, env={**os.environ, **_GIT_ENV, **(env or {})})
    except subprocess.TimeoutExpired:
        return 124, "", f"git {args[0]} took too long"
    except OSError as e:
        return 127, "", str(e)
    return p.returncode, p.stdout, p.stderr


def _ok(cwd: str, *args: str, **kw) -> str:
    rc, out, err = _git(cwd, *args, **kw)
    if rc:
        raise SyncError(f"git {args[0]} failed: {(err or out).strip()[:300]}")
    return out


def _within(path: str, root: str) -> bool:
    path, root = os.path.realpath(path), os.path.realpath(root)
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def _safe_rel(rel: str) -> bool:
    parts = rel.replace("\\", "/").split("/")
    return bool(rel) and not rel.startswith("/") and not any(p in ("", ".", "..") for p in parts) and "\0" not in rel


# ── there: the machine with the work ─────────────────────────────────────────


def root_for(project: str, cwd: "str | None" = None) -> "str | None":
    """The folder to read: the chat's own checkout (`cwd`, a worktree say) when it's in the
    projects root, else the project under BASE_PATH. None outside it."""
    base = os.path.realpath(config.BASE_PATH)
    for cand in (cwd, os.path.join(base, (project or "").lstrip("/")) if project else None):
        if cand and os.path.isdir(cand) and _within(cand, base) and os.path.realpath(cand) != base:
            return os.path.realpath(cand)
    return None


def _is_git(root: str) -> bool:
    rc, out, _ = _git(root, "rev-parse", "--show-toplevel", timeout=10)
    return rc == 0 and os.path.realpath(out.strip()) == os.path.realpath(root)


def _remote(root: str) -> str:
    rc, out, _ = _git(root, "remote", "get-url", "origin", timeout=10)
    if rc == 0 and out.strip():
        return out.strip()
    names = _git(root, "remote", timeout=10)[1].split()
    return _git(root, "remote", "get-url", names[0], timeout=10)[1].strip() if names else ""


def _work_tree(root: str) -> str:
    """The tree the checkout would be if everything in it were added, ignored files left out.
    Through a copy of the real index, so the files' cached stats make it quick; the real index
    is never touched."""
    idx = _ok(root, "rev-parse", "--git-path", "index").strip()
    idx = idx if os.path.isabs(idx) else os.path.join(root, idx)
    fd, tmp = tempfile.mkstemp(prefix="mystical-sync-index-")
    os.close(fd)
    try:
        if os.path.isfile(idx):
            shutil.copyfile(idx, tmp)
        else:
            os.unlink(tmp)
        env = {"GIT_INDEX_FILE": tmp}
        _ok(root, "add", "-A", "--", ".", env=env, timeout=300)
        return _ok(root, "write-tree", env=env).strip()
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


_status_cache: "dict[str, tuple[float, dict]]" = {}
_lock = threading.Lock()


def status(root: str) -> dict:
    """What the work there is: a git checkout's commit, branch, remote, the tree it would be and
    its diff against the commit; or, outside git, a fingerprint of its files."""
    now = time.time()
    with _lock:
        hit = _status_cache.get(root)
        if hit and hit[0] > now:
            return hit[1]
    out: dict = {"name": os.path.basename(root), "git": False}
    if _is_git(root):
        rc, head, _ = _git(root, "rev-parse", "-q", "--verify", "HEAD^{commit}", timeout=10)
        if rc == 0:
            head = head.strip()
            tree = _work_tree(root)
            files = plus = minus = 0
            for row in _ok(root, "diff", "--numstat", f"{head}^{{tree}}", tree).splitlines():
                a, b, _p = (row.split("\t", 2) + ["", ""])[:3]
                files += 1
                plus += int(a) if a.isdigit() else 0
                minus += int(b) if b.isdigit() else 0
            branch = _git(root, "symbolic-ref", "-q", "--short", "HEAD", timeout=10)[1].strip()
            out.update(git=True, head=head, branch=branch, remote=_remote(root), tree=tree,
                       files=files, plus=plus, minus=minus)
    if not out["git"]:
        rows = _walk(root, hash_files=False)
        h = hashlib.sha256(json.dumps([[r["path"], r["size"], r["mtime"]] for r in rows]).encode()).hexdigest()
        out.update(tree=h, files=len(rows), bytes=sum(r["size"] for r in rows))
    with _lock:
        _status_cache[root] = (now + STATUS_CACHE_S, out)
    return out


def snapshot(root: str) -> dict:
    """status() plus `snap`: the work as a commit whose parent is HEAD, on SNAP_REF. A clean
    checkout's snap is HEAD itself."""
    with _lock:
        _status_cache.pop(root, None)
    st = status(root)
    if not st.get("git"):
        raise SyncError("That folder isn't a git repo with a commit: copy its files instead.")
    head, tree = st["head"], st["tree"]
    if tree == _ok(root, "rev-parse", f"{head}^{{tree}}").strip():
        snap = head
    else:
        snap = _ok(root, "commit-tree", tree, "-p", head, "-m", "Mystical sync: uncommitted work").strip()
    _ok(root, "update-ref", SNAP_REF, snap)
    return {**st, "snap": snap}


PATCH_MAX = 8 * 1024 * 1024


def patch(root: str, base: str = "") -> dict:
    """The work in `root` as one binary patch against `base` (a commit it has; default its
    HEAD): commits made since and uncommitted files, untracked ones included, ignored ones
    left out. Built from status()'s tree, so nothing there is touched. For a helper on this
    machine whose changes the machine that started it reviews (bridge/node_helpers.py)."""
    with _lock:
        _status_cache.pop(root, None)
    st = status(root)
    if not st.get("git"):
        raise SyncError("That folder isn't a git repo with a commit.")
    frm = base if base and _git(root, "cat-file", "-e", f"{base}^{{commit}}", timeout=10)[0] == 0 else st["head"]
    text = _ok(root, "diff", "--binary", frm, st["tree"], timeout=300)
    if len(text.encode()) > PATCH_MAX:
        raise SyncError(f"The changes are over {PATCH_MAX // (1024 * 1024)} MB as a patch.")
    stat = _ok(root, "diff", "--shortstat", frm, st["tree"]).strip()
    names = _ok(root, "diff", "--stat=200", frm, st["tree"]).strip()
    return {"patch": text, "stat": stat, "files": names, "base": frm, "head": st["head"], "branch": st.get("branch") or ""}


_bundles: "dict[str, tuple[float, str]]" = {}


def _sweep_bundles() -> None:
    now = time.time()
    for bid, (until, path) in list(_bundles.items()):
        if until < now:
            _bundles.pop(bid, None)
            try:
                os.unlink(path)
            except OSError:
                pass


def bundle(root: str, snap: str, have: "list[str]") -> dict:
    """The commits up to `snap` that the other machine lacks (`have`: commits it has), as a
    bundle file kept here for BUNDLE_KEEP_S: {id, size}, or {empty: True} when it has them all."""
    if _ok(root, "rev-parse", SNAP_REF).strip() != snap:
        raise SyncError("The work changed since this sync began. Sync again.")
    known = [h for h in have[:500] if len(h) in (40, 64) and all(c in "0123456789abcdef" for c in h)
             and _git(root, "cat-file", "-e", f"{h}^{{commit}}", timeout=10)[0] == 0]
    revs = "\n".join([SNAP_REF, *[f"^{h}" for h in known]]) + "\n"
    if _ok(root, "rev-list", "--count", "--stdin", stdin=revs).strip() == "0":
        return {"empty": True}
    with _lock:
        _sweep_bundles()
    fd, path = tempfile.mkstemp(prefix="mystical-sync-", suffix=".bundle")
    os.close(fd)
    _ok(root, "bundle", "create", "-q", path, "--stdin", stdin=revs, timeout=900)
    bid = uuid.uuid4().hex
    with _lock:
        _bundles[bid] = (time.time() + BUNDLE_KEEP_S, path)
    return {"id": bid, "size": os.path.getsize(path)}


def part(bid: str, offset: int) -> "bytes | None":
    with _lock:
        hit = _bundles.get(bid)
    if not hit or offset < 0:
        return None
    with open(hit[1], "rb") as f:
        f.seek(offset)
        return f.read(PART)


def _walk(root: str, hash_files: bool) -> "list[dict]":
    rows, total = [], 0
    for d, dirs, files in os.walk(root):
        dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS and not os.path.islink(os.path.join(d, x)))
        for name in sorted(files):
            fp = os.path.join(d, name)
            if os.path.islink(fp) or not os.path.isfile(fp):
                continue
            st = os.stat(fp)
            total += st.st_size
            if len(rows) >= MAX_FILES or total > MAX_BYTES:
                raise SyncError(f"That folder is over {MAX_FILES} files or {MAX_BYTES >> 30} GB: too big to copy this way.")
            row = {"path": os.path.relpath(fp, root).replace(os.sep, "/"), "size": st.st_size, "mtime": int(st.st_mtime)}
            if hash_files:
                h = hashlib.sha256()
                with open(fp, "rb") as f:
                    for chunk in iter(lambda: f.read(1 << 20), b""):
                        h.update(chunk)
                row["sha"] = h.hexdigest()
            rows.append(row)
    return rows


def manifest(root: str) -> dict:
    """Every file to copy (path, size, sha256), build output and dependency folders left out."""
    return {"files": _walk(root, hash_files=True), "skipped": sorted(SKIP_DIRS)}


def blob(root: str, rel: str, offset: int) -> "bytes | None":
    """PART bytes of one file of the project, from `offset`. None for a path outside it."""
    if not _safe_rel(rel) or offset < 0:
        return None
    fp = os.path.join(root, rel)
    if not _within(fp, root) or os.path.islink(fp) or not os.path.isfile(fp):
        return None
    with open(fp, "rb") as f:
        f.seek(offset)
        return f.read(PART)


def serve(sub: str, qs: dict, cwd_of) -> "tuple[object, int, str]":
    """GET /local/sync/<sub> there: (JSON-able or bytes, status, content type). `cwd_of(id)`
    is the folder of a chat the asker may read, else None."""
    one = lambda k: (qs.get(k) or [""])[0]  # noqa: E731
    if sub == "part":
        data = part(one("id"), int(one("offset") or 0))
        return (data, 200, "application/octet-stream") if data is not None else ({"error": "gone"}, 404, "")
    root = root_for(one("project"), cwd_of(one("session")) if one("session") else None)
    if not root:
        return {"error": "That project isn't on this machine."}, 404, ""
    try:
        if sub == "status":
            return status(root), 200, ""
        if sub == "snapshot":
            return snapshot(root), 200, ""
        if sub == "bundle":
            return bundle(root, one("snap"), [h for h in one("have").split(",") if h]), 200, ""
        if sub == "manifest":
            return manifest(root), 200, ""
        if sub == "patch":
            return patch(root, one("base")), 200, ""
        if sub == "blob":
            data = blob(root, one("path"), int(one("offset") or 0))
            return (data, 200, "application/octet-stream") if data is not None else ({"error": "not found"}, 404, "")
    except SyncError as e:
        return {"error": str(e)}, 400, ""
    return {"error": "not found"}, 404, ""


# ── here: the machine you use ────────────────────────────────────────────────


def _state_path() -> str:
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "node_sync.json")


def _load() -> dict:
    """The last sync of each (node, project), without the ones whose worktree may be another's.

    Before a hash of whose it is was in its name, a worktree was told by the node's name alone, so
    syncs from two nodes of one name (or two clones on one) replaced each other's. Names change, so none says
    today who had which then: any newer sync of that time of the same repo here may have taken it
    over. Its record goes and the folder stays: a lost record leaves a folder, a wrong one loses
    work. Records made since say "own", and are in no doubt and put none in doubt."""
    try:
        with open(_state_path()) as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(d, dict):
        return {}

    def doubtful(k, r):
        return r.get("action") == "worktree" and not r.get("own") and any(
            o != k and not x.get("own") and (x.get("at") or 0) > (r.get("at") or 0) and r.get("repo") in (x.get("repo"), x.get("path"))
            for o, x in d.items())

    return {k: r for k, r in d.items() if not doubtful(k, r)}


def _save(d: dict) -> None:
    p = _state_path()
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=1)
    os.replace(tmp, p)


def _key(node: str, project: str) -> str:
    return f"{node}\n{project}"


def _put(key: str, make) -> None:
    """Set one record to `make(what it was)`, None to drop it, while no other sync's end is lost."""
    with _lock:
        d = _load()
        rec = make(d.pop(key, None) or {})
        _save({**d, key: rec} if rec else d)


_jobs: "dict[str, dict]" = {}


def _node_slug(node: str) -> str:
    from bridge import git, node_trust

    r = node_trust.remote(node) or {}
    return git.slug(r.get("name") or node[:8]).lower()


def _worktree_at(node: str, project: str, here: str, there_branch: str, old: dict) -> "tuple[str, str]":
    """(branch, path) of the sync worktree for this project on this node. What is at the path goes,
    so it is told by the node's id, the project and the branch there: nodes can share a name, one node
    can have two clones of a repo, and feat/x and feat-x read the same in a path. The name in front
    is for reading; a node renames itself, so the one made under an older name is looked for first."""
    from bridge import git

    if (old.get("action") == "worktree" and old.get("repo") == here and old.get("there_branch") == there_branch
            and old.get("branch") and old.get("path")):
        return old["branch"], old["path"]
    tag = hashlib.sha256(f"{_key(node, project)}\n{there_branch}".encode()).hexdigest()[:8]
    b = git.slug(there_branch or "detached")
    made = _git(here, "for-each-ref", "--format=%(refname:short)", f"refs/heads/sync/*-{tag}/{b}", timeout=10)[1].split()
    name = made[0] if made else f"sync/{_node_slug(node)}-{tag}/{b}"
    return name, git.worktree_path_for(here, name)


def _local_match(st: dict, there_project: str) -> "str | None":
    """This machine's copy of the project there, as a path, the sidebar's way (node_mirror):
    the same GitHub remote, else the same path when neither has a remote."""
    from bridge import github, node_mirror

    paths, slugs, by_slug = node_mirror._local_projects()  # noqa: SLF001
    slug = (github._parse_slug(st.get("remote") or "") or "").lower()  # noqa: SLF001
    rel = by_slug.get(slug) if slug else (there_project if there_project in paths and there_project not in slugs else None)
    return os.path.join(config.BASE_PATH, rel.lstrip("/")) if rel else None


def plan(node: str, project: str, session: str = "") -> dict:
    """Which buttons apply, and what the last sync of this left. Asks the node for its status."""
    from bridge import browser, node_client

    q = f"project={_q(project)}" + (f"&session={_q(session)}" if session else "")
    st = node_client.api(node, "GET", "/local/sync/status", query=q, timeout=60)
    here = _local_match(st, project) if st.get("git") else None
    here_git = bool(here and os.path.isdir(here) and _is_git(here))
    if st.get("git"):
        actions = ["worktree", "match"] if here_git else (["clone"] if st.get("remote") else ["copy"])
    else:
        actions = ["files"]
    rec = _load().get(_key(node, project))
    if rec and not os.path.isdir(rec.get("path") or ""):
        rec = None
    out = {"there": st, "actions": actions, "job": _jobs.get(_key(node, project))}
    if here:
        out["here"] = {"path": here, "project": browser.rel(here),
                       "has_head": bool(st.get("head")) and here_git
                       and _git(here, "cat-file", "-e", f"{st['head']}^{{commit}}", timeout=10)[0] == 0}
    if rec:
        out["synced"] = {**{k: rec.get(k) for k in ("action", "path", "branch", "at", "project")},
                         "stale": rec.get("tree") != st.get("tree"), "can_undo": bool(rec.get("undo")),
                         "can_remove": rec.get("action") == "worktree"}
    return out


def start(node: str, project: str, session: str, action: str) -> dict:
    """One sync, in a thread; plan()'s `job` follows it."""
    if action not in ("worktree", "match", "clone", "copy", "files"):
        raise SyncError("No such sync.")
    k = _key(node, project)
    with _lock:
        if (_jobs.get(k) or {}).get("running"):
            raise SyncError("A sync of this is already running.")
        _jobs[k] = {"running": True, "step": "Asking the other machine…", "action": action, "at": time.time()}

    def go():
        try:
            rec = _run(node, project, session, action, lambda s: _jobs[k].update(step=s))

            def now(old):
                if action == "match" and old.get("action") == "match" and old.get("undo") and old.get("path") == rec["path"]:
                    rec["undo"] = old["undo"]  # a re-sync keeps where you were before the first
                return rec

            _put(k, now)
            _jobs[k] = {"running": False, "done": True, "action": action, "at": time.time()}
        except (SyncError, Exception) as e:  # noqa: BLE001 - the card says why
            msg = str(e) if isinstance(e, SyncError) else f"{type(e).__name__}: {e}"
            _jobs[k] = {"running": False, "error": msg, "action": action, "at": time.time()}

    threading.Thread(target=go, daemon=True, name="node-sync").start()
    return {"ok": True}


def _q(s: str) -> str:
    from urllib.parse import quote

    return quote(s, safe="")


def _have(repo: str) -> "list[str]":
    out = _git(repo, "for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/tags",
               timeout=20)[1].split()
    head = _git(repo, "rev-parse", "-q", "--verify", "HEAD", timeout=10)[1].strip()
    return list(dict.fromkeys(([head] if head else []) + out))[:300]


def _fetch_bundle(node: str, project: str, session: str, snap: str, repo: str, step) -> None:
    """The commits `repo` lacks up to `snap`, from the node, onto refs/mystical/from/<node id>."""
    from bridge import git, node_client

    q = f"project={_q(project)}&snap={snap}&have={','.join(_have(repo))}" + (f"&session={_q(session)}" if session else "")
    info = node_client.api(node, "GET", "/local/sync/bundle", query=q, timeout=900)
    if info.get("empty"):
        return
    size = int(info.get("size") or 0)
    fd, path = tempfile.mkstemp(prefix="mystical-sync-in-", suffix=".bundle")
    try:
        with os.fdopen(fd, "wb") as f:
            got = 0
            while got < size:
                step(f"Copying the work over… {got * 100 // max(size, 1)}%")
                status_, data, _ = node_client.call(node, "GET", "/node/api/sync/part",
                                                    query=f"id={info['id']}&offset={got}", timeout=300)
                if status_ != 200 or not data:
                    raise SyncError("The other machine stopped sending. Sync again.")
                f.write(data)
                got += len(data)
        _ok(repo, "fetch", "-q", path, f"+{SNAP_REF}:refs/mystical/from/{git.slug(node)}", timeout=900)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _switch(repo: str, head: str, branch: str) -> "str | None":
    """Check out `head`: on `branch` when it's new here, points there already, or is behind it
    (moved forward, as a pull would: no commit is lost); else detached, so a branch of yours that
    went its own way is never moved. Returns where a branch moved forward was, for undo."""
    if branch:
        rc, cur, _ = _git(repo, "rev-parse", "-q", "--verify", f"refs/heads/{branch}", timeout=10)
        cur = cur.strip()
        if rc:
            _ok(repo, "checkout", "-q", "-b", branch, head)
            return None
        if cur == head:
            _ok(repo, "checkout", "-q", branch)
            return None
        if _git(repo, "merge-base", "--is-ancestor", cur, head, timeout=30)[0] == 0:
            _ok(repo, "checkout", "-q", "-B", branch, head)
            return cur
    _ok(repo, "checkout", "-q", "--detach", head)
    return None


def _lay(repo: str, head: str, snap: str) -> None:
    """The snapshot's files over a checkout of `head`, the index left at `head`: the same
    uncommitted changes as there."""
    if snap == head:
        return
    _ok(repo, "checkout", "-q", snap, "--", ".")
    _ok(repo, "reset", "-q")
    for rel in _ok(repo, "diff", "--name-only", "--no-renames", "--diff-filter=D", head, snap).splitlines():
        fp = os.path.join(repo, rel)
        if _safe_rel(rel) and _within(fp, repo) and os.path.lexists(fp):
            os.unlink(fp)


def _busy(path: str) -> bool:
    from bridge import runner

    for j in list(getattr(runner, "_jobs", {}).values()):
        # work_cwd: the worktree its shell moved into, while cwd is still where it started.
        at = (getattr(j, "cwd", None), getattr(j, "work_cwd", None))
        if getattr(j, "status", "") == "running" and any(d and _within(d, path) for d in at):
            return True
    return False


def _dirty(repo: str) -> bool:
    return bool(_ok(repo, "status", "--porcelain", "-uall").strip())


def _set_aside(repo: str, why: str) -> "str | None":
    """Stash everything uncommitted (untracked too) under a message saying why; its id, or None."""
    if not _dirty(repo):
        return None
    _ok(repo, "stash", "push", "-q", "-u", "-m", why)
    return _ok(repo, "rev-parse", "stash@{0}").strip()


def _target(project: str, node: str) -> str:
    """A folder for a project this machine doesn't have: the same path as there when it's free."""
    base = os.path.realpath(config.BASE_PATH)
    want = os.path.realpath(os.path.join(base, project.lstrip("/"))) if project.strip("/") else ""
    if want and _within(want, base) and want != base and not os.path.exists(want):
        return want
    name = os.path.basename(project.rstrip("/")) or "project"
    alt = os.path.join(base, f"{name}-{_node_slug(node)}")
    n = 2
    while os.path.exists(alt):
        alt, n = os.path.join(base, f"{name}-{_node_slug(node)}-{n}"), n + 1
    return alt


def _run(node: str, project: str, session: str, action: str, step) -> dict:
    from bridge import browser, git, node_client

    q = f"project={_q(project)}" + (f"&session={_q(session)}" if session else "")
    if action == "files":
        return _copy_files(node, project, session, step)
    step("Taking a snapshot there…")
    st = node_client.api(node, "GET", "/local/sync/snapshot", query=q, timeout=300)
    if st.get("error"):
        raise SyncError(st["error"])
    head, snap, branch = st["head"], st["snap"], st.get("branch") or ""
    rec = {"action": action, "tree": st["tree"], "head": head, "at": time.time(), "there_branch": branch, "own": True}
    here = _local_match(st, project)
    old = _load().get(_key(node, project)) or {}

    if action in ("clone", "copy") and old.get("path") and os.path.isdir(old["path"]):
        action, here = "match", old["path"]  # synced before: bring that copy up to date
    if action in ("worktree", "match"):
        if not here or not _is_git(here):
            raise SyncError("This machine has no copy of that project any more.")
        if _git(here, "cat-file", "-e", f"{head}^{{commit}}", timeout=10)[0] and _remote(here):
            step("Fetching its base from the remote…")
            _git(here, "fetch", "-q", "--all", timeout=300)
        step("Copying the work over…")
        _fetch_bundle(node, project, session, snap, here, step)
    if action == "worktree":
        name, path = _worktree_at(node, project, here, branch, old)
        if _busy(path):
            raise SyncError("A turn is running in that worktree. Try again when it ends.")
        if os.path.isdir(path):
            step("Replacing the last sync's worktree…")
            git.worktree_remove(here, path, force=True)
        _ok(here, "worktree", "add", "-q", "-f", "-B", name, "--end-of-options", path, head, timeout=300)
        step("Laying the uncommitted changes on top…")
        _lay(path, head, snap)
        return {**rec, "path": path, "repo": here, "branch": name, "project": browser.rel(here)}
    if action == "match":
        if _busy(here):
            raise SyncError("A turn is running in that checkout. Try again when it ends.")
        step("Setting your own changes aside…")
        prev_branch = _git(here, "symbolic-ref", "-q", "--short", "HEAD", timeout=10)[1].strip()
        prev_head = _git(here, "rev-parse", "-q", "--verify", "HEAD", timeout=10)[1].strip()
        stash = _set_aside(here, f"mystical sync: yours, before {_node_slug(node)}'s work ({time.strftime('%Y-%m-%d %H:%M')})")
        moved = _switch(here, head, branch)
        step("Laying the uncommitted changes on top…")
        _lay(here, head, snap)
        undo_rec = {"branch": prev_branch, "head": prev_head, "stash": stash}
        if moved:
            undo_rec["moved"] = {"branch": branch, "was": moved}
        return {**rec, "action": "match", "path": here, "branch": branch, "project": browser.rel(here),
                "undo": undo_rec}
    # clone / copy: a project this machine doesn't have
    dst = _target(project, node)
    if action == "clone":
        step("Cloning from the remote…")
        try:
            rc = subprocess.run(["git", "clone", "-q", "--", st["remote"], dst], capture_output=True, text=True,
                                timeout=1800, env={**os.environ, **_GIT_ENV}).returncode
        except (OSError, subprocess.TimeoutExpired):
            rc = 1
        if rc or not _is_git(dst):
            shutil.rmtree(dst, ignore_errors=True)
            raise SyncError("Couldn't clone it with this machine's git login. Sign in to that remote here, or copy it instead.")
    else:
        os.makedirs(dst)
        _ok(dst, "init", "-q")
    _fetch_bundle(node, project, session, snap, dst, step)
    step("Laying the uncommitted changes on top…")
    _switch(dst, head, branch)
    _lay(dst, head, snap)
    return {**rec, "path": dst, "branch": branch, "project": browser.rel(dst)}


def _copy_files(node: str, project: str, session: str, step) -> dict:
    """A folder that isn't a git repo: the files that differ, one by one. Files the last copy
    wrote that are gone there are removed; nothing else here is deleted."""
    from bridge import browser, node_client

    q = f"project={_q(project)}" + (f"&session={_q(session)}" if session else "")
    step("Listing the files there…")
    man = node_client.api(node, "GET", "/local/sync/manifest", query=q, timeout=900)
    if man.get("error"):
        raise SyncError(man["error"])
    k = _key(node, project)
    old = _load().get(k) or {}
    dst = old.get("path") if old.get("action") == "files" and os.path.isdir(old.get("path") or "") else None
    if not dst:
        base = os.path.join(config.BASE_PATH, project.lstrip("/"))
        dst = base if os.path.isdir(base) and _within(base, config.BASE_PATH) and project.strip("/") else _target(project, node)
    os.makedirs(dst, exist_ok=True)
    files = [f for f in man.get("files") or [] if _safe_rel(f.get("path") or "")]
    for i, f in enumerate(files):
        fp = os.path.join(dst, f["path"])
        if not _within(fp, dst):
            continue
        if os.path.isfile(fp) and os.path.getsize(fp) == f["size"] and _sha(fp) == f["sha"]:
            continue
        step(f"Copying {f['path']} ({i + 1} of {len(files)})…")
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        tmp = fp + ".mystical-sync"
        with open(tmp, "wb") as out:
            got = 0
            while got < f["size"]:
                status_, data, _ = node_client.call(node, "GET", "/node/api/sync/blob", timeout=300,
                                                    query=f"{q}&path={_q(f['path'])}&offset={got}")
                if status_ != 200 or not data:
                    raise SyncError(f"The other machine stopped sending {f['path']}. Sync again.")
                out.write(data)
                got += len(data)
        os.replace(tmp, fp)
    now = {f["path"] for f in files}
    for rel in old.get("copied") or []:
        fp = os.path.join(dst, rel)
        if rel not in now and _safe_rel(rel) and _within(fp, dst) and os.path.isfile(fp):
            os.unlink(fp)
    return {"action": "files", "path": dst, "project": browser.rel(dst), "at": time.time(),
            "tree": node_client.api(node, "GET", "/local/sync/status", query=q, timeout=120).get("tree"),
            "copied": sorted(now)}


def _sha(fp: str) -> str:
    h = hashlib.sha256()
    with open(fp, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def undo(node: str, project: str) -> dict:
    """Your checkout back as it was before "match": the synced state is set aside first (a
    stash), so it isn't lost, then your branch and your own changes come back."""
    d = _load()
    k = _key(node, project)
    rec = d.get(k) or {}
    u = rec.get("undo")
    if not u or not os.path.isdir(rec.get("path") or ""):
        raise SyncError("There's nothing to undo.")
    repo = rec["path"]
    if _busy(repo):
        raise SyncError("A turn is running in that checkout. Try again when it ends.")
    _set_aside(repo, f"mystical sync: {_node_slug(node)}'s work, set aside by undo ({time.strftime('%Y-%m-%d %H:%M')})")
    mv = u.get("moved") or {}
    if mv.get("branch") and mv.get("was"):
        # A branch the sync moved forward goes back where it was (its commits stay reachable
        # from refs/mystical/from/<node id>).
        if mv["branch"] == u.get("branch"):
            _ok(repo, "checkout", "-q", "-B", mv["branch"], mv["was"])
        else:
            _ok(repo, "checkout", "-q", "--detach")
            _ok(repo, "branch", "-q", "-f", mv["branch"], mv["was"])
    if u.get("branch"):
        _ok(repo, "checkout", "-q", u["branch"])
    elif u.get("head"):
        _ok(repo, "checkout", "-q", "--detach", u["head"])
    if u.get("stash"):
        if _git(repo, "stash", "apply", "-q", "--index", u["stash"])[0]:
            _ok(repo, "stash", "apply", "-q", u["stash"])
        ids = _ok(repo, "stash", "list", "--format=%H").split()
        if u["stash"] in ids:
            _git(repo, "stash", "drop", "-q", f"stash@{{{ids.index(u['stash'])}}}")
    _put(k, lambda _: None)
    return {"ok": True}


def remove(node: str, project: str) -> dict:
    """A sync worktree gone, and its branch."""
    from bridge import git

    d = _load()
    k = _key(node, project)
    rec = d.get(k) or {}
    if rec.get("action") != "worktree":
        raise SyncError("There's no sync worktree to remove.")
    if _busy(rec.get("path") or ""):
        raise SyncError("A turn is running in that worktree. Try again when it ends.")
    if os.path.isdir(rec.get("path") or ""):
        git.worktree_remove(rec["repo"], rec["path"], force=True)
    if rec.get("branch"):
        _git(rec["repo"], "branch", "-q", "-D", rec["branch"])
    _put(k, lambda _: None)
    return {"ok": True}
