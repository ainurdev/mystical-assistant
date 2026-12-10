"""Integration test: the dashboard file endpoints wire _worktree_cwd + the
git helpers together correctly. Builds a Handler without a socket and drives
_get_api/_post_api directly (mirrors test_bridge.py's Handler.__new__ trick).
Run: python tests/test_files_endpoints.py"""

import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import config  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

BASE = config.BASE_PATH


def _git(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _mkproject(name):
    d = os.path.join(BASE, name)
    os.makedirs(d, exist_ok=True)
    subprocess.run(["git", "init", "-q", d], check=True)
    _git(d, "config", "user.email", "t@example.com")
    _git(d, "config", "user.name", "Tester")
    with open(os.path.join(d, "a.txt"), "w") as f:
        f.write("hello\n")
    _git(d, "add", "-A")
    _git(d, "commit", "-qm", "init")
    return name, d


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def test_tree_endpoint_lists_files():
    name, d = _mkproject("proj_tree")
    h, box = _handler()
    h._get_api("/local/files/tree", {"project": [name], "branch": [""]})
    assert box["code"] == 200
    assert "a.txt" in box["obj"]["files"]
    assert box["obj"]["root"] == os.path.realpath(d)   # Show in Finder joins rows onto it


def test_tree_lists_ignored_files_and_flags_them():
    """.gitignore'd paths stay in the tree — they come back tagged so the editor
    can dim them, VS Code style, instead of hiding them."""
    name, d = _mkproject("proj_ignored")
    with open(os.path.join(d, ".gitignore"), "w") as f:
        f.write("secret.txt\nbuild/\n")
    os.makedirs(os.path.join(d, "build"), exist_ok=True)
    for rel in ("secret.txt", "build/out.js"):
        with open(os.path.join(d, rel), "w") as f:
            f.write("x\n")
    h, box = _handler()
    h._get_api("/local/files/tree", {"project": [name], "branch": [""]})
    files, ignored = box["obj"]["files"], box["obj"]["ignored"]
    assert "secret.txt" in files and "build/out.js" in files, files
    # the whole ignored dir collapses to one prefix; a.txt is not ignored
    assert set(ignored) == {"build/", "secret.txt"}, ignored
    # the composer's @ list asks without them
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "ignored": ["0"]})
    assert "secret.txt" not in box["obj"]["files"] and "build/out.js" not in box["obj"]["files"]
    assert ".gitignore" in box["obj"]["files"] and "ignored" not in box["obj"], box["obj"]


def test_tree_reads_one_level_at_a_time():
    """FILES opens a folder by asking for that level alone: bare names, folders apart
    from files, an untracked ignored folder as one entry without its contents."""
    name, d = _mkproject("proj_levels")
    os.makedirs(os.path.join(d, "src", "deep"), exist_ok=True)
    for p in ("src/x.ts", "src/deep/y.ts"):
        with open(os.path.join(d, p), "w") as f:
            f.write("1\n")
    _git(d, "add", "-A")
    _git(d, "commit", "-qm", "src")
    with open(os.path.join(d, ".gitignore"), "w") as f:
        f.write("scratch/\n")
    os.makedirs(os.path.join(d, "scratch", "many"), exist_ok=True)
    os.makedirs(os.path.join(d, "node_modules", "left"), exist_ok=True)
    for p in ("scratch/many/1.png", "node_modules/left/i.js"):
        with open(os.path.join(d, p), "w") as f:
            f.write("1\n")
    h, box = _handler()
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "dir": ["/"]})
    root = box["obj"]
    assert root["dirs"] == ["scratch", "src"], root      # node_modules skipped, as in the full tree
    assert root["leaves"] == [".gitignore", "a.txt"], root
    assert "scratch/" in root["ignored"] and root["dir"] == "" and "files" not in root
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "dir": ["src"]})
    assert (box["obj"]["dirs"], box["obj"]["leaves"], box["obj"]["dir"]) == (["deep"], ["x.ts"], "src")
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "dir": ["scratch"]})
    assert (box["obj"]["dirs"], box["obj"]["leaves"]) == (["many"], [])
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "dir": ["../.."]})
    assert box["code"] == 400
    h._get_api("/local/files/tree", {"project": [name], "branch": [""], "dir": [".git"]})
    assert box["code"] == 400


