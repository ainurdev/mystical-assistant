"""A chat doesn't open on its SessionStart hooks.

Every plugin with a SessionStart hook (superpowers, Postman, one that prints a bare
`{}`) injects the same preamble into every new chat, and one more on every resume
and compaction. Journaled as `log` rows, a chat opened on three HOOK ·
SessionStart:startup lines and gained one more each turn. They said nothing about
the chat: the model already has the text in its context. These pin both halves
of keeping them out: the runner stops journaling them, and a transcript read
leaves out the rows already stored. A SessionStart hook that fails still shows.
"""

import uuid

from bridge import runner, store

store.init()

# The three a new chat got on 2026-12-27, as the CLI sent them (texts cut short).
STARTUP = [
    {"type": "system", "subtype": "hook_response", "hook_name": "SessionStart:startup",
     "hook_event": "SessionStart", "stdout": "{}", "stderr": "", "exit_code": 0, "outcome": "success"},
    {"type": "system", "subtype": "hook_response", "hook_name": "SessionStart:startup",
     "hook_event": "SessionStart", "stdout": "You have the Postman plugin installed and available.",
     "stderr": "", "exit_code": 0, "outcome": "success"},
    {"type": "system", "subtype": "hook_response", "hook_name": "SessionStart:startup",
     "hook_event": "SessionStart", "stdout": '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart"\n  }\n}',
     "stderr": "", "exit_code": 0, "outcome": "success"},
]


def _logs(job):
    return [e for e in job.events if e["type"] == "log"]


def test_a_new_chat_journals_none_of_its_session_start_hooks():
    job = runner.Job("ss1", 555)
    for d in STARTUP:
        runner._handle_event(job, d)
    for source in ("resume", "compact", "clear"):
        runner._handle_event(job, {**STARTUP[1], "hook_name": f"SessionStart:{source}"})
    assert _logs(job) == []


def test_a_session_start_hook_that_fails_still_shows():
    job = runner.Job("ss2", 555)
    runner._handle_event(job, {**STARTUP[0], "stdout": "", "stderr": "plugin crashed", "exit_code": 1,
                               "outcome": "error"})
    assert [(e["label"], e["text"], e["error"]) for e in _logs(job)] == [
        ("SessionStart:startup", "plugin crashed", True)]


def test_other_hooks_that_say_something_still_show():
    job = runner.Job("ss3", 555)
    runner._handle_event(job, {**STARTUP[1], "hook_name": "UserPromptSubmit", "hook_event": "UserPromptSubmit",
                               "stdout": "today's context"})
    assert [(e["label"], e["text"]) for e in _logs(job)] == [("UserPromptSubmit", "today's context")]


def test_a_chat_stored_with_them_reads_without_them():
    sid, turn = uuid.uuid4().hex, uuid.uuid4().hex
    store.create_session(555, "/tmp/ss-proj", session_id=sid)
    store.start_turn(sid, turn, "hi", None)
    hook = {"type": "log", "src": "hook", "label": "SessionStart:startup", "text": "{}", "error": False}
    for ev in (hook, {**hook, "text": "You have the Postman plugin"}, {**hook, "label": "SessionStart:resume"},
               {**hook, "label": "SessionStart:startup", "text": "plugin crashed", "error": True},
               {**hook, "label": "PreToolUse:Bash", "text": "injected context"},
               {"type": "text", "text": "hello"}):
        store.append_event(sid, turn, ev)
    tail = store.append_event(sid, turn, hook)          # the newest row is one of them

    t = store.transcript(sid)
    assert [(e["type"], e.get("label"), e["text"]) for e in t["events"]] == [
        ("log", "SessionStart:startup", "plugin crashed"),
        ("log", "PreToolUse:Bash", "injected context"),
        ("text", None, "hello"),
    ]
    # A poll moves past the rows it left out, so it doesn't read them again.
    assert t["next_cursor"] == tail + 1
    assert store.transcript(sid, t["next_cursor"])["events"] == []
