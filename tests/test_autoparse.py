"""bridge.autoparse: a sentence into an automation's settings, by rules first and a model only when
they found no time. Every trigger it hands back has to pass automations' own check."""
import time

import pytest

from bridge import aifeatures, automations, autoparse as ap, runner

PROJECTS = ["/mystical-assistant", "/work/site"]
MODELS = ["opus", "sonnet", "haiku", "fable"]


def draft(text, project="/work/site", now=None):
    return ap.rules(text, PROJECTS, project, MODELS, now)


@pytest.mark.parametrize("text,trigger", [
    ("every weekday at 9, tell me what to start with", {"kind": "daily", "count": 1, "start": "09:00", "end": "09:00", "days": [0, 1, 2, 3, 4]}),
    ("Every weekday morning at 9 look at the commits", {"kind": "daily", "count": 1, "start": "09:00", "end": "09:00", "days": [0, 1, 2, 3, 4]}),
    ("every 2 hours check the deploy", {"kind": "timer", "every": 120, "check": {"kind": "none"}}),
    ("every 15 minutes poll the queue", {"kind": "timer", "every": 15, "check": {"kind": "none"}}),
    ("hourly: ping the site", {"kind": "timer", "every": 60, "check": {"kind": "none"}}),
    ("daily at 02:00 run the tests", {"kind": "daily", "count": 1, "start": "02:00", "end": "02:00"}),
    ("every day at 7pm say hi", {"kind": "daily", "count": 1, "start": "19:00", "end": "19:00"}),
    ("every night at 11 back up the notes", {"kind": "daily", "count": 1, "start": "23:00", "end": "23:00"}),
    ("at 12:30 every day eat", {"kind": "daily", "count": 1, "start": "12:30", "end": "12:30"}),
    ("every monday and thursday at 8am write a report", {"kind": "daily", "count": 1, "start": "08:00", "end": "08:00", "days": [0, 3]}),
    ("on weekends at noon water the plants", {"kind": "daily", "count": 1, "start": "12:00", "end": "12:00", "days": [5, 6]}),
    ("3 times a day between 9 and 18 check mail", {"kind": "daily", "count": 3, "start": "09:00", "end": "18:00"}),
    ("twice a day from 9am to 5pm check stock", {"kind": "daily", "count": 2, "start": "09:00", "end": "17:00"}),
    ("when src/ changes, run the linter", {"kind": "path", "paths": ["src/"]}),
    ("whenever notes/inbox.md is updated, file it", {"kind": "path", "paths": ["notes/inbox.md"]}),
    ("when files land in inbox/ sort them", {"kind": "path", "paths": ["inbox/"]}),
    ("on /standup summarise my day", {"kind": "telegram", "command": "standup"}),
    ("when I send /notes draft release notes", {"kind": "telegram", "command": "notes"}),
])
def test_common_phrasings(text, trigger):
    got = draft(text)
    assert got["draft"]["trigger"] == trigger and "when" in got["found"]
    if trigger["kind"] in ("timer", "daily"):       # the rest need a project to check against
        assert automations._clean_trigger(got["draft"]["trigger"], "/tmp") == trigger


def test_once_phrasings_from_now():
    now = time.mktime((2030, 6, 10, 14, 0, 0, 0, 0, -1))
    assert draft("tomorrow at 10 remind me to call", now=now)["draft"]["trigger"] == {"kind": "once", "at": "2030-06-11T10:00"}
    assert draft("on 2030-12-31 at 23:30 say happy new year", now=now)["draft"]["trigger"] == {"kind": "once", "at": "2030-12-31T23:30"}
    assert draft("in 2 hours check the build", now=now)["draft"]["trigger"] == {"kind": "once", "at": "2030-06-10T16:00"}
    got = draft("tomorrow, summarise the week", now=now)
    assert got["draft"]["trigger"]["at"] == "2030-06-11T09:00" and any("09:00" in n for n in got["unparsed"])


def test_the_prompt_is_the_sentence_without_its_when_and_the_name_its_first_words():
    got = draft("Every weekday morning at 9, look at yesterday's commits on master and anything waiting on me. Don't change anything.")["draft"]
    assert got["prompt"] == "Look at yesterday's commits on master and anything waiting on me. Don't change anything."
    assert got["name"] == "Look at yesterday's commits on master"
    assert got["mode"] == "plan"


