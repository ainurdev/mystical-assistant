"""Moved files, on real throwaway repos: which rows are one file moved, what its
+/- count, what its diff is against, and what stage, unstage and discard do to the
two paths. The contract is in bridge/git.py's docstring. The moves nobody staged
matter most: git reports those as a deletion and an untracked file."""

import hashlib
import os
import subprocess
from pathlib import Path

import pytest

from bridge import git as g
from tests.test_git_inspect import git, request, task, tid, worktree
from tests.test_spinoffs import world  # noqa: F401


def body(tag, n=20):
    return "".join(f"const {tag}{i} = load('{tag}', {i});\n" for i in range(n))


@pytest.fixture
def repo(tmp_path):
    d = tmp_path / "repo"
    d.mkdir()
    git(d, "init", "-qb", "main")
    git(d, "config", "user.name", "Demo")
    git(d, "config", "user.email", "t@example.invalid")
    git(d, "config", "commit.gpgsign", "false")
    put(d, "src/pages/Bulk Action.tsx", body("bulk"))
    put(d, "src/pages/useQuality.ts", body("quality"))
    put(d, "keep.txt", "keep\n")
    git(d, "add", "-A")
    git(d, "commit", "-qm", "base")
    return d


def put(d, path, text):
    f = Path(d) / path
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(text) if isinstance(text, bytes) else f.write_text(text)


def move(d, old, new, text=None):
    (Path(d) / new).parent.mkdir(parents=True, exist_ok=True)
    os.rename(Path(d) / old, Path(d) / new)
    if text is not None:
        put(d, new, text)


def rows(d):
    return {f["path"]: f for f in g.status(str(d))["files"]}


def moved(d):
    return {p: f["old_path"] for p, f in rows(d).items() if f.get("old_path")}


OLD, NEW = "src/pages/Bulk Action.tsx", "src/components/Bulk Matching/Bulk Action.tsx"
EDITED = body("bulk").replace("load('bulk', 3)", "fetch('bulk', 3)") + "export {};\n"


def test_an_unstaged_move_with_edits_keeps_both_rows_and_counts_only_the_edits(repo):
    move(repo, OLD, NEW, EDITED)
    st = g.status(str(repo))
    assert st["dirty"] == 2 == g.badge(str(repo))["dirty"], "the badge never looks for moves, so the count can't fold them"
    by = {f["path"]: f for f in st["files"]}
    assert by[NEW] == {"path": NEW, "status": "?", "x": "?", "y": "?", "add": 2, "del": 1, "old_path": OLD}
    assert by[OLD] == {"path": OLD, "status": "D", "x": ".", "y": "D", "add": 0, "del": 0, "new_path": NEW}
    head = g.read_head(str(repo), NEW)
    assert (head["old_path"], head["content"]) == (OLD, body("bulk")), "the editor's diff starts from the original"
    assert g.read_head(str(repo), OLD)["new_path"] == NEW
    for path in (OLD, NEW):
        out = g.diff(str(repo), path)
        assert f"rename from {OLD}\nrename to {NEW}\n" in out
        body_ = [ln for ln in out.splitlines() if ln[:1] in "+-" and ln[:3] not in ("+++", "---")]
        assert body_ == ["-const bulk3 = load('bulk', 3);", "+const bulk3 = fetch('bulk', 3);", "+export {};"], out


def test_a_pure_move_has_no_edits(repo):
    move(repo, OLD, NEW)
    by = rows(repo)
    assert (by[NEW]["add"], by[NEW]["del"], by[OLD]["add"], by[OLD]["del"]) == (0, 0, 0, 0)
    assert "@@" not in g.diff(str(repo), NEW)
    git(repo, "add", "-A")
    assert rows(repo) == {NEW: {"path": NEW, "status": "R", "x": "R", "y": ".", "add": 0, "del": 0, "old_path": OLD}}
    assert "@@" not in g.diff(str(repo), NEW) and g.read_head(str(repo), NEW)["content"] == body("bulk")


def test_a_staged_rename_counts_its_unstaged_edits_too(repo):
    (repo / "src/components/Bulk Matching").mkdir(parents=True)
    git(repo, "mv", OLD, NEW)
    put(repo, NEW, EDITED)
    f = rows(repo)[NEW]
    assert (f["x"], f["y"], f["add"], f["del"], f["old_path"]) == ("R", "M", 2, 1, OLD)
    put(repo, NEW, body("other", 60))     # past half rewritten: git would split it again
    assert g.diff(str(repo), NEW).startswith(f"diff --git a/{OLD} b/{NEW}\nrename from {OLD}\n")
    os.remove(repo / NEW)
    assert "deleted file" in g.diff(str(repo), NEW)


