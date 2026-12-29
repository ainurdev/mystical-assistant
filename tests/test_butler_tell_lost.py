"""A message to a task on another machine whose answer is lost has 0 or 1 effects, never 2 (butler.tell,
node_run's RemoteJob.steer). The board's handlers, the queue, the turn's own steer and the signed request are the
real ones, down to the socket: that is a stand-in, and so is the machine behind it. Everything is invented."""

import json

import pytest

from bridge import butler, node_client, node_run, node_trust, runner
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import ROW, bare, went  # noqa: F401
from tests.test_butler_one_hop import _peers  # noqa: F401
from tests.test_butler_reply_access import FAR, call, job_for, put, w  # noqa: F401
from tests.test_butler_tell import free, q, started  # noqa: F401

REAL = {"api": node_client.api, "call": node_client.call, "call_json": node_client.call_json}
STEER = runner.steer                    # before tests/inert.py puts its stand-ins in
CERT = b"their certificate"


class Far:
    """The other machine: what it took, and how it (or the way there and back) fails."""
    def __init__(self, how):
        self.how, self.took, self.asked, self.cert = how, [], 0, CERT

    def dial(self, *a, **k):
        self.asked += 1
        if self.how == "offline":
            raise OSError("no route")
        return Sock(self)

    def answer(self, raw):
        body = json.loads(raw.split(b"\r\n\r\n", 1)[1])
        code = {"busy": 409, "not there": 404, "removed": 401, "its page is down": 502}.get(self.how, 200)
        if code == 200:
            self.took.append(body["text"] if "text" in body else body["prompt"])
        if self.how == "took it, then failed":
            code = 500
        out = json.dumps({"error": "no"} if code >= 400 else {"ok": True, "job_id": "rj"}).encode()
        if self.how == "took it, answer lost":
            return b""
        head = f"HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {len(out)}\r\n\r\n".encode()
        return head + (out[:3] if self.how == "took it, half an answer" else out)


class Sock:
    def __init__(self, far):
        self.far, self.sent = far, b""

    def getpeercert(self, binary_form=False):
        return self.far.cert

    def sendall(self, data):
        if self.far.how == "cut while sending" and self.sent:
            raise OSError("reset")
        self.sent += bytes(data)

    def makefile(self, *a, **k):
        import io
        return io.BytesIO(self.far.answer(self.sent))

    def close(self):
        pass


@pytest.fixture
def far(w, monkeypatch):  # noqa: F811
    d = json.loads(w.file.read_text())
    d["remotes"][0]["fingerprint"] = node_trust.fingerprint_der(CERT)
    w.file.write_text(json.dumps(d))
    out = Far("")
    for name, fn in REAL.items():
        monkeypatch.setattr(node_client, name, fn)
    monkeypatch.setattr(node_client, "_dial", out.dial)
    return out


# how it goes -> (what the other machine took, what the sender hears)
HOWS = {"": (1, "told"), "offline": (0, "queued"), "another certificate": (0, "queued"), "busy": (0, "queued"),
        "not there": (0, "queued"), "removed": (0, "queued"), "its page is down": (0, "unknown"),
        "cut while sending": (0, "unknown"), "took it, answer lost": (1, "unknown"),
        "took it, half an answer": (1, "unknown"), "took it, then failed": (1, "unknown")}


@pytest.mark.parametrize("who", [None, "admin", "agent"])
@pytest.mark.parametrize("how", HOWS)
def test_a_message_has_no_more_than_one_effect(how, who, far, q, monkeypatch):  # noqa: F811
    took, heard = HOWS[how]
    b = bare()
    t = started(b, ROW)
    j = job_for(t["session"], cls=node_run._job_class(), node=FAR)
    j.pending, j.remote_job = [], "rj"
    monkeypatch.setattr(runner, "steer", STEER)
    q.busy, far.how = True, how
    if how == "another certificate":
        far.cert = b"someone else"
    now = butler.task(t["id"])
    code, got = 200, {}
    if who == "agent":
        try:
            got = {"said": butler.tool(b.s, "butler_tell", {"task": t["id"], "text": "NEW"})}
        except butler.Unsure as e:
            code, got = 504, {"error": str(e), "unknown": True}
    else:
        got, code = call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": t["id"], "text": "NEW"}, who)
    assert len(far.took) == took and far.asked == 1
    rows = q.q.snapshot(t["session"])["items"]
    shown = [c[0] for c in q.cards if "NEW" in c[1]]
    if heard == "unknown":
        assert (got, code) == ({"error": butler.UNSURE, "unknown": True}, 504)
        assert rows == [] and shown == ["unsure"] and q.cards[-1][2]["error"] == butler.UNSURE
        assert butler.task(t["id"]) == now
    else:
        assert code == 200 and got["said"].startswith("Queued" if heard == "queued" else "Told")
        assert len(rows) == (heard == "queued") and shown == (["held"] if rows else ["sent"])
    j.status, far.how, far.cert = "done", "", CERT
    free(q, t["session"])                       # its turn ends, and the machine is there again
    assert len(far.took) + len(q.ran) == (1 if heard == "queued" else took) and far.asked == 1


@pytest.mark.parametrize("how", HOWS)
def test_so_does_one_for_a_butler_that_lives_there(how, far, q):  # noqa: F811
    took, heard = HOWS[how]
    b = bare()
    put(b.s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: "theirs"}}))
    far.how = how
    if how == "another certificate":
        far.cert = b"someone else"
    got, code = call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": "1", "text": "NEW"})
    assert len(far.took) == took and far.asked == 1 and not q.ran
    if heard == "unknown":
        assert (got, code) == ({"error": butler.UNSURE, "unknown": True, "node": "arda"}, 504)
    else:
        assert "unknown" not in got and code == {"": 200, "offline": 503, "another certificate": 495, "busy": 409,
                                                 "not there": 404, "removed": 401}[how]


@pytest.mark.parametrize("how", [h for h, (_, heard) in HOWS.items() if heard == "unknown"])
def test_a_first_turn_there_isnt_asked_for_twice(how, far, q):  # noqa: F811
    """The queue's own way there: a turn of its own (node_run._post_run)."""
    b = bare()
    t = started(b, ROW)
    j = job_for(t["session"], cls=node_run._job_class(), node=FAR)
    far.how = how
    with pytest.raises(node_client.NodeError):
        node_run._post_run(j, {"prompt": "NEW"})
    assert len(far.took) == HOWS[how][0] and far.asked == 1


def test_the_other_senders_still_read_it_as_not_taken(far, monkeypatch):
    """A queue item of yours, a lock's wake: runner.steer's third answer is false to them, as it was."""
    b = bare()
    j = job_for(b.kid, cls=node_run._job_class(), node=FAR)
    j.remote_job, far.how = "rj", "took it, answer lost"
    took = STEER(b.kid, "x")
    assert not took and took is not False and not j.said
