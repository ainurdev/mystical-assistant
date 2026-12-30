"""Workspaces: the left sidebar split into sets of projects, Zen-browser style.

A workspace is a name, an optional picture, and the projects assigned to it.
The sidebar shows one workspace at a time, across all four of its tabs: a
project assigned to one workspace lists nowhere else, and DEFAULT takes every
project nobody assigned. With no workspace added, nothing changes.

What's stored here is the *sets*, in workspaces.json beside the DB, so every
browser, the installed app and Mystical.app agree on what Personal holds. Which
workspace a window is *on* is that window's (lib/workspaces.ts): two windows
can look at two workspaces, the way two Zen windows can. The last one picked
in any window is kept here too (`last`), and a window opens on it: kept by the
browser alone it was lost between localhost and 127.0.0.1, which Chrome stores
apart, and between the installed app and a tab on the other address. So is
how the switch draws (`display`): one button and a menu, or a row of buttons.

Only the dashboard's sidebar reads this. The Telegram bot, the Mini App and
the rest of the dashboard (⌘K, NEXT UP, the transcript) list every
project as before.

The unit assigned is the sidebar's group key — a project rel, or a group the
sidebar makes itself (Rivendell jobs, Shared) — so a group moves like any
project. Keys are kept as given: a project that's gone keeps its assignment,
harmlessly, and finds it again if it comes back.

Pictures sit in the same file as base64 keyed by their hash, like project logos
(bridge/projectmarks.py, which explains why one JSON file and not a folder:
MOVE carries bridge state as JSON files). The dashboard shrinks a picture to a
tile before upload; one over IMAGE_MAX is refused. A picture no workspace wears
is dropped on the next save.

DEFAULT is always first, can be renamed and given a picture, and can't be
deleted: it is where unassigned projects go, so there must be one. Deleting
another workspace sends its projects back to DEFAULT.

Folder rules (`folders`): a rule names a folder and a workspace (or HIDDEN),
and every project whose folder is in it lists there, the deepest matching rule
winning, so ~/Work/sandbox -> DEFAULT carves a subfolder back out of ~/Work.
Rules and not one assignment per repo, because Orca adds repos and worktrees
all the time and each would otherwise need placing by hand
(docs/superpowers/specs/workspace-folders.md). The bridge resolves (resolve):
a hand assignment first, then the rules over the project's real folder
(project_folder: BASE_PATH joined with an in-base rel, the expanded label of
one outside it), then DEFAULT, and every session carries the answer, so each
surface and machine agrees without matching paths itself. Rules may name any
folder but the disk and your home; they're kept ~-collapsed. Why not make each
folder a project root (bridge/roots.py)? That widens what the bridge may touch,
and sorting the sidebar needs nothing of it.

`snoozed`: the top folders the Sort your folders card was put off with
(bridge/folderscan.py); it comes back when one appears that isn't among them.
`declined`: its NO THANKS, for good on this machine: the card never offers itself
again, and Settings ▸ Workspaces' SORT FOLDERS still opens it by hand.
"""

import base64
import hashlib
import json
import os
import re
import threading

from bridge import config, once, projectmarks

_lock = threading.RLock()
_PATH = os.path.join(os.path.dirname(config.BRIDGE_DB), "workspaces.json")

DEFAULT = "default"
DISPLAYS = ("menu", "row")
IMAGE_MAX = 512 * 1024
NAME_MAX = 40
_ID_RE = re.compile(r"^(default|w-[a-z0-9]{4,24})$")
_IMAGE_RE = re.compile(r"^[0-9a-f]{64}\.(png|jpg|webp|svg)$")
_KEY_MAX = 512
FOLDERS_MAX = 200
HIDDEN = "hidden"          # a rule's target: the projects in it list nowhere

# The sidebar's own groups that are no folder of yours (web lib/jobs, lib/team,
# lib/outside): they go where `assign` says, never by a rule.
JOBS_KEY, SHARED_KEY, APP_KEY = "rivendell:jobs", "team:shared", "claude-app:sessions"
_RV_FOLDER = re.compile(r"^/\.bridge_uploads/(meetings|videos|video-[^/]+)(/|$)")
_APP_FOLDER = re.compile(r"/Claude/scratch-workspaces/")


