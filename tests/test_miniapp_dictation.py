"""The Mini App's voice routes: who may ask, what a recording made there asks ElevenLabs for,
and that neither the key nor a setting can be reached from a phone."""
import hashlib
import hmac
import json
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import pytest

from bridge import config, dictation as d
from bridge.miniapp import server as mini
from tests.fake_elevenlabs import GOOD
from tests.test_dictation import fake, pcm  # noqa: F401

ME = 555


def signed(uid=ME, token=None):
    p = {"auth_date": str(int(time.time())), "user": json.dumps({"id": uid})}
    secret = hmac.new(b"WebAppData", (token or config.TOKEN).encode(), hashlib.sha256).digest()
    p["hash"] = hmac.new(secret, "\n".join(f"{k}={p[k]}" for k in sorted(p)).encode(), hashlib.sha256).hexdigest()
    return urllib.parse.urlencode(p, quote_via=urllib.parse.quote)


@pytest.fixture
def ask(fake, monkeypatch):  # noqa: F811
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", {ME})
    srv = mini.ThreadingHTTPServer(("127.0.0.1", 0), mini.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def go(method, path, body=None, init=None):
        raw = body if isinstance(body, bytes) else None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{srv.server_address[1]}/api/dictation{path}", raw, method=method,
                                     headers={"X-Telegram-Init-Data": signed() if init is None else init})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                code, text = r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            code, text = e.code, e.read().decode()
        assert GOOD not in text and "key_hint" not in text and GOOD[-4:] not in text
        return code, json.loads(text)
    go.port = srv.server_address[1]
    yield go
    srv.shutdown()
    srv.server_close()


def test_the_round_trip(ask, fake):  # noqa: F811
    code, got = ask("GET", "")
    assert code == 200 and got["key_set"] is True and got == json.loads(json.dumps(d.state(private=False)))
    code, r = ask("POST", "/start", {"clean": True})
    assert code == 200 and r["max_seconds"] == 300
    assert d.usage()["today"]["held"] == 300
    code, out = ask("POST", f"/transcribe?id={r['id']}&clean=1", pcm(2))
    assert (code, out["text"], out["usage"]["today"]) == (200, "Hello there.", d.usage()["today"])
    assert (out["usage"]["today"]["seconds"], out["usage"]["today"]["held"]) == (2, 0)
    # Another window takes a sleeping one for gone: the words stay for it, at no second price.
    assert ask("POST", "/finish", {"id": r["id"], "seconds": 0, "left": True})[0] == 200
    assert ask("POST", f"/transcribe?id={r['id']}&clean=1", pcm(2))[1]["text"] == "Hello there." and len(fake.batches) == 1
    code, out = ask("POST", "/finish", {"id": r["id"], "seconds": 0})
    assert code == 200 and out["usage"]["today"]["seconds"] == 2, "its end counts nothing twice"
    assert ask("POST", f"/transcribe?id={r['id']}&clean=1", pcm(2))[1]["code"] == "done"


def test_it_is_always_batch_and_leaves_the_live_setting_alone(ask, fake):  # noqa: F811
    assert d.settings()["live"] is True
    r = ask("POST", "/start", {"live": True, "how": {"live": True}, "as": {"live": True}})[1]
    assert r["mode"] == "batch" and "url" not in r
    assert d.settings()["live"] is True and not fake.tokens


def test_hesitations_clean_up_and_language_follow_the_saved_settings(ask, fake):  # noqa: F811
    fake.says = ["Uh, fix the page."]
    fake.edits = {"Uh, fix the page.": "Fix the page."}

    def said():
        r = ask("POST", "/start", {"clean": True, "edit": True})[1]
        return ask("POST", f"/transcribe?id={r['id']}&clean=1", pcm(2))[1], fake.batches[-1]
    out, sent = said()
    assert out["text"] == "Fix the page." and "edited" not in out
    assert b'name="no_verbatim"' in sent and b'name="transcript_edit"' not in sent
    d.save({"leave_out_fillers": False, "clean_up": True, "language": "en", "vocabulary": ["Rivendell"]})
    out, sent = said()
    assert (out["text"], out["edited"]) == ("Uh, fix the page.", "Fix the page.")
    assert b'name="no_verbatim"' not in sent and b'name="transcript_edit"' in sent
    assert b'name="language_code"\r\n\r\nen' in sent and b"Rivendell" in sent


