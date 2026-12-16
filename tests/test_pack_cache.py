"""A session's pack (the nightly digest; the graph pack is gone) rides --append-system-prompt on every turn, frozen at
the text its first turn got.

Every turn: Claude Code records the appended prompt on a conversation's first
request and, when the conversation compacts, re-renders it from that turn's flags
(--system-prompt-snapshot), so a pack sent on turn 1 only is gone after the first
compaction (seen in a real transcript, 2026-10-29). Frozen: on a CLI without the
snapshot, a rebuilt pack would change the appended block, which sits after the
last prompt-cache breakpoint — the whole block plus the resumed transcript gets
re-written at cache-write price.
Run: python -m pytest tests/test_pack_cache.py -v"""

import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import runner  # noqa: E402


def _sysprompt(cmd: list) -> str:
    return cmd[cmd.index("--append-system-prompt") + 1]


def _cmd(sid: str, new: bool = False) -> list:
    return runner._base_cmd("hi", 555, stream=False, claude_session_id=sid,
                            new_session=new)


def _stub_pack(monkeypatch, pack: str) -> None:
    monkeypatch.setattr(runner, "_dream_pack_for", lambda *a, **k: pack)


def test_pack_resent_every_turn_byte_stable_and_per_session(monkeypatch):
    """The actual cache contract: turn 2 and turn 3 must be identical bytes even
    though the pack changed underneath (a re-mapped repo bumps it)."""
    _stub_pack(monkeypatch, "GRAPH v1")
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    assert "GRAPH v1" in _sysprompt(_cmd(a, new=True))
    turn2 = _sysprompt(_cmd(a))
    assert "GRAPH v1" in turn2                         # resent every turn
    _stub_pack(monkeypatch, "GRAPH v2 — the map was rebuilt mid-session")
    assert "GRAPH v2" in _sysprompt(_cmd(b, new=True))  # b is not muted by a
    turn3 = _sysprompt(_cmd(a))
    assert turn2 == turn3
    assert "GRAPH v1" in turn3          # the session keeps the pack it started with


def test_skip_pack_still_wins_and_the_notes_are_always_there(monkeypatch):
    """Internal one-shots stay pack-free and must not mark the session packed.
    Muting the pack must not mute the dev-log note — it is not volatile — nor
    the note that a failed push goes to a new session, never a retry."""
    _stub_pack(monkeypatch, "GRAPH")
    sid = str(uuid.uuid4())
    assert "GRAPH" not in _sysprompt(
        runner._base_cmd("hi", 555, stream=False, claude_session_id=sid,
                         skip_pack=True))
    assert "GRAPH" in _sysprompt(_cmd(sid, new=True))
    later = _sysprompt(_cmd(sid))
    assert runner._LOG_NOTE in later and runner._PUSH_NOTE in later


def test_repo_gets_self_ignoring_mystical_dir(tmp_path):
    """The note sends files to .mystical/; a repo must have it, ignored by itself."""
    (tmp_path / ".git").mkdir()
    runner._base_cmd("hi", 555, stream=False, cwd=str(tmp_path), skip_pack=True)
    assert (tmp_path / ".mystical" / ".gitignore").read_text() == "*\n"
    plain = tmp_path / "plain"
    plain.mkdir()
    runner._base_cmd("hi", 555, stream=False, cwd=str(plain), skip_pack=True)
    assert not (plain / ".mystical").exists()


def test_acp_first_prompt_carries_mystical_note(tmp_path, monkeypatch):
    """ACP has no system prompt: a new agent session gets the notes on its first
    prompt, a resumed one doesn't, and the repo gets its .mystical/ either way."""
    (tmp_path / ".git").mkdir()
    sent = []
    a = runner.acp_agents
    monkeypatch.setattr(a, "preset", lambda agent: {"label": "Fake"})
    monkeypatch.setattr(a, "run_problem", lambda *x: None)
    for f in ("argv", "env_for", "login_hint", "auth_method"):
        monkeypatch.setattr(a, f, lambda *x: None)
    monkeypatch.setattr(runner.acp, "run_turn", lambda job, **kw: sent.append(kw["text"]))
    for agent_sid in (None, "old"):
        monkeypatch.setattr(runner.store, "get_session",
                            lambda sid, v=agent_sid: {"agent_session_id": v})
        job = runner.AcpJob("j", 555, store_session_id="s")
        job.runtime = "acp:fake"
        runner._consume_acp(job, "hi", [], str(tmp_path), None, None, None)
    assert sent == [runner._MYSTICAL_NOTE + "\n\n" + runner._PUSH_NOTE + "\n\nhi", "hi"]
    assert (tmp_path / ".mystical" / ".gitignore").read_text() == "*\n"


def test_paths_pack_is_in_every_turn_and_byte_stable(monkeypatch):
    from bridge import paths
    monkeypatch.setattr(paths, "on", lambda: True)
    monkeypatch.setattr(paths, "_pack_ok", {})
    _stub_pack(monkeypatch, "G")
    sid = str(uuid.uuid4())
    one = _sysprompt(runner._base_cmd("hi", 555, stream=True, interactive=True,
                                      claude_session_id=sid, new_session=True))
    two = _sysprompt(runner._base_cmd("hi", 555, stream=True, interactive=True,
                                      claude_session_id=sid))
    assert paths.pack_text() in one and one == two