def _load() -> dict:
    try:
        with open(_PATH, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(d: dict) -> None:
    os.makedirs(os.path.dirname(_PATH), exist_ok=True)
    tmp = _PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(tmp, _PATH)


def _default() -> dict:
    return {"id": DEFAULT, "name": "Default", "image": None}


def _shown(d: dict) -> dict:
    """The listing: DEFAULT first whatever the file says, then the rest in order."""
    ws = [w for w in d.get("workspaces") or [] if isinstance(w, dict) and _ID_RE.match(str(w.get("id")))]
    first = next((w for w in ws if w["id"] == DEFAULT), _default())
    rest = [w for w in ws if w["id"] != DEFAULT]
    out = [{"id": w["id"], "name": str(w.get("name") or ""), "image": w.get("image") or None}
           for w in [first, *rest]]
    ids = {w["id"] for w in out}
    assign = {k: v for k, v in (d.get("assign") or {}).items()
              if isinstance(k, str) and v in ids and v != DEFAULT}
    last = d.get("last") if d.get("last") in ids else DEFAULT
    display = d.get("display") if d.get("display") in DISPLAYS else DISPLAYS[0]
    folders = [{"path": r["path"], "ws": r["ws"]} for r in d.get("folders") or []
               if isinstance(r, dict) and isinstance(r.get("path"), str) and r.get("ws") in ids | {HIDDEN}]
    snoozed = [p for p in d.get("snoozed") or [] if isinstance(p, str)]
    return {"workspaces": out, "assign": assign, "folders": folders, "snoozed": snoozed,
            "declined": bool(d.get("declined")), "last": last, "display": display}


def _folder(path) -> str:
    """A rule's folder as it's kept: ~-collapsed under your home, no trailing or
    doubled slashes. Raises ValueError for anything that isn't an absolute
    folder, or that is the whole disk or your whole home."""
    p = str(path or "").strip()
    if not (p == "~" or p.startswith("~/") or p.startswith("/")):
        raise ValueError(f"a folder must start with ~/ or / ({p or 'empty'})")
    home = os.path.expanduser("~").rstrip("/")
    if p.startswith("~"):
        p = home + p[1:]
    p = "/" + "/".join(x for x in p.split("/") if x)
    if p == "/" or p == home:
        raise ValueError("a rule can't take your whole home or the whole disk")
    return "~" + p[len(home):] if p.startswith(home + "/") else p


def group_key(row: dict) -> str:
    """The sidebar group a session row lists under: web lib/jobs.jobGroup, ported
    so the bridge resolves the same thing the sidebar filters. Shared for a
    teammate's, Rivendell jobs, Claude app scratch sessions, else its project."""
    origin = str(((row.get("mirror") or {}).get("origin")) or row.get("origin") or "")
    project = str(row.get("project") or "")
    if origin.startswith("team:"):
        return SHARED_KEY
    if (origin == "rivendell" or origin.startswith("rivendell:") or _RV_FOLDER.match(project)
            or ((row.get("job") or {}).get("kind") if isinstance(row.get("job"), dict) else None)):
        return JOBS_KEY
    if _APP_FOLDER.search(project):
        return APP_KEY
    return project


@once.per_build
def project_folder(key: str, cwd: "str | None" = None) -> "str | None":
    """The real folder a group lives in, for matching rules: BASE_PATH joined
    with an in-base rel ("/name"), the expanded label of a project outside it
    ("~/x", "/srv/x"), the session's own folder for a Claude app session, and
    None for a group that is no folder of yours (Rivendell jobs, Shared).

    shortcut: an absolute out-of-base label ("/srv/x") and an in-base rel look
    alike; a key naming an existing folder outside BASE_PATH is taken as that
    folder, anything else as a rel. Carry the kind on the row if that bites."""
    if key in (JOBS_KEY, SHARED_KEY) or key.startswith("@"):
        return None
    if key == APP_KEY:
        return cwd or None
    if key == "~" or key.startswith("~/"):
        return os.path.expanduser(key)
    if key.startswith("/"):
        if os.path.isdir(key) and not key.startswith(config.BASE_PATH.rstrip("/") + "/"):
            inside = os.path.join(config.BASE_PATH, key.lstrip("/"))
            if not os.path.isdir(inside):
                return key
        return os.path.normpath(os.path.join(config.BASE_PATH, key.lstrip("/")))
    return None


def resolve(key: str, folder: "str | None", d: "dict | None" = None) -> str:
    """The workspace a group lists in, or HIDDEN: where you placed it by hand,
    else the deepest rule over `folder` (project_folder), else DEFAULT. `d` is a
    listing() already in hand, so a payload resolving every session reads the
    file once."""
    d = d if d is not None else listing()
    if key in d["assign"]:
        return d["assign"][key]
    if folder:
        home = os.path.expanduser("~").rstrip("/")
        best, depth = DEFAULT, -1
        for r in d["folders"]:
            p = r["path"]
            p = home + p[1:] if p == "~" or p.startswith("~/") else p
            if (folder == p or folder.startswith(p.rstrip("/") + "/")) and len(p) > depth:
                best, depth = r["ws"], len(p)
        return best
    return DEFAULT


def listing() -> dict:
    """{workspaces: [{id, name, image}], assign: {group key: workspace id},
    last: the workspace picked last, display: "menu" | "row"}."""
    with _lock:
        return _shown(_load())


def image(name: str) -> "tuple[bytes, str] | None":
    if not _IMAGE_RE.match(name or ""):
        return None
    with _lock:
        b64 = (_load().get("images") or {}).get(name)
    if not b64:
        return None
    return base64.b64decode(b64), projectmarks.CTYPES[name.rsplit(".", 1)[1]]


def _put_image(d: dict, b64: str) -> str:
    try:
        data = base64.b64decode(b64, validate=True)
    except (ValueError, TypeError):
        raise ValueError("the picture isn't base64") from None
    if not data or len(data) > IMAGE_MAX:
        raise ValueError(f"a picture must be under {IMAGE_MAX // 1024} KB")
    ext = projectmarks.sniff(data)
    if ext is None:
        raise ValueError("a picture must be a PNG, JPEG, WEBP or SVG image")
    name = f"{hashlib.sha256(data).hexdigest()}.{ext}"
    d.setdefault("images", {})[name] = base64.b64encode(data).decode()
    return name


def row_workspace(row: dict, d: "dict | None" = None) -> str:
    """The workspace a session row lists in, or HIDDEN (resolve, for its group)."""
    key = group_key(row)
    return resolve(key, project_folder(key, row.get("cwd")), d)


def set_prefs(last=None, display=None, snoozed=None, declined=None) -> dict:
    """The last workspace picked, how the switch draws, and the top folders the
    Sort your folders card was put off with. Any may be left out. An unknown
    workspace or display is refused, so a stale window can't point every other
    one at a workspace that's gone."""
    with _lock:
        d = _load()
        if last is not None:
            if last not in {w["id"] for w in _shown(d)["workspaces"]}:
                raise ValueError("no such workspace")
            d["last"] = last
        if display is not None:
            if display not in DISPLAYS:
                raise ValueError(f"display must be one of {', '.join(DISPLAYS)}")
            d["display"] = display
        if snoozed is not None:
            if not isinstance(snoozed, list) or not all(isinstance(p, str) for p in snoozed):
                raise ValueError("snoozed must be a list of folders")
            d["snoozed"] = list(dict.fromkeys(p for p in snoozed if p))[:FOLDERS_MAX]
        if declined is not None:
            if not isinstance(declined, bool):
                raise ValueError("declined must be true or false")
            d["declined"] = declined
        _save(d)
        return _shown(d)


def save(workspaces, assign, images=None, folders=None) -> dict:
    """Replace the whole set: the settings tab edits it as one form.

    `workspaces`: [{id, name, image}] in order. `image` is a stored picture's
    name to keep, or None to drop it. `images`: {workspace id: base64} for
    pictures picked in this edit, which win over `image`. `assign`: {group key:
    workspace id}; DEFAULT or an unknown id unassigns. `folders`: [{path, ws}],
    the folder rules in order; None keeps the stored ones (those whose
    workspace is still there). DEFAULT is a rule's fair target here, unlike in
    `assign`: it carves a subfolder out of a broader rule. Raises ValueError
    with a line worth showing."""
    if not isinstance(workspaces, list):
        raise ValueError("workspaces must be a list")
    if not isinstance(assign, dict):
        raise ValueError("assign must be an object")
    images = images if isinstance(images, dict) else {}
    if folders is not None and not isinstance(folders, list):
        raise ValueError("folders must be a list")
    if folders is not None and len(folders) > FOLDERS_MAX:
        raise ValueError(f"at most {FOLDERS_MAX} folder rules")
    with _lock:
        d = _load()
        stored = d.get("images") or {}
        out, seen = [], set()
        for w in workspaces:
            if not isinstance(w, dict):
                raise ValueError("a workspace must be an object")
            wid = str(w.get("id") or "")
            if not _ID_RE.match(wid):
                raise ValueError(f"bad workspace id {wid!r}")
            if wid in seen:
                raise ValueError(f"workspace {wid} twice")
            seen.add(wid)
            name = " ".join(str(w.get("name") or "").split())[:NAME_MAX]
            if not name:
                raise ValueError("every workspace needs a name")
            pic = w.get("image") or None
            if pic is not None and not (isinstance(pic, str) and pic in stored):
                raise ValueError("that picture isn't stored")
            if images.get(wid):
                pic = _put_image(d, str(images[wid]))
            out.append({"id": wid, "name": name, "image": pic})
        if DEFAULT not in seen:
            out.insert(0, _default())
        ids = {w["id"] for w in out}
        kept = {}
        for k, v in assign.items():
            if not isinstance(k, str) or not k or len(k) > _KEY_MAX:
                raise ValueError("a project key must be a short string")
            if v in ids and v != DEFAULT:
                kept[k] = v
        rules, paths = [], set()
        for r in (d.get("folders") or [] if folders is None else folders):
            if not isinstance(r, dict):
                raise ValueError("a folder rule must be an object")
            if folders is None and r.get("ws") not in ids | {HIDDEN}:
                continue                    # its workspace was just deleted
            if r.get("ws") not in ids | {HIDDEN}:
                raise ValueError(f"no such workspace for {r.get('path')!r}")
            path = _folder(r.get("path"))
            if path in paths:
                raise ValueError(f"{path} twice")
            paths.add(path)
            rules.append({"path": path, "ws": r["ws"]})
        d["workspaces"], d["assign"], d["folders"] = out, kept, rules
        worn = {w["image"] for w in out if w["image"]}
        d["images"] = {n: b for n, b in (d.get("images") or {}).items() if n in worn}
        _save(d)
        return _shown(d)
