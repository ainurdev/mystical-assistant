"""Tasks of one Butler that changed the same files (bridge/butler_overlap.py), on disposable repositories."""
import subprocess
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import parse_qs

import pytest

from bridge import butler, butler_continuity, butler_overlap, git as bgit, multi_api, node_client, store
from tests.test_git_inspect import git, request, tid
from tests.test_spinoffs import CHAT, world  # noqa: F401

BODY = "".join(f"line {n}\n" for n in range(1, 31))


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    for d in (butler_overlap._trees, butler_overlap._far, butler_overlap._origins, butler_overlap._landings):
        d.clear()
    monkeypatch.setattr(butler_overlap, "FRESH", 0)
    monkeypatch.setattr(butler_overlap, "DONE_FRESH", 0)
    yield
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_tasks")


@pytest.fixture
def w(world):  # noqa: F811
    """/shop on main with three files, and a Butler."""
    git(world.shop, "branch", "-M", "main")
    for name in ("cart.py", "tax.py", "ship.py"):
        (Path(world.shop) / name).write_text(BODY)
    git(world.shop, "add", ".")
    git(world.shop, "commit", "-qm", "Base")
    butler.elevate(world.s)
    world.s = store.get_session(world.s["id"])
    return world


def tree(w, name, start="main", repo=None):
    path = Path(w.base) / name
    git(repo or w.shop, "worktree", "add", "-qb", f"feat/{name}", str(path), start)
    return path


def task(w, n, cwd, state="running", project="/shop", updated=None):
    child = store.create_session(CHAT, project, cwd=str(cwd))
    with closing(store._connect()) as db:
        db.execute("INSERT INTO butler_tasks(id,butler,seq,title,project,state,session,created,updated) VALUES(?,?,?,?,?,?,?,1,?)",
                   (tid(w, n), w.s["id"], n, f"Task {n}", project, state, child["id"], updated or time.time()))
    return child["id"]


def edit(path, line, text):
    rows = path.read_text().splitlines(True)
    rows[line - 1] = text + "\n"
    path.write_text("".join(rows))


def commit(cwd, msg="Work"):
    git(cwd, "add", "-A")
    git(cwd, "commit", "-qm", msg)


def wrote(sid, path, *, error=False, name="Edit", ended=True):
    turn, call = f"t{time.time_ns()}", f"c{time.time_ns()}"
    store.start_turn(sid, turn, "go", [])
    store.append_event(sid, turn, {"type": "tool", "id": call, "name": name, "summary": str(path)})
    if ended:
        store.append_event(sid, turn, {"type": "tool_done", "id": call, "is_error": error})


def pairs(w):
    got = butler_overlap.of_board(w.s)
    return {tuple(t["seq"] for t in p["tasks"]): sorted(butler_overlap.file_words(f) for f in p["files"]) for p in got["pairs"]}


def two(w):
    a, b = tree(w, "a"), tree(w, "b")
    task(w, 1, a)
    task(w, 2, b)
    return a, b


def test_two_worktrees_that_changed_one_file_committed_or_not(w):
    a, b = two(w)
    edit(a / "cart.py", 2, "from a")
    commit(a)
    edit(a / "tax.py", 2, "only a")
    edit(b / "cart.py", 28, "from b")
    (b / "new.py").write_text("only b\n")
    status, board = request(w.s, "tasks")
    assert status == 200 and "_parsed" not in str(board)
    (p,) = board["overlap"]["pairs"]
    assert [(t["seq"], t["branch"], t["tree"]) for t in p["tasks"]] == [(1, "feat/a", "/a"), (2, "feat/b", "/b")]
    assert p["files"] == [{"path": "cart.py", "sides": [{"path": "cart.py", "part": "local"}, {"path": "cart.py", "part": "files"}]}]
    assert p["count"] == 1 and not p["notes"] and not p["same_checkout"] and not board["overlap"]["unchecked"]


