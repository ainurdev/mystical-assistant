"""The outcome taxonomy: what a failed turn is told to say for itself.

The counts in the names come from classifying every error turn in the real store
on 2026-09-12 — see the module docstring. `delivered` and `interrupted` are the
two that matter most: together they are 199 of 384 failures, and both mean "the
status is wrong, not the work".
"""

from bridge import outcomes


def _turn(status="error", elapsed=5, cost=0.1):
    return {"id": "t1", "status": status, "elapsed": elapsed, "cost": cost}


def _sig(**kw):
    base = {"errors": [], "has_text": False, "stopped": False,
            "has_result": False, "result_empty": False, "result_text": ""}
    base.update(kw)
    return base


def test_a_healthy_or_running_turn_has_no_outcome():
    assert outcomes.outcome(_turn(status="done"), _sig(has_text=True)) is None
    assert outcomes.outcome(_turn(status="running"), _sig()) is None


def test_a_complete_result_that_still_says_error_is_delivered():
    """17 real turns. The answer is there; only the status is broken."""
    o = outcomes.outcome(_turn(elapsed=210, cost=6.23),
                         _sig(has_text=True, has_result=True, result_empty=False,
                              result_text="Here is the refactor, all tests pass."))
    assert o["code"] == "delivered"
    assert "re-sending" in o["detail"]
    # a long answer that merely mentions an error is still delivered
    answer = ("I looked into it. " * 40) + "the API Error you saw was a 529."
    o = outcomes.outcome(_turn(), _sig(has_text=True, has_result=True, result_text=answer[:300]))
    assert o["code"] == "delivered"
    # RUN_TIMEOUT is a silence watchdog, so elapsed must never imply a timeout
    o = outcomes.outcome(_turn(elapsed=99_999, cost=15.15), _sig(has_text=True, has_result=True))
    assert o["code"] == "delivered"


def test_a_failure_that_rode_the_result_string_is_not_delivered():
    """130 real turns: the result string IS the error. Calling that a delivered
    answer tells the user not to re-send a turn that never ran."""
    for text, code in (
            ("API Error: Server is temporarily limiting requests "
             "(not your usage limit) \u00b7 Rate limited", "overloaded"),
            ("Failed to authenticate. API Error: 401 Invalid credentials", "auth"),
            ("API Error: Connection lost mid-response.", "connection"),
            ("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", "connection"),
            ("API Error: Unable to connect to API: SSL certificate has expired", "crashed")):
        o = outcomes.outcome(_turn(), _sig(has_text=True, has_result=True,
                                           result_text=text))
        assert o["code"] == code, text
        # Not echoed: the result panel above the badge already shows this text.
        assert not o["detail"].startswith(text[:20])
        assert o["detail"]


def test_no_result_and_no_message_is_the_orphan_flip():
    """52 real turns: claim_orphaned_turns flipped them at boot, silently."""
    o = outcomes.outcome(_turn(), _sig(has_text=True))
    assert o["code"] == "interrupted"


def test_both_timeout_strings_read_as_a_timeout():
    """The streaming watchdog and a blocking one-shot word it differently."""
    for msg in ("⏱️ No output for 30 min — killed as hung.",
                "⏱️ Timed out after 30 min."):
        o = outcomes.outcome(_turn(), _sig(errors=[msg], has_text=True))
        assert o["code"] == "timeout", msg


def test_a_kill_reads_restarted_with_no_elapsed_and_crashed_once_the_runner_finished_it():
    restart = dict(elapsed=None, cost=None)
    # A -9 with the bridge up (the OOM killer, a `kill -9`): the runner journals it and
    # finishes the turn itself, elapsed set, nothing restarted.
    assert outcomes.outcome(_turn(**restart), _sig(errors=["claude exited -9"], has_text=True))["code"] == "restarted"
    assert outcomes.outcome(_turn(), _sig(errors=["claude exited -9"], has_text=True))["code"] == "crashed"
    # 22 of 54 failures in 30 days ended "claude exited 143", the stop's SIGTERM. With no
    # elapsed the row is the boot-time orphan flip's: the restart's doing, not a crash. The
    # runner finishes a SIGTERM death itself only when the bridge stayed up through
    # STOP_GRACE: someone killed claude, and CRASHED is the honest word.
    assert outcomes.outcome(_turn(**restart), _sig(errors=["claude exited 143"], has_text=True))["code"] == "restarted"
    o = outcomes.outcome(_turn(), _sig(errors=["claude exited 143"], has_text=True))
    assert o["code"] == "crashed" and "143" in o["detail"]
    # a known cause beats the restart reading
    assert outcomes.outcome(_turn(**restart), _sig(errors=["Claude usage limit reached"]))["code"] == "limit"
    # The bot's blocking path journals its failure as the result string and leaves the
    # turn running for boot recovery the same way.
    o = outcomes.outcome(_turn(**restart), _sig(has_result=True, result_text="❌ No output.\nclaude exited 143"))
    assert o["code"] == "restarted"