def test_read_endpoint_returns_content():
    name, _ = _mkproject("proj_read")
    h, box = _handler()
    h._get_api("/local/files/read", {"project": [name], "path": ["a.txt"], "branch": [""]})
    assert box["obj"]["ok"] is True
    assert box["obj"]["content"] == "hello\n"


def test_since_endpoint_reports_drift_from_a_checkpoint():
    name, d = _mkproject("proj_since")
    sha = subprocess.run(["git", "-C", d, "rev-parse", "HEAD"],
                         capture_output=True, text=True, check=True).stdout.strip()
    with open(os.path.join(d, "a.txt"), "w") as f:
        f.write("hello\nagain\n")
    h, box = _handler()
    h._get_api("/local/git/since", {"project": [name], "sha": [sha], "branch": [""]})
    assert box["obj"]["ok"] is True and box["obj"]["add"] == 1, box["obj"]
    h, box = _handler()
    h._get_api("/local/git/since", {"project": ["../escape"], "sha": [sha], "branch": [""]})
    assert box["code"] == 400


def test_read_endpoint_rejects_escape():
    name, _ = _mkproject("proj_read_escape")
    h, box = _handler()
    h._get_api("/local/files/read",
               {"project": [name], "path": ["../../etc/passwd"], "branch": [""]})
    assert box["obj"]["ok"] is False


def test_write_endpoint_saves_to_disk():
    name, d = _mkproject("proj_write")
    h, box = _handler()
    h._post_api("/local/files/write",
                {"project": name, "path": "a.txt", "content": "changed\n"})
    assert box["obj"]["ok"] is True
    with open(os.path.join(d, "a.txt")) as f:
        assert f.read() == "changed\n"


def test_write_endpoint_rejects_escape():
    name, _ = _mkproject("proj_write_escape")
    outside = os.path.join(BASE, "escaped.txt")
    if os.path.exists(outside):
        os.remove(outside)
    h, box = _handler()
    h._post_api("/local/files/write",
                {"project": name, "path": "../escaped.txt", "content": "x"})
    assert box["obj"]["ok"] is False
    assert not os.path.exists(outside)


def test_write_endpoint_rejects_non_string_content():
    name, _ = _mkproject("proj_write_type")
    h, box = _handler()
    h._post_api("/local/files/write", {"project": name, "path": "a.txt", "content": 123})
    assert box["code"] == 400


def test_grep_endpoint_returns_hits():
    name, _ = _mkproject("proj_grep")
    h, box = _handler()
    h._get_api("/local/files/grep", {"project": [name], "q": ["hello"], "branch": [""]})
    assert box["code"] == 200
    assert box["obj"]["hits"] == [{"path": "a.txt", "line": 1, "text": "hello"}], box["obj"]


def test_op_endpoint_new_rename_delete():
    name, d = _mkproject("proj_ops")
    h, box = _handler()
    h._post_api("/local/files/op", {"project": name, "op": "new", "path": "src/x.ts"})
    assert box["obj"]["ok"] is True and os.path.isfile(os.path.join(d, "src/x.ts"))
    h._post_api("/local/files/op", {"project": name, "op": "rename", "path": "src/x.ts", "to": "src/y.ts"})
    assert box["obj"]["ok"] is True and os.path.isfile(os.path.join(d, "src/y.ts"))
    h._post_api("/local/files/op", {"project": name, "op": "delete", "path": "src"})
    assert box["obj"]["ok"] is True and not os.path.exists(os.path.join(d, "src"))


def test_op_endpoint_guards():
    name, d = _mkproject("proj_ops_guard")
    h, box = _handler()
    h._post_api("/local/files/op", {"project": name, "op": "delete", "path": ".git"})
    assert box["obj"]["ok"] is False and os.path.isdir(os.path.join(d, ".git"))
    h._post_api("/local/files/op", {"project": name, "op": "sudo", "path": "a.txt"})
    assert box["code"] == 400
    h._post_api("/local/files/op", {"project": name, "op": "delete", "path": ""})
    assert box["code"] == 400


