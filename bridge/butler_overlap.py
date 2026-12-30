"""Which of a Butler's tasks change the same files, said before their work is put together.

Two agents in worktrees of their own can't see each other. The design preview and the quiet
replies touched four of the same files (2026-12-24) and only the merge showed it. This compares
what each task's checkout holds that its base branch doesn't, and names the files two of them
share. That is a potential conflict and nothing more: nobody is stopped, nothing is merged,
locked, fetched or written, and every word shown says "may".

What a task changed (`changes`):
  - A linked worktree that only this task's chats ever worked in: everything between the fork
    from its base and the files on disk, committed or not. A move counts under both its paths.
  - Any other checkout (the main one, or a worktree another chat is in too): Git can't say whose
    a change is, so only files that this task's own successful edits name count (`how`: edits).
    What is left over is counted (`rest`), never credited. An edit by a script isn't seen there.
  - Work the base has already doesn't count: a file that reads the same there, or whose edits
    the base's copy already holds (`_landed`: work carried over by hand or squashed).
Two tasks where one builds on the other's branch are compared from the commit they share.

The same repository means one main checkout on one machine, or one origin (host/owner/name).
A path that only looks alike in another project, or on another machine, is never matched.

Cost. It rides the board's Git read (git_inspect._board, every 15 s while a board is open) and
reuses the status that read took. Only running tasks and the DONE_MAX newest finished ones are
candidates, a repository with one candidate is never diffed, and contents are read only for a
file two tasks already share. A finished task's checkout is read again after DONE_FRESH.

Another machine reads its own checkout and sends the list with the summary it is asked for
anyway (git/inspect?summary=1&changes=1), under the checks that route has. When it doesn't
answer, its last list is used and dated; one from before this sends none, and that is said.

shortcut: a remote task's file contents aren't here, so work its base already holds in another
form still counts; ask that machine if it turns out noisy. Lists and dates live in memory.
Stdlib only.
"""

import os
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

from bridge import browser, butler, flowbranch, git, git_inspect, once, store

FRESH, DONE_FRESH = 10.0, 120.0
DONE_MAX, DONE_AGE = 8, 14 * 86400      # finished tasks still compared: their branch may not be merged yet
WIRE_FILES = 2000                       # of a checkout's changed files, what another machine is sent
SHOWN_FILES = 50                        # of a pair's files, what a page is sent
READ_FILES = 40                         # of a pair's files, how many have their contents compared

_trees: dict = {}       # checkout -> (at, _read's answer)
_far: dict = {}         # (node, session there) -> (at, that machine's list)
_origins: dict = {}     # main checkout -> (at, origin)
_landings: dict = {}    # one file at one state against one base -> bool
_URL = re.compile(r"^(?:[a-z+]+://)?(?:[^@/]*@)?([\w.-]+\.[a-z]+)(?::\d+(?=/))?[:/]+(.+?)(?:\.git)?/*$", re.I)


# ------- one checkout ------------------------------------------------------------------

def _origin(main: str) -> str:
    """host/owner/name of its origin, without credentials; "" when it has none that means the
    same thing on another machine (a folder path)."""
    hit = _origins.get(main)
    if hit and time.time() - hit[0] < 300:
        return hit[1]
    url = git._run(main, "config", "--get", "remote.origin.url")[1].strip()
    m = _URL.match(url) if not url.startswith(("/", ".", "file:")) else None
    out = f"{m[1]}/{m[2]}".lower() if m else ""
    _origins[main] = (time.time(), out)
    return out