def test_the_error_classifiers():
    assert outcomes.outcome(_turn(), _sig(errors=["`claude` not found on PATH."]))["code"] == "auth"
    assert outcomes.outcome(_turn(), _sig(errors=["Claude usage limit reached"]))["code"] == "limit"
    assert outcomes.outcome(_turn(), _sig(errors=["API Error: 529 overloaded_error"]))["code"] == "overloaded"


def test_an_unrecognised_error_event_still_shows_its_message():
    """An `error` event is not rendered anywhere else, so the badge carries it."""
    o = outcomes.outcome(_turn(), _sig(errors=["boom: the thing broke"]))
    assert o["code"] == "crashed"
    assert "boom" in o["detail"]


def test_old_cli_rejected_by_the_api_reads_as_outdated_not_out_of_context():
    """2026-09-22, verbatim. It starts "Prompt is too long", so it used to be
    labelled OUT OF CONTEXT, which says to compact, and compacting is the call
    the API rejected. What fixes it is `claude update`."""
    text = ("Prompt is too long · automatic compaction failed: API Error: 400 "
            "Claude Code 2.1.263 does not support this model; version 2.1.280 or "
            "newer is required. Run 'claude update', or update the Claude desktop "
            "app, then try again.")
    o = outcomes.outcome(_turn(elapsed=3, cost=0),
                         _sig(has_text=True, has_result=True, result_text=text))
    assert o["code"] == "outdated"


def test_stopped_empty_and_silent():
    assert outcomes.outcome(_turn(), _sig(stopped=True, has_text=True))["code"] == "stopped"   # not a failure to explain
    # 57 real turns: partial work, no answer.
    o = outcomes.outcome(_turn(elapsed=210, cost=6.23), _sig(has_text=True, has_result=True, result_empty=True))
    assert o["code"] == "empty"
    # 19 real turns: blank result, never spoke, nothing spent.
    o = outcomes.outcome(_turn(elapsed=0, cost=0), _sig(has_result=True, result_empty=True))
    assert o["code"] == "silent"


def test_every_error_turn_gets_a_label():
    """Whatever the shape, an error turn never renders blank again."""
    for sig in (_sig(), _sig(has_text=True), _sig(errors=["odd"]),
                _sig(has_result=True, result_empty=True),
                _sig(has_result=True, result_empty=True, has_text=True),
                _sig(stopped=True), _sig(errors=[""], has_result=True)):
        o = outcomes.outcome(_turn(), sig)
        assert o and o["code"] and o["label"] and o["detail"]


def test_an_agent_turn_its_missing_login_stopped_reads_signed_out():
    msg = ("Kimi Code needs a login. Press LOG IN on it under Settings ▸ Accounts ▸ Agents, "
           "or run once in a terminal: npx -y @moonshot-ai/kimi-code@2.4.1 login")
    o = outcomes.outcome({**_turn(), "runtime": "acp:kimi"}, _sig(errors=[msg]))
    assert (o["code"], o["label"], o["agent"]) == ("agent_login", "SIGNED OUT", "kimi")
    assert "Sign in" in o["detail"]
    # The same words on a Claude turn are not an agent's login.
    assert outcomes.outcome(_turn(), _sig(errors=[msg]))["code"] != "agent_login"


def test_a_credits_refusal_is_not_a_plain_limit():
    """credits_required reads like a limit, but no reset fixes it."""
    o = outcomes.outcome(_turn(elapsed=12), _sig(errors=["API Error: 429 usage limit"], credits=True))
    assert o["code"] == "credits" and o["label"] == "NEEDS CREDITS"
    o = outcomes.outcome(_turn(elapsed=12), _sig(errors=["API Error: Usage credits required for 1M context"]))
    assert o["code"] == "credits"
    o = outcomes.outcome(_turn(elapsed=12), _sig(errors=["You've hit your usage limit · resets 3pm"]))
    assert o["code"] == "limit"
