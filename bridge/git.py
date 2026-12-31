"""Read git status/diff and perform commit/push for a working tree. Stdlib only;
every call shells out to `git -C <cwd> …` with a timeout. Callers pass an absolute
cwd already confined to BASE_PATH by the dashboard's _abs_project.

Moves. Every file list names a file by where it is now (`path`, or `name` in a
commit or comparison) and adds `old_path` when it came from somewhere else; its
+/- are then the edits made on top of the move. In a commit, a comparison and the
index, git's own rename detection says so and there is one row. A move nobody
staged is two rows to git, a deletion and an untracked file, and status() keeps
both: each still has its own stage and discard, and the dirty count still agrees
with badge()'s, which never looks for moves. The new file's row gets `old_path`,
the deleted one's `new_path`, and the deletion's lines aren't counted again. See
_moves() for when the two are called one file."""

import base64
import bisect
import codecs
import glob
import mimetypes
import os
import re
import shutil
import stat
import subprocess
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

from bridge import config, once


def _run(cwd: str, *args: str, timeout: int = 8,
         env: dict | None = None, errors: str | None = None) -> tuple[int, str, str]:
    try:
        # With a full path and close_fds=False subprocess starts git by posix_spawn. The fork it uses
        # otherwise copies the bridge's memory map while every thread waits: on a busy Mac 63 to 91 ms
        # a start, against 5 to 9 (2026-12-30).
        p = subprocess.run(["git", "-C", cwd, *args], executable=shutil.which("git"), close_fds=False,
                           capture_output=True, text=True, timeout=timeout, env=env, errors=errors)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "git timed out"
    except OSError as e:
        return 127, "", str(e)


# `git diff` rewrites the index when a file's stat is stale, --no-optional-locks or
# not. A look at someone's checkout must leave it alone, so it is told not to.
_LOOK = ("--no-optional-locks", "-c", "diff.autoRefreshIndex=false")


def is_repo(cwd: str) -> bool:
    rc, out, _ = _run(cwd, "rev-parse", "--is-inside-work-tree")
    return rc == 0 and out.strip() == "true"


def _safe_path(cwd: str, path: str) -> str | None:
    """Return path relative to cwd iff it stays inside cwd, else None."""
    root = os.path.realpath(cwd)
    full = os.path.realpath(os.path.join(root, path))
    if full == root or full.startswith(root + os.sep):
        return os.path.relpath(full, root)
    return None


def _mutable_path(cwd: str, path: str) -> str | None:
    """_safe_path for writes: also refuses the repo root itself and anything
    under .git, so an editor request can't rewrite or delete the repository."""
    safe = _safe_path(cwd, path)
    if safe is None or safe == "." or safe.split(os.sep)[0] == ".git":
        return None
    return safe


def _status_letter(xy: str) -> str:
    s = xy.replace(".", "")
    return s[0] if s else "M"


def _unquote(path: str) -> str:
    """Git C-quotes a path holding a quote, a tab or a newline, even with quotePath off."""
    if len(path) < 2 or path[0] != '"' or path[-1] != '"':
        return path
    return codecs.escape_decode(path[1:-1].encode("utf-8", "surrogateescape"))[0].decode("utf-8", "replace")


def _parse(raw: str):
    """(branch, upstream, ahead, behind, [(status, path, untracked, xy, old, oid)])
    from porcelain v2. `old` is where a renamed file was, else ""; `oid` is the
    index's blob for a regular file, else "". `upstream` is "" when the branch has never been pushed —
    which is also when ahead/behind stay 0, so the two can't be told apart
    from the counts alone.

    `# branch.upstream` only names the *configured* upstream: git prints it
    even when the remote has no such branch (never pushed, deleted there,
    config carried over from another clone). Only a remote ref that exists adds
    `# branch.ab`, so without that line the upstream counts as "".

    `xy` is porcelain's raw pair: X is the index (staged) state, Y the working
    tree's, `.` meaning unchanged — that pair is the whole staged/unstaged
    split the CHANGES panel draws."""
    branch, upstream, ahead, behind, entries = "", "", 0, 0, []
    tracked = False
    for line in raw.splitlines():
        if line.startswith("# branch.head"):
            branch = line[len("# branch.head"):].strip()
        elif line.startswith("# branch.upstream"):
            upstream = line[len("# branch.upstream"):].strip()
        elif line.startswith("# branch.ab"):
            tracked = True
            for tok in line.split():
                if tok.startswith("+"):
                    ahead = int(tok[1:] or 0)
                elif tok.startswith("-"):
                    behind = int(tok[1:] or 0)
        elif line[:1] == "1":
            # 1 XY sub mH mI mW hH hI path
            cols = line.split(" ", 8)
            if len(cols) > 8:
                xy = cols[1]
                entries.append((_status_letter(xy), _unquote(cols[8]), False, xy, "",
                                cols[7] if cols[4].startswith("100") else ""))
        elif line[:1] == "2":
            parts = line.split(" ", 9)
            rest = parts[9] if len(parts) > 9 else ""
            xy = line.split(" ", 2)[1]
            path, _, old = rest.partition("\t")
            entries.append((_status_letter(xy), _unquote(path), False, xy, _unquote(old), ""))
        elif line.startswith("u "):
            # A conflict's XY is both sides (UU, AA…), which would file it under
            # staged AND unstaged. It belongs in neither until it's resolved, so
            # it reports as unstaged only.
            # u XY sub m1 m2 m3 mW h1 h2 h3 path
            entries.append(("U", _unquote(line.split(" ", 10)[-1]), False, ".U", "", ""))
        elif line.startswith("? "):
            entries.append(("?", _unquote(line[2:]), True, "??", "", ""))
    return branch, upstream if tracked else "", ahead, behind, entries


def _numstat(cwd: str) -> tuple[dict, dict]:
    """({path: (add, del)} of the working tree against the index, the same of the
    index against HEAD). A staged rename counts under its new path."""
    halves = []
    for args in (("diff",), ("diff", "--cached")):
        rc, out, _ = _run(cwd, *_LOOK, *args, "--numstat", "-z", "-M", errors="replace")
        halves.append({name: (add, dele) for name, add, dele in _numstat_z(out)} if rc == 0 else {})
    return halves[0], halves[1]


def _count_lines(path: str) -> int:
    try:
        if os.path.getsize(path) > 1_000_000:
            return 0
        with open(path, "rb") as f:
            return sum(1 for _ in f)
    except OSError:
        return 0


def _porcelain(cwd: str) -> str | None:
    # quotePath=false: emit non-ASCII paths verbatim, not C-quoted ("caf\303\251"),
    # so the path is usable as a pathspec and the file's diff renders.
    # -uall: git collapses a wholly-untracked directory into one "dir/" entry,
    # which has no line count and no diff — the CHANGES panel drew it as an
    # unreadable +0 -0 row. Listing the files inside costs a deeper walk on a
    # dirty tree; ignored directories are still pruned, so it's bounded.
    rc, out, _ = _run(cwd, "--no-optional-locks", "-c", "core.quotePath=false",
                      "status", "--porcelain=v2", "--branch", "-uall", "--find-renames")
    return out if rc == 0 else None


def badge(cwd: str) -> dict | None:
    """Three git runs: GET /local/git/all asks this of every sidebar repo each 10 s.
    status fails outside a work tree, so it answers is_repo too."""
    porcelain = _porcelain(cwd)
    if porcelain is None:
        return None
    branch, upstream, ahead, behind, entries = _parse(porcelain)
    rc, heads, _ = _run(cwd, "for-each-ref", "--format=%(refname)", "refs/heads")
    rc2, trees, _ = _run(cwd, "worktree", "list", "--porcelain")
    return {"branch": branch, "upstream": upstream,
            "ahead": ahead, "behind": behind, "dirty": len(entries),
            "branches": len(heads.split()) if rc == 0 else 0,
            # linked worktrees only (main checkout excluded), matching WORKTREES tab
            "worktrees": max(0, sum(ln.startswith("worktree ") for ln in trees.splitlines()) - 1)
                         if rc2 == 0 else 0}


def status(cwd: str) -> dict:
    if not is_repo(cwd):
        return {"is_repo": False, "branch": "", "upstream": "", "ahead": 0, "behind": 0,
                "dirty": 0, "files": []}
    branch, upstream, ahead, behind, entries = _parse(_porcelain(cwd) or "")
    tree, index = _numstat(cwd)
    moves = _moves(cwd, entries)
    gone = {m["old"]: new for new, m in moves.items()}
    files = []
    for st, path, untracked, xy, old, _oid in entries:
        a, b = tree.get(path, (0, 0)), index.get(path, (0, 0))
        if path in moves:
            a, old = (moves[path]["add"], moves[path]["del"]), moves[path]["old"]
        elif untracked:
            a = _count_lines(os.path.join(cwd, path)), 0
        elif path in gone:
            a = 0, 0      # its lines went with it; anything staged on it still counts
        row = {"path": path, "status": st, "add": a[0] + b[0], "del": a[1] + b[1],
               "x": xy[0], "y": xy[1]}
        if old:
            row["old_path"] = old
        if path in gone:
            row["new_path"] = gone[path]
        files.append(row)
    st = {"is_repo": True, "branch": branch, "upstream": upstream,
          "ahead": ahead, "behind": behind,
          "dirty": len(files), "files": files, "fetched_at": _fetched_at(cwd)}
    if branch and branch != "(detached)" and not upstream:
        st["unpublished"] = _unpublished(cwd)
    return st


# Moves nobody staged. Past these a deletion and a new file stay two rows.
_MOVE_FILES = (500, 2000)     # deleted, and new ones about the size of one of them
_MOVE_BYTES = 32_000_000      # read from disk and from the object store together
_MOVE_WORK = 2_000_000        # lines weighed to score edited files against each other
_MOVE_LEAD = 10               # how far (in %) a match must beat every other
_WORDY = re.compile(rb"[^\W_]{2}|[\x80-\xff]")
_moves_seen: dict[str, tuple] = {}     # checkout -> (what was compared, the answer)
_moves_lock = threading.Lock()


def _moves(cwd: str, entries: list) -> dict:
    """{new path: {old, oid, sig, add, del}} for files deleted here and untracked
    there that are one file moved, edited or not. add/del are against the index's
    copy of the old one, as an unstaged change's are.

    Git only finds renames among files it tracks, and staging the new one to ask
    (even `add -N`) would change the user's index, so this reads both sides
    itself. It writes nothing. Two files with the same content are one file moved;
    otherwise they must share half their text by size (git's own bar), 60% when
    the name changed too, and beat every other candidate by _MOVE_LEAD. Two equally
    good answers mean no answer: two honest rows beat one wrong move.

    status() polls this, so the answer is kept until a deleted file's blob or a new
    file's stat changes; with no deletion or no new file it costs nothing. Only an
    index entry HEAD also has is a source (.D, MD): a file staged as new or renamed
    and then moved again has no original at that path to compare with."""
    gone = {e[1]: e[5] for e in entries if e[3] in (".D", "MD") and e[5]}
    fresh = [e[1] for e in entries if e[2]]
    if not gone or not fresh or len(gone) > _MOVE_FILES[0]:
        return {}
    root = os.path.realpath(cwd)
    stats = {}
    for path in fresh:
        try:
            st = os.lstat(os.path.join(root, path))
        except OSError:
            continue
        if stat.S_ISREG(st.st_mode) and 0 < st.st_size <= _MAX_FILE:
            stats[path] = st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns
    asked = gone, stats
    seen = _moves_seen.get(root)
    if seen and seen[0] == asked:
        return seen[1]
    found = {}
    for old, new in _match_moves(root, gone, stats):
        before = seen and seen[1].get(new)
        if before and (before["oid"], before["sig"]) == (gone[old], stats[new]):
            found[new] = {**before, "old": old}
            continue
        rc, out, _ = _run(cwd, *_LOOK, "--literal-pathspecs", "diff",
                          "--numstat", "-z", gone[old], "--", new, errors="replace")
        nums = _numstat_z(out)
        if rc == 0:
            add, dele = nums[0][1:] if nums else (0, 0)
            found[new] = {"old": old, "oid": gone[old], "sig": stats[new], "add": add, "del": dele}
    with _moves_lock:
        _moves_seen.pop(root, None)
        _moves_seen[root] = asked, found
        while len(_moves_seen) > 64:
            del _moves_seen[next(iter(_moves_seen))]
    return found


