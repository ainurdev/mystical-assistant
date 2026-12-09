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


def test_scan_indexes_running_session_outside_base():
    # A `claude` started in your home dir writes no transcript under BASE_PATH, so
    # the disk scan can never see it — but it is live and yours, so it must list.
    outside = tempfile.mkdtemp()
    _write_registry("uuid-live-outside", outside)
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-live-outside")
    assert row is not None and row["origin"] == "terminal"
    assert row["cwd"] == outside and row["project"] == outside   # no ~ to collapse
    assert browser.project_exists(row["project"])                # survives the list filter


def test_scan_indexes_running_session_before_first_turn():
    # A VS Code session seconds old has an empty transcript dir; the registry is
    # the only place it exists yet.
    cwd = os.path.join(_BASE, "fresh")
    os.makedirs(cwd, exist_ok=True)
    _write_registry("uuid-live-fresh", cwd, entrypoint="claude-vscode")
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-live-fresh")
    assert row is not None and row["origin"] == "vscode" and row["project"] == "/fresh"


def test_scan_skips_dead_and_bridge_registry_rows():
    _write_registry("uuid-dead", _BASE)
    with open(os.path.join(machine.SESSIONS_DIR, "uuid-dead.json"), "w") as f:
        json.dump({"sessionId": "uuid-dead", "pid": 2 ** 30, "cwd": _BASE,
                   "entrypoint": "cli"}, f)          # pid nobody owns
    _write_registry("uuid-sdk", _BASE, entrypoint="sdk-cli")   # the bridge's own child
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-dead") is None
    assert store.get_by_claude_session_id("uuid-sdk") is None


def test_scan_indexes_session_under_base():
    cwd = os.path.join(_BASE, "repo")
    os.makedirs(cwd, exist_ok=True)
    _write_native("uuid-in-base", cwd, first_user="build the thing")
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-in-base")
    assert row is not None
    assert row["origin"] == "vscode"
    assert row["claude_session_id"] == "uuid-in-base" and row["id"] == "uuid-in-base"
    assert row["project"] == "/repo" and row["cwd"] == cwd
    assert row["title"] == "build the thing"


def test_scan_groups_a_worktree_session_under_its_repo():
    """A worktree is a branch of a project, not a project — the row keeps the
    worktree as its cwd but groups under the repo it was added from."""
    import subprocess
    repo = os.path.join(_BASE, "folded")
    os.makedirs(repo, exist_ok=True)
    run = lambda *a: subprocess.run(["git", "-C", repo, *a], capture_output=True)
    subprocess.run(["git", "init", "-q", repo], capture_output=True)
    run("config", "user.email", "t@t"), run("config", "user.name", "t")
    open(os.path.join(repo, "a.txt"), "w").write("x\n")
    run("add", "-A"), run("commit", "-qm", "init")
    wt = os.path.join(_BASE, ".worktrees", "folded", "side")
    run("worktree", "add", "-q", "-b", "side", wt)
    _write_native("uuid-in-worktree", wt, first_user="work the branch")
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-in-worktree")
    assert row["project"] == "/folded", row["project"]
    assert row["cwd"] == wt


def test_rescan_heals_a_stale_worktree_project():
    """Rows indexed before the fold existed carry the worktree's own rel; the
    next cold scan re-derives project from cwd and folds them."""
    os.makedirs(os.path.join(_BASE, ".worktrees", "folded", "side"), exist_ok=True)
    store.upsert_native_session("uuid-stale-wt", OWNER, "/.worktrees/folded/side",
                                os.path.join(_BASE, ".worktrees", "folded", "side"),
                                title="old row", origin="terminal")
    assert store.get_by_claude_session_id("uuid-stale-wt")["project"] == "/.worktrees/folded/side"
    store.upsert_native_session("uuid-stale-wt", OWNER, "/folded",
                                os.path.join(_BASE, ".worktrees", "folded", "side"),
                                title="old row", origin="terminal")
    assert store.get_by_claude_session_id("uuid-stale-wt")["project"] == "/folded"


def test_rescan_keeps_the_project_when_the_cwd_is_gone():
    """A transcript whose first folder was a since-removed worktree can't be
    folded, so the rescan keeps the row's project instead of re-filing it under
    that dead dir, which every list hides."""
    store.upsert_native_session("uuid-gone-wt", OWNER, "/folded", os.path.join(_BASE, "folded"),
                                title="moved on", origin="terminal")
    store.upsert_native_session("uuid-gone-wt", OWNER, "/.worktrees/folded/removed",
                                os.path.join(_BASE, ".worktrees", "folded", "removed"),
                                title="moved on", origin="terminal")
    assert store.get_by_claude_session_id("uuid-gone-wt")["project"] == "/folded"


def test_scan_labels_origin_from_entrypoint():
    # Claude Code stamps the surface on every record; a terminal `claude` session
    # must not land on the VS Code chip. Missing entrypoint keeps the old default.
    for uid, entry, want in (("uuid-term", "cli", "terminal"),
                             ("uuid-code", "claude-vscode", "vscode"),
                             ("uuid-none", None, "vscode")):
        _write_native(uid, os.path.join(_BASE, "surf"), entrypoint=entry)
    native.scan(chat_id=OWNER)
    for uid, _, want in (("uuid-term", "cli", "terminal"),
                         ("uuid-code", "claude-vscode", "vscode"),
                         ("uuid-none", None, "vscode")):
        assert store.get_by_claude_session_id(uid)["origin"] == want, uid


