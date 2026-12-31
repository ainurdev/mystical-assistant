"""A stand-in for ElevenLabs on loopback: the token endpoint, the realtime socket, the batch
endpoint and the subscription read. For the tests and for driving the dashboard by hand:

    python3 tests/fake_elevenlabs.py 8799 "Fix the login page." "Then run the tests."

Written from their docs (read 2026-12-31), so it proves our half against what those pages say, not
against the service. The words it "hears" are its arguments: each comes as growing partials, then
committed. `fail` (POST /fail {"token": .., "ws": .., "batch": ..}) makes one endpoint refuse,
and "says" in it changes the words. Asked to edit (transcript_edit), it answers what `edits` has for a text
and else the text itself; "edit" in `fail` makes that go wrong: refuse, error, none, or a text to give back.
"""

import base64
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from bridge import wsutil  # noqa: E402

GOOD = "sk_fake_0123456789abcdef0123456789abcdef"

REFUSALS = {       # REST answers in their documented shape, echoing the key as a careless server might
    "bad_key": (401, {"detail": {"type": "authentication_error", "code": "invalid_api_key", "message": "bad {key}"}}),
    "no_permission": (401, {"detail": {"status": "missing_permissions", "message": "{key} lacks speech_to_text"}}),
    "no_permission_403": (403, {"detail": {"type": "authorization_error", "code": "insufficient_permissions"}}),
    "no_credit": (402, {"detail": {"type": "payment_required", "code": "insufficient_credits"}}),
    "busy": (429, {"detail": {"type": "rate_limit_error", "code": "concurrent_limit_exceeded"}}),
    "odd": (500, {"detail": "{key} exploded"}),
}