def _blobs(cwd: str, oids: list[str], check: bool = False) -> dict:
    """{oid: bytes}, or {oid: size} with `check`, for the blobs this clone has."""
    try:
        # A partial clone would fetch a missing blob over the network from here.
        p = subprocess.run(["git", "-C", cwd, "cat-file", "--batch-check" if check else "--batch"],
                           input="".join(o + "\n" for o in oids).encode(), capture_output=True,
                           timeout=8, env={**os.environ, "GIT_NO_LAZY_FETCH": "1"})
    except (subprocess.TimeoutExpired, OSError):
        return {}
    out, found, i = p.stdout, {}, 0
    while i < len(out):
        end = out.find(b"\n", i)
        if end < 0:
            break
        head = out[i:end].split()
        i = end + 1
        if len(head) != 3 or head[1] != b"blob":
            continue     # "<oid> missing"
        size = int(head[2])
        if check:
            found[head[0].decode()] = size
        else:
            found[head[0].decode()] = out[i:i + size]
            i += size + 1
    return found


def _match_moves(root: str, gone: dict, stats: dict) -> list[tuple[str, str]]:
    """The [(old, new)] of _moves, from {old: oid} and {new: (ino, size, …)}."""
    sizes = {o: n for o, n in _blobs(root, list(set(gone.values())), check=True).items()
             if 0 < n <= _MAX_FILE}
    olds = {p: o for p, o in gone.items() if o in sizes}
    ladder = sorted(set(sizes.values()))

    def near(size):       # some deleted file is within half to double of it
        i = bisect.bisect_left(ladder, size / 2)
        return i < len(ladder) and ladder[i] <= size * 2
    news = [p for p, st in stats.items() if near(st[1])]
    if (not olds or not news or len(news) > _MOVE_FILES[1]
            or sum(sizes.values()) + sum(stats[p][1] for p in news) > _MOVE_BYTES):
        return []
    blobs = _blobs(root, list(sizes))
    old_text = {p: blobs[o] for p, o in olds.items() if o in blobs}
    new_text = {}
    for path in news:
        try:
            with open(os.path.join(root, path), "rb") as f:
                new_text[path] = f.read(_MAX_FILE + 1)
        except OSError:
            pass
    pairs = []

    # The same content, whatever the name. Several copies: only the ones whose
    # path ends alike, further than any other's, are told apart.
    same = defaultdict(lambda: ([], []))
    for side, texts in enumerate((old_text, new_text)):
        for path, text in texts.items():
            same[text][side].append(path)
    for text, (a, b) in same.items():
        if not a or not b:
            continue
        for path in a:
            del old_text[path]
        for path in b:
            del new_text[path]
        if not text.strip():
            continue
        # A one-line file (`export {};`) is the same as many: its name must agree too.
        if len(a) == len(b) == 1 and (len(text) >= 32 or _tail(a[0], b[0])):
            pairs.append((a[0], b[0]))
        elif len(a) * len(b) <= 10_000:
            pairs += _clear({(o, n): _tail(o, n) for o in a for n in b if _tail(o, n)}, 1)

    # Edited on the way: how much of the text is still there, line by line.
    def lines(text):
        c = Counter(ln.rstrip(b"\r") for ln in text.split(b"\n") if ln.strip())
        return c, sum((len(ln) + 1) * n for ln, n in c.items())
    olds, news = ({p: lines(t) for p, t in texts.items() if b"\0" not in t}
                  for texts in (old_text, new_text))
    todo = [(o, n) for o, (_c, a) in olds.items() for n, (_d, b) in news.items()
            if a and b and 2 * min(a, b) >= max(a, b)]

    def work(some):
        return sum(min(len(olds[o][0]), len(news[n][0])) for o, n in some)
    if work(todo) > _MOVE_WORK:
        # shortcut: past this only files that kept their name are weighed, so a rival under
        # another name goes unseen. Index the lines if someone moves this much at once.
        todo = [(o, n) for o, n in todo if _tail(o, n)]
        if work(todo) > _MOVE_WORK:
            return pairs
    scores = {}
    for o, n in todo:
        (a, asize), (b, bsize) = olds[o], news[n]
        if len(a) > len(b):
            a, b = b, a
        kept = [(ln, min(c, b[ln])) for ln, c in a.items() if ln in b]
        score = 100 * sum((len(ln) + 1) * c for ln, c in kept) // max(asize, bsize)
        named = _tail(o, n) > 0
        # Closing brackets alone aren't a likeness.
        if score >= (50 if named else 60) and sum(bool(_WORDY.search(ln)) for ln, _c in kept) >= 3:
            scores[o, n] = score + (_MOVE_LEAD if named else 0)
    return pairs + _clear(scores, _MOVE_LEAD)


def _tail(a: str, b: str) -> int:
    """How many names two paths end in alike: 0 when the files' own names differ."""
    n = 0
    for x, y in zip(reversed(a.split("/")), reversed(b.split("/"))):
        if x != y:
            break
        n += 1
    return n


def _clear(scores: dict, lead: int) -> list[tuple[str, str]]:
    """The pairs that beat every other pair with either file by `lead`; each one
    settled takes its files out of the running, until nothing more is clear."""
    pairs = []
    while scores:
        by = defaultdict(list)
        for (o, n), score in scores.items():
            by[0, o].append(score)
            by[1, n].append(score)

        def ahead(key, score):
            return sum(s > score - lead for s in by[key]) == 1
        won = [(o, n) for (o, n), s in scores.items() if ahead((0, o), s) and ahead((1, n), s)]
        if not won:
            break
        pairs += won
        used = {(0, o) for o, _ in won} | {(1, n) for _, n in won}
        scores = {(o, n): s for (o, n), s in scores.items() if (0, o) not in used and (1, n) not in used}
    return pairs


def move_of(cwd: str, path: str) -> tuple[str, str] | None:
    """(old path, new path) when `path` is either end of an uncommitted move, staged
    or not. A file both HEAD and the disk have at this path isn't one, and says so
    in one git run."""
    there = os.path.lexists(os.path.join(cwd, path))
    if there and _run(cwd, "cat-file", "-e", f"HEAD:./{path}")[0] == 0:
        return None
    entries = _parse(_porcelain(cwd) or "")[4]
    pairs = {e[1]: e[4] for e in entries if e[4]}
    pairs.update((new, m["old"]) for new, m in _moves(cwd, entries).items())
    if path in pairs:
        return pairs[path], path
    if there:
        return None      # something else is at the old path now
    return next(((old, new) for new, old in pairs.items() if old == path), None)


def _fetched_at(cwd: str) -> float | None:
    """When this repo last fetched, from any of its checkouts: FETCH_HEAD is per
    worktree, but the remote-tracking refs a fetch moves are shared, so the
    newest one says how fresh status()'s behind count is. None = never."""
    rc, out, _ = _run(cwd, "rev-parse", "--git-common-dir")
    if rc != 0:
        return None
    common = os.path.join(cwd, out.strip())
    newest = None
    for head in [os.path.join(common, "FETCH_HEAD"),
                 *glob.glob(os.path.join(common, "worktrees", "*", "FETCH_HEAD"))]:
        try:
            t = os.path.getmtime(head)
        except OSError:
            continue
        newest = t if newest is None else max(newest, t)
    return newest


def _unpublished(cwd: str) -> int | None:
    """Commits a publish would send (on no remote branch yet), or None when
    there is no origin to publish to — push() publishes to origin."""
    if _run(cwd, "remote", "get-url", "origin")[0] != 0:
        return None
    rc, out, _ = _run(cwd, "rev-list", "--count", "HEAD", "--not", "--remotes")
    return int(out.strip() or 0) if rc == 0 else 0


def diff(cwd: str, path: str) -> str:
    """One file's uncommitted changes as a patch, against HEAD. A moved file's is
    against the original, asked for by either path."""
    safe = _safe_path(cwd, path)
    if safe is None:
        return ""
    if move := move_of(cwd, safe):
        old, new = move
        if os.path.lexists(os.path.join(cwd, new)):
            return _moved_diff(cwd, old, new)
        safe = old      # renamed in the index, then deleted
    rc, out, _ = _run(cwd, *_LOOK, "status", "--porcelain", "--", safe)
    if out.startswith("??"):
        _rc, out, _err = _run(cwd, "diff", "--no-index", "--", os.devnull, safe)
        return out
    rc, _o, _e = _run(cwd, "rev-parse", "--verify", "HEAD")
    args = [*_LOOK, "diff"] + (["HEAD"] if rc == 0 else []) + ["--", safe]
    _rc, out, _err = _run(cwd, *args)
    return out


def _moved_diff(cwd: str, old: str, new: str) -> str:
    """HEAD's `old` against `new` on disk, under git's rename header. Compared as two
    named files: `diff HEAD -M` splits a rename again once the edits pass half of it,
    and never sees an untracked file."""
    rc, oid, _ = _run(cwd, "rev-parse", "--verify", "--quiet", f"HEAD:./{old}")
    if rc != 0:
        return ""
    _rc, out, _err = _run(cwd, *_LOOK, "--literal-pathspecs", "diff",
                          oid.strip(), "--", new, errors="replace")
    head = f"diff --git a/{old} b/{new}\nrename from {old}\nrename to {new}\n"
    if "\n@@ " in out:
        return f"{head}--- a/{old}\n+++ b/{new}\n" + out[out.index("\n@@ ") + 1:]
    return head + "".join(ln + "\n" for ln in out.splitlines() if ln.startswith("Binary files "))


def _has_staged(cwd: str) -> bool:
    # rc 1 = the index differs from HEAD. 0 = nothing staged, anything else
    # (no HEAD yet, broken repo) is read as nothing staged so commit still
    # falls back to staging everything.
    rc, _o, _e = _run(cwd, "diff", "--cached", "--quiet")
    return rc == 1


def commit(cwd: str, message: str) -> tuple[bool, str]:
    """Commit the index; with nothing staged, stage everything first. That's the
    VS Code rule, and it's what makes CHANGES' staged section mean anything —
    an unconditional `add -A` would sweep up the changes you deliberately left
    out. With an empty index the behaviour is unchanged: commit all."""
    if not _has_staged(cwd):
        rc, out, err = _run(cwd, "add", "-A")
        if rc != 0:
            return False, (err or out or "git add failed").strip()
    rc, out, err = _run(cwd, "commit", "-m", message)
    return rc == 0, (out + err).strip()


def _safe_paths(cwd: str, paths: list[str]) -> list[str]:
    return [p for p in (_mutable_path(cwd, x) for x in paths) if p]


def _addable(cwd: str, safe: list[str]) -> list[str]:
    """`safe` without the paths git has nothing to add for. A staged rename's old path
    is in neither the index nor the tree, and one such path fails the whole `add`."""
    rc, out, _ = _run(cwd, "ls-files", "-z", "--", *safe)
    known = set(_ztokens(out)) if rc == 0 else set()
    return [p for p in safe if p in known or os.path.lexists(os.path.join(cwd, p))] or safe


def stage(cwd: str, paths: list[str]) -> tuple[bool, str]:
    safe = _safe_paths(cwd, paths)
    if not safe:
        return False, "no files selected"
    rc, out, err = _run(cwd, "add", "--", *_addable(cwd, safe))
    return rc == 0, (out + err).strip()


def unstage(cwd: str, paths: list[str]) -> tuple[bool, str]:
    safe = _safe_paths(cwd, paths)
    if not safe:
        return False, "no files selected"
    rc, out, err = _run(cwd, "restore", "--staged", "--", *safe)
    return rc == 0, (out + err).strip()


