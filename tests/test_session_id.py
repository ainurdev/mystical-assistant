"""A session's claude id is minted before the spawn, so --session-id creates it
and the store row is linked before any transcript exists.
Run: python -m pytest tests/test_session_id.py -v"""

import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import runner  # noqa: E402


def test_session_flags_and_mcp_of_new_continued_and_internal_runs():
    sid = str(uuid.uuid4())
    cmd = runner._base_cmd("hi", 555, stream=False, skip_pack=True,
                           claude_session_id=sid, new_session=True)
    assert "--session-id" in cmd and cmd[cmd.index("--session-id") + 1] == sid
    assert "--resume" not in cmd
    cmd = runner._base_cmd("hi", 555, stream=False, skip_pack=True,
                           claude_session_id=sid, new_session=False)   # a continuation resumes
    assert "--resume" in cmd and cmd[cmd.index("--resume") + 1] == sid
    assert "--session-id" not in cmd
    cmd = runner._base_cmd("hi", 555, stream=False, skip_pack=True)    # no id: neither flag
    assert "--resume" not in cmd and "--session-id" not in cmd
    # skip_pack runs are pure text transforms: no tools, and --strict-mcp-config
    # with no --mcp-config means no MCP servers spawn for them either.
    assert "--strict-mcp-config" in cmd
    assert cmd[cmd.index("--tools") + 1] == ""
    # External MCP is off until a session switches a server on (test_mcp_startup.py),
    # so a real turn drops the ambient servers too and keeps its built-in tools.
    cmd = runner._base_cmd("hi", 555, stream=False, skip_pack=False)
    assert "--strict-mcp-config" in cmd and "--tools" not in cmd


def test_claim_mints_and_persists_once_and_forks_a_duplicate(monkeypatch):
    """A fresh session gets a uuid written to the store before spawning; an
    existing one is returned untouched (and not re-persisted)."""
    saved = []
    monkeypatch.setattr(runner.store, "set_claude_session_id",
                        lambda s, c: saved.append((s, c)))

    minted, is_new, fork = runner._claim_session_id("store-1", None)
    assert is_new and uuid.UUID(minted)          # valid uuid, flagged new
    assert fork is False
    assert saved == [("store-1", minted)]        # persisted before the spawn

    existing, is_new2, fork2 = runner._claim_session_id("store-1", minted)
    assert existing == minted and is_new2 is False and fork2 is False
    assert len(saved) == 1                       # no redundant write
    # A copy has no id of its own but carries its source's in fork_from: it
    # resumes that transcript with --fork-session rather than minting an unrelated
    # id (which would lose the history) or adopting it (which would write to the
    # original).
    monkeypatch.setattr(runner.store, "get_session",
                        lambda s: {"fork_from": "source-csid"})
    sid, is_new, fork = runner._claim_session_id("copy-1", None)
    assert sid == "source-csid" and fork is True and is_new is False
    assert len(saved) == 1                       # nothing minted or written


def test_resumable_requires_a_confirmed_session():
    """The minted id alone no longer proves the child wrote anything: a brand-new
    session that died before init is not resumable, but one whose id predates the
    run (or that reached init) is."""
    sess = {"claude_session_id": "abc"}

    fresh = runner.Job("j", 1, "s")
    fresh.new_session = True                     # minted this run, never confirmed
    assert runner._resumable(fresh, sess) is False

    fresh.session_id = "abc"                     # init came back -> transcript exists
    assert runner._resumable(fresh, sess) is True

    continuing = runner.Job("j2", 1, "s")        # id predates this run
    assert runner._resumable(continuing, sess) is True

    assert runner._resumable(continuing, {}) is False
    assert runner._resumable(continuing, None) is False

