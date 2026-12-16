"""Derived canvas cards: watermark caching, model-call guards, registry shape."""
import datetime
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import cards  # noqa: E402


def _reg(monkeypatch, **over):
    """A one-card registry, so a test never depends on a real card's facts."""
    spec = {"key": "t", "title": "T", "scope": "session", "shape": "lines",
            "feature": None, "watermark": lambda ctx: "w1",
            "facts": lambda ctx: {"n": 1}, "prompt": None}
    spec.update(over)
    monkeypatch.setattr(cards, "CARDS", (spec,))
    return spec


def test_facts_are_the_body_when_there_is_no_prompt(tmp_path, monkeypatch):
    monkeypatch.setattr(cards, "_cache_path", lambda: str(tmp_path / "cards.json"))
    _reg(monkeypatch)
    out = cards.render("t", {"id": "s1"})
    assert out["body"] == {"n": 1} and out["stale"] is False
    assert cards.card("nope") is None                 # an unknown key


def test_a_watermark_caches_the_answer_until_it_moves_or_force(tmp_path, monkeypatch):
    monkeypatch.setattr(cards, "_cache_path", lambda: str(tmp_path / "cards.json"))
    mark = {"w": "w1"}
    _reg(monkeypatch, prompt="say {facts}", watermark=lambda ctx: mark["w"])
    answers = iter(["first", "second", "third"])
    calls = []
    monkeypatch.setattr(cards, "_one_shot", lambda *a, **k: calls.append(1) or next(answers))
    a = cards.render("t", {"id": "s1"})
    b = cards.render("t", {"id": "s1"})
    assert a["body"] == b["body"] == "first"
    assert len(calls) == 1, "a second render at the same watermark must not spend"
    mark["w"] = "w2"                                  # a moved watermark recomputes
    assert cards.render("t", {"id": "s1"})["body"] == "second"
    assert cards.render("t", {"id": "s1"}, force=True)["body"] == "third"   # force ignores it


def test_a_failed_call_leaves_the_last_answer_standing(tmp_path, monkeypatch):
    monkeypatch.setattr(cards, "_cache_path", lambda: str(tmp_path / "cards.json"))
    marks = iter(["w1", "w2"])
    _reg(monkeypatch, prompt="p", watermark=lambda ctx: next(marks))

    def boom(*a, **k):
        raise RuntimeError("model down")

    monkeypatch.setattr(cards, "_one_shot", lambda *a, **k: "good")
    cards.render("t", {"id": "s1"})
    monkeypatch.setattr(cards, "_one_shot", boom)
    out = cards.render("t", {"id": "s1"})
    assert out["body"] == "good" and out["stale"] is True


def test_nothing_a_card_reads_takes_it_down(tmp_path, monkeypatch, capsys):
    p = tmp_path / "cards.json"
    monkeypatch.setattr(cards, "_cache_path", lambda: str(p))

    def boom(ctx):
        raise OSError("no repo")

    _reg(monkeypatch, facts=boom)                     # facts that raise: an error body, not an exception
    out = cards.render("t", {"id": "s1"})
    assert out["body"] is None and out["stale"] is True
    p.write_text("{not json")                         # a corrupt cache file
    _reg(monkeypatch)
    assert cards.render("t", {"id": "s1"})["body"] == {"n": 1}
    # A card's facts may contain datetime or other non-JSON values; _save catches it.
    _reg(monkeypatch, facts=lambda ctx: {"last_at": datetime.datetime(2026, 8, 25)}, watermark=lambda ctx: "w2")
    out = cards.render("t", {"id": "s1"})
    assert out["body"] == {"last_at": datetime.datetime(2026, 8, 25)} and out["stale"] is False

    def watermark_boom(ctx):
        raise ValueError("no git repo")

    _reg(monkeypatch, watermark=watermark_boom)       # a watermark that raises logs and renders from facts
    capsys.readouterr()
    out = cards.render("t", {"id": "s1"})
    assert out["body"] == {"n": 1} and out["stale"] is False
    err = capsys.readouterr().err
    assert "[cards] t watermark failed:" in err and "no git repo" in err
