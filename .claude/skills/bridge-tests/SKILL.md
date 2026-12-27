---
name: bridge-tests
description: Use when a test in this repo is red, flaky or hangs, before deciding it isn't your change, when confirming that a failure comes from a busy machine or that its fix holds — and when writing a test that needs environment variables or touches bridge.config. Lists the tests known to fail only on a busy machine or to hang on macOS, and why test env is pinned in conftest.
user-invocable: true
---

# Red, flaky or hung tests

**Anything red is your change**, on macOS too, with one check first: run the red test
alone (`python3 -m pytest 'tests/test_x.py::test_name' -q`). If it passes alone and is on
the list below, it's the machine. Otherwise it's you.

## Known to fail only when the machine is busy

Both time real threads; both pass alone. `.githooks/pre-push` deselects them.

- `tests/test_rivendell_channel.py::test_a_question_nobody_answers_fails_the_run`
- `tests/test_logostyle.py::test_a_failed_call_says_why_and_keeps_what_landed`

## Reproduce it, fix it, confirm it

1. Put a `sleep` at the exact spot your hypothesis names. The test now fails every time; if it
   still passes, the hypothesis is wrong.
2. Fix it with the sleep still in: the test passes. Take the sleep out.
3. Confirm under load with `loadtest.py` beside this file (usage: `--help`): every run green.

## Known to hang on macOS

- `tests/test_device_setup.py::test_a_wall_the_hidden_user_gets_through_comes_down_and_set_up_fails_closed[8787]`
  hung the suite twice on 2026-10-20. Cause not found, and the test opens no port.
  `--deselect` it (pre-push does, on Darwin).

When you add to or clear one of these lists, change `.githooks/pre-push`'s `deselect` with it.

## A push remembers what passed

`.githooks/pre-push` keeps the trees that passed in `<git dir>/mystical-prepush` for a day, so a
reworded commit pushes at once. Delete that folder to run its checks again.

## Environment in tests

`bridge/config.py` reads every setting at import and freezes it into module constants.
`tests/conftest.py` pins the environment **before** the first `bridge` import, so tests
never run against the real `~/.bridge_state` DB, accounts or chat-id allow-list.

- A value the whole suite needs: add it in conftest, above its first bridge import.
- A value one test needs: `monkeypatch.setenv` inside the test, then reload what read it.
- Never set `os.environ` in a test module's preamble. `tests/test_conventions.py` fails a
  new one; older modules are listed in its `ENV_AT_IMPORT_BASELINE`, which may only shrink.
