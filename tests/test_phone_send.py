"""The phone app's own client writes in an existing chat of this very desktop.

The app asks GET /local/send-target and sends with POST /local/send. Until 2027-01-01 no desktop had either: the
app's checks skipped every case that needed one, its mock answered for it, and the app told everybody to update to
a Mystical that didn't exist. Those checks are in no hook (bridge-tests), so a few of them run here, with every
change to the desktop: contract/projects/sendPlace.check.ts, the app's real client and controls, against
contract/projects/real_send.py, this checkout's node port gate, routes and runner. The agent is a child that writes
down where it was started. The rest of that file is the phone's own to run.

Needs Node as the app does, and nothing installed: these files import no package.
"""

import os
import re
import shutil
import subprocess

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CASES = {
    "P00": "this checkout has the desktop's half",
    "P01": "an existing chat, a worktree chat, a chat on a third machine: once, in the place shown",
    "P05": "the third machine is older, away, or never had the chat: said before, nothing sent",
    "P07": "a busy chat: nothing sent, put in line or taken as an answer",
    "P11": "the phone's access is gone, or the chat is a copy: nothing sent",
    "P13": "a phone at the lowest level: its own chat, with no folder told",
}


def _node():
    node = shutil.which("node")
    if not node:
        return None
    said = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=30).stdout
    at = re.match(r"v(\d+)\.(\d+)", said)
    return node if at and (int(at[1]), int(at[2])) >= (22, 18) else None      # runs .ts as it is


def test_the_phones_client_sends_in_an_existing_chat_here():
    node = _node()
    if not node:
        pytest.skip("needs Node 22.18 or newer")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("MYSTICAL_DESKTOP", "NODE_"))}
    out = subprocess.run([node, "--import", "./shared/themes/extless.mjs", "--test", "--test-reporter=tap",
                          f"--test-name-pattern=^({'|'.join(CASES)}) ", "contract/projects/sendPlace.check.ts"],
                         cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
    said = out.stdout + out.stderr
    passed = {m[1] for m in re.finditer(r"^\s*ok \d+ - (P\d\d) (?!.*# SKIP)", out.stdout, re.M)}
    assert out.returncode == 0 and passed == set(CASES), said[-6000:]


@pytest.mark.parametrize("sub", ["send-target", "send"])
def test_the_port_lets_every_level_ask(sub):
    from bridge import node_peer
    method = "GET" if sub == "send-target" else "POST"
    assert all(node_peer.allowed(level, method, sub) for level in ("run", "work", "admin"))
    assert not node_peer.allowed("run", "POST", "send/queue")
