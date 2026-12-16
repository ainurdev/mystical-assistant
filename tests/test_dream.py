"""The nightly pass: when it is due, what it writes, and what a session carries.

The model call itself is stubbed — what is worth testing is the schedule (a
laptop asleep at 04:00 must still dream), the cleaning (ten bullets, no
narration), and the two switches that make this cost nothing when it is off.
Run: python -m pytest tests/test_dream.py -v
"""

import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, dream  # noqa: E402

NOON = time.mktime((2026, 9, 12, 12, 0, 0, 0, 0, -1))
FOUR_AM = time.mktime((2026, 9, 12, 4, 0, 0, 0, 0, -1))


def _on(monkeypatch, value=True):
    monkeypatch.setattr(aifeatures, "enabled", lambda k: value if k == "dream" else False)


# --- when it runs ------------------------------------------------------------

def test_when_it_is_due():
    assert dream.due(NOON, None) == FOUR_AM                    # the first ever pass
    assert dream.due(NOON, FOUR_AM) is None                    # not twice for the same night
    assert dream.due(NOON + 86400, FOUR_AM) is not None        # again the next day
    # A night with the laptop shut runs at the next start: due-ness is a function
    # of (now, marker), not of a timer having fired — booting at noon still owes
    # this morning's pass.
    assert dream.due(NOON, FOUR_AM - 86400) == FOUR_AM
    two_am = time.mktime((2026, 9, 12, 2, 0, 0, 0, 0, -1))     # before 04:00 the slot is yesterday's
    assert dream.due(two_am, None) == FOUR_AM - 86400


# --- what it keeps -----------------------------------------------------------

def test_only_bullets_survive_the_clean():
    raw = ("Sure! Here is what I found:\n\n"
           "- the store is the single source of truth\n"
           "* events are append-only\n\n"
           "Let me know if you want more.")
    assert dream._clean(raw) == ("- the store is the single source of truth\n"
                                 "- events are append-only")
    assert dream._clean("```markdown\n- one thing\n```") == "- one thing"   # a fenced reply is unwrapped
    # The prompt offers an empty reply when there is no durable lesson; a model
    # that narrates instead must not leave narration in every future prompt.
    assert dream._clean("There were no notable lessons this period.") == ""
    raw = "\n".join(f"- lesson {i}" for i in range(40))
    assert len(dream._clean(raw).splitlines()) == dream._MAX_LINES          # the digest is capped


# --- what a session carries --------------------------------------------------

def _digest(d, text):
    os.makedirs(os.path.join(d, ".mystical", "docs"), exist_ok=True)
    with open(os.path.join(d, ".mystical", "docs", "dream.md"), "w") as f:
        f.write(text)


def test_pack_is_empty_while_the_switch_is_off_and_truncated_when_long(monkeypatch):
    with tempfile.TemporaryDirectory() as d:
        _on(monkeypatch, True)
        assert dream.pack(d) == ""                     # a repo that never dreamt
        _digest(d, "- something the repo taught us")
        _on(monkeypatch, False)
        assert dream.pack(d) == ""
        _on(monkeypatch, True)
        assert "something the repo taught us" in dream.pack(d)
        # truncated rather than allowed to flood the prompt
        _digest(d, "\n".join(f"- a fairly wordy lesson number {i}" for i in range(300)))
        assert len(dream.pack(d)) < dream._MAX_CHARS + 400


# --- the pass itself ---------------------------------------------------------

def test_the_pass_asks_only_with_material_and_replaces_the_digest(monkeypatch):
    """No lessons, no failures — no call. A quiet repo costs nothing."""
    monkeypatch.setattr(dream, "_material", lambda *a: ([], []))
    called = []
    monkeypatch.setattr(dream, "_ask", lambda *a: called.append(a) or "- x")
    with tempfile.TemporaryDirectory() as d:
        assert dream.dream_repo("/p", d, 0) is False
    assert not called

    monkeypatch.setattr(dream, "_material",
                        lambda *a: ([{"title": "t", "concept": "c", "at": 1}], []))
    with tempfile.TemporaryDirectory() as d:
        _digest(d, "- yesterday's memory\n")
        monkeypatch.setattr(dream, "_ask", lambda *a: "")       # a declining model
        assert dream.dream_repo("/p", d, 0) is False
        assert "yesterday's memory" in dream.read(d)            # leaves the previous digest alone
        monkeypatch.setattr(dream, "_ask", lambda *a: "- the new lesson")
        assert dream.dream_repo("/p", d, 0) is True
        body = dream.read(d)
    assert "the new lesson" in body
    assert "yesterday's memory" not in body     # replaced, never appended

    p = dream._prompt("/repo", [], [("API OVERLOADED", 7), ("NO ANSWER", 2)])
    assert "7× API OVERLOADED" in p and "2× NO ANSWER" in p     # failures reach the prompt


# --- the one integration point ------------------------------------------------

def test_the_digest_reaches_the_system_prompt_only_while_on(monkeypatch):
    """The whole feature is this line. A digest that is written, read and shown
    but never injected is a diary, not a memory."""
    from bridge import runner
    with tempfile.TemporaryDirectory() as d:
        _digest(d, "- the store is the single source of truth\n")
        for on in (True, False):
            _on(monkeypatch, on)
            cmd = runner._base_cmd("hi", 555, stream=False, cwd=d)
            appended = cmd[cmd.index("--append-system-prompt") + 1]
            assert ("the store is the single source of truth" in appended) is on
