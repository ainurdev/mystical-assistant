"""Path hints for NEW PROJECT's FOLDER and CLONE-into fields (GET /local/paths).

Three reads, all of them for a person typing a path:

  complete(q)   the subfolders of the folder `q` names that start with (then
                contain) its last segment, for the dropdown and the ghost
                completion; plus `describe(q)`.
  describe(q)   one line about the path as it stands: a repo on which branch,
                a plain folder, outside your projects folder, or not there yet.
                It comes from newproject's own plan (`_folder_plan`,
                `_check_outside`), so the line under the field says what the
                notices of the create call will say.
  suggest(dirs) what to offer on an empty field: folders of projects you have
                sessions in (newest first), then git repos directly in your
                projects folder that have none yet.

A path means here what it means to newproject: `~/…` and `/…` as typed, anything
else under BASE_PATH (`newproject._resolve`). Each row's path keeps the form you
typed it in, so accepting a completion never rewrites `~/` into `/home/you/`.

Bounds, because this runs on every keystroke (debounced on the page): only the
one folder the typed path names is read, never below it; a listing stops after
SCAN_LIMIT entries or SCAN_SECONDS, whichever comes first, so a huge folder
answers with what it saw; a folder we may not read is an empty list, never an
error. The branch is read from `.git/HEAD` (a `.git` file is followed to its
gitdir), not by running git per row; detached HEAD shows the short sha. The
status line does run git (newproject's plan does), once per request.

What this doesn't do: fuzzy matching across levels, or remembering paths you
typed but never made a project of. Neither was asked for, and both cost a store.
"""

import os
import time

from bridge import browser, config, newproject

SCAN_LIMIT = 3000
SCAN_SECONDS = 0.3
MAX_ITEMS = 8
MAX_SUGGEST = 5


def _home() -> str:
    return os.path.expanduser("~")


def tilde(path: str) -> str:
    """A path as it is shown: your home as `~`."""
    home = _home().rstrip(os.sep)
    if path == home:
        return "~"
    if home and path.startswith(home + os.sep):
        return "~" + path[len(home):]
    return path


def _git_dir(repo: str) -> str:
    """The admin folder of the checkout at `repo`: `.git`, or where a `.git` file
    (a linked worktree, a submodule) points. "" when there is none."""
    g = os.path.join(repo, ".git")
    if os.path.isdir(g):
        return g
    if os.path.isfile(g):
        try:
            with open(g, encoding="utf-8") as fh:
                to = fh.read(4096).strip().partition("gitdir:")[2].strip()
        except (OSError, UnicodeDecodeError):
            return ""
        if to:
            return os.path.normpath(os.path.join(repo, to))
    return ""


def branch(repo: str) -> str:
    """The branch the checkout at `repo` is on, from HEAD itself; the short sha
    when detached; "" when it can't be read."""
    gd = _git_dir(repo)
    if not gd:
        return ""
    try:
        with open(os.path.join(gd, "HEAD"), encoding="utf-8") as fh:
            head = fh.read(512).strip()
    except (OSError, UnicodeDecodeError):
        return ""
    if head.startswith("ref:"):
        ref = head[4:].strip()
        return ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ref.rsplit("/", 1)[-1]
    return head[:7]


def _repo_root(path: str) -> str:
    """The nearest folder at or above `path` with a `.git`, "" if none."""
    d = os.path.abspath(path)
    for _ in range(64):
        if os.path.exists(os.path.join(d, ".git")):
            return d
        up = os.path.dirname(d)
        if up == d:
            break
        d = up
    return ""


def _row(name: str, shown: str, full: str) -> dict:
    is_git = os.path.exists(os.path.join(full, ".git"))
    return {"name": name, "path": shown, "git": is_git, "branch": branch(full) if is_git else ""}


def _split(q: str) -> "tuple[str, str, str] | None":
    """(the typed text up to the last segment, that segment, the folder it names
    on disk), or None when the typed parent can't be a folder (`~nobody/…`)."""
    if q == "~":
        q = "~/"
    head, _, seg = q.rpartition("/")
    prefix = q[: len(q) - len(seg)]
    if not head and prefix == "/":
        return prefix, seg, os.sep
    if not prefix:
        return "", seg, config.BASE_PATH
    try:
        folder = newproject._resolve(prefix)  # noqa: SLF001 - the same rules as the create call
    except newproject.Refused:
        return None
    return prefix, seg, folder