def discard(cwd: str, paths: list[str]) -> tuple[bool, str]:
    """Throw away working-tree changes. A tracked file goes back to the index;
    an untracked one is deleted, because there is no earlier version to go
    back to — same as VS Code's Discard Changes, and just as unrecoverable. To
    undo an unstaged move, send both its paths: the original comes back first,
    and if it can't, nothing is deleted. A file only announced to the index
    (`git add -N`) is an untracked one here: what the index holds for it is empty."""
    safe = _safe_paths(cwd, paths)
    if not safe:
        return False, "no files selected"
    rc, out, _ = _run(cwd, "-c", "core.quotePath=false", "ls-files", "--", *safe)
    tracked = {p for p in out.splitlines() if p} if rc == 0 else set()
    rc, out, _ = _run(cwd, *_LOOK, "diff", "--relative", "--no-renames", "--diff-filter=A", "--name-only", "-z", "--", *safe)
    announced = tracked & set(_ztokens(out)) if rc == 0 else set()
    tracked -= announced
    ok, notes = True, []
    if tracked:
        rc, out, err = _run(cwd, "restore", "--worktree", "--", *sorted(tracked))
        ok = rc == 0
        notes.append((out + err).strip())
        if not ok:
            return False, notes[0]
    if announced:
        rc, out, err = _run(cwd, "rm", "--cached", "-qf", "--", *sorted(announced))
        if rc != 0:
            return False, (out + err).strip()
    for rel in safe:
        if rel in tracked:
            continue
        good, note = delete_path(cwd, rel)
        ok = ok and good
        if not good:
            notes.append(note)
    return ok, "\n".join(n for n in notes if n)


def commit_paths(cwd: str, message: str, paths: list[str]) -> tuple[bool, str]:
    """Commit only `paths` (a partial commit): stage exactly those, then commit
    just them via pathspec, leaving any other changes uncommitted."""
    safe = [p for p in (_safe_path(cwd, x) for x in paths) if p]
    if not safe:
        return False, "no files selected"
    rc, out, err = _run(cwd, "add", "--", *_addable(cwd, safe))
    if rc != 0:
        return False, (err or out or "git add failed").strip()
    rc, out, err = _run(cwd, "commit", "-m", message, "--", *safe)
    return rc == 0, (out + err).strip()


# --- editor: browse / read / write the working tree ------------------------
# Backs the EDITOR tab. Every path is confined to cwd by _safe_path; the caller
# resolves cwd to a project/worktree already inside BASE_PATH.
_MAX_FILE = 1_000_000  # 1 MB — above this the editor won't load/edit the file
# Types the browser renders on its own — handed over as-is, never parsed here,
# so they get a looser cap than text (a 3 MB PDF is an ordinary PDF).
_MAX_MEDIA = 8_000_000
_VIEWABLE = ("image/", "application/pdf", "video/", "audio/")


# ponytail: name-matched skip list, not configurable — these are what turn a
# 1k-path tree into a 60k-path one (node_modules alone is 62k here), and the
# browser holds the whole list in memory. Add a name if another shows up.
_TREE_SKIP = {"node_modules", ".venv", "venv", "__pycache__",
              ".pytest_cache", ".mypy_cache", ".ruff_cache"}


def list_tree(cwd: str, ignored: bool = True) -> list[str]:
    """Every editable file in the working tree — tracked plus untracked,
    .gitignore'd files included (minus _TREE_SKIP) — as sorted repo-relative
    paths. `-z` keeps non-ASCII paths verbatim; empty list if cwd isn't a
    repo. The skip list also goes to git as exclude pathspecs so it never
    walks those dirs: on this repo that is 52k paths (4.5MB) down to 3.4k, and
    94ms down to 8ms. The Python filter stays — it is the exact-component
    check the globs only approximate. ignored=False leaves out untracked files
    .gitignore covers: the composer's @ list, like Claude Code's own picker
    (on this repo 85k paths, 7.7 MB, down to 1.8k)."""
    if not is_repo(cwd):
        return []
    rc, out, _ = _run(cwd, "-c", "core.quotePath=false", "ls-files", "-z",
                      "--cached", "--others", *(() if ignored else ("--exclude-standard",)), "--", ".",
                      *(f":(exclude,glob)**/{d}/**" for d in sorted(_TREE_SKIP)))
    if rc != 0:
        return []
    return sorted(p for p in set(_ztokens(out))
                  if _TREE_SKIP.isdisjoint(p.split("/")[:-1]))


def list_dir(cwd: str, rel: str) -> dict | None:
    """One level of `list_tree`: the folders and files directly inside `rel`
    ("" or "/" for the repo root), each a bare name, sorted. FILES reads the tree
    a level at a time, the open folders only (dashboard lib/lazytree), so a chat
    switch into a 23k-path repo moves a few KB, not 1.9 MB of paths the browser
    then sorts. `--directory` keeps git from walking a folder nothing in is
    tracked (an ignored scratch dir, a build output): it comes back as one `dir/`
    entry, which is all a level needs. None if `rel` leaves the repo."""
    rel = rel.strip("/")
    if rel:
        safe = _safe_path(cwd, rel)
        if safe is None or safe == "." or safe.split(os.sep)[0] == ".git":
            return None
        rel = safe.replace(os.sep, "/")
    if not is_repo(cwd):
        return {"dirs": [], "leaves": []}
    rc, out, _ = _run(cwd, "-c", "core.quotePath=false", "ls-files", "-z", "--cached", "--others",
                      "--directory", "--no-empty-directory", "--", f"{rel}/" if rel else ".",
                      *(f":(exclude,glob)**/{d}/**" for d in sorted(_TREE_SKIP)))
    if rc != 0:
        return {"dirs": [], "leaves": []}
    cut = len(rel) + 1 if rel else 0
    dirs: set[str] = set()
    leaves: set[str] = set()
    paths = _ztokens(out)
    if rel and paths == [rel + "/"]:
        # The folder asked for is one git didn't walk: nothing in it is tracked, so
        # everything in it is an untracked file list_tree would list. Its own entries
        # are the level. (An empty subfolder shows here, which git can't see.)
        try:
            with os.scandir(os.path.join(os.path.realpath(cwd), rel)) as it:
                for e in it:
                    if e.is_dir(follow_symlinks=False):
                        if e.name not in _TREE_SKIP:
                            dirs.add(e.name)
                    else:
                        leaves.add(e.name)
        except OSError:
            pass
        return {"dirs": sorted(dirs), "leaves": sorted(leaves)}
    for p in paths:
        if cut and not p.startswith(rel + "/"):
            continue
        parts = p[cut:].split("/")
        if not parts[0] or not _TREE_SKIP.isdisjoint(parts[:-1]):
            continue
        if len(parts) > 1:      # deeper, or "name/" for a folder git didn't walk
            dirs.add(parts[0])
        else:
            leaves.add(parts[0])
    return {"dirs": sorted(dirs), "leaves": sorted(leaves - dirs)}


def ignored_paths(cwd: str) -> list[str]:
    """Which of `list_tree`'s paths .gitignore covers — the editor dims those rows
    the way VS Code does, it never drops them. `--directory` collapses a wholly
    ignored dir to one `dir/` entry, and anything under an entry we already kept is
    redundant, so a 25k-file tree comes back as a handful of prefixes."""
    if not is_repo(cwd):
        return []
    rc, out, _ = _run(cwd, "-c", "core.quotePath=false", "ls-files", "-z",
                      "--others", "--ignored", "--exclude-standard", "--directory")
    if rc != 0:
        return []
    kept: list[str] = []
    for p in sorted(set(_ztokens(out))):
        if not any(p.startswith(d) for d in kept if d.endswith("/")):
            kept.append(p)
    return kept


def _is_text(raw: bytes) -> bool:
    if b"\x00" in raw[:8192]:
        return False
    try:
        raw.decode("utf-8")   # a real video or image fails within its first bytes
    except UnicodeDecodeError:
        return False
    return True


def read_file(cwd: str, path: str) -> dict:
    """Load a working-tree file for the editor. Returns {ok, path, content,
    binary, too_large, size}; content is "" when binary or too_large. Binary is
    detected by a NUL byte, so genuine source (UTF-8) always loads. Anything the
    browser can display itself — images, PDFs, video, audio — instead carries
    `media` (a data URL) and `mime`, which the editor renders in place of the
    binary placeholder."""
    safe = _safe_path(cwd, path)
    if safe is None:
        return {"ok": False, "error": "path escapes workspace"}
    full = os.path.join(os.path.realpath(cwd), safe)
    if not os.path.isfile(full):
        return {"ok": False, "error": "not a file"}
    ctype = _guess_type(full)
    # svg is text the editor should keep editing, not media to hand off
    media = ctype.startswith(_VIEWABLE) and ctype != "image/svg+xml"
    try:
        size = os.path.getsize(full)
        if size > (_MAX_MEDIA if media else _MAX_FILE):
            return {"ok": True, "path": safe, "content": "", "binary": False,
                    "too_large": True, "size": size}
        with open(full, "rb") as f:
            raw = f.read()
    except OSError as e:
        return {"ok": False, "error": str(e)}
    # The type was guessed from the extension alone, and `.ts` is MPEG-TS video
    # to mimetypes: TypeScript opened as a video player. Bytes with no NUL that
    # decode as UTF-8 are source, so they load as text under the text cap.
    if media and _is_text(raw):
        media = False
        if size > _MAX_FILE:
            return {"ok": True, "path": safe, "content": "", "binary": False,
                    "too_large": True, "size": size}
    # ponytail: data URL rather than a raw-bytes route — no second authed
    # endpoint to gate, and the cap keeps the JSON payload bounded
    if media:
        return {"ok": True, "path": safe, "content": "", "binary": True,
                "too_large": False, "size": size, "mime": ctype,
                "media": f"data:{ctype};base64,{base64.b64encode(raw).decode()}"}
    if b"\x00" in raw:
        return {"ok": True, "path": safe, "content": "", "binary": True,
                "too_large": False, "size": size}
    return {"ok": True, "path": safe, "content": raw.decode("utf-8", "replace"),
            "binary": False, "too_large": False, "size": size}


def _is_mpeg_ts(full: str) -> bool:
    """A transport stream opens on the sync byte 0x47 and is binary; TypeScript
    is UTF-8 text. The head is enough to tell them apart."""
    try:
        with open(full, "rb") as f:
            head = f.read(8192)
    except OSError:
        return False
    if not head or head[0] != 0x47:
        return False
    try:
        head.decode("utf-8")
    except UnicodeDecodeError as e:
        return e.start < len(head) - 3    # not just a character cut at the edge
    return b"\x00" in head


def _guess_type(full: str) -> str:
    """mimetypes' guess, except `.ts`, which it reads from the machine's tables:
    video/mp2t on one, text/vnd.trolltech.linguist (Qt's translation files) on
    another. Decided by the bytes instead, so it opens the same everywhere."""
    if full.lower().endswith(".ts"):
        return "video/mp2t" if _is_mpeg_ts(full) else "text/x-typescript"
    return mimetypes.guess_type(full)[0] or ""


def read_head(cwd: str, path: str) -> dict:
    """What a working-tree file is compared with: its text at HEAD, from the path it
    had there → {ok, path, exists, content}, plus `old_path` for a file that moved
    here, or `new_path` for one that moved away. `binary` stands in for content that
    isn't text or is over the editor's cap, which must not read as an empty original.
    `cat-file` rather than file_at(): one call tells "absent" from "empty", and a
    directory or a repo with no commits fails it instead of printing a tree. `./`
    keeps the path cwd-relative like every other editor path."""
    safe = _safe_path(cwd, path)
    if safe is None:
        return {"ok": False, "error": "path escapes workspace"}
    out = {"ok": True, "path": safe}
    if move := move_of(cwd, safe):
        out.update({"old_path": move[0]} if move[1] == safe else {"new_path": move[1]})
    obj = f"HEAD:./{out.get('old_path', safe)}"
    rc, size, _ = _run(cwd, "cat-file", "-s", obj)
    if rc == 0 and int(size) > _MAX_FILE:
        return {**out, "exists": True, "content": "", "binary": True}
    rc, text, _ = _run(cwd, "cat-file", "blob", obj, errors="replace")
    if "\0" in text:
        return {**out, "exists": True, "content": "", "binary": True}
    return {**out, "exists": rc == 0, "content": text if rc == 0 else ""}


def write_file(cwd: str, path: str, content: str) -> tuple[bool, str]:
    """Save `content` to a working-tree file (creating parent dirs). newline=""
    keeps the browser's LF line endings verbatim. Returns (ok, path-or-error)."""
    safe = _mutable_path(cwd, path)
    if safe is None:
        return False, "path escapes workspace"
    full = os.path.join(os.path.realpath(cwd), safe)
    try:
        parent = os.path.dirname(full)
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(full, "w", encoding="utf-8", newline="") as f:
            f.write(content)
        return True, safe
    except OSError as e:
        return False, str(e)