def test_looking_writes_nothing(repo):
    move(repo, OLD, NEW, EDITED)
    put(repo, "src/pages/useQuality.ts", body("quality") + "more();\n")
    os.utime(repo / "keep.txt", (1, 1))     # a stale stat is what makes git rewrite the index

    def everything():
        return {str(p): (hashlib.sha1(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns)
                for p in repo.rglob("*") if p.is_file()}
    before = everything()
    g.status(str(repo))
    g.diff(str(repo), NEW)
    g.read_head(str(repo), NEW)
    g.move_of(str(repo), OLD)
    g.diff(str(repo), "src/pages/useQuality.ts")
    g.diff_multi(str(repo), [OLD, NEW])
    assert everything() == before


def test_ordinary_additions_and_deletions_stay_apart(repo):
    os.remove(repo / OLD)
    put(repo, "src/components/Other.tsx", body("unrelated"))
    put(repo, "src/components/Bulk Action.tsx", body("unrelated", 21))    # the same name, another file
    assert moved(repo) == {}
    by = rows(repo)
    assert by[OLD]["del"] == 20 and by["src/components/Other.tsx"]["add"] == 20
    assert "new file" in g.diff(str(repo), "src/components/Bulk Action.tsx")
    assert "deleted file" in g.diff(str(repo), OLD)


def test_two_equal_candidates_are_no_answer(repo):
    os.remove(repo / OLD)
    put(repo, "a/One.tsx", EDITED)
    put(repo, "b/Two.tsx", EDITED + "// two\n")
    assert moved(repo) == {}
    put(repo, "c/Bulk Action.tsx", EDITED)     # the name settles it
    assert moved(repo) == {"c/Bulk Action.tsx": OLD}
    put(repo, "d/Bulk Action.tsx", EDITED)     # and stops settling it
    assert moved(repo) == {}
    for p in ("c/Bulk Action.tsx", "d/Bulk Action.tsx"):
        put(repo, p, body("bulk"))             # nor do two exact copies
    assert moved(repo) == {}


def test_two_deleted_twins_and_one_new_file_are_no_answer(repo):
    for p in ("x/A.ts", "y/B.ts"):
        put(repo, p, body("twin"))
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "twins")
    os.remove(repo / "x/A.ts")
    move(repo, "y/B.ts", "z/C.ts")
    assert moved(repo) == {}


def test_same_names_pair_by_content_and_identical_ones_by_folder(repo):
    for k in ("one", "two"):
        put(repo, f"old/{k}/index.ts", body(k))
        put(repo, f"old/{k}/style.scss", ".wrap {\n  display: flex;\n  gap: 8px;\n}\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "folders")
    move(repo, "old/one/index.ts", "new/b/index.ts")
    move(repo, "old/two/index.ts", "new/a/index.ts", body("two") + "export {};\n")
    for k in ("one", "two"):
        move(repo, f"old/{k}/style.scss", f"new/{k}/style.scss")
    assert moved(repo) == {"new/b/index.ts": "old/one/index.ts", "new/a/index.ts": "old/two/index.ts",
                           "new/one/style.scss": "old/one/style.scss", "new/two/style.scss": "old/two/style.scss"}


def test_a_new_name_needs_more_in_common_and_trivial_files_need_the_name(repo):
    put(repo, "a/index.ts", "export {};\n")
    put(repo, "a/empty.py", "")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "tiny")
    move(repo, "a/index.ts", "b/types.ts")
    move(repo, "a/empty.py", "b/empty.py")
    half = body("bulk", 11) + "".join(f"const added{i} = made('{i}');\n" for i in range(9))
    move(repo, OLD, "src/Else.tsx", half)
    assert moved(repo) == {}
    move(repo, "src/Else.tsx", "src/Bulk Action.tsx")
    move(repo, "b/types.ts", "b/index.ts")
    assert moved(repo) == {"src/Bulk Action.tsx": OLD, "b/index.ts": "a/index.ts"}


def test_binary_moves_pair_only_when_identical(repo):
    put(repo, "a.bin", bytes(range(256)) * 9)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "bin")
    move(repo, "a.bin", "img/b.bin")
    assert moved(repo) == {"img/b.bin": "a.bin"} and rows(repo)["img/b.bin"]["add"] == 0
    head = g.read_head(str(repo), "img/b.bin")
    assert head["binary"] and head["old_path"] == "a.bin"
    put(repo, "img/b.bin", bytes(range(256)) * 9 + b"\0more")
    assert moved(repo) == {}