def _read(root: str, parsed=None) -> dict:
    """What this checkout holds that its base doesn't, whoever did it: {branch, head, fork, tip,
    files: {path: {path, old?, dirty?}}}, or {error}."""
    if parsed is None:
        raw = git._porcelain(root)
        if raw is None:
            return {"error": "Git couldn't read its checkout"}
        parsed = git._parse(raw)
    branch, upstream, _ahead, _behind, entries = parsed
    head = git.head_sha(root)
    ref = git.base_ref(root, git_inspect._target(root, branch)) or upstream
    fork = tip = ""
    if head and ref:
        tip = git._run(root, "rev-parse", f"{ref}^{{commit}}")[1].strip()
        rc, out, _ = git._run(root, "merge-base", "HEAD", tip)
        if rc:
            return {"error": f"its branch shares no history with {ref}"}
        fork = out.strip()
    dirty = {p for e in entries for p in (e[1], e[4]) if p}
    files = {e[1]: {"path": e[1], "dirty": True} for e in entries if e[2] or not head}
    if head:
        got = _names(root, fork or head)
        ahead = _names(root, tip, "--no-renames") if tip and tip != fork else None
        if got is None or tip != fork and ahead is None:
            return {"error": "Git took too long on its checkout"}
        marks, olds = got
        for path in marks:
            old = olds.get(path)
            if ahead is None or path in ahead[0] or old in ahead[0]:
                files[path] = {"path": path, **({"old": old} if old else {}),
                               **({"dirty": True} if path in dirty or old in dirty else {})}
    return {"branch": branch, "head": head, "fork": fork, "tip": tip, "files": files, "based": bool(ref)}


def _names(root: str, rev: str, *flags: str) -> "tuple[dict, dict] | None":
    """({path: letter}, {path: old path}) of the files on disk against `rev`; None when Git failed."""
    rc, out, _ = git._run(root, *git._LOOK, "diff", "--name-status", "-z", *(flags or git._RENAMES), rev, "--",
                          errors="replace")
    return git._parse_names(out) if rc == 0 else None


def _tree(root: str, parsed=None, fresh: float = FRESH) -> dict:
    hit = _trees.get(root)
    if hit and time.time() - hit[0] < fresh:
        return hit[1]
    now, got = time.time(), _read(root, parsed)
    if len(_trees) > 500:
        _trees.clear()
    _trees[root] = (now, got)
    return got


# ------- whose changes -----------------------------------------------------------------

def _chats(c, sid: str) -> set:
    """The chats that are this task: its session, its earlier attempts, and the helpers of each."""
    own = {sid} | {r[0] for r in c.execute(
        "SELECT a.session FROM butler_tasks t JOIN butler_attempts a ON a.task=t.id WHERE t.session=?", (sid,))}
    marks = ",".join("?" * len(own))
    return own | {r[0] for r in c.execute(f"SELECT id FROM sessions WHERE parent_session IN ({marks})", (*own,))}


def _alone(c, own: set, root: str) -> bool:
    """Has no other chat been in this worktree? The main checkout is everybody's."""
    if os.path.realpath(git.main_checkout(root)) == root:
        return False
    under = root + os.sep
    rows = c.execute("SELECT * FROM sessions WHERE cwd=? OR work_cwd=? OR substr(cwd,1,?)=? OR substr(work_cwd,1,?)=?",
                     (root, root, len(under), under, len(under), under)).fetchall()
    return all(r["id"] in own or butler._remote(dict(r)) for r in rows)


def _edited(c, own: set, root: str) -> set:
    """Paths in `root` that these chats' own edits name. A call that failed, or never ended, is no edit."""
    out = set()
    for sid in own:
        done = {(r[0], r[1]) for r in c.execute(
            "SELECT turn_id, json_extract(payload,'$.id') FROM events WHERE session_id=? AND type='tool_done' "
            "AND NOT COALESCE(json_extract(payload,'$.is_error'),0)", (sid,))}
        for r in c.execute(
                "SELECT turn_id, json_extract(payload,'$.id') AS call, json_extract(payload,'$.name') AS name, "
                "COALESCE(json_extract(payload,'$.detail'),json_extract(payload,'$.summary'),'') AS said FROM events "
                "WHERE session_id=? AND type='tool' AND json_extract(payload,'$.name') IN "
                "('Edit','Write','MultiEdit','NotebookEdit','Bash')", (sid,)):
            if not r["call"] or (r["turn_id"], r["call"]) not in done:
                continue
            said = str(r["said"])
            # Codex names up to three files in one Edit, "a, b, c".
            paths = [p for p, _ in flowbranch.bash_writes(said, root)] if r["name"] == "Bash" else [said, *said.split(", ")]
            for p in paths:
                full = os.path.realpath(os.path.join(root, os.path.expanduser(p)))
                if full.startswith(root + os.sep):
                    out.add(os.path.relpath(full, root))
    return out


