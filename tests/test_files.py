"""Unit tests for bridge/git.py editor helpers — list_tree / read_file /
write_file — against throwaway repos. Run: python tests/test_files.py"""

import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import git as g  # noqa: E402


def _run(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _mkrepo():
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    _run(d, "config", "user.email", "t@example.com")
    _run(d, "config", "user.name", "Tester")
    _run(d, "config", "commit.gpgsign", "false")
    return d


def _write(d, name, text):
    path = os.path.join(d, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)


def test_list_tree_tracked_untracked_and_ignored_once_each_without_dependency_dirs():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _write(d, "src/b.ts", "x\n")
    _write(d, ".gitignore", "ignored/\n*.log\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "new.py", "n\n")          # untracked, not ignored
    _write(d, "debug.log", "l\n")       # ignored by pattern
    _write(d, "ignored/x.txt", "z\n")   # ignored by directory
    _write(d, "node_modules/pkg/index.js", "x\n")
    _write(d, "web/node_modules/pkg/index.js", "x\n")
    _write(d, "bridge/__pycache__/git.pyc", "x\n")
    _write(d, "node_modules.txt", "not a dir\n")   # name match must be exact
    tree = g.list_tree(d)
    assert tree == [".gitignore", "a.txt", "debug.log", "ignored/x.txt", "new.py",
                    "node_modules.txt", "src/b.ts"], tree   # sorted, once each
    assert g.list_tree(tempfile.mkdtemp()) == []


def test_list_tree_without_ignored_is_the_mention_list():
    # The composer's @ list read every path: 85k (7.7 MB) on mystical-assistant,
    # 78k of them ignored scratch. Claude Code's own @ picker leaves those out.
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _write(d, ".gitignore", "ignored/\n*.log\n")
    _write(d, "kept.log", "tracked, though the pattern ignores it\n")
    _run(d, "add", "-A")
    _run(d, "add", "-f", "kept.log")
    _run(d, "commit", "-qm", "init")
    _write(d, "new.py", "n\n")
    _write(d, "debug.log", "l\n")
    _write(d, "ignored/x.txt", "z\n")
    _write(d, "node_modules/pkg/index.js", "x\n")
    assert g.list_tree(d, ignored=False) == [".gitignore", "a.txt", "kept.log", "new.py"]


def test_read_file_text_binary_too_large_missing_and_escape(monkeypatch):
    monkeypatch.setattr(g, "_MAX_FILE", 100)   # read at call time
    d = _mkrepo()
    _write(d, "a.txt", "hello\nworld\n")
    r = g.read_file(d, "a.txt")
    assert r["ok"] is True
    assert r["content"] == "hello\nworld\n"
    assert r["binary"] is False and r["too_large"] is False
    with open(os.path.join(d, "b.bin"), "wb") as f:
        f.write(b"\x00\x01\x02BINARY")
    r = g.read_file(d, "b.bin")
    assert r["ok"] is True and r["binary"] is True and r["content"] == ""
    with open(os.path.join(d, "big.txt"), "w") as f:
        f.write("x" * (g._MAX_FILE + 10))
    r = g.read_file(d, "big.txt")
    assert r["ok"] is True and r["too_large"] is True and r["content"] == ""
    assert g.read_file(d, "nope.txt")["ok"] is False
    assert g.read_file(d, "../etc/passwd")["ok"] is False


def test_write_file_roundtrips_creates_parents_keeps_lf_and_refuses_escape():
    d = _mkrepo()
    _write(d, "a.txt", "old\n")
    ok, _ = g.write_file(d, "a.txt", "a\nb\nc\n")
    assert ok is True
    with open(os.path.join(d, "a.txt"), "rb") as f:
        assert f.read() == b"a\nb\nc\n"     # no CRLF translation on write
    ok, _ = g.write_file(d, "sub/deep/u.txt", "café ☕\n")
    assert ok is True
    r = g.read_file(d, "sub/deep/u.txt")
    assert r["ok"] is True and r["content"] == "café ☕\n"
    outside = os.path.join(os.path.dirname(d), "evil.txt")
    if os.path.exists(outside):
        os.remove(outside)
    ok, _ = g.write_file(d, "../evil.txt", "x")
    assert ok is False
    assert not os.path.exists(outside)


def test_grep_finds_tracked_and_untracked_not_ignored():
    d = _mkrepo()
    _write(d, "a.py", "def hello():\n    pass\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "b.ts", "export function Hello() {}\n")   # untracked
    _write(d, ".gitignore", "skip/\n")
    _write(d, "skip/c.ts", "hello there\n")             # ignored
    hits = g.grep(d, "hello")                            # case-insensitive
    paths = {h["path"] for h in hits}
    assert "a.py" in paths and "b.ts" in paths, hits
    assert "skip/c.ts" not in paths, hits
    assert [h for h in hits if h["path"] == "a.py"][0]["line"] == 1, hits
    assert g.grep(d, "") == []
    assert g.grep(d, "nothing-here") == []
    assert g.grep(tempfile.mkdtemp(), "x") == []        # not a repo


def test_create_rename_delete_and_the_paths_they_refuse():
    d = _mkrepo()
    ok, _ = g.create_path(d, "src/new.ts")
    assert ok is True and os.path.isfile(os.path.join(d, "src/new.ts"))
    ok, _ = g.create_path(d, "src/sub", directory=True)
    assert ok is True and os.path.isdir(os.path.join(d, "src/sub"))
    ok, err = g.create_path(d, "src/new.ts")            # no clobbering
    assert ok is False and err == "already exists"
    ok, _ = g.rename_path(d, "src/new.ts", "src/deep/b.txt")
    assert ok is True
    assert os.path.isfile(os.path.join(d, "src/deep/b.txt"))
    assert not os.path.exists(os.path.join(d, "src/new.ts"))
    ok, _ = g.delete_path(d, "src")                     # directory + contents
    assert ok is True and not os.path.exists(os.path.join(d, "src"))
    assert g.delete_path(d, ".git")[0] is False
    assert g.delete_path(d, ".")[0] is False
    assert g.write_file(d, ".git/config", "boom")[0] is False
    assert g.rename_path(d, ".git", "gone")[0] is False
    assert g.create_path(d, "../escape.txt")[0] is False
    assert os.path.isdir(os.path.join(d, ".git"))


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
