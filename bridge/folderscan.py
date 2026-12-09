"""Discovery of every project with sessions, grouped under "top folders".

The Sort your folders card (docs/superpowers/specs/workspace-folders.md §2)
must place EVERY project Claude Code has ever run in — old ones included —
into workspaces. Asking about each repo one by one is the anti-goal the spec
names first: someone with thirty repos would answer thirty questions, and a
new repo under ~/Work would need placing again. So discovery collapses
projects to the handful of *top folders* they live under (~/Work, ~/orca,
/srv), and the card asks one question per top: everything inside a top
follows the top's rule, an exception only when the user says so.

Temporary areas (/tmp, the OS temp dir, /private/var/folders) are tops of
their own, proposed Hidden. Test runs and scratch dirs leave transcripts that
are real history but noise in a sidebar: one row the user puts away once,
instead of a question per scratch dir. A temp top's path is the real area
(/private/var/folders), so a rule can name it like any other folder.

A top counts as placed when every project in it already has an answer the
user gave — a hand assignment or a folder rule over it — so ~/orca with rules
on only some of its folders still comes back to the card.

Results are resolved through bridge/workspaces.resolve — the same answer the
sidebar's group gets — so the card shows exactly what the sidebar will do
with each project and top, not a proposal the listing would contradict.
"""

import os
import tempfile
import time

from bridge import browser, config, store, workspaces


def _home() -> str:
    return os.path.expanduser("~").rstrip("/")


def _temp_areas() -> list[str]:
    """The real folders scratch work lands in, longest first so the most
    specific names the top: the OS temp dir is under /private/var/folders on
    a Mac, and is /tmp on Linux."""
    areas = {os.path.realpath(p) for p in
             ("/tmp", "/private/var/folders", "/var/folders")}
    tmp = os.path.realpath(tempfile.gettempdir())
    if not any(tmp == a or tmp.startswith(a + "/") for a in areas):
        areas.add(tmp)
    return sorted(areas, key=len, reverse=True)


def _collapse(path: str) -> str:
    """~ for your home, ~/x for under it, the path as it is elsewhere. Home as
    named and as resolved: a real path behind a symlinked home still collapses."""
    for home in {_home(), os.path.realpath(_home())}:
        if path == home:
            return "~"
        if path.startswith(home + "/"):
            return "~" + path[len(home):]
    return path


def _expand(path: str) -> str:
    return os.path.expanduser(path)


def top_of(folder: str) -> tuple[str, bool]:
    """The top folder a project's folder sits under, ~-collapsed where it is
    under your home, and whether it is a temporary area. Checked in order:
    BASE_PATH (the projects root is one top), your home (the first folder
    below it), the temp areas, anything else (its first path component)."""
    f = os.path.realpath(_expand(folder))
    base = os.path.realpath(config.BASE_PATH)
    home = os.path.realpath(_home())     # before the temp areas: a home under /tmp is still yours
    # A projects root is one top, unless it is your home (setup's default): then
    # ~/Work and ~/Personal are the tops, as they would be outside it.
    if base != home and (f == base or f.startswith(base + "/")):
        return _collapse(base), False
    if f == home:
        return "~", False
    if f.startswith(home + "/"):
        return "~/" + f[len(home) + 1:].split("/", 1)[0], False
    for area in _temp_areas():
        if f == area or f.startswith(area + "/"):
            return area, True
    return "/" + f.lstrip("/").split("/", 1)[0], False


def _covered(rule_path: str, folder: str) -> bool:
    """A rule's path is the folder or above it (both real paths)."""
    p = os.path.realpath(_expand(rule_path))
    return folder == p or folder.startswith(p + "/")


def _label(path: str, temp: bool, base: bool) -> str:
    if base:
        return f"Projects folder ({path})"
    if temp:
        return f"Temporary folders ({path})"
    return "Home folder" if path == "~" else path