def test_odd_names_and_globs(repo):
    names = {"[id].tsx": "app/[slug].tsx", 'say "hi".ts': "x/say \"hi\".ts", "café.ts": "x/café.ts"}
    for i, p in enumerate(names):
        put(repo, p, body(f"odd{i}"))
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "odd")
    for i, (old, new) in enumerate(names.items()):
        move(repo, old, new, body(f"odd{i}") + "export {};\n")
    assert moved(repo) == {new: old for old, new in names.items()}
    for old, new in names.items():
        assert (rows(repo)[new]["add"], rows(repo)[new]["del"]) == (1, 0)
        assert g.diff(str(repo), new).count("\n+") == 2      # +++ and the one line
    git(repo, "add", "-A")
    assert moved(repo) == {new: old for old, new in names.items()}


def test_staged_edits_stay_on_the_old_row_and_a_staged_file_has_no_original(repo):
    put(repo, OLD, body("bulk") + "staged();\n")
    put(repo, "fresh.ts", body("fresh"))
    git(repo, "add", "-A")
    move(repo, OLD, NEW, body("bulk") + "staged();\nloose();\n")
    move(repo, "fresh.ts", "fresher.ts")
    by = rows(repo)
    assert (by[OLD]["x"], by[OLD]["y"], by[OLD]["add"], by[OLD]["del"]) == ("M", "D", 1, 0)
    assert (by[NEW]["add"], by[NEW]["del"], by[NEW]["old_path"]) == (1, 0, OLD)
    assert "old_path" not in by["fresher.ts"]
    assert g.diff(str(repo), NEW).count("\n+") == 3, "the opened diff is against HEAD: both lines"


def test_a_conflicted_path_with_a_space(repo):
    git(repo, "checkout", "-qb", "side")
    put(repo, OLD, "side\n")
    git(repo, "commit", "-qam", "side")
    git(repo, "checkout", "-q", "main")
    put(repo, OLD, "main\n")
    git(repo, "commit", "-qam", "main")
    subprocess.run(["git", "-C", str(repo), "merge", "side"], capture_output=True)
    assert rows(repo)[OLD]["status"] == "U"


def test_both_paths_stage_unstage_discard_and_commit_a_move(repo):
    d, both = str(repo), [OLD, NEW]
    move(repo, OLD, NEW, EDITED)
    assert g.stage(d, both)[0] and list(rows(repo)) == [NEW] and rows(repo)[NEW]["status"] == "R"
    assert g.stage(d, both)[0], "staging a staged rename again is not an error"
    assert g.unstage(d, both)[0] and moved(repo) == {NEW: OLD} and rows(repo)[NEW]["status"] == "?"
    assert g.discard(d, both)[0] and rows(repo) == {}
    assert (repo / OLD).read_text() == body("bulk") and not (repo / NEW).exists()
    move(repo, OLD, NEW, EDITED)
    g.stage(d, both)
    ok, out = g.commit_paths(d, "move", both)
    assert ok and rows(repo) == {}, out


def test_discarding_a_move_keeps_the_new_file_when_the_original_cannot_come_back(repo):
    move(repo, OLD, NEW, EDITED)
    (repo / ".git/index.lock").touch()      # restore needs the lock
    ok, note = g.discard(str(repo), [OLD, NEW])
    assert not ok and note and (repo / NEW).read_text() == EDITED


def test_polling_an_unchanged_tree_compares_nothing_again(repo, monkeypatch):
    move(repo, OLD, NEW, EDITED)
    first = g.status(str(repo))
    monkeypatch.setattr(g, "_match_moves", lambda *a: pytest.fail("compared again"))
    assert g.status(str(repo)) == first
    monkeypatch.undo()
    put(repo, NEW, EDITED + "more();\n")
    assert rows(repo)[NEW]["add"] == 3


def test_too_many_files_fall_back_to_two_rows(repo, monkeypatch):
    move(repo, OLD, NEW)
    monkeypatch.setattr(g, "_MOVE_FILES", (500, 0))
    assert moved(repo) == {} and rows(repo)[NEW]["add"] == 20


def test_a_commit_message_diff_tells_a_move_once(repo):
    move(repo, OLD, NEW, EDITED)
    assert g.diff_multi(str(repo), [OLD, NEW]).count("diff --git") == 1
    assert "rename from" in g.diff_multi(str(repo), [OLD])