def test_a_genuine_conflict_is_named_and_nothing_is_written(w):
    a, b = two(w)
    for t, text in ((a, "mine"), (b, "yours")):
        edit(t / "cart.py", 5, text)
        commit(t)
    assert bgit.merge_check(str(a), "HEAD", "feat/b") == ["cart.py"]     # it really would clash
    index = [(Path(git(t, "rev-parse", "--absolute-git-dir")) / "index") for t in (a, b)]
    (a / "cart.py").touch()                                              # a stale stat: a plain `git diff` rewrites the index
    was = [i.read_bytes() for i in index], git(w.shop, "for-each-ref"), git(w.shop, "count-objects", "-v")
    assert pairs(w) == {(1, 2): ["cart.py"]}
    assert was == ([i.read_bytes() for i in index], git(w.shop, "for-each-ref"), git(w.shop, "count-objects", "-v"))
    said = butler_overlap.text(w.s)
    assert "potential conflict, not a proven one" in said and "#1 (feat/a) and #2 (feat/b): 1 file: cart.py." in said


@pytest.mark.parametrize("staged", [True, False])
def test_a_move_counts_under_both_its_paths(w, staged):
    a, b = two(w)
    (a / "lib").mkdir()
    (a / "cart.py").rename(a / "lib" / "cart.py")
    if staged:
        commit(a, "Move")
    edit(b / "cart.py", 3, "edited where it was")
    assert pairs(w) == {(1, 2): ["cart.py → lib/cart.py" if staged else "cart.py"]}


def test_a_clean_move_and_an_unrelated_edit_do_not_overlap(w):
    a, b = two(w)
    git(a, "mv", "cart.py", "basket.py")
    commit(a, "Move")
    edit(b / "tax.py", 3, "elsewhere")
    assert pairs(w) == {}
    # Both moved it to a place of their own: neither place is shared, where it came from is.
    git(b, "mv", "cart.py", "trolley.py")
    assert pairs(w) == {(1, 2): ["cart.py → basket.py; cart.py → trolley.py"]}


def test_unrelated_projects_with_the_same_paths_never_match(w):
    (Path(w.riv) / "cart.py").write_text(BODY)
    git(w.riv, "add", ".")
    git(w.riv, "commit", "-qm", "Base")
    a, other = tree(w, "a"), tree(w, "r", "HEAD", w.riv)
    task(w, 1, a)
    task(w, 2, other, project="/ainur/rivendell")
    edit(a / "cart.py", 2, "a")
    edit(other / "cart.py", 2, "b")
    assert butler_overlap.of_board(w.s) == {"pairs": [], "unchecked": []}


def test_a_second_clone_of_the_same_origin_is_the_same_repository(w):
    clone = Path(w.base) / "again"
    subprocess.run(["git", "clone", "-q", w.shop, str(clone)], check=True)
    git(clone, "remote", "set-url", "origin", "https://someone:secret@github.com/Acme/shop")
    a = tree(w, "a")
    c = tree(w, "c", "HEAD", clone)
    task(w, 1, a)
    task(w, 2, c)
    edit(a / "cart.py", 2, "a")
    edit(c / "cart.py", 2, "b")
    assert pairs(w) == {(1, 2): ["cart.py"]}
    assert "secret" not in str(butler_overlap.of_board(w.s))


def test_a_shared_checkout_credits_only_recorded_edits(w):
    shop = Path(w.shop)
    one, two_, a = task(w, 1, shop), task(w, 2, shop), tree(w, "a")
    task(w, 3, a)
    for name in ("cart.py", "tax.py", "ship.py"):
        edit(shop / name, 2, "somebody")
        edit(a / name, 9, "three")
    got = butler_overlap.of_board(w.s)
    assert not got["pairs"] and {u["seq"] for u in got["unchecked"]} == {1, 2}
    assert "3 other changed files in its shared checkout can't be credited" in got["unchecked"][0]["why"]
    wrote(one, shop / "cart.py")
    wrote(one, shop / "tax.py", error=True)          # refused: whoever changed it, not this one
    wrote(one, shop / "ship.py", ended=False)
    wrote(two_, shop / "tax.py")
    assert pairs(w) == {(1, 3): ["cart.py"], (2, 3): ["tax.py"]}
    assert any("shared checkout" in n for n in butler_overlap.of_board(w.s)["pairs"][0]["notes"])
    wrote(two_, f"{shop / 'cart.py'}, {shop / 'none.py'}")          # as Codex names several
    got = butler_overlap.of_board(w.s)["pairs"][0]
    assert got["same_checkout"] and [f["path"] for f in got["files"]] == ["cart.py"] and "same checkout" in got["notes"][0]


