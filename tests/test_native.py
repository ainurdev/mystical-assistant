"""Unit tests for the native-session discovery scanner (bridge/native.py).
Env is set before importing the package so config picks up a temp BASE_PATH/DB.
Run: `python tests/test_native.py`
"""

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("BASE_PATH", tempfile.mkdtemp())   # standalone run: a tmp base
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import browser, config, machine, store, native, transcript_jsonl  # noqa: E402

machine.SESSIONS_DIR = tempfile.mkdtemp()   # fake ~/.claude/sessions (see conftest)

# Build fixtures under the base config actually froze (conftest pins it suite-wide;
# standalone it's the setdefault above), so within_base() checks are order-proof.
_BASE = config.BASE_PATH

store.init()
transcript_jsonl.PROJECTS_DIR = tempfile.mkdtemp()    # fake ~/.claude/projects

OWNER = 555


def _write_native(uuid, cwd, first_user="hello scan", with_cwd=True, dirname=None,
                  entrypoint=None):
    root = transcript_jsonl.PROJECTS_DIR
    pdir = os.path.join(root, dirname or ("p-" + uuid))
    os.makedirs(pdir, exist_ok=True)
    recs = [{"type": "queue-operation", "sessionId": uuid, "operation": "x"}]
    user = {"type": "user", "sessionId": uuid, "uuid": uuid + "-u",
            "message": {"role": "user", "content": first_user}}
    if with_cwd:
        user["cwd"] = cwd
    if entrypoint:
        user["entrypoint"] = entrypoint
    recs.append(user)
    recs.append({"type": "assistant", "sessionId": uuid, "uuid": uuid + "-a",
                 "message": {"role": "assistant", "content": [
                     {"type": "text", "text": "ok"}]}})
    path = os.path.join(pdir, uuid + ".jsonl")
    with open(path, "w") as f:
        for r in recs:
            f.write(json.dumps(r) + "\n")
    return path


def _write_registry(uuid, cwd, entrypoint="cli"):
    """One live-session record, as Claude Code writes them (our own pid = alive)."""
    os.makedirs(machine.SESSIONS_DIR, exist_ok=True)
    with open(os.path.join(machine.SESSIONS_DIR, f"{uuid}.json"), "w") as f:
        json.dump({"sessionId": uuid, "pid": os.getpid(), "cwd": cwd,
                   "entrypoint": entrypoint, "startedAt": 1700000000.0}, f)