_IDENT = re.compile(r"[A-Za-z_$][\w$]*")
# Declaration shapes for go-to-definition, %s = the escaped identifier. POSIX
# ERE: `git grep -E` knows no \s or \w.
_DEF_PATTERNS = (
    # function foo( · def foo( · class Foo · const foo = · type Foo = · fn foo
    r"(^|[^[:alnum:]_$])(function\*?|def|class|interface|type|enum|struct|trait"
    r"|fn|func|const|let|var)[[:space:]]+%s([^[:alnum:]_$]|$)",
    # fileWrite: (project) => · foo = () => · foo = async (
    r"^[[:space:]]*(export[[:space:]]+)?((static|async|public|private|protected"
    r"|readonly)[[:space:]]+)*%s[[:space:]]*(\??:|=)[[:space:]]*(async[[:space:]]+)?"
    r"(\(|function|<)",
    # save() { · async load(x: T): Promise<void> {  — not the call foo(a, () => {
    r"^[[:space:]]*((static|async|public|private|protected|get|set)[[:space:]]+)*"
    r"%s[[:space:]]*\(.*\)[[:space:]]*(:[^=]*)?\{[[:space:]]*$",
)


# Dependency folders FILES' search skips unless asked (deps=True). A folder by
# these names anywhere in the tree, tracked or not.
# shortcut: a fixed list of the common ecosystems' folders; read each project's
# manifests (package.json workspaces, go.mod's vendor) if a project needs its own.
DEP_DIRS = ("node_modules", "bower_components", "jspm_packages", ".pnpm-store", ".yarn",
            "vendor", ".venv", "venv", "site-packages", "__pypackages__", "Pods", "Carthage",
            ".gradle")


def grep(cwd: str, query: str, limit: int | None = None, mode: str = "",
         hidden: bool = True, ignored: bool = False, deps: bool = False,
         paths: "list[str] | None" = None) -> list[dict]:
    """EDITOR search-in-files: case-insensitive fixed-string search over the
    working tree (tracked + untracked, binaries skipped) → [{path, line, text}].
    `-e` keeps a query starting with `-` from being read as a flag. rc 1 just
    means no matches.

    FILES' search picks its scope: `hidden` takes in dot-files and dot-folders,
    `ignored` the .gitignored files, `deps` the dependency folders (DEP_DIRS),
    which stay out even with `ignored` unless asked for. Defaults: VS Code's.

    Recursion into submodules is turned off for the call: `submodule.recurse`
    in a user's own gitconfig makes `git grep --untracked` refuse to run at all.
    The output is read as it comes and git stopped at the cap, so a search of a
    big tree (node_modules in) ends at its first hits instead of timing out.

    mode="word" is find-references: case-sensitive, whole word. mode="def" is
    go-to-definition: `query` must be an identifier (else [] — no regex is ever
    built from raw input), tried against _DEF_PATTERNS. Each mode has its own
    per-file cap and default `limit`.

    `paths` limits the search to those files, each matched literally (no glob,
    no magic), as the PROJECT pane's Docs text search does with the docs'
    paths; one that leaves the tree is dropped. Given and all dropped, it finds
    nothing rather than searching everything."""
    if not query or not is_repo(cwd):
        return []
    if mode == "word":
        args, cap, top = ["-w", "-F", "-e", query], "50", 300
    elif mode == "def":
        if not _IDENT.fullmatch(query):
            return []
        name = query.replace("$", r"\$")   # the one ERE metachar an identifier can hold
        args, cap, top = ["-E"] + [a for p in _DEF_PATTERNS for a in ("-e", p % name)], "20", 100
    else:
        args, cap, top = ["-i", "-F", "-e", query], "20", 200
    spec = []
    if paths is not None:
        inside = [p for p in (str(x).strip() for x in paths)
                  if p and not os.path.isabs(p) and ".." not in p.replace("\\", "/").split("/")]
        if not inside:
            return []
        spec += [f":(literal){p}" for p in inside[:500]]
    if not hidden:
        spec += [":(exclude,glob)**/.*", ":(exclude,glob)**/.*/**"]
    if not deps:
        spec += [f":(exclude,glob)**/{d}/**" for d in DEP_DIRS]
    base = ("-c", "core.quotePath=false", "-c", "submodule.recurse=false", "grep", "-I", "-n",
            "--untracked", "--no-exclude-standard" if ignored else "--exclude-standard")
    rc, lines = _grep_lines(cwd, [*base, "--max-count", cap, *args, "--", *spec], limit or top)
    if rc > 1:   # --max-count wants git ≥ 2.38 — fall back to an uncapped grep
        rc, lines = _grep_lines(cwd, [*base, *args, "--", *spec], limit or top)
    if rc > 1:
        return []
    hits: list[dict] = []
    for line in lines:
        path, _, rest = line.partition(":")
        num, _, text = rest.partition(":")
        if not num.isdigit():
            continue
        hits.append({"path": path, "line": int(num), "text": text.strip()[:200]})
    return hits


def _grep_lines(cwd: str, args: list, top: int, timeout: float = 15) -> tuple[int, list]:
    """`git grep`'s output lines, read as they come: at `top` lines git is
    stopped and the run counts as found (rc 0). Past `timeout`, what came so far."""
    try:
        p = subprocess.Popen(["git", "-C", cwd, *args], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, text=True, errors="replace")
    except OSError:
        return 127, []
    lines: list = []
    done = threading.Timer(timeout, p.kill)
    done.start()
    try:
        assert p.stdout is not None
        for line in p.stdout:
            lines.append(line.rstrip("\n"))
            if len(lines) >= top:
                p.kill()
                break
    finally:
        done.cancel()
        p.stdout and p.stdout.close()
        rc = p.wait()
    if len(lines) >= top or (rc < 0 and lines):
        return 0, lines
    return rc, lines


def create_path(cwd: str, path: str, directory: bool = False) -> tuple[bool, str]:
    """New empty file (with parents) or new directory. Refuses to clobber."""
    safe = _mutable_path(cwd, path)
    if safe is None:
        return False, "path escapes workspace"
    full = os.path.join(os.path.realpath(cwd), safe)
    if os.path.exists(full):
        return False, "already exists"
    try:
        if directory:
            os.makedirs(full)
        else:
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "x"):
                pass
    except OSError as e:
        return False, str(e)
    return True, safe


def rename_path(cwd: str, path: str, to: str) -> tuple[bool, str]:
    """Rename/move a file or directory inside the working tree."""
    src = _mutable_path(cwd, path)
    dst = _mutable_path(cwd, to)
    if src is None or dst is None:
        return False, "path escapes workspace"
    root = os.path.realpath(cwd)
    full_src, full_dst = os.path.join(root, src), os.path.join(root, dst)
    if not os.path.exists(full_src):
        return False, "not found"
    if os.path.exists(full_dst):
        return False, "already exists"
    try:
        parent = os.path.dirname(full_dst)
        if parent:
            os.makedirs(parent, exist_ok=True)
        os.rename(full_src, full_dst)
    except OSError as e:
        return False, str(e)
    return True, dst


def delete_path(cwd: str, path: str) -> tuple[bool, str]:
    """Delete a file, or a directory and its contents."""
    safe = _mutable_path(cwd, path)
    if safe is None:
        return False, "path escapes workspace"
    full = os.path.join(os.path.realpath(cwd), safe)
    try:
        if os.path.isdir(full) and not os.path.islink(full):
            shutil.rmtree(full)
        else:
            os.remove(full)
    except OSError as e:
        return False, str(e)
    return True, safe


def diff_multi(cwd: str, paths: list[str], limit: int = 8000) -> str:
    """Concatenated working-tree diff for `paths` (tracked + untracked), capped at
    `limit` chars — feeds commit-message generation without unbounded token cost."""
    chunks: list[str] = []
    total = 0
    moves = _moves(cwd, _parse(_porcelain(cwd) or "")[4])
    told = {moves[p]["old"] for p in paths if p in moves}    # with the file it became
    for p in paths:
        if p in told:
            continue
        d = diff(cwd, p)
        if not d:
            continue
        chunks.append(d)
        total += len(d)
        if total >= limit:
            break
    return "\n".join(chunks)[:limit]


_FENCE_RE = re.compile(r"^```[^\n]*\n(.*)\n```$", re.S)


def clean_commit_message(raw: str) -> str:
    """Strip a model's markdown code fence / wrapping quotes from a commit message."""
    s = (raw or "").strip()
    m = _FENCE_RE.match(s)
    if m:
        s = m.group(1).strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"' and '"' not in s[1:-1]:
        s = s[1:-1].strip()
    return s[:2000]


def push(cwd: str, timeout: int = 30) -> tuple[bool, str]:
    """Send this branch to its remote. A branch the remote has never seen has no
    upstream, and plain `git push` refuses it ("no upstream branch") — publish it
    with `-u` instead, which is what every caller means either way. Asked with
    rev-parse rather than by matching git's error text, which is localized."""
    published = _run(cwd, "rev-parse", "--abbrev-ref", "@{u}")[0] == 0
    args = ("push",) if published else ("push", "-u", "origin", "HEAD")
    rc, out, err = _run(cwd, *args, timeout=timeout)
    return rc == 0, (out + err).strip()


_fetch_locks: dict[str, threading.Lock] = {}


def _fetch_lock(cwd: str) -> threading.Lock:
    """One per repo, not per checkout: its worktrees share the refs a fetch moves."""
    rc, out, _ = _run(cwd, "rev-parse", "--git-common-dir")
    repo = os.path.realpath(os.path.join(cwd, out.strip()) if rc == 0 else cwd)
    return _fetch_locks.setdefault(repo, threading.Lock())


