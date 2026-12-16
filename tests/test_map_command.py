"""/map bot command: summary, build, explain.
Run: python -m pytest tests/test_map_command.py -v"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import dispatch, graphmap  # noqa: E402


def _msgs(monkeypatch):
    sent = []
    monkeypatch.setattr(dispatch, "send", lambda _chat, text, **k: sent.append(text))
    monkeypatch.setattr(dispatch.state, "project_dir", lambda _c: "/proj")
    monkeypatch.setattr(graphmap, "repo_on", lambda _c: True)   # the repo's own switch: on
    # graphify itself: present, whether or not this machine has it on PATH
    monkeypatch.setattr(graphmap, "graphify_bin", lambda: "/usr/bin/graphify")
    return sent


def test_map_says_why_it_cant_run(monkeypatch):
    sent = _msgs(monkeypatch)
    monkeypatch.setattr(graphmap, "blocked_reason",
                        lambda *a: "graphify is not installed (pipx install graphifyy).")
    dispatch._handle_map(555, "")
    assert "not installed" in sent[0]
    # Off is not the same as missing: /map shouldn't send them hunting for pipx.
    monkeypatch.setattr(graphmap, "blocked_reason", lambda *a: graphmap.OFF_MSG)
    dispatch._handle_map(555, "")
    assert sent[1] == graphmap.OFF_MSG


def test_map_hints_build_then_summarizes_builds_and_explains(monkeypatch):
    assert "/map" in dispatch.HELP
    sent = _msgs(monkeypatch)
    state = {"available": True, "exists": False, "built_commit": None,
             "head": "abc", "stale": False, "building": False}
    monkeypatch.setattr(graphmap, "graph_state", lambda _c: dict(state))
    dispatch._handle_map(555, "")
    assert "/map build" in sent[-1]
    state.update(exists=True, built_commit="abcd1234", head="abcd1234")
    monkeypatch.setattr(graphmap, "graph_pack", lambda _c: "# Project map\n- core")
    dispatch._handle_map(555, "")
    assert "abcd1234" in sent[-1] and "- core" in sent[-1]
    sent.clear()
    monkeypatch.setattr(graphmap, "update", lambda _c: (True, "graph updated"))
    dispatch._handle_map(555, "build")
    assert any("graph updated" in m for m in sent)
    sent.clear()
    monkeypatch.setattr(graphmap, "explain", lambda _c, q: f"NODE {q}")
    dispatch._handle_map(555, "queue_manager")
    assert sent == ["NODE queue_manager"]