def test_scan_indexes_what_is_yours_and_skips_the_rest():
    # Live registry rows: a `claude` started in your home dir writes no transcript under
    # BASE_PATH, so the disk scan can never see it, but it is live and yours, so it must
    # list. A VS Code session seconds old has an empty transcript dir; the registry is the
    # only place it exists yet. A dead pid and the bridge's own sdk child never list.
    outside = tempfile.mkdtemp()
    _write_registry("uuid-live-outside", outside)
    fresh = os.path.join(_BASE, "fresh")
    os.makedirs(fresh, exist_ok=True)
    _write_registry("uuid-live-fresh", fresh, entrypoint="claude-vscode")
    with open(os.path.join(machine.SESSIONS_DIR, "uuid-dead.json"), "w") as f:
        json.dump({"sessionId": "uuid-dead", "pid": 2 ** 30, "cwd": _BASE,
                   "entrypoint": "cli"}, f)          # pid nobody owns
    _write_registry("uuid-sdk", _BASE, entrypoint="sdk-cli")   # the bridge's own child
    # A live session outside base is titled from its first prompt (else it lists as
    # "untitled session" here and on every machine that lists this one's chats).
    titled = tempfile.mkdtemp()
    _write_registry("uuid-live-titled", titled)
    _write_native("uuid-live-titled", titled, first_user="check this meeting with circleback")
    # Transcripts: under base; labelled by entrypoint (a terminal `claude` session must not
    # land on the VS Code chip; a missing one keeps the old default); outside base; in a
    # folder since removed; with no recoverable cwd; internal and legacy one-shots.
    repo = os.path.join(_BASE, "repo")
    os.makedirs(repo, exist_ok=True)
    _write_native("uuid-in-base", repo, first_user="build the thing")
    origins = (("uuid-term", "cli", "terminal"), ("uuid-code", "claude-vscode", "vscode"), ("uuid-none", None, "vscode"))
    for uid, entry, _ in origins:
        _write_native(uid, os.path.join(_BASE, "surf"), entrypoint=entry)
    out_repo = os.path.realpath(tempfile.mkdtemp())
    _repo(out_repo)
    _write_native("uuid-old-out", out_repo)
    gone = os.path.join(tempfile.mkdtemp(), "removed")   # parent exists, cwd does not
    _write_native("uuid-gone-out", gone)
    _write_native("uuid-nocwd", os.path.join(_BASE, "y"), with_cwd=False)
    first = native.INTERNAL_ONESHOT_TAG + "\nWrite a single git commit message..."
    _write_native("uuid-oneshot", os.path.join(_BASE, "oneshot"), first_user=first)
    _write_native("uuid-oneshot-out", os.path.realpath(tempfile.mkdtemp()), first_user=first)
    # Pre-tag one-shots persist untagged on disk: skipped by prompt signature.
    _write_native("uuid-legacy", os.path.join(_BASE, "legacy"),
                  first_user="You are configuring a one-click 'preview' button for this project.")
    # A rescan heals a native row's origin, but never a bridge-run one's.
    heal = os.path.join(_BASE, "heal")
    _write_native("uuid-heal", heal, entrypoint="cli")
    store.upsert_native_session("uuid-heal", OWNER, "/heal", heal, origin="vscode")
    store.upsert_native_session("uuid-bridge", OWNER, "/heal", heal, origin="dashboard")

    n = native.scan(chat_id=OWNER)
    assert isinstance(n, int) and n >= 1
    native.scan(chat_id=OWNER)                                  # idempotent

    row = store.get_by_claude_session_id("uuid-live-outside")
    assert row is not None and row["origin"] == "terminal"
    assert row["cwd"] == outside and row["project"] == outside   # no ~ to collapse
    assert browser.project_exists(row["project"])                # survives the list filter
    row = store.get_by_claude_session_id("uuid-live-fresh")
    assert row is not None and row["origin"] == "vscode" and row["project"] == "/fresh"
    assert store.get_by_claude_session_id("uuid-live-titled")["title"] == "check this meeting with circleback"
    row = store.get_by_claude_session_id("uuid-in-base")
    assert row["origin"] == "vscode" and row["claude_session_id"] == "uuid-in-base" and row["id"] == "uuid-in-base"
    assert row["project"] == "/repo" and row["cwd"] == repo and row["title"] == "build the thing"
    assert len([r for r in store.list_sessions_all(OWNER) if r["claude_session_id"] == "uuid-in-base"]) == 1
    for uid, _, want in origins:
        assert store.get_by_claude_session_id(uid)["origin"] == want, uid
    assert store.get_by_claude_session_id("uuid-old-out")["project"] == out_repo
    row = store.get_by_claude_session_id("uuid-gone-out")
    assert row is not None and row["project"] == gone and browser.gone(row["project"]) is True
    for uid in ("uuid-dead", "uuid-sdk", "uuid-nocwd", "uuid-oneshot", "uuid-oneshot-out", "uuid-legacy"):
        assert store.get_by_claude_session_id(uid) is None, uid
    assert store.get_by_claude_session_id("uuid-heal")["origin"] == "terminal"
    store.upsert_native_session("uuid-bridge", OWNER, "/heal", heal, origin="terminal")
    assert store.get_by_claude_session_id("uuid-bridge")["origin"] == "dashboard"