def test_read_endpoint_hands_back_media_but_not_svg():
    name, d = _mkproject("proj_media")
    # A PDF past the 1 MB text cap: still media, because it's never parsed here.
    with open(os.path.join(d, "big.pdf"), "wb") as f:
        f.write(b"%PDF-1.4\n" + b"\x00" * 1_200_000)
    with open(os.path.join(d, "logo.svg"), "w") as f:
        f.write("<svg/>\n")
    h, box = _handler()
    h._get_api("/local/files/read", {"project": [name], "path": ["big.pdf"], "branch": [""]})
    assert box["obj"]["mime"] == "application/pdf", box["obj"]
    assert box["obj"]["media"].startswith("data:application/pdf;base64,")
    assert box["obj"]["too_large"] is False
    # svg is markup — it stays an editable buffer rather than becoming an image
    h._get_api("/local/files/read", {"project": [name], "path": ["logo.svg"], "branch": [""]})
    assert "media" not in box["obj"] and box["obj"]["content"] == "<svg/>\n", box["obj"]


def test_read_endpoint_opens_typescript_as_text_not_video():
    # mimetypes calls `.ts` video/mp2t; a TypeScript file must still load as source,
    # while a real transport stream (binary, NULs) stays media.
    name, d = _mkproject("proj_ts")
    with open(os.path.join(d, "a.ts"), "w") as f:
        f.write("export const x: number = 1;\n")
    with open(os.path.join(d, "clip.ts"), "wb") as f:
        f.write(b"\x47\x40\x00\x10" + b"\x00\xff" * 200)
    h, box = _handler()
    h._get_api("/local/files/read", {"project": [name], "path": ["a.ts"], "branch": [""]})
    assert box["obj"]["binary"] is False and "media" not in box["obj"], box["obj"]
    assert box["obj"]["content"] == "export const x: number = 1;\n"
    h._get_api("/local/files/read", {"project": [name], "path": ["clip.ts"], "branch": [""]})
    assert box["obj"]["mime"] == "video/mp2t" and box["obj"]["media"].startswith("data:video/mp2t;base64,"), box["obj"]


def test_a_transport_stream_opens_as_video_whatever_the_machine_calls_ts(monkeypatch):
    # Some machines' mime tables call `.ts` Qt Linguist text; the bytes decide instead.
    import mimetypes
    real = mimetypes.guess_type
    monkeypatch.setattr(mimetypes, "guess_type", lambda p, *a, **k: ("text/vnd.trolltech.linguist", None)
                        if str(p).endswith(".ts") else real(p, *a, **k))
    name, d = _mkproject("proj_ts_any_table")
    packet = b"\x47\x40\x00\x10" + b"\xff" * 184
    with open(os.path.join(d, "clip.ts"), "wb") as f:
        f.write(packet * 3)
    with open(os.path.join(d, "b.ts"), "w") as f:
        f.write("let y = 2;\n")
    h, box = _handler()
    h._get_api("/local/files/read", {"project": [name], "path": ["clip.ts"], "branch": [""]})
    assert box["obj"]["mime"] == "video/mp2t" and box["obj"]["media"].startswith("data:video/mp2t;base64,"), box["obj"]
    h._get_api("/local/files/read", {"project": [name], "path": ["b.ts"], "branch": [""]})
    assert box["obj"]["content"] == "let y = 2;\n" and "media" not in box["obj"], box["obj"]


def test_read_endpoint_caps_oversized_media():
    name, d = _mkproject("proj_media_cap")
    with open(os.path.join(d, "huge.pdf"), "wb") as f:
        f.write(b"\x00" * 9_000_000)
    h, box = _handler()
    h._get_api("/local/files/read", {"project": [name], "path": ["huge.pdf"], "branch": [""]})
    assert box["obj"]["too_large"] is True and "media" not in box["obj"], box["obj"]