def fetch(cwd: str, timeout: int = 20) -> tuple[bool, str]:
    """Refresh the remote-tracking refs, so status()'s behind count is current.
    The dashboard also runs it unasked (auto-fetch), so a remote that wants a
    password fails at once instead of prompting on a hand-launched bridge's tty.
    One at a time per repo: two at once race to move the same refs and one fails
    ("cannot lock ref")."""
    with _fetch_lock(cwd):
        rc, out, err = _run(cwd, "fetch", "--quiet", timeout=timeout,
                            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    return rc == 0, (out + err).strip()


def pull(cwd: str, timeout: int = 60) -> tuple[bool, str]:
    """Fast-forward only: never merges or rebases local work behind your back —
    a diverged or dirty tree fails loudly with git's own message. A fetch, then a
    merge of the upstream's ref, never `git pull`: pull merges what FETCH_HEAD
    lists, and a fetch running alongside (a session's, which no lock here sees)
    lists the branch twice, so pull refused ("Cannot fast-forward to multiple
    branches", 2026-11-26)."""
    ok, out = fetch(cwd, timeout=timeout)
    if not ok:
        return False, out
    rc, out, err = _run(cwd, "merge", "--ff-only", "@{u}", timeout=timeout)
    return rc == 0, (out + err).strip()


def merge_check(cwd: str, ours: str = "HEAD", theirs: str = "@{u}", run=None) -> "list[str] | None":
    """The files merging `theirs` (the upstream) into `ours` (HEAD) would clash in,
    from a dry run: `git merge-tree --write-tree` merges in memory and touches no
    file, index or ref (the merged objects it writes are left for gc). [] = merges
    cleanly; None = couldn't tell (git before 2.38, no upstream)."""
    rc, out, _ = (run or _run)(cwd, "merge-tree", "-z", "--write-tree", "--name-only", "--no-messages",
                                "--end-of-options", ours, theirs, timeout=20)
    return [p for p in out.split("\0")[1:] if p] if rc in (0, 1) else None


def merge_upstream(cwd: str, theirs: str = "@{u}") -> tuple[bool, str, list[str]]:
    """The GIT tab's Merge on a diverged branch: the upstream merged into HEAD as
    a merge commit, never a rebase, so this branch's commits keep their shas.
    A clash never starts: the dry run says so first, and one it missed (a race)
    is undone at once (`merge --abort`). Either way its files come back and the
    tree is as it was. Without a dry run (old git) it won't merge over
    uncommitted edits, since an abort can't always give those back."""
    clash = merge_check(cwd, theirs=theirs)
    if clash:
        return False, "Merging would clash, so nothing was changed.", clash
    if clash is None and _run(cwd, "status", "--porcelain", "--untracked-files=no")[1].strip():
        return False, ("This git can't test a merge before running it, so it won't merge "
                       "over uncommitted changes. Commit or stash them first."), []
    ok, output = merge(cwd, theirs)
    if ok or _run(cwd, "rev-parse", "-q", "--verify", "MERGE_HEAD")[0] != 0:
        return ok, output, []
    _, names, _ = _run(cwd, "diff", "-z", "--name-only", "--diff-filter=U")
    _run(cwd, "merge", "--abort")
    return False, output, [p for p in names.split("\0") if p]


def _commits(cwd: str, rng: str, limit: int, *more: str) -> list[dict]:
    if limit == 0:  # counts only, e.g. Butler's Git badge per checkout
        return []
    rc, out, _ = _run(cwd, "log", f"-{limit}", "--format=%h\t%ct\t%s", rng, *more)
    if rc != 0:
        return []
    commits = []
    for line in out.splitlines():
        sha, ts, subject = (line.split("\t", 2) + ["", ""])[:3]
        if sha:
            commits.append({"sha": sha, "subject": subject, "ts": int(ts or 0)})
    return commits


def incoming(cwd: str, limit: int = 20) -> list[dict]:
    """Commits the upstream branch has that this checkout doesn't (newest first).
    Empty when there's no upstream configured. Needs a recent fetch() to be true."""
    return _commits(cwd, "HEAD..@{u}", limit)


def outgoing(cwd: str, limit: int = 20) -> list[dict]:
    """The mirror: commits here that the upstream doesn't have — what a push
    sends (newest first). With no upstream push() publishes the branch, so it
    sends what no remote has yet, like status()'s unpublished."""
    if _run(cwd, "rev-parse", "-q", "--verify", "@{u}")[0] == 0:
        return _commits(cwd, "@{u}..HEAD", limit)
    return _commits(cwd, "HEAD", limit, "--not", "--remotes")


@once.per_build
def base_ref(cwd: str, base: str) -> str:
    """The ref a branch is compared with: origin's copy of `base` when there is
    one (what a PR lands on), else the local branch; "" when neither exists."""
    for ref in (f"origin/{base}", base):
        if base and _run(cwd, "rev-parse", "-q", "--verify", f"{ref}^{{commit}}")[0] == 0:
            return ref
    return ""


def ledger(cwd: str, base: str = "", limit: int = 30) -> dict:
    """The GIT tab's line below the working tree. `local`: commits only on this
    machine (what a push sends; with no upstream, everything `base` lacks).
    `shipped`: on origin but not in `base` yet. `ahead`/`behind`: HEAD against
    `base` (behind = the base moved). base "" (the branch is its own base, or
    none is set) gives the local list alone."""
    has_up = _run(cwd, "rev-parse", "-q", "--verify", "@{u}")[0] == 0
    ref = base_ref(cwd, base)
    out = {"base": base if ref else "", "ref": ref, "ahead": 0, "behind": 0, "shipped": [], "shipped_n": 0,
           "local": _commits(cwd, "@{u}..HEAD" if has_up else f"{ref}..HEAD", limit) if has_up or ref else []}
    if not ref:
        return out
    out["ahead"], out["behind"] = _left_right(cwd, ref, "HEAD") or (0, 0)
    if has_up:
        # Not `ref..@{u}`: behind origin, that would list commits this checkout doesn't have.
        rc, mb, _ = _run(cwd, "merge-base", "HEAD", "@{u}")
        if rc == 0 and mb.strip():
            out["shipped"] = _commits(cwd, f"{ref}..{mb.strip()}", limit)
            rc, n, _ = _run(cwd, "rev-list", "--count", f"{ref}..{mb.strip()}")
            out["shipped_n"] = int(n) if rc == 0 and n.strip().isdigit() else len(out["shipped"])
    return out


def undo_commit(cwd: str) -> tuple[bool, str]:
    """Take the newest commit back, keeping its changes staged (`reset --soft`).
    Only a commit that never left this machine, and never a merge: undoing a
    pushed commit would need a force push, and a merge's second parent is lost."""
    rc, parents, _ = _run(cwd, "rev-list", "--parents", "-1", "HEAD")
    if rc != 0 or len(parents.split()) != 2:
        return False, "Only a plain commit with a parent can be undone here."
    if _run(cwd, "rev-parse", "-q", "--verify", "@{u}")[0] == 0:
        rc, n, _ = _run(cwd, "rev-list", "--count", "@{u}..HEAD")
        if rc != 0 or n.strip() in ("", "0"):
            return False, "That commit is already on origin, so it stays."
    rc, out, err = _run(cwd, "reset", "--soft", "HEAD~1")
    return rc == 0, (out + err).strip()


_LOG_FMT = "%H\x1f%P\x1f%an\x1f%at\x1f%D\x1f%s"


def log_graph(cwd: str, limit: int = 200) -> list[dict]:
    """Commits across every ref, newest first, each with its parent shas — the raw
    material the dashboard lays out into lanes. --date-order, not --topo-order:
    topo reshuffles unrelated branches to keep each one contiguous, which makes
    lanes jump around between polls."""
    if not is_repo(cwd):
        return []
    rc, out, _ = _run(cwd, "log", "--all", "--date-order",
                      f"--max-count={max(1, min(limit, 1000))}",
                      f"--format={_LOG_FMT}", timeout=15)
    if rc != 0:
        return []
    commits = []
    for line in out.splitlines():
        parts = line.split("\x1f")
        if len(parts) != 6:
            continue
        sha, parents, author, ts, refs, subject = parts
        commits.append({
            "sha": sha,
            "parents": parents.split(),
            "author": author,
            "ts": int(ts) if ts.isdigit() else 0,
            # origin/HEAD is a symref alias for the default branch — it always
            # duplicates a ref right next to it, so it's pure noise in a chip.
            "refs": [r.strip() for r in refs.split(",")
                     if r.strip() and not r.strip().endswith("/HEAD")],
            "subject": subject,
        })
    return commits


# --- branches & worktrees (powers the unified projects+sessions view) ---

def current_branch(cwd: str) -> str:
    """The name to show for where a checkout is. Detached HEAD answers "HEAD",
    which names nothing and is what every branch chip ended up drawing, so
    resolve it: a ref pointing at this exact commit (a `git checkout origin/foo`
    or a tag, sorted so a local branch wins), else the branch name-rev found this
    commit under (a worktree whose branch was carried off to another checkout
    sits exactly here), else the short sha — git's own "HEAD detached at
    1383914". name-rev's distance suffix is dropped: "staging~1" is a revision,
    not a branch, and a chip has room for one name — worktree_name is what tells
    two trees on the same branch apart. A remote-tracking ref drops its remote:
    the chip names a branch, and "origin/" says where the ref is stored, not
    which branch this is — the local one is gone (deleted after merge) as often
    as not."""
    if not os.path.isdir(cwd):            # a removed worktree: git would only fail
        return ""
    rc, out, _ = _run(cwd, "rev-parse", "--abbrev-ref", "HEAD")
    name = out.strip() if rc == 0 else ""
    if name != "HEAD":
        return name
    # refs/remotes/*/HEAD is skipped here and not with --exclude, which
    # for-each-ref only has from git 2.42 (macOS ships 2.39, and refuses it).
    rc, out, _ = _run(cwd, "for-each-ref", "--points-at", "HEAD",
                      "--format=%(refname)\x1f%(refname:short)",
                      "refs/heads", "refs/remotes", "refs/tags")
    for line in (out.splitlines() if rc == 0 else []):
        full, _, short = line.partition("\x1f")
        if full.startswith("refs/remotes/") and full.endswith("/HEAD"):
            continue
        return short.split("/", 1)[1] if full.startswith("refs/remotes/") else short
    rc, out, _ = _run(cwd, "name-rev", "--name-only", "--refs=refs/heads/*", "HEAD")
    name = out.strip() if rc == 0 else ""
    if name and name != "undefined":
        return re.split(r"[~^]", name)[0]
    rc, out, _ = _run(cwd, "rev-parse", "--short", "HEAD")
    return out.strip() if rc == 0 else ""


@once.per_build
def _dot_git(d: str) -> str:
    """The `.git` of the checkout the absolute path `d` sits in, at any depth: a
    folder, or a linked worktree's file. "" in no repo."""
    g = os.path.join(d, ".git")
    if os.path.exists(g):
        return g
    up = os.path.dirname(d)
    return "" if up == d else _dot_git(up)


@once.per_build
def worktree_name(cwd: str) -> str:
    """The directory name of the linked worktree `cwd` sits in, "" when it is the
    repo's main checkout (or no repo at all). A branch alone doesn't say where a
    session's commits land — two trees can answer "staging", one of them detached
    because the branch moved to the other — so the chip needs this next to it.
    A linked worktree's `.git` is a *file* pointing at the main repo's admin dir,
    which makes the whole test one stat: no `git worktree list` subprocess per
    session per poll, and no cache to keep warm."""
    g = _dot_git(os.path.abspath(cwd)) if cwd else ""
    return os.path.basename(os.path.dirname(g)) if g and os.path.isfile(g) else ""


def main_checkout(cwd: str) -> str:
    """The checkout a session in `cwd` belongs to — `cwd` itself, unless it sits
    inside a linked worktree, in which case the repo that worktree was added
    from. A worktree is a branch of a project, not a second project: a bridge
    session already keeps the parent's rel as its project and the worktree as its
    cwd, so anything else deriving a project from a cwd has to fold the same way
    or the sidebar grows a group per branch.

    A linked worktree's `.git` file reads `gitdir: <main>/.git/worktrees/<name>`,
    so the parent is two levels above that — one file read, no subprocess (same
    reason as worktree_name). A submodule's `.git` file points at
    `<super>/.git/modules/<name>` and is deliberately left alone: it is a
    different repository, not another view of this one."""
    d = os.path.abspath(cwd) if cwd else ""
    while d and not os.path.exists(os.path.join(d, ".git")):
        d, up = os.path.dirname(d), d
        if d == up:
            return cwd
    g = os.path.join(d, ".git") if d else ""
    if not (g and os.path.isfile(g)):
        return cwd                       # the main checkout, or no repo at all
    try:
        with open(g, encoding="utf-8") as fh:
            gitdir = fh.read().strip().partition("gitdir:")[2].strip()
    except OSError:
        return cwd
    head, sep, _name = gitdir.rpartition("/worktrees/")
    if not sep:
        return cwd
    top = os.path.dirname(head)          # <main>/.git -> <main>
    return top if os.path.isdir(os.path.join(top, ".git")) else cwd


def head_sha(cwd: str) -> str:
    """The commit HEAD points at, "" outside a repo or on an unborn branch.
    Moves on every commit, which a branch name does not — the next-up cache keys
    on it to decide whether a repo is worth looking at again."""
    rc, out, _ = _run(cwd, "rev-parse", "HEAD")
    return out.strip() if rc == 0 else ""


def is_ancestor(cwd: str, older: str, newer: str) -> bool:
    """Whether commit `older` is in `newer`'s history (a commit is in its own)."""
    return _run(cwd, "merge-base", "--is-ancestor", older, newer)[0] == 0


_branch_cache: dict[str, tuple[str, float, "tuple | None"]] = {}
_BRANCH_TTL = 3.0      # a HEAD we can't stamp: ask git again after this
_BRANCH_HOLD = 60.0    # an unmoved HEAD: refs can still rename a detached one


def _head_stamp(cwd: str) -> "tuple | None":
    """(inode, mtime) of the HEAD of the checkout cwd sits in: .git/HEAD, or the
    one in the gitdir a linked worktree's .git file names. Git replaces HEAD on
    every checkout, switch and detached commit, so a new stamp is a new answer.
    () in no repo, until one appears. None when it can't be read."""
    dot = _dot_git(os.path.abspath(cwd))
    if not dot:
        return ()
    try:
        if os.path.isfile(dot):
            with open(dot, encoding="utf-8") as f:
                line = f.readline().strip()
            if not line.startswith("gitdir:"):
                return None
            dot = os.path.join(os.path.dirname(dot), line[len("gitdir:"):].strip())   # an absolute gitdir wins the join
        st = os.stat(os.path.join(dot, "HEAD"))
    except (OSError, UnicodeDecodeError):
        return None
    return st.st_ino, st.st_mtime_ns


@once.per_build
def current_branch_cached(cwd: str) -> str:
    """current_branch, asked again once the checkout's HEAD changes, or after
    _BRANCH_HOLD at the latest. /local/sessions asks it for every session on every
    5 s poll: a 3 s TTL alone spawned ~35 gits per poll, 0.3 s of a 0.34 s list
    (Sentry MYSTICAL-9)."""
    if not cwd:
        return ""
    now, stamp = time.monotonic(), _head_stamp(cwd)
    hit = _branch_cache.get(cwd)
    if hit is not None and hit[2] == stamp and \
            now - hit[1] < (_BRANCH_TTL if stamp is None else _BRANCH_HOLD):
        return hit[0]
    b = current_branch(cwd)
    _branch_cache[cwd] = (b, now, stamp)
    return b


@once.per_build
def default_branch(cwd: str) -> str:
    """The repo's default branch — what PRs/merges target. Prefers the remote's
    HEAD (origin/HEAD), then a local main/master, then the current branch. Many
    repos don't use 'main' (e.g. master, or a custom default), so callers must not
    assume it."""
    rc, out, _ = _run(cwd, "rev-parse", "--abbrev-ref", "origin/HEAD")
    name = out.strip() if rc == 0 else ""
    if name and name != "origin/HEAD":
        return name.split("/", 1)[-1]
    local = branches(cwd)
    for cand in ("main", "master"):
        if cand in local:
            return cand
    return current_branch(cwd) or "main"


def fresh_start(cwd: str) -> str:
    """The ref a task of its own starts from: the default branch, never whatever the checkout has out.
    origin's copy, unless the local one holds commits origin lacks. "HEAD" when neither exists."""
    d = default_branch(cwd)
    ours, theirs = (_run(cwd, "rev-parse", "-q", "--verify", f"{r}^{{commit}}")[0] == 0
                    for r in (f"refs/heads/{d}", f"refs/remotes/origin/{d}"))
    if theirs and not (ours and _run(cwd, "merge-base", "--is-ancestor", f"refs/heads/{d}", f"refs/remotes/origin/{d}")[0]):
        return f"origin/{d}"
    return d if ours else "HEAD"


def cut_from(cwd: str) -> str:
    """The branch a new one made here is cut from (GLOSSARY: Base branch). With none out, as `git checkout origin/main`
    leaves it, that is the default branch when it holds the commit: current_branch would name any old branch that
    ended there."""
    d = default_branch(cwd)
    none_out = _run(cwd, "symbolic-ref", "-q", "HEAD")[0] != 0
    return d if none_out and any(is_ancestor(cwd, "HEAD", r) for r in (d, f"origin/{d}")) else current_branch(cwd)


def branches(cwd: str) -> list[str]:
    """Local branch names, current first."""
    if not is_repo(cwd):
        return []
    rc, out, _ = _run(cwd, "for-each-ref", "--format=%(refname:short)", "--sort=-committerdate", "refs/heads")
    names = [b.strip() for b in out.splitlines() if b.strip()] if rc == 0 else []
    cur = current_branch(cwd)
    if cur and cur in names:
        names.remove(cur)
        names.insert(0, cur)
    return names


def fork_point(cwd: str, *refs: str) -> str:
    """The commit where this checkout's branch left `refs`, the copies of one branch (local and origin's); "" when
    neither is here. Both are asked at once: one nobody pulled would pass the work merged since as this branch's own."""
    have = [r for r in refs if _run(cwd, "rev-parse", "-q", "--verify", f"{r}^{{commit}}")[0] == 0]
    return _run(cwd, "merge-base", "HEAD", *have)[1].strip() if have else ""


def _tips(cwd: str, ref: str) -> list[tuple[str, int, int]]:
    """(commit, when it was made, since when `ref` stood there) for each place in its reflog, newest first; only where
    it stands when the reflog is gone, and nothing when the ref isn't here."""
    out = (_run(cwd, "reflog", "show", "--no-show-signature", "--date=unix", "--format=%H %ct %gd", ref)[1]
           or _run(cwd, "log", "-1", "--no-show-signature", "--format=%H %ct {0}", ref, "--")[1])
    return [(sha, int(made), int(at.rpartition("{")[2].rstrip("}")))       # at: "feat/x@{1798647870}"
            for sha, made, at in (line.split(" ", 2) for line in out.splitlines())]


def work_start(cwd: str, base: str, since: int = 0) -> str:
    """The commit to read this branch's work from: where it left `base`, or "" when that is neither here nor on origin.
    The work can be on the base already: live from the build, or its pull request merged. With `since`, when it began,
    the base is asked as it stood before it held any of it: what this folder made since then, or took in before the
    base had it.
    shortcut: others' work taken in on top of live work comes along, and a squash merge taken in hides what it
    squashed; read commit by commit if that bites."""
    copies = [_tips(cwd, ref) for ref in (f"refs/heads/{base}", f"refs/remotes/origin/{base}")]

    def had(sha: str, when: int) -> bool:
        return any(is_ancestor(cwd, sha, next((tip for tip, _, at in c if at <= when), "")) for c in copies)

    work = {sha for sha, made, at in _tips(cwd, "HEAD") if since and made >= since and (made == at or not had(sha, at))}

    def holds(tip: str) -> set:     # what of the work
        return work and work - set(_run(cwd, "rev-list", *work, "--not", tip)[1].split())

    before = [next((tip for tip, *_ in c if not holds(tip)), "") for c in copies]
    return fork_point(cwd, *before) or fork_point(cwd, base, f"origin/{base}")


def base_branch(cwd: str, recorded: str = "") -> tuple[str, str]:
    """(name, merge-base sha) of the branch this checkout's branch was cut from (GLOSSARY:
    Base branch); the sha is "" when there is no merge-base. In order: `recorded`, the base
    the Flow noted when it made the branch; the reflog's "Created from X" (origin/ and
    refs/heads/ dropped); the local branch whose merge-base leaves HEAD the fewest commits of
    its own, the default branch winning a tie; the default branch. A base that no longer
    resolves falls through. "Created from HEAD" names nothing (a worktree_add from HEAD
    writes it), so it falls through too. The default branch alone is a poor guess: in apex
    it put the review 1,896 commits away from a 1-commit release branch."""
    def fork(name: str) -> str:
        return fork_point(cwd, name, f"origin/{name}")
    cur = _run(cwd, "symbolic-ref", "-q", "--short", "HEAD")[1].strip()
    made = ""
    if cur:
        rc, out, _ = _run(cwd, "reflog", "show", "--format=%gs", f"refs/heads/{cur}")
        made = next((m.group(1).strip() for l in reversed(out.splitlines())
                     if (m := _CREATED.match(l))), "") if rc == 0 else ""
        made = re.sub(r"^(refs/heads/|refs/remotes/origin/|origin/)", "", made)
    for name in (recorded, made):
        if name and name not in ("HEAD", cur) and (sha := fork(name)):
            return name, sha
    default = default_branch(cwd)
    # shortcut: %(ahead-behind) needs git 2.41+; an older git skips to the default branch.
    rc, out, _ = _run(cwd, "for-each-ref", "--format=%(refname:short) %(ahead-behind:HEAD)", "refs/heads")
    near = sorted((int(p[2]), p[0] != default, p[0]) for p in (l.split() for l in out.splitlines())
                  if rc == 0 and len(p) == 3 and p[0] != cur and p[2].isdigit())
    name = near[0][2] if near else default
    return name, fork(name)


def merged_branches(cwd: str, base: str = "") -> list[str]:
    """Local branches already contained in `base` — the work is in, so the branch
    and its worktree are only taking up space. `base` defaults to the repo's
    default branch, which is what a PR would have targeted.

    Contained, not "was merged": a squash-merged or rebased branch is not reported,
    because its commits are no longer ancestors of base. That is the honest answer
    one git call can give — anything better means comparing trees per branch."""
    if not is_repo(cwd):
        return []
    base = base or default_branch(cwd)
    # --merged takes an *optional* argument, so it has to be attached with '=';
    # `--merged base` would read base as a positional pattern instead.
    rc, out, _ = _run(cwd, "branch", f"--merged={base}", "--format=%(refname:short)")
    if rc != 0:
        return []
    # A detached checkout lists as "(HEAD detached at …)": not a branch.
    return [b for b in (x.strip() for x in out.splitlines()) if b and b != base and not b.startswith("(")]


DRY_RUNS = 12         # dry-run merges per branch_status read: the newest branches with work to land
_answers: dict = {}   # (cwd, git args naming commits by id) -> git's answer


def _settled(cwd: str, *args: str, timeout: int = 8) -> tuple[int, str, str]:
    """_run, asked once: for a question commit ids alone decide (what two commits
    have between them, their dry-run merge, whether one is in the other's history),
    so the answer never changes. A failure or a timeout is no answer: asked again."""
    hit = _answers.get((cwd, args))
    if hit is None:
        hit = _run(cwd, *args, timeout=timeout)
        if hit[0] in (0, 1):
            if len(_answers) >= 4096:   # shortcut: a crude bound, far above what a repo's branches ask
                _answers.clear()
            _answers[(cwd, args)] = hit
    return hit


def _left_right(cwd: str, base: str, ref: str, run=None) -> "tuple[int, int] | None":
    """(ahead, behind) of `ref` against `base`; None when git can't say."""
    rc, out, _ = (run or _run)(cwd, "rev-list", "--left-right", "--count", f"{base}...{ref}")
    parts = out.split() if rc == 0 else []
    return (int(parts[1]), int(parts[0])) if len(parts) == 2 else None


def _reflogs(cwd: str) -> dict:
    """Every branch's reflog in one git run: {branch: [(commit, what it says)]}, newest first."""
    rc, out, _ = _run(cwd, "log", "-g", "--branches", "--format=%gD%x09%H%x09%gs")
    logs: dict = {}
    for ln in out.splitlines() if rc == 0 else []:
        sel, sha, said = (ln.split("\t", 2) + ["", ""])[:3]
        name, _, n = sel.rpartition("@{")
        if name and n[:-1].isdigit():
            logs.setdefault(name.removeprefix("refs/heads/"), []).append((int(n[:-1]), sha, said))
    return {b: [(sha, said) for _, sha, said in sorted(rows)] for b, rows in logs.items()}


_CREATED = re.compile(r"branch: Created from (.+)$")


def _made_from(cwd: str, name: str, local: set, remote: set, base: str,
               logs: dict, tips: dict) -> tuple[str, bool]:
    """Where `name` was made from, read off its reflog's first entry ("branch:
    Created from origin/staging"), as a ref this repo has: the local branch, else
    origin's copy. A gone remote's name ("nr/release/x") falls back to origin's.
    "Created from HEAD" names whatever a checkout had out: the base when the start
    commit is in its history, else the branch whose own reflog stood on that
    commit (a stack: pins cut from the videos branch's worktree). "" when nothing
    says, or the reflog expired (90 days).
    Also whether the branch ever moved after it was made: a worktree opened a
    minute ago sits on its start commit and looks merged, but it holds no work
    (True when the reflog can't say).
    `logs` is _reflogs' read and `tips` each ref's commit: ancestry is asked by
    commit id, so git answers each question once (_settled)."""
    lines = logs.get(name, [])
    sha, said = lines[-1] if lines else ("", "")
    m = _CREATED.match(said.strip())
    src = m.group(1).strip() if m else ""
    for pre in ("refs/heads/", "refs/remotes/"):
        src = src[len(pre):] if src.startswith(pre) else src
    if src == "HEAD" and sha:
        def within(ref: str) -> bool:
            run, tip = (_settled, tips[ref]) if ref in tips else (_run, ref)
            return run(cwd, "merge-base", "--is-ancestor", sha, tip)[0] == 0
        if base and within(base):
            return ("" if base == name else base), len(lines) != 1
        for c in sorted(local):
            if c != name and any(h == sha for h, _ in logs.get(c, ())) and within(c):
                return c, len(lines) != 1
        return "", len(lines) != 1
    cands = [c for c in (src, src.split("/", 1)[1] if "/" in src else "") if c and c != "HEAD"]
    hit = next((c for c in cands if c in local), "") or next(
        (r for c in cands for r in (c, f"origin/{c}") if r in remote), "")
    return ("" if hit == name else hit), (len(lines) != 1)


def branch_status(cwd: str, targets: "dict | None" = None) -> dict:
    """Every local branch, and every detached checkout, with where it goes and what
    it has against that: the dashboard's BRANCHES tab in one call.

    Each branch goes into its own `target`: `targets` first (the route passes a
    PR's base, then the user's pick, "" for none), else the branch it was made
    from (its reflog), else the repo's base; the base itself goes nowhere. One
    base for all was wrong outside this repo: efas features read "62 ahead of
    main" while their PRs go to staging, where they were 3 ahead (2026-11-08).

    A row: `name` ("" for a detached checkout, which carries `head`), `at` (last
    commit, epoch s), `subject` (its first line), `sha` (the branch's tip, which
    the tab matches against a merged PR's head), `target`, `ahead`/`behind`
    against it, `merged` (contained in it), `worked` (it moved after it was
    made), `clash` (the files a merge into its target would clash in, from a dry
    run: [] = clean, None = not asked or git can't say), `upstream` with
    `unpushed` (its commits the remote lacks; None when it was never pushed or its
    remote branch is gone), `worktree` (the checkout holding it, else None),
    `main` (that checkout is the repo folder itself) and `dirty` (uncommitted
    files there, None without a checkout).

    One `for-each-ref` for the names, dates and upstreams, one read of every
    reflog, a status per checkout, and per branch a rev-list and, with work to
    land, a dry-run merge. Those two are asked by commit id, so git answers once
    per pair of commits (_settled): the tab asks every 30 s, and 24 unmoved
    branches were 76 git runs and 0.76 s each time (Sentry MYSTICAL-T). A branch
    that moved costs its own two runs again. A base that moved costs every
    branch's (60 runs, 461 ms one at a time), so the statuses and each branch's
    asks run eight side by side. shortcut: a repo with hundreds of branches still
    pays two or three runs a branch when its base moves; fold them into one
    `for-each-ref --format=%(ahead-behind:<tip>)` (git 2.41) if that bites."""
    if not is_repo(cwd):
        return {"base": "", "branches": []}
    base = default_branch(cwd)
    trees = worktrees(cwd)
    held = {w["branch"]: w for w in trees if w["branch"]}
    want = targets or {}
    rc, out, _ = _run(cwd, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/remotes")
    tips = dict(r.split(" ", 1) for r in out.splitlines() if " " in r) if rc == 0 else {}   # ref -> its commit
    remote = set(tips)

    def dirty(path: str) -> int:   # porcelain v2: "#" lines are the branch header
        return sum(1 for ln in (_porcelain(path) or "").splitlines() if ln and not ln.startswith("#"))

    # the subject goes last: a tab inside it stays part of it
    fmt = ("%(refname:short)%09%(committerdate:unix)%09%(upstream:short)%09%(upstream:track,nobracket)"
           "%09%(objectname)%09%(subject)")
    rc, out, _ = _run(cwd, "for-each-ref", f"--format={fmt}", "--sort=-committerdate", "refs/heads")
    heads = [(ln.split("\t", 5) + [""] * 6)[:6] for ln in (out.splitlines() if rc == 0 else [])]
    heads = [h for h in heads if h[0]]
    local = {h[0] for h in heads}
    tips.update((h[0], h[4]) for h in heads)       # a local branch wins over a remote ref of its name
    logs = _reflogs(cwd)

    def known(t: str) -> str:      # a target as a ref git can read: local, else origin's copy
        return t if t in local else f"origin/{t}" if f"origin/{t}" in remote else t if t in remote else ""

    def measure(h: list) -> tuple:   # what one branch asks of git, apart from every other branch
        name, sha = h[0], h[4]
        start, worked = _made_from(cwd, name, local, remote, base, logs, tips)
        target = "" if name == base else known(want[name]) if name in want else start or base
        if target == name:
            target = ""
        # by commit id where the target's is known: the answer is kept
        run, tip = (_settled, tips[target]) if target in tips else (None, target)
        lr = _left_right(cwd, tip, sha, run) if target else None
        return target, worked, run, tip, lr

    paths = [w["path"] for w in trees if w["detached"] or w["branch"] in local]
    with ThreadPoolExecutor(8) as pool:
        dirt, asked = pool.map(dirty, paths), list(pool.map(measure, heads))
        # the dry runs: the newest branches with work to land on a target that moved on
        due = [i for i, a in enumerate(asked) if a[4] and a[4][0] and a[4][1]][:DRY_RUNS]
        clashes = dict(zip(due, pool.map(lambda i: merge_check(cwd, asked[i][3], heads[i][4], asked[i][2]), due)))
        dirt = dict(zip(paths, dirt))
    rows: list[dict] = []
    for i, (name, at, up, track, sha, subject) in enumerate(heads):
        target, worked, _, _, lr = asked[i]
        gone = track.strip() == "gone"
        m = re.search(r"ahead (\d+)", track)
        ahead, behind = lr or (0, 0)
        clash = None if not (lr and ahead) else clashes.get(i) if behind else []
        w = held.get(name)
        rows.append({
            "name": name, "at": int(at or 0), "subject": subject, "sha": sha,
            "target": target, "ahead": ahead, "behind": behind,
            "merged": bool(lr) and ahead == 0, "worked": worked, "clash": clash,
            "upstream": "" if gone else up,
            "unpushed": None if (gone or not up) else (int(m.group(1)) if m else 0),
            "worktree": w["path"] if w else None, "main": bool(w and w["is_main"]),
            "dirty": dirt[w["path"]] if w else None,
        })
    for w in trees:
        if not w["detached"]:
            continue
        run, tip = (_settled, tips[base]) if base in tips else (None, base)
        ahead, behind = _left_right(cwd, tip, w["head"], run) or (0, 0)
        rc, log, _ = _settled(cwd, "log", "-1", "--format=%ct%x09%s", w["head"])
        at, subject = (log.strip().split("\t", 1) + [""])[:2] if rc == 0 else ("", "")
        rows.append({
            "name": "", "head": w["head"][:7], "at": int(at or 0), "subject": subject, "sha": w["head"],
            "target": base, "ahead": ahead, "behind": behind, "merged": False, "worked": True, "clash": None,
            "upstream": "", "unpushed": None,
            "worktree": w["path"], "main": w["is_main"], "dirty": dirt[w["path"]],
        })
    return {"base": base, "branches": rows}


def checkout(cwd: str, ref: str) -> tuple[bool, str]:
    # --end-of-options: a ref beginning with '-' must be treated as a ref, never
    # parsed as a git option (plain '--' would make checkout read it as a pathspec).
    rc, out, err = _run(cwd, "checkout", "--end-of-options", ref)
    return rc == 0, (out + err).strip()


def delete_branch(cwd: str, name: str, force: bool = False) -> tuple[bool, str]:
    if name in ("main", "master", current_branch(cwd)):
        return False, "refusing to delete the current/default branch"
    rc, out, err = _run(cwd, "branch", "-D" if force else "-d", "--end-of-options", name)
    return rc == 0, (out + err).strip()


def drop_pr_copy(cwd: str, number: int) -> bool:
    """Delete `pr-<number>`, the copy a PR review leaves when it fetches
    pull/<number>/head to read it, once nothing would be lost: every commit on it
    is on a remote branch, or it is exactly the PR's head on GitHub. A checkout
    still using it keeps it (git refuses). True when it went.
    shortcut: a PR pushed to after the review fetched it, from a branch never
    fetched here, keeps its copy; fetch the PR head to check ancestry if that shows up."""
    name = f"pr-{number}"
    rc, tip, _ = _run(cwd, "rev-parse", "--verify", "-q", f"refs/heads/{name}")
    if rc != 0:
        return False
    rc, extra, _ = _run(cwd, "rev-list", "--count", tip.strip(), "--not", "--remotes")
    if not (rc == 0 and extra.strip() == "0"):
        rc, out, _ = _run(cwd, "ls-remote", "origin", f"refs/pull/{number}/head", timeout=20)
        if rc != 0 or out.split("\t")[0].strip() != tip.strip():
            return False
    return delete_branch(cwd, name, force=True)[0]


def merge(cwd: str, branch: str, ff_only: bool = False) -> tuple[bool, str]:
    """Merge `branch` into the current branch."""
    args = ["merge", "--ff-only" if ff_only else "--no-edit", "--end-of-options", branch]
    rc, out, err = _run(cwd, *args, timeout=30)
    return rc == 0, (out + err).strip()


def worktrees(cwd: str) -> list[dict]:
    """Parse `git worktree list --porcelain` → [{path, branch, head, is_main}]."""
    if not is_repo(cwd):
        return []
    rc, out, _ = _run(cwd, "worktree", "list", "--porcelain")
    if rc != 0:
        return []
    items: list[dict] = []
    cur: dict = {}
    for line in out.splitlines():
        if line.startswith("worktree "):
            if cur:
                items.append(cur)
            cur = {"path": line[len("worktree "):].strip(), "branch": "",
                   "head": "", "detached": False}
        elif line.startswith("HEAD "):
            cur["head"] = line[len("HEAD "):].strip()[:10]
        elif line.startswith("branch "):
            ref = line[len("branch "):].strip()
            cur["branch"] = ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ref
        elif line.strip() == "detached":
            cur["detached"] = True
    if cur:
        items.append(cur)
    for i, w in enumerate(items):
        w["is_main"] = i == 0
    return items


# A session's shell can walk out of the checkout claude was spawned in — `cd
# <worktree> && git commit` is the normal way an agent works a feature branch —
# and from then on the session's stored cwd names a branch nobody is touching.
# These two answer "where is this session's shell, really", for the branch label
# every surface shows. Only a literal `cd` counts: a command that merely reads a
# path is not working there.
_CD = re.compile(
    r"""(?:^|&&|\|\||;|\n)\s*cd\s+(?:-[PL]\s+|--\s+)*"""
    r"""("[^"]*"|'[^']*'|[^\s;&|<>]+)""")


def shell_cd_target(command: str) -> str:
    """The absolute directory the *last* `cd` in a shell command line moves to,
    "" when there is none. Last wins because that is where the rest of the line
    runs. Relative targets are dropped rather than guessed at — resolving them
    needs the shell's own cwd, which we don't have."""
    last = ""
    for m in _CD.finditer(command or ""):
        raw = m.group(1).strip("\"'")
        if raw:
            last = os.path.expanduser(raw)
    return last if last.startswith("/") else ""


def is_worktree_of(cwd: str, path: str) -> bool:
    """True when git lists `path` as a worktree of the repo at `cwd`. Git is the
    source of truth, not the path shape: a worktree may live under our
    `.worktrees/` convention, under Claude Code's `.claude/worktrees/`, or
    anywhere a hand-made `git worktree add` put it."""
    if not path:
        return False
    want = os.path.realpath(path)
    return any(os.path.realpath(w["path"]) == want for w in worktrees(cwd))


def worktree_holding(cwd: str, path: str) -> str:
    """The linked worktree of the repo at `cwd` that `path` is in, at any depth —
    `cd <wt>/web/src` works on that tree's branch as much as `cd <wt>` does — as
    git lists it; "" when it is in none. The main checkout never answers: it is
    where scratch probes (.mystical/), merges and reads of master happen
    mid-feature, and naming it from there flipped 117 of 175 sessions' labels
    back and forth (Oct 2026). Skipping it also keeps a tree nested inside it
    (Claude Code's `.claude/worktrees/`) from being shadowed; the deepest tree
    wins. Same source of truth as is_worktree_of.

    ponytail: paths compare as strings after realpath, so on a case-insensitive
    Mac a `cd ~/projects/…` misses a tree git lists as ~/Projects/… (2 of 170
    sessions, Oct 2026); compare os.stat identities if that grows."""
    want = os.path.realpath(path) + os.sep if path else ""
    hits = [w["path"] for w in worktrees(cwd) if not w["is_main"]
            and want.startswith(os.path.realpath(w["path"]) + os.sep)]
    return max(hits, key=len, default="")


def worktree_add(cwd: str, path: str, branch: str, start: str = "",
                 create: bool = True) -> tuple[bool, str]:
    """Add a worktree at `path`. create=True makes a new branch `branch` from
    `start`; create=False checks out an existing `branch` into the worktree."""
    # --end-of-options guards the positional path/commit-ish against a leading '-'
    # being read as an option (the -b value is consumed literally, so it's safe).
    if create:
        # --no-track: started from origin/master it would follow master, and look published before its first push
        args = ["worktree", "add", "--no-track", "-b", branch, "--end-of-options", path] + ([start] if start else [])
    else:
        args = ["worktree", "add", "--end-of-options", path, branch]
    rc, out, err = _run(cwd, *args, timeout=30)
    if rc and create and _run(cwd, "rev-parse", "--verify", "-q", "HEAD")[0]:
        # a repo with no commits: git only says "invalid reference: HEAD", which names no way out
        cur = _run(cwd, "symbolic-ref", "-q", "--short", "HEAD")[1].strip() or "the default branch"
        return False, f"this repo has no commits yet, so there is nothing to branch from. Commit once on {cur}, then try again."
    return rc == 0, (out + err).strip()


_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")


def slug(s: str) -> str:
    return _SLUG_RE.sub("-", (s or "").strip().strip("/")).strip("-") or "wt"


def cut_words(s: str, cap: int) -> str:
    """A slug cut to `cap` characters at a whole word (a "-"), or mid-word when it is one long word."""
    if len(s) <= cap:
        return s
    i = s.rfind("-", 0, cap + 1)   # a "-" right at the cap means the cap ends a word
    return s[:i] if i > 0 else s[:cap]


def worktree_path_for(repo_root: str, branch: str, free: bool = False) -> str:
    """Where the bridge keeps `branch`'s worktree of the repo at `repo_root`:
    <BASE_PATH>/.worktrees/<repo>/<branch>, a hidden dir so the project browser
    never lists it. free=True adds -2, -3, ... until the directory is unused."""
    repo = slug(os.path.basename((repo_root or "").rstrip("/")) or "repo")
    wt = base = os.path.join(config.BASE_PATH, ".worktrees", repo, slug(branch))
    n = 2
    while free and os.path.isdir(wt):
        wt, n = f"{base}-{n}", n + 1
    return wt


def copy_env(src: str, dst: str) -> str:
    """git checks out tracked files only, so a new worktree lacks .env. Copy it;
    returns an error text, "" on success or when there is nothing to copy."""
    s, d = os.path.join(src, ".env"), os.path.join(dst, ".env")
    if os.path.isfile(s) and not os.path.exists(d):
        try:
            shutil.copy2(s, d)
        except OSError as e:
            return f"worktree created, .env not copied: {e}"
    return ""


def worktree_remove(cwd: str, path: str, force: bool = True) -> tuple[bool, str]:
    args = ["worktree", "remove"] + (["--force"] if force else []) + ["--end-of-options", path]
    rc, out, err = _run(cwd, *args, timeout=20)
    return rc == 0, (out + err).strip()


SCRATCH = (".mystical", ".superpowers")   # git-ignored, so a forced remove would delete them


def archive_scratch(cwd: str, path: str) -> str:
    """Move a worktree's git-ignored scratch (screenshots, probe kits, a plan's
    ledger) into the repo folder's .mystical/archive/<worktree>/ before the
    worktree goes, as the user's own clean-ups do by hand. Returns where it went,
    "" when there was nothing to keep. A clash with an older archive gets -2, -3."""
    found = [d for d in SCRATCH if os.path.isdir(os.path.join(path, d))]
    main = next((w["path"] for w in worktrees(cwd) if w["is_main"]), "")
    if not found or not main or os.path.realpath(main) == os.path.realpath(path):
        return ""
    dest = base = os.path.join(main, ".mystical", "archive", os.path.basename(path.rstrip("/")))
    n = 2
    while os.path.exists(dest):
        dest, n = f"{base}-{n}", n + 1
    os.makedirs(dest)
    for d in found:
        shutil.move(os.path.join(path, d), os.path.join(dest, d))
    return dest


def diff_ref(cwd: str, base: str, head: str, path: str) -> str:
    """Per-file text diff between two refs, tip-to-tip (`git diff base..head -- path`).
    Powers the Changes tab's branch comparison. The caller must validate base/head
    are real branch refs; path is confined to cwd."""
    safe = _safe_path(cwd, path)
    if safe is None:
        return ""
    rng = f"{base}..{head}"
    old = renames(cwd, "diff", rng).get(safe)
    _rc, out, _err = _run(cwd, "diff", *_RENAMES, rng, "--", *([old] if old else []), safe)
    return out


def _ztokens(out: str) -> list[str]:
    """Split NUL-delimited git output, dropping the trailing empty field."""
    toks = out.split("\0")
    if toks and toks[-1] == "":
        toks.pop()
    return toks


# Whatever the user's diff.renames says: a list and the diff it opens must agree.
# An empty file is no evidence of anything, and past 1000 only identical files pair.
_RENAMES = ("-M", "--no-rename-empty", "-l1000")


def _numstat_z(out: str) -> list[tuple[str, int, int]]:
    """[(path, add, del)] from `--numstat -z`; a rename is under its new path, and a
    binary file counts nothing."""
    toks, files, i = _ztokens(out), [], 0
    while i < len(toks):
        cols = toks[i].split("\t", 2)
        i += 1
        if len(cols) < 3:
            continue
        a, d, name = cols
        if name == "":  # rename/copy → old, new follow as separate tokens
            name = toks[i + 1] if i + 1 < len(toks) else ""
            i += 2
        if name:
            files.append((name, 0 if a == "-" else int(a), 0 if d == "-" else int(d)))
    return files


def _name_status(cwd: str, *cmd: str) -> tuple[dict, dict]:
    """({path: letter}, {new path: old path}) for a `git diff`/`git show` invocation."""
    # Flags go right after the subcommand, so a caller's `--end-of-options`
    # (before a range) can't turn them into revisions.
    rc, out, _ = _run(cwd, cmd[0], "--name-status", "-z", *_RENAMES, *cmd[1:], errors="replace")
    return _parse_names(out if rc == 0 else "")


def _parse_names(out: str) -> tuple[dict, dict]:
    """_name_status' answer, from `--name-status -z` output."""
    marks: dict[str, str] = {}
    olds: dict[str, str] = {}
    toks = _ztokens(out)
    i = 0
    while i < len(toks):
        st = toks[i]
        i += 1
        # R087: old, new follow; key on new. A merge's combined letters (RM) carry
        # no score and only the one path.
        if re.fullmatch(r"[RC]\d+", st):
            if i + 1 < len(toks):
                marks[toks[i + 1]] = st[0]
                olds[toks[i + 1]] = toks[i]
            i += 2
        elif i < len(toks):
            marks[toks[i]] = st[0] if st else "M"
            i += 1
    return marks, olds


def renames(cwd: str, *cmd: str) -> dict[str, str]:
    """{new path: old path} between two commits (`diff a b`) or in one (`show sha`)."""
    return _name_status(cwd, *cmd)[1]


def _diff_files(cwd: str, *cmd: str) -> tuple[list[dict], int, int]:
    """([{name, mark, add, del, old_path?}], total_add, total_del) for a `git diff`/
    `git show` invocation, run twice: --name-status for the letter and a rename's old
    path, --numstat for the counts.

    -z keeps paths verbatim (no C-quoting of non-ASCII) and splits rename/copy
    entries into separate NUL fields, so every `name` is a real, diffable path —
    not the `old => new` numstat form or a "caf\\303\\251" quoted name."""
    marks, olds = _name_status(cwd, *cmd)
    rc, out, _ = _run(cwd, cmd[0], "--numstat", "-z", *_RENAMES, *cmd[1:], errors="replace")
    files = [{"name": name, "mark": marks.get(name, "M"), "add": add, "del": dele,
              **({"old_path": olds[name]} if name in olds else {})}
             for name, add, dele in (_numstat_z(out) if rc == 0 else [])]
    return files, sum(f["add"] for f in files), sum(f["del"] for f in files)


_SHA_RE = re.compile(r"^[0-9a-f]{7,40}$")


def commit_files(cwd: str, sha: str) -> dict:
    """What a single commit changed — same file shape as compare(). Powers clicking
    a row in the dashboard's commit graph. A merge gets git's combined diff (only
    what differs from every parent), i.e. the conflict resolutions rather than both
    sides replayed."""
    if not _SHA_RE.match(sha) or not is_repo(cwd):
        return {"ok": False, "files": [], "add": 0, "del": 0}
    files, add, dele = _diff_files(cwd, "show", "--format=", sha)
    return {"ok": True, "files": files, "add": add, "del": dele}


_INFO_FMT = "%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%D%x1f%s%x1f%b"


def commit_info(cwd: str, sha: str) -> dict:
    """One commit told in full, for the dashboard's commit tab: who and when (author
    and committer apart, as a rebase or cherry-pick sets them), its parents, the refs
    on it, the whole message, then commit_files' files and counts. {"ok": False}
    for anything that isn't a commit here; the sha must look like one, so it can't
    carry an option."""
    if not _SHA_RE.match(sha) or not is_repo(cwd):
        return {"ok": False}
    rc, out, _ = _run(cwd, "show", "-s", f"--format={_INFO_FMT}", sha)
    parts = out.rstrip("\n").split("\x1f", 9) if rc == 0 else []
    if len(parts) != 10:
        return {"ok": False}
    full, parents, an, ae, at, cn, ct, refs, subject, body = parts
    files = commit_files(cwd, full)
    return {
        "ok": True, "sha": full, "parents": parents.split(),
        "author": an, "email": ae, "ts": int(at) if at.isdigit() else 0,
        "committer": cn, "cts": int(ct) if ct.isdigit() else 0,
        "refs": [r.strip() for r in refs.split(",") if r.strip() and not r.strip().endswith("/HEAD")],
        "subject": subject, "body": body.strip(),
        "files": files["files"], "add": files["add"], "del": files["del"],
    }


def show_file(cwd: str, sha: str, path: str) -> str:
    """One file's diff from one commit (`git show <sha> -- <path>`)."""
    safe = _safe_path(cwd, path)
    if safe is None or not _SHA_RE.match(sha):
        return ""
    old = renames(cwd, "show", "--format=", sha).get(safe)
    _rc, out, _err = _run(cwd, "show", *_RENAMES, "--format=", sha, "--", *([old] if old else []), safe)
    return out


def file_at(cwd: str, sha: str, path: str) -> str:
    """A file's text as committed at `sha` — `git show <sha>:<path>`. "" when the
    file isn't in that commit or the sha is unknown (callers diff two versions,
    and "absent" reads the same as "empty")."""
    rc, out, _ = _run(cwd, "show", f"{sha}:{path}")
    return out if rc == 0 else ""


def since(cwd: str, sha: str) -> dict:
    """How far the tree has drifted from a commit — `git diff <sha>`, i.e. commits
    AND uncommitted work. Powers a checkpoint's "+42 −7 since here"; same file shape
    as compare(). Note it measures from that commit, not from that turn: several
    checkpoints taken between two commits all report the same numbers."""
    if not _SHA_RE.match(sha) or not is_repo(cwd):
        return {"ok": False, "files": [], "add": 0, "del": 0}
    files, add, dele = _diff_files(cwd, "diff", sha)
    return {"ok": True, "files": files, "add": add, "del": dele}


def compare(cwd: str, base: str, head: str, three_dot: bool = True) -> dict:
    """Diff stats between `base` and `head`. With three_dot (default) the range is
    `base...head` (changes since the merge-base) — powers the PR preview. With
    three_dot=False it's a direct tip-to-tip `base..head` diff — powers the Changes
    tab's branch comparison. Returns commit count, files changed, +/- totals."""
    if not is_repo(cwd):
        return {"ok": False, "commits": 0, "ahead": 0, "behind": 0,
                "files": [], "add": 0, "del": 0}
    rng = f"{base}...{head}" if three_dot else f"{base}..{head}"
    # --end-of-options: a ref is never read as a flag (`--output=…` would write
    # a file). The route checks refs too; this holds for any other caller.
    # left-right count needs the symmetric (three-dot) form regardless of `rng`.
    rc, out, _ = _run(cwd, "rev-list", "--left-right", "--count", "--end-of-options",
                      f"{base}...{head}")
    behind = ahead = 0
    if rc == 0 and out.strip():
        parts = out.split()
        if len(parts) == 2:
            behind, ahead = int(parts[0] or 0), int(parts[1] or 0)
    files, total_add, total_del = _diff_files(cwd, "diff", "--end-of-options", rng)
    return {"ok": True, "commits": ahead, "ahead": ahead, "behind": behind,
            "files": files, "add": total_add, "del": total_del}