def changes(s: dict, root: str, parsed=None, fresh: float = FRESH) -> dict:
    """What one task changed in its checkout, on this machine. `_git` stays here (see public)."""
    tree = _tree(root, parsed, fresh)
    main = git.main_checkout(root)
    out = {"repo": {"main": browser.rel(main), "origin": _origin(main)}, "tree": browser.rel(root), "at": time.time()}
    if tree.get("error"):
        return {**out, "error": tree["error"]}
    with closing(store._connect()) as c:
        own = _chats(c, s["id"])
        alone = _alone(c, own, root)
        files = tree["files"]
        if not alone and files:
            named = _edited(c, own, root)
            files = {p: f for p, f in files.items() if p in named or f.get("old") in named}
    return {**out, "branch": tree["branch"], "how": "branch" if alone else "edits", "based": tree["based"],
            "rest": len(tree["files"]) - len(files), "files": list(files.values()), "_git": {**tree, "root": root}}


def public(s: dict, root: str) -> dict:
    """changes() for another machine: no path outside the base folder, no origin credentials."""
    c = {k: v for k, v in changes(s, root).items() if k != "_git"}
    more = len(c.get("files") or []) - WIRE_FILES
    return {**c, "files": c["files"][:WIRE_FILES], "more": more} if more > 0 else c


# ------- two tasks ---------------------------------------------------------------------

def _same_repo(a: dict, b: dict) -> bool:
    ra, rb = a["got"]["repo"], b["got"]["repo"]
    return a["node"] == b["node"] and ra["main"] == rb["main"] or bool(ra["origin"]) and ra["origin"] == rb["origin"]


def _bytes(root: str, path: str) -> "bytes | None":
    full = os.path.join(root, path)
    try:
        if os.path.islink(full):
            return os.readlink(full).encode()
        if os.path.getsize(full) > git._MAX_FILE:
            return None
        with open(full, "rb") as f:
            return f.read()
    except OSError:
        return None


def _alike(ga: dict, gb: dict, path: str) -> bool:
    """Both hold the same thing there now, or both deleted it: neither can lose anything."""
    a, b = os.path.join(ga["root"], path), os.path.join(gb["root"], path)
    if not os.path.lexists(a) or not os.path.lexists(b):
        return os.path.lexists(a) == os.path.lexists(b)
    one = _bytes(ga["root"], path)
    return one is not None and one == _bytes(gb["root"], path)


def _landed(g: dict, f: dict) -> bool:
    """Does the base's copy already hold these edits? Merging them into it, in a temp folder,
    changes nothing then. Text only; a move or a new file is left as it stands."""
    if not g["tip"] or g["tip"] == g["fork"] or f.get("old"):
        return False
    try:
        st = os.stat(os.path.join(g["root"], f["path"]))
    except OSError:
        return False
    key = (g["root"], f["path"], st.st_mtime_ns, st.st_size, g["fork"], g["tip"])
    if key in _landings:
        return _landings[key]
    mine, sides = _bytes(g["root"], f["path"]), []
    for rev in (g["fork"], g["tip"]):
        rc, text, _ = git._run(g["root"], "cat-file", "blob", f"{rev}:{f['path']}", errors="surrogateescape")
        sides.append(None if rc else text)
    ok = False
    if mine is not None and None not in sides:
        with tempfile.TemporaryDirectory(prefix="mystical-overlap-") as d:
            for name, text in zip(("mine", "fork", "base"), (mine.decode("utf-8", "surrogateescape"), *sides)):
                with open(os.path.join(d, name), "w", encoding="utf-8", errors="surrogateescape", newline="") as out:
                    out.write(text.replace("\r\n", "\n"))
            rc, merged, _ = git._run(d, "merge-file", "-p", "mine", "fork", "base", errors="surrogateescape")
            ok = rc == 0 and merged == sides[1].replace("\r\n", "\n")
    if len(_landings) > 5000:
        _landings.clear()
    _landings[key] = ok
    return ok