def test_a_worktree_another_chat_is_in_counts_as_shared(w):
    a, b = two(w)
    edit(a / "cart.py", 2, "a")
    edit(b / "cart.py", 2, "b")
    assert (1, 2) in pairs(w)
    guest = store.create_session(CHAT, "/shop", cwd=str(a))
    assert pairs(w) == {}
    helper = store.create_session(CHAT, "/shop", cwd=str(a))          # a helper of the task is the task
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (butler.task(tid(w, 1))["session"], helper["id"]))
    store.delete_session(guest["id"])
    assert (1, 2) in pairs(w)


def test_work_the_base_already_holds_does_not_count(w):
    a, b = two(w)
    edit(a / "cart.py", 2, "a's")
    edit(a / "tax.py", 2, "a's tax")
    edit(b / "cart.py", 28, "b's")
    edit(b / "tax.py", 28, "b's tax")
    # Carried over by hand into main, which then went on: cart.py holds a's edit and one more.
    edit(Path(w.shop) / "cart.py", 2, "a's")
    edit(Path(w.shop) / "cart.py", 15, "main's own")
    git(w.shop, "commit", "-qam", "Carry a's cart over")
    assert pairs(w) == {(1, 2): ["tax.py"]}


def test_a_branch_built_on_the_others_compares_from_where_they_part(w):
    a = tree(w, "a")
    edit(a / "cart.py", 2, "a")
    commit(a)
    b = tree(w, "b", "feat/a")
    task(w, 1, a)
    task(w, 2, b)
    edit(b / "tax.py", 2, "b")
    assert pairs(w) == {}
    edit(a / "tax.py", 5, "a too")
    assert pairs(w) == {(1, 2): ["tax.py"]}


def test_the_same_change_on_both_sides_loses_nothing(w):
    a, b = two(w)
    for t in (a, b):
        edit(t / "cart.py", 2, "same")
        (t / "tax.py").unlink()
    assert pairs(w) == {}


def test_a_gone_checkout_is_said_and_never_guessed(w):
    a, b = two(w)
    edit(b / "cart.py", 2, "b")
    git(w.shop, "worktree", "remove", str(a))
    got = butler_overlap.of_board(w.s)
    assert not got["pairs"] and got["unchecked"] == [{"id": tid(w, 1), "seq": 1, "why": "Its checkout is gone or moved."}]


def test_hundreds_of_tasks_read_only_the_live_and_newest_finished_checkouts(w, monkeypatch):
    now = time.time()
    trees = [tree(w, f"t{n}") for n in range(12)]
    for n, t in enumerate(trees):
        edit(t / "cart.py", 2, f"t{n}")
    for n in range(300):
        task(w, n + 1, trees[n] if n < 12 else w.shop, "running" if n < 2 else "done", updated=now - 1000 + n if n < 12 else now - 5000 - n)
    read, seen = butler_overlap._read, []
    monkeypatch.setattr(butler_overlap, "_read", lambda root, parsed=None: seen.append((root, parsed is not None)) or read(root, parsed))
    began = time.time()
    got = request(w.s, "tasks", visible="1,2")[1]
    assert time.time() - began < 10 and set(got["tasks"]) == {tid(w, 1), tid(w, 2)}
    assert len(seen) == 2 + butler_overlap.DONE_MAX and str(trees[2]) not in dict(seen)
    assert dict(seen)[str(trees[0])] and dict(seen)[str(trees[1])]            # the board's own status, not a second one
    assert {t["seq"] for p in got["overlap"]["pairs"] for t in p["tasks"]} == {1, 2, *range(5, 13)}
    monkeypatch.setattr(butler_overlap, "DONE_FRESH", 120)
    seen.clear()
    request(w.s, "tasks", visible="1,2")
    assert len(seen) == 2