def _scan(folder: str, seg: str) -> "list[str]":
    """Names of subfolders of `folder` matching `seg`: prefix matches, then the
    rest that contain it, each alphabetical, case-insensitive. Bounded."""
    want = seg.lower()
    hidden = seg.startswith(".")
    first: "list[str]" = []
    then: "list[str]" = []
    deadline = time.monotonic() + SCAN_SECONDS
    try:
        with os.scandir(folder) as it:
            for n, e in enumerate(it):
                if n >= SCAN_LIMIT or (n % 64 == 0 and time.monotonic() > deadline):
                    break
                name = e.name
                if name.startswith(".") and not hidden:
                    continue
                low = name.lower()
                if want and want not in low:
                    continue
                try:
                    if not e.is_dir():
                        continue
                except OSError:
                    continue
                (first if low.startswith(want) else then).append(name)
    except OSError:
        return []
    key = str.lower
    return sorted(first, key=key) + sorted(then, key=key)


def describe(q: str, kind: str = "folder") -> dict:
    """The line under the field: what the create call would find at `q`.

    {exists, git, branch, inside, note, level}; level is ok | warn | new | err.
    Never raises: a path the create call would refuse says why, as `err`."""
    out = {"exists": False, "git": False, "branch": "", "inside": False, "note": "", "level": ""}
    if not (q or "").strip():
        return out
    ask = ": you'll be asked to confirm"
    try:
        if kind == "clone":
            parent = newproject._resolve(q)  # noqa: SLF001
            if os.path.exists(parent) and not os.path.isdir(parent):
                raise newproject.Refused(f"not a folder: {parent}")
            # The clone lands in a folder inside this one: that is what is asked about.
            outside = newproject._check_outside(os.path.join(parent, "x"))  # noqa: SLF001
            exists, repo, where = os.path.isdir(parent), False, parent
        else:
            plan = newproject._folder_plan(q)  # noqa: SLF001
            outside = next((c for c in plan["confirm"] if c["kind"] == "outside"), None)
            exists, repo, where = plan["exists"], plan["repo"], plan["dest"]
    except newproject.Refused as e:
        return {**out, "note": str(e), "level": "err"}
    except OSError as e:
        return {**out, "note": str(e), "level": "err"}
    br = branch(_repo_root(where)) if repo else ""
    if outside:
        place = "outside your projects folder" + ask
    elif browser._under_base(where):  # noqa: SLF001
        place = "inside your projects folder"
    else:
        place = "in a folder you already allowed"
    if not exists:
        note = "doesn't exist yet: it will be created" + ("" if not outside else " · " + place)
        level = "warn" if outside else "new"
    elif repo:
        note = ("✓ " if not outside else "") + (f"git repo on {br}" if br else "git repo") + " · " + place
        level = "warn" if outside else "ok"
    elif kind == "clone":
        note = ("✓ folder · " if not outside else "folder · ") + place
        level = "warn" if outside else "ok"
    else:
        note = "folder, not a git repo" + ("" if not outside else " · " + place)
        level = "warn"
    return {"exists": exists, "git": bool(repo), "branch": br, "inside": not outside,
            "note": note, "level": level}


def complete(q: str, kind: str = "folder") -> dict:
    """{dir, items, status} for the text typed so far. `dir` is the folder that was
    listed, as shown (`~` for home); "" when the typed parent names none."""
    q = q or ""
    got = _split(q)
    status = describe(q, kind)
    if got is None:
        return {"dir": "", "items": [], "status": status}
    prefix, seg, folder = got
    names = _scan(folder, seg)[:MAX_ITEMS]
    return {"dir": tilde(folder), "status": status,
            "items": [_row(n, prefix + n, os.path.join(folder, n)) for n in names]}


def _skip(d: str) -> bool:
    chats = os.path.join(config.BASE_PATH, browser.CHATS_DIR)
    return (d in (config.BASE_PATH, _home()) or d == chats or d.startswith(chats + os.sep)
            or not os.path.isdir(d))


def suggest(session_dirs: "list[str]") -> dict:
    """{recent, fresh} for an empty field. `session_dirs` are the folders of the
    projects you have sessions in, newest first (the route reads them from the
    store). `fresh` is the git repos directly in BASE_PATH with no session, the
    most recently touched first."""
    seen: "set[str]" = set()
    recent: "list[dict]" = []
    for d in session_dirs:
        d = os.path.realpath(d)
        if d in seen:
            continue
        seen.add(d)
        if len(recent) < MAX_SUGGEST and not _skip(d):
            recent.append(_row(os.path.basename(d), tilde(d), d))
    fresh: "list[tuple[float, str]]" = []
    for name in browser.list_dirs(config.BASE_PATH)[:SCAN_LIMIT]:
        p = os.path.join(config.BASE_PATH, name)
        if os.path.realpath(p) in seen:
            continue
        try:
            fresh.append((os.stat(os.path.join(p, ".git")).st_mtime, p))
        except OSError:
            continue           # no .git: a folder of repos, or nothing
    fresh.sort(key=lambda t: -t[0])
    return {"recent": recent,
            "fresh": [_row(os.path.basename(p), tilde(p), p) for _, p in fresh[:MAX_SUGGEST]]}