def test_tree_endpoint_invalid_project():
    h, box = _handler()
    h._get_api("/local/files/tree", {"project": ["does_not_exist_xyz"], "branch": [""]})
    assert box["code"] == 400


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


def test_git_op_stages_unstages_and_discards():
    """The CHANGES panel's three index ops, over the one route that serves them."""
    name, d = _mkproject("proj_gitop")
    with open(os.path.join(d, "a.txt"), "w") as f:
        f.write("edited\n")
    h, box = _handler()

    h._post_api("/local/git/op", {"project": name, "op": "stage", "paths": ["a.txt"]})
    assert box["obj"]["ok"] is True
    from bridge import git
    assert {f["path"]: f["x"] for f in git.status(d)["files"]}["a.txt"] == "M"

    h._post_api("/local/git/op", {"project": name, "op": "unstage", "paths": ["a.txt"]})
    assert box["obj"]["ok"] is True
    assert {f["path"]: f["x"] for f in git.status(d)["files"]}["a.txt"] == "."

    h._post_api("/local/git/op", {"project": name, "op": "discard", "paths": ["a.txt"]})
    assert box["obj"]["ok"] is True
    assert git.status(d)["files"] == []


def test_git_fetch_route():
    """The GIT tab's ⟳: fetch the tree's remote, answer with git's words."""
    name, d = _mkproject("proj_fetch")
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    _git(d, "remote", "add", "origin", bare)
    _git(d, "push", "-q", "-u", "origin", "HEAD")
    h, box = _handler()
    h._post_api("/local/git/fetch", {"project": name})
    assert box["code"] == 200 and box["obj"]["ok"] is True, box
    h._post_api("/local/git/fetch", {"project": "../outside"})
    assert box["code"] == 400, box


def test_git_op_rejects_unknown_op_and_escape():
    name, d = _mkproject("proj_gitop_bad")
    h, box = _handler()
    h._post_api("/local/git/op", {"project": name, "op": "nuke", "paths": ["a.txt"]})
    assert box["code"] == 400
    # An escaping path is filtered out, leaving nothing to act on — never the
    # file outside the workspace.
    h._post_api("/local/git/op", {"project": name, "op": "discard", "paths": ["../../etc/hosts"]})
    assert box["obj"]["ok"] is False


def _victim():
    """A file outside the repo, and an --output= value that reaches it through
    compare's two-dot join: "<dir>/sub/" + ".." + "/victim.txt"."""
    parent = tempfile.mkdtemp()
    os.makedirs(os.path.join(parent, "sub"))
    victim = os.path.join(parent, "victim.txt")
    with open(victim, "w") as f:
        f.write("precious\n")
    return victim, f"--output={parent}/sub/", "/victim.txt"


def test_compare_endpoint_refuses_refs_that_are_options():
    """GET /local/git/compare took base/head from the query string unchecked, so
    `base=--output=…` made `git diff` overwrite any file the bridge can write
    (any page can fire a GET at localhost). Only real refs get through."""
    name, d = _mkproject("proj_compare_inject")
    victim, base, head = _victim()
    h, box = _handler()
    h._get_api("/local/git/compare", {"project": [name], "base": [base], "head": [head], "dots": ["2"]})
    assert box["code"] == 400, box
    with open(victim) as f:
        assert f.read() == "precious\n"


def test_compare_endpoint_still_compares_branches():
    name, d = _mkproject("proj_compare_ok")
    main = subprocess.run(["git", "-C", d, "rev-parse", "--abbrev-ref", "HEAD"],
                          capture_output=True, text=True, check=True).stdout.strip()
    _git(d, "checkout", "-q", "-b", "feature")
    with open(os.path.join(d, "a.txt"), "w") as f:
        f.write("hello\nmore\n")
    _git(d, "commit", "-qam", "more")
    h, box = _handler()
    h._get_api("/local/git/compare", {"project": [name], "base": [main], "head": ["feature"], "dots": ["2"]})
    assert box["code"] == 200 and box["obj"]["add"] == 1, box