@pytest.mark.parametrize("text,mode", [
    ("every hour just report the queue length", "plan"), ("every hour, read-only, list the errors", "plan"),
    ("every hour fix the lint errors without asking", "bypassPermissions"), ("every hour fix the lint errors", "acceptEdits"),
    ("every hour look at it", "acceptEdits"),
])
def test_what_it_may_do(text, mode):
    assert draft(text)["draft"]["mode"] == mode


def test_project_model_and_chat_from_the_sentence_or_where_you_came_from():
    got = draft("daily at 9 in mystical-assistant, with opus, in the same chat, check the tests")
    d = got["draft"]
    assert d["project"] == "/mystical-assistant" and d["model"] == "opus" and d["chat"] == "same"
    assert "opus" not in d["prompt"] and "same chat" not in d["prompt"] and "mystical-assistant" not in d["prompt"]
    assert {"project", "model", "chat"} <= set(got["found"])
    d = draft("daily at 9 for the site project check the tests")["draft"]
    assert d["project"] == "/work/site"
    d = draft("daily at 9 check the tests", project="/mystical-assistant")["draft"]
    assert d["project"] == "/mystical-assistant" and d["model"] == "" and d["chat"] == "new"
    assert any("project" in n for n in draft("daily at 9 check", project="")["unparsed"])


def test_what_it_couldnt_read_is_said_not_guessed():
    got = draft("check the weather")
    assert got["draft"]["trigger"] is None and "when" not in got["found"]
    assert any("didn't say when" in n for n in got["unparsed"])
    got = draft("at 9 check the weather")
    assert got["draft"]["trigger"] is None and any("how often" in n for n in got["unparsed"])
    got = draft("every day check stuff")
    assert got["draft"]["trigger"]["start"] == "09:00" and any("what time" in n for n in got["unparsed"])


@pytest.mark.parametrize("raw,part,want", [
    ("9", "", "09:00"), ("9am", "", "09:00"), ("9 p.m.", "", "21:00"), ("12am", "", "00:00"), ("12pm", "", "12:00"),
    ("21:30", "", "21:30"), ("noon", "", "12:00"), ("midnight", "", "00:00"), ("11", "night", "23:00"), ("2", "night", "02:00"),
    ("6", "evening", "18:00"), ("25", "", None), ("13pm", "", None),
])
def test_clock(raw, part, want):
    assert ap.clock(raw, part) == want


def test_setup_asks_the_model_only_when_the_rules_found_no_time(monkeypatch):
    calls = []
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "autosetup")

    def blocking(chat_id, prompt, **kw):
        calls.append((prompt, kw))
        return ('Sure: {"trigger": {"kind": "daily", "count": 1, "start": "08:15", "end": "08:15"}, "name": "Payday check", '
                '"prompt": "Check the bank", "mode": "plan", "chat": null, "project": "/work/site"}', None, None, False)
    monkeypatch.setattr(runner, "run_blocking", blocking)
    got = ap.setup("every day at 9 check the bank", PROJECTS, "", MODELS)
    assert got["by"] == "rules" and not calls
    got = ap.setup("the morning after payday, check the bank", PROJECTS, "", MODELS)
    assert len(calls) == 1 and calls[0][1]["model"] == "haiku" and "[[mystical-internal]]" in calls[0][0]
    d = got["draft"]
    assert got["by"] == "model" and d["trigger"]["start"] == "08:15" and d["name"] == "Payday check" and d["project"] == "/work/site"
    assert not any("when to run" in n for n in got["unparsed"])


@pytest.mark.parametrize("answer", [
    ("not json", None, None, False), ("boom", None, None, True),
    ('{"trigger": {"kind": "timer", "every": 0}}', None, None, False), ('{"trigger": null}', None, None, False),
])
def test_a_model_that_cant_help_leaves_the_rules_draft(monkeypatch, answer):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: answer)
    got = ap.setup("check the weather", PROJECTS, "/work/site", MODELS)
    assert got["by"] == "rules" and got["draft"]["trigger"] is None and got["unparsed"]


def test_with_the_switch_off_no_model_is_asked(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: pytest.fail("asked the model"))
    assert ap.setup("check the weather", PROJECTS, "", MODELS)["by"] == "rules"
