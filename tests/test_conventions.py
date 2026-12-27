"""Repo conventions as checks, so a rule is enforced by a failing test with a fix in its
message rather than by a paragraph in CLAUDE.md that an agent may not read.

Why tests and no lint step of its own: the backend is stdlib-only, and the suite
already runs on every push (.githooks/pre-push), so a check here is enforced there for free.
Each check reads source with `ast`, never imports it, so it can't trigger the import-time
side effects it guards against. Add a check here only for a rule that has been broken.
"""

import ast
import io
import os

import pytest

TESTS = os.path.dirname(os.path.abspath(__file__))


def _runs_at_import(tree):
    """Nodes that execute when the module is imported: everything outside function bodies.
    Class bodies and module-level if/try/with blocks run at import, so they are included."""
    stack = list(tree.body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            continue
        yield node
        stack.extend(ast.iter_child_nodes(node))


def _is_os_environ(node):
    return (isinstance(node, ast.Attribute) and node.attr == "environ"
            and isinstance(node.value, ast.Name) and node.value.id == "os")


def _writes_env(node):
    """os.environ[k] = v / del os.environ[k] / os.environ.update(...) etc. / os.putenv(...)."""
    targets = []
    if isinstance(node, ast.Assign):
        targets = node.targets
    elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
        targets = [node.target]
    elif isinstance(node, ast.Delete):
        targets = node.targets
    for t in targets:
        if _is_os_environ(t) or (isinstance(t, ast.Subscript) and _is_os_environ(t.value)):
            return True
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        f = node.func
        if _is_os_environ(f.value) and f.attr in {"update", "setdefault", "pop", "popitem",
                                                     "clear", "__setitem__", "__delitem__"}:
            return True
        if f.attr in {"putenv", "unsetenv"} and isinstance(f.value, ast.Name) and f.value.id == "os":
            return True
    return False


# shortcut: a ratchet, not a ban. 41 older modules pin env in their preamble (dead weight
# since conftest pins first, but some of it reaches the subprocesses they spawn), and clearing
# them is its own refactor. A count may only go down: a new module or a new write fails.
ENV_AT_IMPORT_BASELINE = {
    "test_accounts.py": 5, "test_agents.py": 4, "test_attachment_endpoint.py": 4,
    "test_bridge.py": 4, "test_claude_bin.py": 4, "test_cli_signals.py": 4, "test_devserver.py": 4,
    "test_fallback_commands.py": 5, "test_fallback_endpoints.py": 1, "test_files.py": 4,
    "test_files_endpoints.py": 4, "test_git.py": 4, "test_git_commit.py": 3, "test_github.py": 4,
    "test_job_registry.py": 2, "test_ladder.py": 5, "test_learn.py": 4, "test_limits.py": 4,
    "test_mcp_endpoint.py": 1, "test_miniapp_files.py": 4, "test_miniapp_work.py": 4,
    "test_native.py": 4, "test_native_activity.py": 4, "test_native_fidelity.py": 4,
    "test_preview_queue.py": 4, "test_prompt_history.py": 4, "test_record_publish.py": 4,
    "test_recovery.py": 4, "test_rivendell.py": 4, "test_run_locks.py": 4,
    "test_running_status.py": 4, "test_selfupdate.py": 4, "test_session_title.py": 4,
    "test_share.py": 4, "test_shell.py": 4, "test_titler.py": 4, "test_tool_images.py": 5,
    "test_toolset_endpoints.py": 1, "test_verify_mcp_attach.py": 4, "test_verify_mcp_run.py": 4,
    "test_worktree_cwd.py": 4,
}


def test_no_test_module_sets_env_at_import():
    found = {}
    for name in sorted(os.listdir(TESTS)):
        if not (name.startswith("test_") and name.endswith(".py")):
            continue
        path = os.path.join(TESTS, name)
        with open(path, encoding="utf-8") as f:
            tree = ast.parse(f.read(), path)
        lines = [n.lineno for n in _runs_at_import(tree) if _writes_env(n)]
        if lines:
            found[name] = sorted(lines)
    new = [f"tests/{n}:{','.join(map(str, ls))}" for n, ls in found.items()
           if len(ls) > ENV_AT_IMPORT_BASELINE.get(n, 0)]
    assert not new, (
        "These test modules change os.environ when imported:\n  " + "\n  ".join(new) +
        "\nbridge.config freezes the environment at import, so whichever module is imported first "
        "decides it for the whole run, and a value from your shell can point tests at the real "
        "~/.bridge_state DB. Fix: pin suite-wide values in tests/conftest.py, above its first "
        "bridge import; for one test, use monkeypatch.setenv inside the test (and reload what "
        "read it).")
    stale = {n: len(found.get(n, ())) for n, k in ENV_AT_IMPORT_BASELINE.items()
             if len(found.get(n, ())) < k}
    assert not stale, (f"Fewer env writes at import than the baseline allows: {stale}. "
                       "Lower (or delete) those entries in ENV_AT_IMPORT_BASELINE so they can't creep back.")


def test_the_env_check_catches_what_it_should():
    bad = ast.parse("import os\nos.environ['X'] = '1'\nif True:\n    os.environ.setdefault('Y', '2')\n"
                    "class C:\n    os.putenv('Z', '3')\n")
    ok = ast.parse("import os\nX = os.environ.get('X')\ndef f():\n    os.environ['X'] = '1'\n"
                   "S = \"os.environ['X'] = '1'\"\n")
    assert sum(_writes_env(n) for n in _runs_at_import(bad)) == 3
    assert not any(_writes_env(n) for n in _runs_at_import(ok))


# --- pyflakes: no unused import, undefined name or lost value in our Python ---

def test_our_python_is_clean_for_pyflakes():
    """Zero, not a ratchet: the 15 it found on 2026-12-27 were cleared. bridge/_vendor isn't ours."""
    api = pytest.importorskip("pyflakes.api", reason="pip install pyflakes into the test venv (CLAUDE.md)")
    from pyflakes.reporter import Reporter
    root = os.path.dirname(TESTS)
    out = io.StringIO()
    for d, dirs, names in os.walk(os.path.join(root, "bridge")):
        dirs[:] = [x for x in dirs if x not in ("_vendor", "node_modules", "__pycache__")]
        for name in sorted(names):
            if name.endswith(".py"):
                path = os.path.join(d, name)
                with open(path, encoding="utf-8") as f:
                    api.check(f.read(), os.path.relpath(path, root), Reporter(out, out))
    assert not out.getvalue(), (
        f"pyflakes:\n{out.getvalue()}Delete what is unused. An `e` it calls undefined is one a function made inside "
        "`except … as e` reads: bind its text to a name first, since Python drops `e` when the block ends.")
