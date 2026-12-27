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


def _test_modules():
    """(file name, parsed source) of every test module."""
    for name in sorted(os.listdir(TESTS)):
        if name.startswith("test_") and name.endswith(".py"):
            path = os.path.join(TESTS, name)
            with open(path, encoding="utf-8") as f:
                yield name, ast.parse(f.read(), path)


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
    for name, tree in _test_modules():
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


# A limit of this many seconds or more, written as a plain number, is a hang guard: it passes.
HANG_GUARD_S = 60
CLOCKS = {"time", "monotonic", "perf_counter"}


def _wall_clock_limits(tree):
    """Lines of the asserts that fail when real time runs longer than a limit.

    Counted: `clock() - t0 < 5`, the same through a variable (`took = clock() - t0`), `clock() < t0 + 5`,
    `at > clock() - 5` and `abs(at - clock()) < 5`, each also written the other way round or under `not`.
    Passing: a loop's `while clock() - t0 < timeout` (no assert), a wait's own `assert clock() < deadline`,
    a lower limit, `t0 <= at <= clock()`, and a hang guard (HANG_GUARD_S). A limit that isn't a plain number
    counts, since its size can't be read here.

    shortcut: names are looked up per top-level function, by assignment alone. A time that comes back from
    a helper, sits in a dict, is turned into ms or is asserted in a script inside a string isn't seen."""
    modules, funcs = set(), set()
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            modules |= {a.asname or a.name for a in n.names if a.name == "time"}
        elif isinstance(n, ast.ImportFrom) and n.module == "time":
            funcs |= {a.asname or a.name for a in n.names if a.name in CLOCKS}

    def clock(n):
        f = n.func if isinstance(n, ast.Call) else None
        return (isinstance(f, ast.Name) and f.id in funcs) or (
            isinstance(f, ast.Attribute) and f.attr in CLOCKS
            and isinstance(f.value, ast.Name) and f.value.id in modules)

    def number(n):
        return isinstance(n, ast.Constant) and isinstance(n.value, (int, float))

    def scan(scope):
        readings, spans = set(), set()        # names that hold a clock reading, and a time that passed

        def reading(n):
            return clock(n) or (isinstance(n, ast.Name) and n.id in readings)

        def span(n):
            if isinstance(n, ast.Name):
                return n.id in spans
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in {"abs", "round"} and n.args:
                return span(n.args[0]) or (n.func.id == "abs" and any(clock(c) for c in ast.walk(n.args[0])))
            if not (isinstance(n, ast.BinOp) and isinstance(n.op, ast.Sub)):
                return False
            return reading(n.left) and not number(n.right)

        assigned = [(n.targets[0].id, n.value) for n in ast.walk(scope) if isinstance(n, ast.Assign)
                    and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)]
        readings |= {name for name, value in assigned if clock(value)}
        spans |= {name for name, value in assigned if span(value)}

        def limit(small, big):
            """What `small < big` lets real time run to, or None when it sets no such limit."""
            if span(small):
                return big
            if isinstance(small, ast.BinOp) and isinstance(small.op, ast.Sub) and clock(small.left):
                return small.right
            if isinstance(big, ast.BinOp) and isinstance(big.op, ast.Add) and (
                    clock(small) or (reading(small) and (reading(big.left) or reading(big.right)))):
                return big.left if number(big.left) else big.right
            return None

        def compares(n, negated=False):
            if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
                negated = not negated
            if isinstance(n, ast.Compare):
                yield n, negated
            for child in ast.iter_child_nodes(n):
                yield from compares(child, negated)

        for a in ast.walk(scope):
            if not isinstance(a, ast.Assert):
                continue
            for cmp, negated in compares(a.test):
                sides = [cmp.left, *cmp.comparators]
                for left, op, right in zip(sides, cmp.ops, sides[1:]):
                    if not isinstance(op, (ast.Lt, ast.LtE, ast.Gt, ast.GtE)):
                        continue
                    small_first = isinstance(op, (ast.Lt, ast.LtE)) != negated
                    secs = limit(left, right) if small_first else limit(right, left)
                    if secs is not None and not (number(secs) and secs.value >= HANG_GUARD_S):
                        yield cmp.lineno

    return sorted(line for scope in tree.body for line in scan(scope))