def _since_split(ga: dict, gb: dict) -> "tuple[set, set] | None":
    """When one branch builds on the other's unmerged commits: what each changed since the commit
    they share. None when they only share the base's history, so their own lists stand."""
    if not (ga["head"] and gb["head"] and ga["tip"] and gb["tip"]):
        return None
    rc, out, _ = git._run(ga["root"], "merge-base", ga["head"], gb["head"])
    split = out.strip()
    if rc or split in (ga["fork"], gb["fork"]) or git.is_ancestor(ga["root"], split, ga["tip"]):
        return None
    out = []
    for g in (ga, gb):
        got = _names(g["root"], split)
        if got is None:
            return None
        out.append({*got[0], *got[1].values(), *(p for p, f in g["files"].items() if f.get("dirty") and p not in got[0])})
    return out[0], out[1]


def _paths(f: dict) -> list:
    return [f["path"], f["old"]] if f.get("old") else [f["path"]]


def _shared(a: dict, b: dict) -> list:
    """The files both changed, as [(path, a's row, b's row)]."""
    ga, gb = a["got"].get("_git"), b["got"].get("_git")
    index: dict = {}
    for f in a["got"]["files"]:
        for p in _paths(f):
            index.setdefault(p, f)
    hits = {}
    for f in b["got"]["files"]:
        for p in _paths(f):
            if p in index:
                hits.setdefault((index[p]["path"], f["path"]), (p, index[p], f))
    rows = sorted(hits.values(), key=lambda h: h[0])
    if not rows or not ga or not gb or ga["root"] == gb["root"]:
        return rows
    if a["got"]["repo"]["main"] == b["got"]["repo"]["main"] and (split := _since_split(ga, gb)):
        rows = [r for r in rows if split[0] & {*_paths(r[1])} and split[1] & {*_paths(r[2])}]
    head, tail = rows[:READ_FILES], rows[READ_FILES:]
    return [(p, fa, fb) for p, fa, fb in head if not (fa["path"] == fb["path"] and _alike(ga, gb, fa["path"]))
            and not _landed(ga, fa) and not _landed(gb, fb)] + tail


# ------- the board ---------------------------------------------------------------------