def test_renames_in_a_commit_and_a_branch_whatever_the_config_says(repo):
    git(repo, "config", "diff.renames", "false")
    git(repo, "config", "status.renames", "false")
    git(repo, "checkout", "-qb", "work")
    move(repo, OLD, NEW, EDITED)
    move(repo, "src/pages/useQuality.ts", "src/hooks/useQuality.ts")
    git(repo, "add", "-A")
    assert moved(repo) == {NEW: OLD, "src/hooks/useQuality.ts": "src/pages/useQuality.ts"}
    git(repo, "commit", "-qm", "move")
    sha = git(repo, "rev-parse", "HEAD")
    want = [{"name": NEW, "mark": "R", "add": 2, "del": 1, "old_path": OLD},
            {"name": "src/hooks/useQuality.ts", "mark": "R", "add": 0, "del": 0, "old_path": "src/pages/useQuality.ts"}]
    for got in (g.commit_files(str(repo), sha), g.commit_info(str(repo), sha), g.compare(str(repo), "main", "work")):
        assert (got["files"], got["add"], got["del"]) == (want, 2, 1)
    for out in (g.show_file(str(repo), sha, NEW), g.diff_ref(str(repo), "main", "work", NEW)):
        assert f"rename from {OLD}" in out and out.count("\n+") == 3 and out.count("\n-") == 2, out


def test_a_merge_with_a_rename_on_one_side_lists_every_file(repo):
    git(repo, "checkout", "-qb", "side")
    git(repo, "mv", "src/pages/useQuality.ts", "useQuality.ts")
    put(repo, "keep.txt", "side\n")
    git(repo, "commit", "-qam", "side")
    git(repo, "checkout", "-q", "main")
    put(repo, "keep.txt", "main\n")
    put(repo, "src/pages/useQuality.ts", body("quality") + "main();\n")
    git(repo, "commit", "-qam", "main")
    subprocess.run(["git", "-C", str(repo), "merge", "side"], capture_output=True)
    put(repo, "keep.txt", "both\n")
    put(repo, "useQuality.ts", body("quality") + "both();\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "merge")
    marks, olds = g._name_status(str(repo), "show", "--format=", git(repo, "rev-parse", "HEAD"))
    assert set(marks) == {"keep.txt", "useQuality.ts"} and olds == {}


# --- the Git Inspector: the same files in a task's worktree, a branch, a commit ---

def test_the_inspector_compares_a_move_with_its_original(world):
    w = world
    git(w.shop, "branch", "-M", "main")
    put(w.shop, OLD, body("bulk"))
    git(w.shop, "add", "-A")
    git(w.shop, "commit", "-qm", "file")
    tree = worktree(w)
    task(w, 1, tree)
    move(tree, OLD, NEW, EDITED)
    at = dict(task=tid(w), tree="/billing", expected="feat/billing")
    files = {f["path"]: f for f in request(w.s, **at)[1]["files"]}
    assert (files[NEW]["old_path"], files[NEW]["add"], files[NEW]["del"], files[OLD]["new_path"]) == (OLD, 2, 1, NEW)
    want = 200, {"before": body("bulk"), "after": EDITED, "path": NEW, "old_path": OLD}
    assert request(w.s, **at, path=NEW, pane="1") == want
    assert request(w.s, **at, path=OLD, pane="1") == want, "the deleted row opens the move, not a deletion"
    assert "rename from" in request(w.s, **at, path=NEW)[1]["diff"]

    git(tree, "add", "-A")
    assert request(w.s, **at, path=NEW, pane="1") == want
    git(tree, "commit", "-qm", "move")
    sha = git(tree, "rev-parse", "--short", "HEAD")
    listed = request(w.s, **at, sha=sha)[1]["files"]
    assert listed == [{"name": NEW, "mark": "R", "add": 2, "del": 1, "old_path": OLD}]
    assert request(w.s, **at, sha=sha, path=NEW, pane="1") == want

    git(tree, "branch", "review")
    ref = "refs/heads/review"
    assert request(w.s, ref=ref)[1]["comparison"] == listed
    assert request(w.s, ref=ref, path=NEW, pane="1") == want


def test_the_inspector_names_the_original_of_a_binary_move(world):
    w = world
    put(w.shop, "a.bin", bytes(range(256)) * 9)
    git(w.shop, "add", "-A")
    git(w.shop, "commit", "-qm", "bin")
    move(w.shop, "a.bin", "img/a.bin")
    code, out = request(w.s, path="img/a.bin", pane="1")
    assert code == 422 and out["error"].startswith("Moved from a.bin. ")


def test_discarding_a_move_the_index_was_only_told_of_leaves_no_empty_file(repo):
    # `git add -N`: git pairs the two itself (.R), and the index's copy of the new one is empty.
    move(repo, OLD, NEW, EDITED)
    git(repo, "add", "-N", NEW)
    assert rows(repo)[NEW]["y"] == "R" and rows(repo)[NEW]["old_path"] == OLD
    assert g.discard(str(repo), [OLD, NEW]) == (True, "")
    assert (repo / OLD).read_text() == body("bulk") and not (repo / NEW).exists()
    assert git(repo, "status", "--porcelain") == ""
