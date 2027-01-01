---
name: bridge-tests
description: Use when a test in this repo is red, flaky or hangs, before deciding it isn't your change, when checking that the fix for a busy-machine failure holds — and when writing a test that needs environment variables or touches bridge.config, or when a change may need the phone app's checks. Lists the tests known to fail only on a busy machine or to hang on macOS, and why test env is pinned in conftest.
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

## Known to hang on macOS

- `tests/test_device_setup.py::test_a_wall_the_hidden_user_gets_through_comes_down_and_set_up_fails_closed[8787]`
  hung the suite twice on 2026-10-20. Cause not found, and the test opens no port.
  `--deselect` it (pre-push does, on Darwin).

When you add to or clear one of these lists, change `.githooks/pre-push`'s `deselect` with it.

## Reproduce it, fix it, confirm it

1. Put a `sleep` at the exact spot your hypothesis names. The test now fails every time; if it
   still passes, the hypothesis is wrong.
2. Fix it with the sleep still in: the test passes. Take the sleep out.
3. Confirm under load with `loadtest.py` beside this file (usage: `--help`): every run green.

A port a test took, closed and then used is a common cause: a parallel test can be given it in
between. Keep the socket: bound and never listening for "nothing answers here" (the `dead` fixture
in `tests/test_node_access.py`), or `tests/held_dash.py` for a second bridge's dashboard.

## A push remembers what passed

`.githooks/pre-push` keeps the trees that passed in `<git dir>/mystical-prepush` for a day, so a
reworded commit pushes at once. Delete that folder to run its checks again.

When the backend tests fail it keeps pytest's full output in `<git dir>/mystical-prepush-failed`
(the last five) and prints the path. Read that before you run a flaky test again: it may not fail
a second time.

## The phone app's checks

They are separate from pytest and the two web apps' `npm run check`, and no hook or CI job runs them:
a push that changes `mobile/` is held to the desktop's checks only.
One exception: `tests/test_phone_send.py` runs the phone's own client against this checkout's node port and
runner (writing in an existing chat), so a desktop without its half of that is red. It skips without Node 22.18.
Run what your change touches, once it's finished:

| You changed | Run | Needs |
|---|---|---|
| A dashboard route, run event or card | `python3 -B contract/parity/check.py`, from the repo root | Python only |
| A device's access level, or a limit, mode or effort `shared/node` copies | `python3 -B contract/backend_check.py`, from the repo root | Python only |
| The dashboard's themes (`lib/theme.ts`) | `node shared/themes/generate.mjs --check`, from the repo root; without `--check` it writes the phone's copy | Node only |
| `mobile/`, `shared/` or `contract/` | `npm run check`, in `mobile/` | `npm ci` there once |
| What a release bundles: `mobile/index.ts`, sample data, native modules, dependencies | `npm run check:production`, in `mobile/` | the same |

- Any other web change needs none of these and no mobile install, only its own web check, unless
  a phone check reads the file you changed (last point).
- The parity check can't see a new button, field or state, nor the Mini App's own routes.
  Those need your own look (the checklist in **bridge-feature-slice**).
- In a Mystical session run them with `run_checks`. Emulator runs are for a change that needs a
  device to show, and are described in `mobile/README.md`.
- `npm run check` also compares some wording and code of the bridge and the dashboard with what
  the phone copied (`grep -rl 'bridge/' --include='*.check.ts' contract shared mobile/src`). The
  desktop's own checks can't see that drift, so run it when you change a file named there.

## Environment in tests

`bridge/config.py` reads every setting at import and freezes it into module constants.
`tests/conftest.py` pins the environment **before** the first `bridge` import, so tests
never run against the real `~/.bridge_state` DB, accounts or chat-id allow-list.

- A value the whole suite needs: add it in conftest, above its first bridge import.
- A value one test needs: `monkeypatch.setenv` inside the test, then reload what read it.
- Never set `os.environ` in a test module's preamble. `tests/test_conventions.py` fails a
  new one; older modules are listed in its `ENV_AT_IMPORT_BASELINE`, which may only shrink.
