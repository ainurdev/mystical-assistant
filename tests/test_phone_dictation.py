"""The phone app's own voice code against this bridge: contract/dictation/real.ts runs the message
box's microphone over a paired node port, a real machine in another process, with a fake ElevenLabs
that takes only that machine's key. The phone's mocks (contract/dictation) were written by the same
hand as the phone, so only this shows that the two halves agree."""
import json
import os
import shutil
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from bridge import config, node_client
from tests.test_dictation import fake  # noqa: F401 - a fixture
from tests.test_dictation_node import ARDAS, arda, used  # noqa: F401 - a fixture
from tests.test_node_access import _join

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="the phone's code runs in Node")


@pytest.fixture
def phone(arda):  # noqa: F811
    """Paired at full access. `run` holds the microphone and lets go; `passed` is all that reached the phone."""
    _join(arda, "lan", manage=True)
    passed = []

    class Way(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _go(self):
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            path, _, query = self.path.partition("?")
            status, body, _ = node_client.call(arda.id, self.command, path, raw, query=query)
            passed.append((self.command, path, status, body.decode()))
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        do_GET = do_POST = _go

    way = ThreadingHTTPServer(("127.0.0.1", 0), Way)
    threading.Thread(target=way.serve_forever, daemon=True).start()
    chat = arda.do(f"__import__('bridge.store', fromlist=['x']).create_session({config.DASH_CHAT_ID}, '/p', origin='dashboard')['id']")

    def run():
        r = subprocess.run(["node", "--import", "./shared/themes/extless.mjs", "contract/dictation/real.ts",
                            f"http://127.0.0.1:{way.server_address[1]}", chat],
                           cwd=ROOT, capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, r.stderr[-2000:]
        return json.loads(r.stdout)
    run.passed = passed
    yield run
    way.shutdown()


def test_the_words_come_live_and_the_key_stays_there(arda, phone):  # noqa: F811
    arda.el.says = ["Fix the, uh, login page.", "Then run the tests."]
    got = phone()
    assert got["draft"].startswith("Typed first. Fix the login page."), got
    assert len(got["shown"]) > 2 and got["sent"] == [] and got["stage"] == "off" and got["open"] == ["{}"]
    assert used(arda)["held"] == 0 and used(arda)["seconds"] > 0
    assert [p[1].rsplit("/", 1)[1] for p in phone.passed if p[0] == "POST"] == ["start", "finish"]
    assert ARDAS not in json.dumps(phone.passed)


def test_written_out_afterwards_the_sound_goes_through_the_computer(arda, phone):  # noqa: F811
    arda.py("save({'live': False})")
    arda.el.says = ["Fix the login page."]
    got = phone()
    assert got["draft"] == "Typed first. Fix the login page.", got
    assert len(arda.el.batches) == 1 and not arda.el.sockets and used(arda)["held"] == 0
    assert ARDAS not in json.dumps(phone.passed)


def test_cleaned_up_first_and_only_then_sent(arda, phone):  # noqa: F811
    arda.py("save({'clean_up': True, 'auto_send': True})")
    arda.el.says = ["fix login page thing."]
    arda.el.edits = {"fix login page thing.": "Fix the login page."}
    got = phone()
    assert len(got["sent"]) == 1 and got["sent"][0].startswith("Typed first. Fix the login page."), got


def test_a_limit_that_is_used_up_is_said_and_nothing_records(arda, phone):  # noqa: F811
    arda.py("_hold('live', False, {'monthly_minutes': None, 'daily_minutes': 30, 'max_seconds': 1799})")
    got = phone()
    assert got["draft"] == "Typed first." and "limit for today" in (got["strip"] or ""), got
    assert not arda.el.sockets