def test_rescan_heals_native_origin_but_not_bridge():
    cwd = os.path.join(_BASE, "heal")
    _write_native("uuid-heal", cwd, entrypoint="cli")
    store.upsert_native_session("uuid-heal", OWNER, "/heal", cwd, origin="vscode")
    store.upsert_native_session("uuid-bridge", OWNER, "/heal", cwd, origin="dashboard")
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-heal")["origin"] == "terminal"
    # A bridge-run row keeps its surface even though its JSONL says otherwise.
    store.upsert_native_session("uuid-bridge", OWNER, "/heal", cwd, origin="terminal")
    assert store.get_by_claude_session_id("uuid-bridge")["origin"] == "dashboard"


def test_scan_indexes_a_transcript_outside_base():
    repo = os.path.realpath(tempfile.mkdtemp())
    _repo(repo)
    _write_native("uuid-old-out", repo)
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-old-out")
    assert row is not None and row["project"] == repo


def test_scan_indexes_a_transcript_whose_folder_is_gone():
    base = tempfile.mkdtemp()
    cwd = os.path.join(base, "removed")   # parent exists, cwd does not
    _write_native("uuid-gone-out", cwd)
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-gone-out")
    assert row is not None and row["project"] == cwd
    assert browser.gone(row["project"]) is True


def test_scan_skips_transcript_without_recoverable_cwd():
    _write_native("uuid-nocwd", os.path.join(_BASE, "y"), with_cwd=False)
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-nocwd") is None


def test_scan_skips_internal_oneshot():
    # Commit-message / preview one-shots persist a JSONL but must stay off the list.
    cwd = os.path.join(_BASE, "oneshot")
    first = native.INTERNAL_ONESHOT_TAG + "\nWrite a single git commit message..."
    _write_native("uuid-oneshot", cwd, first_user=first)
    outside = os.path.realpath(tempfile.mkdtemp())
    _write_native("uuid-oneshot-out", outside, first_user=first)
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-oneshot") is None
    assert store.get_by_claude_session_id("uuid-oneshot-out") is None


def test_scan_skips_legacy_untagged_oneshot():
    # Pre-tag one-shots persist untagged on disk; scan must still skip them by
    # prompt signature so cleaned-up rows don't resurface on the next rescan.
    cwd = os.path.join(_BASE, "legacy")
    first = "You are configuring a one-click 'preview' button for this project."
    _write_native("uuid-legacy", cwd, first_user=first)
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-legacy") is None


def test_scan_is_idempotent():
    cwd = os.path.join(_BASE, "idem")
    _write_native("uuid-idem", cwd)
    native.scan(chat_id=OWNER)
    native.scan(chat_id=OWNER)
    rows = [r for r in store.list_sessions_all(OWNER)
            if r["claude_session_id"] == "uuid-idem"]
    assert len(rows) == 1


def test_scan_returns_count_of_indexed():
    n = native.scan(chat_id=OWNER)
    assert isinstance(n, int) and n >= 1


def test_a_live_session_outside_base_is_titled_from_its_first_prompt():
    # Started in ~: the disk scan never titles it, so it listed as "untitled session"
    # here and on every machine that lists this one's chats (bridge/node_mirror.py).
    outside = tempfile.mkdtemp()
    _write_registry("uuid-live-titled", outside)
    _write_native("uuid-live-titled", outside, first_user="check this meeting with circleback")
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-live-titled")
    assert row["title"] == "check this meeting with circleback"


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


def test_an_outside_worktree_session_lists_under_its_repo():
    # Orca puts each task in a worktree of its own folder: the repo is the project.
    top = os.path.realpath(tempfile.mkdtemp())
    repo, wt = os.path.join(top, "Work", "Khadang"), os.path.join(top, "orca", "Khadang", "call-booking")
    _repo(repo)("worktree", "add", "-q", "-b", "call", wt)
    _write_registry("uuid-outside-wt", wt)
    native.scan(chat_id=OWNER)
    row = store.get_by_claude_session_id("uuid-outside-wt")
    assert row["project"] == repo and row["cwd"] == wt


def test_an_outside_session_in_a_subfolder_lists_under_the_repo():
    repo = os.path.realpath(os.path.join(tempfile.mkdtemp(), "segmentation"))
    _repo(repo)
    sub = os.path.join(repo, "notebooks")
    os.makedirs(sub)
    _write_registry("uuid-outside-sub", sub)
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-outside-sub")["project"] == repo


def test_stored_outside_rows_move_to_their_repo_without_running():
    # Rows indexed before this, labelled with their folder, heal on the next scan.
    top = os.path.realpath(tempfile.mkdtemp())
    repo, wt = os.path.join(top, "ranker"), os.path.join(top, "ws", "investigation")
    _repo(repo)("worktree", "add", "-q", "-b", "inv", wt)
    row = store.upsert_native_session("uuid-old-outside", OWNER, wt, wt, origin="terminal")
    native._healed = False
    native.scan(chat_id=OWNER)
    assert store.get_by_claude_session_id("uuid-old-outside")["project"] == repo, row