def test_another_machine_sends_its_list_and_is_dated_when_it_goes_quiet(w, monkeypatch):
    a, b = two(w)
    edit(a / "cart.py", 2, "a")
    edit(b / "cart.py", 2, "b")
    far = butler.task(tid(w, 2))["session"]
    status, there = request(store.get_session(far), summary="1", changes="1")        # what that machine answers
    assert status == 200 and there["changes"]["files"] == [{"path": "cart.py", "dirty": True}]
    assert w.base not in str(there) and "_parsed" not in there and "changes" not in request(store.get_session(far), summary="1")[1]
    monkeypatch.setattr(butler, "_node_name", lambda node: "arda")
    monkeypatch.setattr(butler, "_remote", lambda s: ("n1", "there") if s["id"] == far else None)
    answer = {"now": there}

    def api(node, method, path, query, timeout):
        assert parse_qs(query) == {"session": ["there"], "summary": ["1"], "changes": ["1"]}
        if isinstance(answer["now"], Exception):
            raise answer["now"]
        return answer["now"]
    monkeypatch.setattr(node_client, "api", api)
    board = request(w.s, "tasks")[1]
    (p,) = board["overlap"]["pairs"]
    assert p["tasks"][1]["node_name"] == "arda" and not p["notes"] and "changes" not in board["tasks"][tid(w, 2)]
    answer["now"] = node_client.NodeError("offline")
    (p,) = butler_overlap.of_board(w.s)["pairs"]
    assert p["notes"] == ["arda doesn't answer. #2 is as last read just now."]
    assert butler_overlap.of_board(w.s, quick=True)["pairs"]                # a turn's start asks nobody
    got = butler_overlap.of_board(w.s, via="guest")                         # one hop: a third machine gets nothing of it
    assert not got["pairs"] and got["unchecked"][0]["seq"] == 2
    answer["now"] = {k: v for k, v in there.items() if k != "changes"}      # a Mystical from before this
    got = butler_overlap.of_board(w.s)
    assert not got["pairs"] and "older Mystical" in got["unchecked"][0]["why"]
    answer["now"] = {**there, "changes": {**there["changes"], "repo": {"main": "/shop", "origin": "github.com/acme/other"}}}
    assert not butler_overlap.of_board(w.s)["pairs"]                        # the same folder name there is another project


def test_only_a_device_that_may_read_the_chat_gets_it(w):
    a, b = two(w)
    edit(a / "cart.py", 2, "a")
    edit(b / "cart.py", 2, "b")
    from bridge.dashboard.server import Handler
    h = Handler.__new__(Handler)
    h._json = lambda obj, code=200: (code, obj)
    h.headers = {"X-Mystical-Via-Node": "guest"}
    assert h._get_api("/local/butler/overlap", {"session": [w.s["id"]]})[0] == 404
    h.headers = {}
    assert h._get_api("/local/butler/overlap", {"session": [w.s["id"]]})[1]["pairs"]
    assert multi_api.get("butler/overlap", {"session": [w.s["id"]]}, CHAT + 1)[1] == 404


def test_the_butler_gets_the_same_evidence(w, monkeypatch):
    from bridge import runner
    monkeypatch.setattr(runner, "bridge_status", lambda chat: {})
    a, b = two(w)
    task(w, 3, tree(w, "c"))
    edit(a / "cart.py", 2, "a")
    edit(b / "cart.py", 2, "b")
    assert "#1 (feat/a) and #2 (feat/b): 1 file: cart.py." in butler.status_text(w.s)
    assert "may overlap" in butler.status_text(w.s, "1") and "may overlap" not in butler.status_text(w.s, "3")
    assert butler_continuity.briefing(w.s, {})["may_overlap"] == [{"tasks": [1, 2], "count": 1, "files": ["cart.py"]}]
    sent = butler.follow_prompt([], butler_overlap.text(w.s, {tid(w, 2)}))
    assert "have the combined result checked" in sent and sent.index("may overlap") < sent.index("Treat task output")
    monkeypatch.setattr(butler_overlap, "of_board", lambda *a, **k: 1 / 0)
    assert "check failed" in butler_overlap.text(w.s) and request(w.s, "tasks")[0] == 200