def test_only_a_signed_and_allowed_user_gets_anything(ask, fake):  # noqa: F811
    for init in ("", signed(uid=777), signed(token="99:other")):
        for method, path, body in (("GET", "", None), ("POST", "/start", {}), ("POST", "/finish", {}),
                                   ("POST", "/transcribe?id=x", pcm(1))):
            assert ask(method, path, body, init) == (401, {"error": "unauthorized"})
    assert d.usage()["today"]["held"] == 0 and not fake.asked


def test_no_route_touches_the_key_or_a_setting(ask):
    before = d._read()
    for method, path, body in (("POST", "", {"set": {"live": False}}), ("POST", "/key", {"key": None}), ("POST", "/test", {}),
                               ("GET", "/account", None), ("GET", "/nodes", None)):
        assert ask(method, path, body)[0] == 404
    assert d._read() == before


@pytest.mark.parametrize("length", [str((d.LENT_S + 2) * d.BYTES_PER_S), "99999999999", "0", "-5", "many", None])
def test_a_body_of_a_wrong_size_is_refused_before_it_is_read(ask, fake, length):  # noqa: F811
    with socket.create_connection(("127.0.0.1", ask.port), timeout=5) as s:
        size = "" if length is None else f"Content-Length: {length}\r\n"
        s.sendall(f"POST /api/dictation/transcribe?id=x HTTP/1.1\r\nHost: x\r\nX-Telegram-Init-Data: {signed()}\r\n{size}\r\n".encode())
        got = b""
        while chunk := s.recv(65536):       # not one byte of the body was sent, and it answers and hangs up
            got += chunk
    assert b" 413 " in got.split(b"\r\n")[0] and b"too_long" in got
    assert not fake.batches


def test_sound_that_was_cut_off_on_the_way_is_not_sent_on(ask, fake):  # noqa: F811
    r = ask("POST", "/start", {})[1]
    with socket.create_connection(("127.0.0.1", ask.port), timeout=5) as s:
        s.sendall(f"POST /api/dictation/transcribe?id={r['id']} HTTP/1.1\r\nHost: x\r\nX-Telegram-Init-Data: {signed()}\r\n"
                  f"Content-Length: {4 * d.BYTES_PER_S}\r\n\r\n".encode() + pcm(1))
        s.shutdown(socket.SHUT_WR)
        got = b""
        while chunk := s.recv(65536):
            got += chunk
    assert b'"cut"' in got and not fake.batches
    assert ask("POST", f"/transcribe?id={r['id']}", pcm(4))[1]["text"] == "Hello there.", "the same one can be sent again"


def test_a_refused_one_says_why_and_can_be_sent_again(ask, fake):  # noqa: F811
    r = ask("POST", "/start", {})[1]
    fake.fail = {"batch": "no_credit"}
    code, out = ask("POST", f"/transcribe?id={r['id']}", pcm(2))
    assert (code, out["code"]) == (402, "no_credit")
    fake.fail = {}
    assert ask("POST", f"/transcribe?id={r['id']}", pcm(2))[0] == 200
    assert d.usage()["today"]["seconds"] == 2


def test_no_key_off_and_a_reached_limit_say_so(ask):
    d.save({"daily_minutes": 1})
    held = [ask("POST", "/start", {})[1]["id"]]
    code, out = ask("POST", "/start", {})
    assert (code, out["code"], out["limit"]) == (429, "limit", "daily")
    assert ask("POST", "/finish", {"id": held[0], "seconds": 0})[1]["usage"]["today"]["held"] == 0
    d.save({"enabled": False})
    assert ask("POST", "/start", {})[1]["code"] == "off"
    d.save({"enabled": True})
    d.set_key(None)
    assert ask("POST", "/start", {})[1]["code"] == "no_key"
    assert ask("GET", "")[1]["key_set"] is False


def test_the_page_names_the_recording_so_a_lost_answer_can_still_be_ended(ask):
    rid = "ab" * 16
    assert ask("POST", "/start", {"id": rid})[1]["id"] == rid
    assert ask("POST", "/start", {"id": rid})[0] == 400
    for bad in (7, ["x"], "short"):
        assert ask("POST", "/start", {"id": bad})[0] == 400
    assert ask("POST", "/finish", {"id": rid, "seconds": 0})[1]["usage"]["today"]["held"] == 0
    assert ask("POST", "/finish", {"id": "cd" * 16, "seconds": 0})[1]["code"] == "gone"
    for body in ([], "x", 3):
        assert ask("POST", "/start", body)[0] == 400


def test_one_recording_is_no_longer_than_an_upload_through_the_tunnel_can_be(ask):
    d.save({"max_seconds": None, "daily_minutes": None, "monthly_minutes": None})
    assert ask("POST", "/start", {})[1]["max_seconds"] == d.LENT_S