def _ago(at: float) -> str:
    m = int((time.time() - at) // 60)
    return f"{m} min ago" if 1 <= m < 60 else f"{m // 60} h ago" if m >= 60 else "just now"


def _caveats(side: dict) -> list:
    """What makes one side of a pair less than certain, in words."""
    n, got, out = f"#{side['seq']}", side["got"], []
    if side.get("stale"):
        out.append(f"{side['node_name']} doesn't answer. {n} is as last read {_ago(side['stale'])}.")
    if got.get("how") == "edits":
        out.append(f"{n} is in a shared checkout, so only edits its own chat recorded count.")
    if not got.get("based"):
        out.append(f"{n} has no base branch to compare with, so only uncommitted changes count.")
    if got.get("more"):
        out.append(f"{n} changed more files than were compared.")
    return out


def _candidates(b: dict) -> list:
    sql = ("SELECT s.*, t.id AS task, t.seq, t.title AS task_title, t.state AS task_state, t.project AS task_project "
           "FROM butler_tasks t JOIN sessions s ON s.id=t.session WHERE t.butler=? AND t.cleared=0 AND s.chat_id=? AND ")
    with closing(store._connect()) as c:
        rows = c.execute(sql + "t.state='running' ORDER BY t.seq", (b["id"], b["chat_id"])).fetchall()
        rows += c.execute(sql + "t.state='done' AND t.updated>? ORDER BY t.updated DESC LIMIT ?",
                          (b["id"], b["chat_id"], time.time() - DONE_AGE, DONE_MAX)).fetchall()
    return [dict(r) for r in rows]


def _ask(remote: tuple, via, seen, quick: bool) -> "tuple[dict | None, float | None, str]":
    """(that machine's list, when it was read if it's old, why there is none)."""
    node, sid = remote
    state = seen.get(remote)
    if state is None and not quick:
        state = git_inspect._forward(remote, git_inspect._INSPECT, {"summary": "1", "changes": "1"}, via)[0]
    if state is not None and not state.get("error"):
        got = state.get("changes")
        if isinstance(got, dict) and isinstance(got.get("repo"), dict):
            got = {"tree": "", "branch": "", **got, "repo": {"main": "", "origin": "", **got["repo"]},
                   "files": [f for f in got.get("files") or [] if isinstance(f, dict) and isinstance(f.get("path"), str)]}
            _far[remote] = (time.time(), got)
            return got, None, ""
        return None, None, "" if not state.get("tree") else \
            f"{butler._node_name(node)} runs an older Mystical that doesn't send its changed files"
    hit = None if via else _far.get(remote)      # one hop: what a third machine may not ask for, it isn't told
    return (hit[1], hit[0], "") if hit else (None, None, (state or {}).get("error") or "not read from its machine yet")


def of_board(b: dict, via=None, seen: "dict | None" = None, quick: bool = False) -> dict:
    """{pairs, unchecked, skipped}. `seen` is what the board's Git read already took: a checkout's
    parsed status, or another machine's summary. `quick` asks no other machine (a turn's start)."""
    seen = seen or {}
    if butler._here.get():      # asked here: the threads below don't have it
        via = via or True
    sides, unchecked = [], []
    for t in _candidates(b):
        remote = butler._remote(t)
        sides.append({"id": t["task"], "seq": t["seq"], "title": t["task_title"], "state": t["task_state"], "chat": t,
                      "project": t["task_project"], "session": t["id"], "remote": remote, "node": remote[0] if remote else "",
                      "node_name": butler._node_name(remote[0]) if remote else ""})
    if len(sides) < 2:
        return {"pairs": [], "unchecked": []}
    here: dict = {}
    for x in sides:
        if x["remote"]:
            continue
        x["root"] = git_inspect._checkout(x["chat"])
        if x["root"]:
            main = git.main_checkout(x["root"])
            x["key"] = _origin(main) or main
            here[x["key"]] = here.get(x["key"], 0) + 1
    away = any(x["remote"] for x in sides)

    def look(x):
        if x["remote"]:
            return _ask(x["remote"], via, seen, quick)
        if x["root"] is None:
            return None, None, "its checkout is gone or moved"
        # A repository with one task in it has nothing to compare; another machine's isn't known yet.
        if not x["root"] or here[x["key"]] < 2 and not away:
            return None, None, ""
        return changes(x["chat"], x["root"], seen.get(x["root"]), FRESH if x["state"] == "running" else DONE_FRESH), None, ""

    with ThreadPoolExecutor(max_workers=4) as pool:
        for x, (got, stale, why) in zip(sides, pool.map(once.shared(look), sides)):
            x.update(got=got, stale=stale, why=why or (got or {}).get("error") or "")
    known = [x for x in sides if x["got"] and not x["got"].get("error")]
    for x in sides:
        peers = [y for y in sides if y is not x and (
            _same_repo(x, y) if x["got"] and y["got"] else y["project"] == x["project"])]
        if x["why"]:
            why = x["why"]
        elif x in known and x["got"].get("how") == "edits" and x["got"].get("rest"):
            n = x["got"]["rest"]
            why = f"{n} other changed file{'' if n == 1 else 's'} in its shared checkout can't be credited to it"
        else:
            continue
        if peers:
            unchecked.append({"id": x["id"], "seq": x["seq"], "why": why[0].upper() + why[1:] + "."})
    pairs = []
    for i, x in enumerate(known):
        for y in known[i + 1:]:
            if not _same_repo(x, y) or not (rows := _shared(x, y)):
                continue
            one = x["node"] == y["node"] and x["got"]["tree"] == y["got"]["tree"]
            notes = _caveats(x) + _caveats(y)
            if one:
                notes.insert(0, f"#{x['seq']} and #{y['seq']} work in the same checkout, so one may overwrite the other.")
            pairs.append({"tasks": [_side(x), _side(y)], "count": len(rows), "same_checkout": one, "notes": notes,
                          "files": [{"path": p, "sides": [_file(fa), _file(fb)]} for p, fa, fb in rows[:SHOWN_FILES]]})
    return {"pairs": pairs, "unchecked": unchecked}


def _side(x: dict) -> dict:
    got = x["got"]
    return {**{k: x[k] for k in ("id", "seq", "title", "state", "session", "node_name")},
            "tree": got["tree"], "branch": got["branch"]}


def _file(f: dict) -> dict:
    return {"path": f["path"], **({"old": f["old"]} if f.get("old") else {}), "part": "files" if f.get("dirty") else "local"}


def safe(b: dict, **kw) -> dict:
    """of_board, for a caller that must go on without it."""
    try:
        return of_board(b, **kw)
    except Exception as e:  # noqa: BLE001 — a board or a turn without its warning is still one
        print(f"[butler] overlap {str(b.get('id'))[:8]}: {e!r}", file=sys.stderr)
        return {"pairs": [], "unchecked": [], "error": "The overlap check failed."}


def get(b: dict, via=None) -> "tuple[dict, int]":
    """GET butler/overlap?session=<id>, for the phone; the dashboard gets it with its Git read."""
    if butler._remote(b):
        if via:
            return {"error": "That Butler lives on another machine."}, 409
        return butler._forward(b, "GET", f"butler/overlap?session={b['id']}")
    return safe(b, via=via), 200


# ------- in words ----------------------------------------------------------------------

def file_words(f: dict) -> str:
    """The path, and where either side moved it."""
    moves = [f"{s['old']} → {s['path']}" for s in f["sides"] if s.get("old")]
    return "; ".join(dict.fromkeys(moves)) or f["path"]


def text(b: dict, only: "set | None" = None, got: "dict | None" = None, files: int = 8) -> str:
    """The Butler's evidence, "" when there is none. `only`: pairs with one of these task ids."""
    got = got if got is not None else safe(b)
    def mine(ids):
        return only is None or bool(only & set(ids))
    lines = []
    for p in got["pairs"]:
        x, y = p["tasks"]
        if not mine((x["id"], y["id"])):
            continue
        names = [file_words(f) for f in p["files"][:files]]
        more = f" and {p['count'] - len(names)} more" if p["count"] > len(names) else ""
        lines.append(f"- #{x['seq']} ({x['branch']}) and #{y['seq']} ({y['branch']}): {p['count']} "
                     f"file{'' if p['count'] == 1 else 's'}: {', '.join(names)}{more}." + "".join(" " + n for n in p["notes"]))
    gaps = [f"- #{u['seq']} isn't fully compared: {u['why']}" for u in got["unchecked"] if mine((u["id"],))]
    if got.get("error"):
        gaps.append("- " + got["error"])
    if not lines:
        return "Overlap check:\n" + "\n".join(gaps) if gaps else ""
    return ("Tasks that may overlap (they changed the same files; a potential conflict, not a proven one):\n"
            + "\n".join(lines + gaps) + "\nBefore their work is put together, have the combined result checked: both "
            "sides' changes still there, and the tests run on it.")


def brief(b: dict) -> list:
    """The same for the briefing, short. It rides a turn's start, so no other machine is asked."""
    with butler._agent_reach(b):
        got = safe(b, quick=True)
    return [{"tasks": [t["seq"] for t in p["tasks"]], "count": p["count"], "files": [f["path"] for f in p["files"][:4]],
             **({"caveats": p["notes"]} if p["notes"] else {})} for p in got["pairs"][:5]]
