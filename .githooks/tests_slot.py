#!/usr/bin/env python3
"""pre-push's place in its Butler's `tests` line: `tests_slot.py acquire` waits for a slot,
`release` gives it back. Six pytest workers a push started past that limit, beside the checks
that kept to it, brought this Mac to a load of 77 (2026-12-27).

It asks as the agent does, with use_lock and the turn's own token (bridge/hook_dispatch.py's
environment). Nothing to wait for: a terminal, a chat no Butler owns, a name with no limit, a
bridge that doesn't answer. It never fails a push. A hook that is killed leaves its slot to the
end of the turn, which gives it back.
Only a Butler's tasks wait here. bin/suite-slot keeps every push's suite, whoever pushes, one at a time.
"""
import json
import os
import sys
import time
import urllib.request

ME = {"name": "tests", "key": "pre-push"}


def use_lock(action: str, **more) -> str:
    """What use_lock said; "" when there is nothing to ask, or it refused."""
    tok, url = os.environ.get("MYSTICAL_HOOK_TOKEN"), os.environ.get("MYSTICAL_HOOK_URL", "")
    if not tok or not url.endswith("/local/hook"):
        return ""
    body = {"method": "tools/call", "params": {"name": "use_lock", "arguments": {"action": action, **more}}}
    req = urllib.request.Request(url[:-len("hook")] + "gateway", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-Gateway-Token": tok})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            got = json.load(r)
        return "" if got.get("isError") else str(got["content"][0]["text"])
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return ""


def main(action: str) -> None:
    if action == "release":
        use_lock("release", **ME)
        return
    if any(line.startswith("tests:") and "you hold it" in line for line in use_lock("list").splitlines()):
        return              # the agent took it by hand for this push: a second one would wait on the first
    told = False
    while use_lock("acquire", what="pre-push checks", **ME).startswith("NOT acquired yet"):
        if not told:
            print("pre-push: waiting for a free `tests` slot (its Butler limits them)", file=sys.stderr, flush=True)
            told = True
        time.sleep(1)       # each ask waits up to 40 s in the bridge


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "")