def test_upsert_folds_a_stale_worktree_project_and_keeps_it_when_the_cwd_is_gone():
    """Rows indexed before the fold existed carry the worktree's own rel; the next cold
    scan re-derives project from cwd and folds them. A transcript whose first folder was a
    since-removed worktree can't be folded, so the rescan keeps the row's project instead
    of re-filing it under that dead dir, which every list hides."""
    os.makedirs(os.path.join(_BASE, ".worktrees", "folded", "side"), exist_ok=True)
    store.upsert_native_session("uuid-stale-wt", OWNER, "/.worktrees/folded/side",
                                os.path.join(_BASE, ".worktrees", "folded", "side"),
                                title="old row", origin="terminal")
    assert store.get_by_claude_session_id("uuid-stale-wt")["project"] == "/.worktrees/folded/side"
    store.upsert_native_session("uuid-stale-wt", OWNER, "/folded",
                                os.path.join(_BASE, ".worktrees", "folded", "side"),
                                title="old row", origin="terminal")
    assert store.get_by_claude_session_id("uuid-stale-wt")["project"] == "/folded"
    store.upsert_native_session("uuid-gone-wt", OWNER, "/folded", os.path.join(_BASE, "folded"),
                                title="moved on", origin="terminal")
    store.upsert_native_session("uuid-gone-wt", OWNER, "/.worktrees/folded/removed",
                                os.path.join(_BASE, ".worktrees", "folded", "removed"),
                                title="moved on", origin="terminal")
    assert store.get_by_claude_session_id("uuid-gone-wt")["project"] == "/folded"


def test_an_untitled_outside_session_is_titled_once_it_stops_running():
    outside = tempfile.mkdtemp()
    _write_registry("uuid-was-live", outside)
    native.scan(chat_id=OWNER)                                  # no transcript yet: untitled
    row = store.get_by_claude_session_id("uuid-was-live")
    assert row["title"] is None
    os.remove(os.path.join(machine.SESSIONS_DIR, "uuid-was-live.json"))   # it ended
    path = _write_native("uuid-was-live", outside, first_user="install the mcp server")
    before = store.get_session(row["id"])["updated"]
    native.scan(chat_id=OWNER)
    after = store.get_session(row["id"])
    assert after["title"] == "install the mcp server"
    assert after["updated"] == max(before, os.path.getmtime(path))


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


# --- an outside session lists under its repo, not its folder -----------------

def _repo(path):
    import subprocess
    os.makedirs(path, exist_ok=True)
    run = lambda *a: subprocess.run(["git", "-C", path, *a], capture_output=True)
    subprocess.run(["git", "init", "-q", path], capture_output=True)
    run("config", "user.email", "t@t"), run("config", "user.name", "t")
    open(os.path.join(path, "a.txt"), "w").write("x\n")
    run("add", "-A"), run("commit", "-qm", "init")
    return run


def test_a_worktree_or_subfolder_session_lists_under_its_repo():
    """A worktree is a branch of a project, not a project: the row keeps the worktree as
    its cwd but groups under the repo it was added from, under base or outside it (Orca
    puts each task in a worktree of its own folder). Rows stored before this, labelled
    with their folder, heal on the next scan."""
    repo = os.path.join(_BASE, "folded")
    wt = os.path.join(_BASE, ".worktrees", "folded", "side")
    _repo(repo)("worktree", "add", "-q", "-b", "side", wt)
    _write_native("uuid-in-worktree", wt, first_user="work the branch")
    top = os.path.realpath(tempfile.mkdtemp())
    orepo, owt = os.path.join(top, "Work", "Khadang"), os.path.join(top, "orca", "Khadang", "call-booking")
    _repo(orepo)("worktree", "add", "-q", "-b", "call", owt)
    _write_registry("uuid-outside-wt", owt)
    seg = os.path.join(top, "segmentation")
    _repo(seg)
    sub = os.path.join(seg, "notebooks")
    os.makedirs(sub)
    _write_registry("uuid-outside-sub", sub)
    ranker, inv = os.path.join(top, "ranker"), os.path.join(top, "ws", "investigation")
    _repo(ranker)("worktree", "add", "-q", "-b", "inv", inv)
    store.upsert_native_session("uuid-old-outside", OWNER, inv, inv, origin="terminal")
    native._healed = False
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-in-worktree")
    assert row["project"] == "/folded" and row["cwd"] == wt, row["project"]
    row = store.get_by_claude_session_id("uuid-outside-wt")
    assert row["project"] == orepo and row["cwd"] == owt
    assert store.get_by_claude_session_id("uuid-outside-sub")["project"] == seg
    assert store.get_by_claude_session_id("uuid-old-outside")["project"] == ranker
