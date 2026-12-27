"""The bar above a question: what happened, the question in simple words, and what
each pick changes. The asking session writes it as marked lines on top of its
question; every surface gets it apart from the question.
Run: python -m pytest tests/test_qshort.py -q"""

import json
from types import SimpleNamespace

from bridge import prompt_pack, qshort, rivendell, runner, tgask, transcript_jsonl

ASK = "Stuck rule (item 4): should being stuck also start one rethink?"
TEXT = ("[What happened] The last 4 rounds had no winner.\n"
        "[In short] Should the loop stop once and work out why?\n"
        "[What changes] A rethink uses one of the 5 daily sessions.\n\n" + ASK)
SHORT = {"happened": "The last 4 rounds had no winner.",
         "question": "Should the loop stop once and work out why?",
         "changes": "A rethink uses one of the 5 daily sessions."}


def _q(text, **kw):
    return {"question": text, "header": "Stuck rule", "options": [{"label": "Yes"}, {"label": "No"}], **kw}


# --- lifting the lines out -------------------------------------------------------

def test_the_marked_lines_leave_the_question_and_become_the_bar():
    q = _q(TEXT)
    assert qshort.lift([q]) == [{**_q(ASK), "short": SHORT}]
    assert q["question"] == TEXT, "the caller's own question is left as it was"


def test_a_question_without_the_lines_is_untouched():
    for text in (ASK, "", "[WIP] keep this branch?", "Is [In short] a good label?"):
        assert qshort.lift([_q(text)]) == [_q(text)]


def test_a_missing_part_is_left_out_and_no_simple_question_means_no_bar():
    assert qshort.lift([_q("[In short] Ship it?\n" + ASK)])[0]["short"] == {"question": "Ship it?"}
    half = "[What happened] It broke.\n" + ASK
    assert qshort.lift([_q(half)]) == [_q(half)], "no words are lost"


def test_lines_run_together_and_loose_spelling_still_read():
    text = "**[what happened]** It broke. [In short]: Fix it? [What changes] One more day.\n" + ASK
    assert qshort.lift([_q(text)])[0]["short"] == {
        "happened": "It broke.", "question": "Fix it?", "changes": "One more day."}


def test_a_part_may_run_over_several_lines():
    text = ("[What happened]\nIt broke\ntwice.\n\n[In short] Fix it\nnow or later?\n"
            "[What changes] Now: a day.\nLater: a week.\n\nLine one.\nPatch it?")
    out = qshort.lift([_q(text)])[0]
    assert out["short"] == {"happened": "It broke twice.", "question": "Fix it now or later?",
                            "changes": "Now: a day. Later: a week."}
    assert out["question"] == "Line one.\nPatch it?"


def test_an_empty_last_part_leaves_the_question_alone():
    out = qshort.lift([_q("[In short] Fix it?\n[What changes]\n\n" + ASK)])[0]
    assert out["short"] == {"question": "Fix it?"} and out["question"] == ASK


def test_a_marker_written_again_belongs_to_the_question():
    out = qshort.lift([_q("**[In short] One?**\n\nShould the label stay [In short]?")])[0]
    assert out["short"] == {"question": "One?"} and out["question"] == "Should the label stay [In short]?"


def test_only_the_lines_and_nothing_under_them_still_asks_something():
    out = qshort.lift([_q("[What happened] It broke.\n[In short] Fix it?")])[0]
    assert out["question"] == "Fix it?" and out["short"]["happened"] == "It broke."


def test_odd_input_passes_through():
    assert qshort.lift(None) is None
    assert qshort.lift(["x", {"header": "H"}, {"question": 3}]) == ["x", {"header": "H"}, {"question": 3}]


# --- where questions come in -------------------------------------------------------

def test_a_live_card_carries_the_bar_and_the_ping_has_no_markers(monkeypatch):
    pinged, events, pending = [], [], []
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: pinged.append(k["body"]))
    monkeypatch.setattr(rivendell, "ping_question", lambda *a: False)
    monkeypatch.setattr(runner, "_own_memory_write", lambda *a: False)
    job = SimpleNamespace(id="j1", chat_id=1, store_session_id=None, add=events.append, add_pending=pending.append)
    runner._handle_control_request(job, {"request_id": "r1", "request": {   # noqa: SLF001
        "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": {"questions": [_q(TEXT)]}}})
    for got in (events[0], pending[0]):
        assert got["questions"][0]["question"] == ASK and got["questions"][0]["short"] == SHORT
    assert pinged == [ASK]


def test_a_saved_transcript_shows_the_same_card(tmp_path):
    f = tmp_path / "t.jsonl"
    f.write_text("\n".join(json.dumps(r) for r in (
        {"type": "user", "message": {"role": "user", "content": "go"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "tool_use", "id": "a1", "name": "AskUserQuestion", "input": {"questions": [_q(TEXT)]}}]}})))
    ev = next(e for e in transcript_jsonl.parse_jsonl(str(f))["events"] if e["type"] == "question")
    assert ev["questions"][0]["question"] == ASK and ev["questions"][0]["short"] == SHORT


# --- Telegram ------------------------------------------------------------------------

LINES = ("What happened: The last 4 rounds had no winner.\n"
         "The question: Should the loop stop once and work out why?\n"
         "What changes: A rethink uses one of the 5 daily sessions.\n\n" + ASK)


def test_telegram_shows_the_parts_as_plain_lines_above_the_question():
    card = {"kind": "question", "questions": qshort.lift([_q(TEXT)])}
    assert LINES in tgask.message("Loop", card, "tok", None)[0]
    sess = {"id": "s", "title": "Loop", "origin": "rivendell:x"}
    assert LINES in rivendell._question_message(sess, 60, card["questions"][0], "tok", ["Yes"])[0]   # noqa: SLF001


def test_telegram_without_the_lines_reads_as_before():
    html = tgask.message("Loop", {"kind": "question", "questions": [_q(ASK)]}, "tok", None)[0]
    assert f"asks\n{ASK}\n" in html


# --- every session is told ----------------------------------------------------------

def test_every_session_that_can_ask_is_told_how_to_write_it():
    assert qshort.NOTE in runner._compose_system_prompt()                  # noqa: SLF001
    assert qshort.NOTE in runner._compose_system_prompt(butler=True)       # noqa: SLF001
    assert qshort.NOTE in prompt_pack.agent_pack({}, None, {"ask_user"})
    assert qshort.NOTE not in prompt_pack.agent_pack({}, None, {"show_image"})


def test_the_format_we_teach_is_the_one_we_read():
    example = qshort.NOTE[qshort.NOTE.index("[What happened]"):]
    short = qshort.lift([_q(example)])[0]["short"]
    assert set(short) == {"happened", "question", "changes"}


def test_another_agents_card_carries_it_too(monkeypatch):
    from bridge import gateway
    shown = []
    monkeypatch.setattr(gateway, "_card", lambda job, s, questions, on_answer: shown.append((questions, on_answer)) or {})
    gateway._ask_user({}, object(), {"questions": [_q(TEXT)]})               # noqa: SLF001
    questions, on_answer = shown[0]
    assert questions[0]["question"] == ASK and questions[0]["short"] == SHORT
    assert on_answer([{"header": "Stuck rule", "labels": ["Yes"]}]).endswith('For "Stuck rule": Yes')