class Fake(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port=0, says=("Hello there.",), good=GOOD):
        super().__init__(("127.0.0.1", port), _H)
        self.says, self.fail, self.language = list(says), {}, "en"
        self.tokens, self.asked, self.batches, self.sockets = {}, [], [], []
        self.edits = {}
        self.length = None         # audio_duration_secs, where it says one
        self.good = good           # the one key it takes: another machine's has its own
        self.pace = 0.35           # seconds of audio per partial word
        self.url = f"http://127.0.0.1:{self.server_address[1]}"

    def edit(self, text):
        return self.edits.get(text, text) if self.fail.get("edit") is None else self.fail["edit"]

    def run(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()
        return self


class _H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _out(self, code, obj):
        raw = json.dumps(obj).replace("{key}", self.headers.get("xi-api-key") or "").encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _refused(self, what):
        f = self.server.fail.get(what)
        if f == "hang_up":
            self.close_connection = True
            self.connection.close()
            return True
        if f and f.startswith("redirect:"):
            self.send_response(302)
            self.send_header("Location", f[9:])
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        if not f and self.headers.get("xi-api-key") != self.server.good:
            f = "bad_key"
        if f:
            self._out(*REFUSALS[f])
        return bool(f)

    def do_POST(self):
        s, u = self.server, urlparse(self.path)
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if u.path == "/fail":
            s.fail = json.loads(body)
            s.says = s.fail.pop("says", s.says)
            s.edits = s.fail.pop("edits", s.edits)
            return self._out(200, {})
        s.asked.append((u.path, parse_qs(u.query), dict(self.headers)))
        if u.path == "/v1/single-use-token/realtime_scribe":
            if self._refused("token"):
                return None
            t = f"sutkn_{len(s.tokens)}"
            s.tokens[t] = float((parse_qs(u.query).get("max_session_duration_seconds") or ["900"])[0])
            return self._out(200, {"token": t})
        if u.path == "/v1/speech-to-text":
            s.batches.append(body)
            time.sleep(float(s.fail.get("batch_wait") or 0))
            if self._refused("batch"):
                return None
            out, how = {"language_code": s.language, "text": " ".join(s.says), "words": []}, s.fail.get("edit")
            if s.length is not None:
                out["audio_duration_secs"] = s.length
            if b'name="transcript_edit"' in body:
                if how == "refuse":
                    return self._out(422, {"detail": "transcript_edit"})
                if how == "error":
                    out["edited_transcript"] = {"kind": "error", "error_type": "edit_failed", "message": "no"}
                elif how != "none":
                    out["edited_transcript"] = {"kind": "transcript", "text": out["text"], "edited_text": s.edit(out["text"])}
            return self._out(200, out)
        return self._out(404, {})

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/v1/user/subscription":
            return None if self._refused("account") else self._out(200, {
                "tier": "free", "character_count": 1200, "character_limit": 10000, "next_character_count_reset_unix": 1799000000})
        if u.path != "/v1/speech-to-text/realtime":
            return self._out(404, {})
        return self._ws(parse_qs(u.query))

    def _ws(self, q):
        s = self.server
        self.close_connection = True
        limit = s.tokens.pop((q.get("token") or [""])[0], None)     # used once
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", wsutil.accept_key(self.headers["Sec-WebSocket-Key"]))
        self.end_headers()
        sock = {"query": q, "seconds": 0.0, "started": time.time()}
        s.sockets.append(sock)

        turn = threading.Lock()              # a late edit is said from its own thread

        def say(kind, **kw):
            with turn:
                self.wfile.write(wsutil.encode_frame(json.dumps({"message_type": kind, **kw}).encode(), wsutil.OP_TEXT))
                self.wfile.flush()

        def late(text):
            try:
                say("edited_transcript", text=text, edited_text=s.edit(text))
            except (OSError, ValueError):
                pass                         # hung up meanwhile

        def close():
            self.wfile.write(wsutil.encode_frame(b"\x03\xe8", wsutil.OP_CLOSE))
            self.wfile.flush()
        try:
            if limit is None or s.fail.get("ws"):
                say(s.fail.get("ws") or "auth_error", error="no")
                return close()
            edit = q.get("transcript_edit")
            if edit and s.fail.get("edit") == "refuse":
                say("invalid_request", error="transcript_edit")
                return close()

            def settle(text):
                say("committed_transcript", text=text)
                if edit and text and s.fail.get("edit") not in ("none", "error"):
                    wait = float(s.fail.get("edit_wait") or 0)
                    if wait:                 # what comes after doesn't wait for it, as on the service
                        threading.Timer(wait, late, [text]).start()
                    else:
                        late(text)
            say("session_started", session_id="x", config={})
            words, shown, seg = [w.split() for w in s.says], 0, 0
            while (f := wsutil.decode_frame(self.rfile)) is not None:
                if f[0] == wsutil.OP_CLOSE:
                    return close()
                if f[0] != wsutil.OP_TEXT:
                    continue
                m = json.loads(f[1])
                sock["seconds"] += len(base64.b64decode(m["audio_base_64"])) / 2 / m["sample_rate"]
                if s.fail.get("drop") and sock["seconds"] > float(s.fail["drop"]):
                    self.connection.close()                          # the line goes dead
                    return None
                if sock["seconds"] > limit + 0.5:
                    say("session_time_limit_exceeded", error="Maximum session time has been reached.")
                    return close()
                due = int(sock["seconds"] / s.pace)
                while seg < len(words) and shown < due:
                    shown += 1
                    n = shown - sum(len(w) + 2 for w in words[:seg])
                    if n > len(words[seg]) + 1:                      # a breath, then it is settled
                        settle(" ".join(words[seg]))
                        seg += 1
                    elif 0 < n <= len(words[seg]):
                        say("partial_transcript", text=" ".join(words[seg][:n]).lower().rstrip("."))
                if m.get("commit"):
                    n = shown - sum(len(w) + 2 for w in words[:seg])
                    said = " ".join(words[seg][:n]) if seg < len(words) and n > 0 else ""
                    if not s.fail.get("mute_commit"):
                        settle(said)
                    seg += 1 if said else 0
        except (OSError, ValueError):
            return None


if __name__ == "__main__":
    f = Fake(int(sys.argv[1]), sys.argv[2:] or ("Hello there.",))
    print(f.url, GOOD, flush=True)
    f.serve_forever()
