"""Changing BASE_PATH keeps every project: stored project keys follow the folder.

A project's key is its folder relative to BASE_PATH ("/mystical-assistant"), or,
for a folder outside it, its ~-collapsed path ("~/Work/Khadang"). So pointing
BASE_PATH somewhere else (setup now offers your home folder, so the bridge sees
every repo you have) would leave each stored key naming the wrong folder: the
session rows list as gone, a project's settings and logo drop off, and a project
you placed by hand loses its workspace. Folder rules are untouched: they name
real folders (bridge/workspaces.py), so they mean the same thing either side.

boot() remembers the BASE_PATH the keys were written against (settings key
`base_path`) and, on the first start with another one, rewrites each key through
its real folder: old key → folder (under the old base) → new key. The chat
folder (BASE_PATH/.mystical-chats, made by the bridge, not you) moves along when
the new base has none, so General chat stays a chat.

Why at start and not in setup: BASE_PATH is frozen into bridge.config at import,
and an .env edit by hand or `mystical config` changes it too. The first process
that sees the new value is the one that can rewrite what the old value wrote.
"""

import json
import os
import shutil

from bridge import browser, config, store

KEY = "base_path"
_STATE = os.path.dirname(config.BRIDGE_DB)


def _home() -> str:
    return os.path.realpath(os.path.expanduser("~"))


def folder_of(key: str, old: str) -> "str | None":
    """The real folder a key written against `old` named; None for a key that is
    no folder (a Rivendell job group, a teammate's)."""
    if key == "~" or key.startswith("~/"):
        return os.path.realpath(os.path.expanduser(key))
    if not key.startswith("/"):
        return None
    inside = os.path.normpath(os.path.join(old, key.lstrip("/")))
    if not os.path.exists(inside) and os.path.isdir(key) and not key.startswith(old.rstrip("/") + "/"):
        return os.path.realpath(key)       # an absolute label outside the old base ("/srv/x")
    return inside


def key_of(folder: str, new: str) -> str:
    """The key a folder lists under with BASE_PATH `new` (browser.rel's form)."""
    if folder == new:
        return "/"
    if folder.startswith(new.rstrip("/") + "/"):
        return "/" + os.path.relpath(folder, new)
    home = _home()
    if folder == home:
        return "~"
    if folder.startswith(home + "/"):
        return "~" + folder[len(home):]
    return folder


def remap(key: str, old: str, new: str) -> str:
    f = folder_of(key, old)
    if f is None:
        return key
    chats_old = os.path.join(old, browser.CHATS_DIR)
    if f == chats_old or f.startswith(chats_old + "/"):        # the chat folder moved with the base
        f = os.path.join(new, browser.CHATS_DIR) + f[len(chats_old):]
    return key_of(f, new)


def boot() -> "dict | None":
    """Rewrite stored keys when BASE_PATH changed since the last start. Returns
    what it did ({old, new, sessions}) or None when nothing had to change."""
    new = os.path.realpath(config.BASE_PATH)
    old = store.get_setting(KEY)
    if old is None or old == new:
        store.set_setting(KEY, new)
        return None
    did = run(old, new)
    store.set_setting(KEY, new)
    return did


def run(old: str, new: str) -> dict:
    _move_chats(old, new)
    n = store.remap_projects(lambda k: remap(k, old, new))
    for name, fix in (("project_config.json", _keys), ("project_marks.json", _marks),
                      ("workspaces.json", _assign)):
        _rewrite(os.path.join(_STATE, name), lambda d, fix=fix: fix(d, old, new))
    try:                                   # a cache of the lists by the old keys
        os.remove(os.path.join(_STATE, "sessions_list.json"))
    except OSError:
        pass
    return {"old": old, "new": new, "sessions": n}


def _move_chats(old: str, new: str) -> None:
    src, dst = os.path.join(old, browser.CHATS_DIR), os.path.join(new, browser.CHATS_DIR)
    if os.path.isdir(src) and not os.path.exists(dst):
        shutil.move(src, dst)


def _keys(d: dict, old: str, new: str) -> dict:
    return {remap(k, old, new): v for k, v in d.items()}


def _marks(d: dict, old: str, new: str) -> dict:
    for part in d.values():
        if isinstance(part, dict) and isinstance(part.get("undo"), dict):
            part["undo"] = _keys(part["undo"], old, new)
    return d


def _assign(d: dict, old: str, new: str) -> dict:
    if isinstance(d.get("assign"), dict):
        d["assign"] = _keys(d["assign"], old, new)
    return d


def _rewrite(path: str, fix) -> None:
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return
    if not isinstance(d, dict):
        return
    tmp = path + ".rebase"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(fix(d), f, indent=2)
    os.replace(tmp, path)