def test_git_compare_never_reads_a_ref_as_an_option():
    """The helper itself, for any future caller: --end-of-options sits before
    the range."""
    from bridge import git
    _, d = _mkproject("proj_compare_eoo")
    victim, base, head = _victim()
    git.compare(d, base, head, three_dot=False)
    with open(victim) as f:
        assert f.read() == "precious\n"


def _grep_hits(name, q, mode):
    h, box = _handler()
    h._get_api("/local/files/grep", {"project": [name], "q": [q], "mode": [mode], "branch": [""]})
    assert box["code"] == 200, box
    return {(x["path"], x["line"]) for x in box["obj"]["hits"]}


def test_grep_word_mode_is_whole_word_and_case_sensitive():
    """find-references. The route passes mode through: the default search would
    hit all four lines."""
    name, d = _mkproject("proj_grep_word")
    with open(os.path.join(d, "w.ts"), "w") as f:
        f.write("foo\nfoobar\nFoo\ncall(foo);\n")
    assert _grep_hits(name, "foo", "word") == {("w.ts", 1), ("w.ts", 4)}


def test_grep_def_mode_finds_declarations_not_calls():
    name, d = _mkproject("proj_grep_def")
    with open(os.path.join(d, "t.ts"), "w") as f:
        f.write("function foo(a) {}\n"           # 1
                "export function foo(b) {}\n"    # 2
                "const foo = () => 1;\n"         # 3
                "const api = {\n"
                "  foo: (a: string) => a,\n"     # 5
                "};\n"
                "class Foo {\n"                  # 7
                "  async foo(x) {\n"             # 8
                "  }\n"
                "}\n"
                "foo(1);\n"
                "bar(foo);\n"
                "foo(a, () => {\n"
                "});\n"
                "let $foo = 1;\n")                # 15
    with open(os.path.join(d, "p.py"), "w") as f:
        f.write("class Foo:\n    def foo(self):\n        pass\n")
    assert _grep_hits(name, "foo", "def") == {
        ("t.ts", 1), ("t.ts", 2), ("t.ts", 3), ("t.ts", 5), ("t.ts", 8), ("p.py", 2)}
    assert _grep_hits(name, "Foo", "def") == {("t.ts", 7), ("p.py", 1)}
    assert _grep_hits(name, "$foo", "def") == {("t.ts", 15)}   # `$` escaped, not an anchor


def test_grep_def_mode_refuses_non_identifiers():
    """Never a regex built from raw input: a non-identifier finds nothing."""
    name, d = _mkproject("proj_grep_def_bad")
    with open(os.path.join(d, "t.ts"), "w") as f:
        f.write("const x = 1;\nlet y = 2;\nfunction a(b) {}\n")
    for q in ("a b", "x|y", ".*"):
        assert _grep_hits(name, q, "def") == set(), q


def test_head_endpoint_reads_the_committed_version():
    name, d = _mkproject("proj_head")
    with open(os.path.join(d, "a.txt"), "w") as f:
        f.write("edited\n")
    with open(os.path.join(d, "new.txt"), "w") as f:
        f.write("fresh\n")
    h, box = _handler()
    h._get_api("/local/files/head", {"project": [name], "path": ["a.txt"], "branch": [""]})
    assert box["obj"] == {"ok": True, "path": "a.txt", "exists": True, "content": "hello\n"}, box
    h._get_api("/local/files/head", {"project": [name], "path": ["new.txt"], "branch": [""]})
    assert box["obj"]["exists"] is False and box["obj"]["content"] == "", box
    for bad in ("../x", "/etc/hosts"):
        h._get_api("/local/files/head", {"project": [name], "path": [bad], "branch": [""]})
        assert box["code"] == 400, (bad, box)
    h._get_api("/local/files/head", {"project": ["does_not_exist_xyz"], "path": ["a.txt"], "branch": [""]})
    assert box["code"] == 400
    # a project that is a subdirectory of its repo: paths stay project-relative
    os.makedirs(os.path.join(d, "sub"))
    with open(os.path.join(d, "sub", "b.txt"), "w") as f:
        f.write("inner\n")
    _git(d, "add", "sub")
    _git(d, "commit", "-qm", "sub")
    h._get_api("/local/files/head", {"project": [name + "/sub"], "path": ["b.txt"], "branch": [""]})
    assert box["obj"]["content"] == "inner\n", box
    # a repo with no commits has no HEAD to read
    os.makedirs(os.path.join(BASE, "proj_head_empty"), exist_ok=True)
    subprocess.run(["git", "init", "-q", os.path.join(BASE, "proj_head_empty")], check=True)
    h._get_api("/local/files/head", {"project": ["proj_head_empty"], "path": ["a.txt"], "branch": [""]})
    assert box["obj"] == {"ok": True, "path": "a.txt", "exists": False, "content": ""}, box