# shortcut: a ratchet, like the one above. These were here first; rewriting each as a count or a
# condition is its own work. A count may only go down: a new limit fails.
WALL_CLOCK_BASELINE = {
    "test_accounts.py": 1, "test_acp_runner.py": 1, "test_automations.py": 1, "test_bridge.py": 1,
    "test_butler_activity_node.py": 1, "test_butler_followups.py": 2,
    "test_butler_locks_node.py": 1, "test_check_limits.py": 1, "test_cmdexplain.py": 2,
    "test_combined_butler.py": 2, "test_computer.py": 2, "test_device_ask.py": 1,
    "test_job_registry.py": 1, "test_limits.py": 3, "test_nodes.py": 1, "test_prstatus.py": 2,
    "test_restart_answers.py": 7, "test_rivendell.py": 2, "test_run_api.py": 3,
    "test_run_api_endpoint.py": 1, "test_run_helper.py": 2, "test_said_order.py": 3,
    "test_team.py": 2, "test_toolsets.py": 2,
}


def test_no_new_test_asserts_a_wall_clock_limit():
    found = {name: lines for name, tree in _test_modules() if (lines := _wall_clock_limits(tree))}
    new = [f"tests/{n}:{','.join(map(str, ls))} ({len(ls)}, baseline {WALL_CLOCK_BASELINE.get(n, 0)})"
           for n, ls in found.items() if len(ls) > WALL_CLOCK_BASELINE.get(n, 0)]
    assert not new, (
        "These test modules assert more upper limits on real time than their baseline:\n  " + "\n  ".join(new) +
        "\nOn a busy machine the same work takes many times longer, so such a test fails with nothing broken. "
        "Fix, whichever fits:\n"
        "  - wait on a condition (an Event, a poll with a 60 s timeout) and assert what happened;\n"
        "  - count work, not seconds: spy on the calls, use sqlite3's set_progress_handler, or assert that no "
        "fetch was made;\n"
        "  - for a stamp, bracket it: t0 <= at <= time.time();\n"
        "  - to catch a hang, make the hang far longer than the limit, and the limit a plain number of "
        f"{HANG_GUARD_S} s or more: that passes.\n"
        "Commit 194ab222 has examples. Don't raise the baseline.")
    stale = {n: len(found.get(n, ())) for n, k in WALL_CLOCK_BASELINE.items() if len(found.get(n, ())) < k}
    assert not stale, (f"Fewer wall-clock limits than the baseline allows: {stale}. "
                       "Lower (or delete) those entries in WALL_CLOCK_BASELINE so they can't creep back.")


def test_the_wall_clock_check_catches_what_it_should():
    head = ("import time\nimport time as _time\nfrom time import monotonic as mono\n"
            "def test_x():\n    t0 = time.time()\n    ")
    bad = ["assert time.monotonic() - t0 < 0.5", "assert time.time() - t0 <= 5, 'slow'",
           "assert _time.perf_counter() - t0 < 1", "assert mono() - t0 < 1", "assert 2 > time.time() - job.t0",
           "assert ok and 0.15 < time.time() - t0 < 3", "assert not time.time() - t0 > 5",
           "assert time.time() - t0 < mod.GRACE + 5", "took = time.time() - t0\n    assert took < 2, took",
           "t1 = time.time()\n    assert t1 - t0 < 2", "assert round(time.time() - t0, 1) < 2",
           "assert time.time() < t0 + 5", "assert row['at'] > time.time() - 5",
           "assert abs(row['at'] - time.time()) < 5"]
    ok = ["while time.time() - t0 < timeout:\n        pass", "assert time.time() - t0 < 200",
          "assert time.time() - t0 >= 0.5", "assert not time.time() - t0 < 0.5",
          "end = time.time() + 5\n    while not done():\n        assert time.time() < end, 'it never happened'",
          "assert t0 <= row['at'] <= time.time()", "assert t0 <= row['at'] + 5",
          "assert row['expires'] > time.time() + 3600", "assert row['at'] > time.time() - 86400",
          "assert clock.time() - t0 < 5", "assert row['took'] < 5", "s = 'assert time.time() - t0 < 5'"]
    assert [s for s in bad if len(_wall_clock_limits(ast.parse(head + s))) != 1] == []
    assert [s for s in ok if _wall_clock_limits(ast.parse(head + s))] == []