# shortcut: one result per chat for a few seconds, keyed on workspaces.json's
# mtime so a save shows at once. Discovery reads every session row and stats
# every project folder; the listing asks on each dashboard load. A new session
# can take _TTL to reach the card — it never needs it sooner.
_TTL = 10.0
_cache: dict[int, tuple[float, float, dict]] = {}


def _ws_mtime() -> float:
    try:
        return os.path.getmtime(workspaces._PATH)
    except OSError:
        return 0.0


def discover(chat: int) -> dict:
    """Every project with sessions on this machine, grouped under its top
    folder: {tops: [Top], unplaced: int, snoozed_hit: bool}.

    Top = {path, label, temp, base, projects, sessions, last, workspace, placed}
    (base: the projects root); project = {key, folder, path, sessions, last,
    workspace}, path being the folder ~-collapsed like the top's, so a client
    can tell where under its top it sits. Sources: the bridge
    DB's session rows of any age (grouped by the sidebar's group key) and
    BASE_PATH's project scan (browser.list_projects), so a repo with no
    session row yet still lists. Every project's workspace is
    workspaces.resolve's answer — what the sidebar will do with it."""
    now, mt = time.monotonic(), _ws_mtime()
    hit = _cache.get(chat)
    if hit and hit[1] == mt and now - hit[0] < _TTL:
        return hit[2]
    out = _discover(chat)
    _cache[chat] = (now, mt, out)
    return out


def _discover(chat: int) -> dict:
    d = workspaces.listing()
    groups: dict[str, dict] = {}
    for row in store.list_sessions_all(chat, max_age_secs=None):
        key = workspaces.group_key(row)
        folder = workspaces.project_folder(key, row.get("cwd"))
        if folder is None:          # jobs, shared, a teammate's: no folder of yours
            continue
        g = groups.setdefault(key, {"key": key, "folder": folder, "sessions": 0, "last": 0.0})
        g["sessions"] += 1
        g["last"] = max(g["last"], float(row.get("updated") or 0))
    for rel in browser.list_projects():
        if rel not in groups and (folder := workspaces.project_folder(rel)):
            groups[rel] = {"key": rel, "folder": folder, "sessions": 0, "last": 0.0}

    rules = [r["path"] for r in d.get("folders") or []]
    assign = d.get("assign") or {}
    tops: dict[str, dict] = {}
    for g in groups.values():
        real = os.path.realpath(_expand(g["folder"]))
        g["workspace"] = workspaces.resolve(g["key"], g["folder"], d)
        answered = g["key"] in assign or any(_covered(r, real) for r in rules)
        g["path"] = _collapse(real)
        path, temp = top_of(g["folder"])
        base = path == _collapse(os.path.realpath(config.BASE_PATH)) and path != "~"
        t = tops.setdefault(path, {"path": path, "label": _label(path, temp, base), "temp": temp, "base": base,
                                   "projects": [], "sessions": 0, "last": 0.0, "placed": True})
        t["projects"].append(g)
        t["sessions"] += g["sessions"]
        t["last"] = max(t["last"], g["last"])
        t["placed"] = t["placed"] and answered

    for t in tops.values():
        t["workspace"] = workspaces.resolve("", _expand(t["path"]), d)
        t["projects"].sort(key=lambda p: (-p["last"], p["key"]))
    out = sorted(tops.values(), key=lambda t: (t["temp"], -t["last"], t["path"]))
    unplaced = [t["path"] for t in out if not t["placed"]]
    snoozed = set(d.get("snoozed") or [])
    return {"tops": out, "unplaced": len(unplaced),
            "snoozed_hit": bool(unplaced) and all(p in snoozed for p in unplaced)}


def project_map(chat: int) -> dict[str, str]:
    """{project key: workspace id} for every discovered project — the answer
    the /local/workspaces listing carries so a client can place an empty
    group (a project with no session row yet) without matching rules itself."""
    return {p["key"]: p["workspace"] for t in discover(chat)["tops"] for p in t["projects"]}