def test_grep_works_when_git_recurses_into_submodules(monkeypatch):
    # submodule.recurse=true in someone's ~/.gitconfig made `git grep --untracked`
    # refuse to run ("not supported with --recurse-submodules"): every search came back empty.
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", "submodule.recurse")
    monkeypatch.setenv("GIT_CONFIG_VALUE_0", "true")
    name, _ = _mkproject("proj_grep_recurse")
    assert _grep_hits(name, "hello", "") == {("a.txt", 1)}


def _scope_project(name):
    name, d = _mkproject(name)
    files = {
        ".gitignore": "build/\nnode_modules/\n",
        "src/a.ts": "needle\n",
        ".github/ci.yml": "needle\n",
        ".env.example": "needle\n",
        "build/out.js": "needle\n",
        "node_modules/x/i.js": "needle\n",
        "vendor/lib.go": "needle\n",
    }
    for p, text in files.items():
        os.makedirs(os.path.join(d, os.path.dirname(p)), exist_ok=True)
        with open(os.path.join(d, p), "w") as f:
            f.write(text)
    _git(d, "add", "-A")
    _git(d, "commit", "-qm", "scope")
    return name


def _scope_hits(name, **flags):
    h, box = _handler()
    qs = {"project": [name], "q": ["needle"], "branch": [""]}
    qs.update({k: ["1" if v else "0"] for k, v in flags.items()})
    h._get_api("/local/files/grep", qs)
    assert box["code"] == 200, box
    return {x["path"] for x in box["obj"]["hits"]}


def test_grep_scope_defaults_skip_ignored_and_dependencies_keep_hidden():
    name = _scope_project("proj_grep_scope_defaults")
    assert _scope_hits(name) == {"src/a.ts", ".github/ci.yml", ".env.example"}


def test_grep_scope_flags_each_widen_or_narrow_the_search():
    name = _scope_project("proj_grep_scope_flags")
    assert _scope_hits(name, hidden=False) == {"src/a.ts"}
    # gitignored in, dependencies still out: build/ comes in, node_modules stays out
    assert _scope_hits(name, ignored=True) == {"src/a.ts", ".github/ci.yml", ".env.example", "build/out.js"}
    assert _scope_hits(name, ignored=True, deps=True) == {
        "src/a.ts", ".github/ci.yml", ".env.example", "build/out.js", "node_modules/x/i.js", "vendor/lib.go"}
    assert _scope_hits(name, deps=True) == {"src/a.ts", ".github/ci.yml", ".env.example", "vendor/lib.go"}


def test_grep_paths_limit_the_search_to_those_files():
    # PROJECT ▸ Docs' Text search: only the docs, a gitignored one included when asked
    name = _scope_project("proj_grep_paths")
    h, box = _handler()
    qs = {"project": [name], "q": ["needle"], "branch": [""], "ignored": ["1"], "paths": ["src/a.ts\nbuild/out.js"]}
    h._get_api("/local/files/grep", qs)
    assert {x["path"] for x in box["obj"]["hits"]} == {"src/a.ts", "build/out.js"}
    # a path out of the tree is dropped; with nothing left, nothing is found
    qs["paths"] = ["../outside.md\n/etc/passwd"]
    h._get_api("/local/files/grep", qs)
    assert box["obj"]["hits"] == []
    # a glob is a name, not a pattern
    qs["paths"] = ["src/*"]
    h._get_api("/local/files/grep", qs)
    assert box["obj"]["hits"] == []
