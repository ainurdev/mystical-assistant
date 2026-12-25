"""What the bridge's own code answers about team shares, kept in answers.json beside this.

    python3 -B contract/teamShares/real_answers.py <a checkout at 89bc66d1>          compare
    python3 -B contract/teamShares/real_answers.py <a checkout at 89bc66d1> --write  record

It runs the first part of contract/real_answers.py as it stands, so the same is real (the level
check, whose chat it is, the routes, the store) and the same isn't (the signature, the agent).
bridge/team.py packs, receives, folds and lists for real. Rivendell isn't there: a stand-in
answers its two lists and hands over the files, and a connection to anywhere raises. Nothing
is sent: `send` is only ever asked to wait for a turn, which writes a line in the temp folder,
and the thread that would send it never starts. People, chats and texts are invented.
"""
import gzip
import json
import os
import re
import sys
import threading

here = os.path.dirname(os.path.abspath(__file__))
front = os.path.join(os.path.dirname(here), "real_answers.py")
with open(front, encoding="utf-8") as f:
    exec(compile(f.read().split("# ── the core #63")[0], front, "exec"))  # noqa: S102 - our own file, up to its first question
from bridge import integrations, notices, team  # noqa: E402

shop = os.path.join(base, "shop")
SAM, SAM2, ALEX = ({"id": f"{n * 8}-{n * 4}-4{n * 3}-8{n * 3}-{n * 12}", "name": name} for n, name in (("a", "Sam Lee"), ("b", "Sam Lee"), ("c", "Alex Kim")))
ME = {"id": "d" * 8, "name": "You"}
stamps, calls, down = [], [], [False]


class Rivendell:
    """Stands where a connection would: two lists, and nothing it is told goes anywhere."""
    id = "sample"
    roster = [{**p, "avatarUrl": "https://pictures.example.com/x.png", "online": p is SAM, "lastSeenAt": "2026-12-25T07:50:00.000Z", "device": None} for p in (SAM, SAM2, ALEX)]
    outbox: list = []

    def _api(self, path, body=None):
        calls.append(f"{'GET' if body is None else 'POST'} {path}")
        if down[0]:
            raise OSError("no way there")
        if body is not None:
            stamps.append(path)
            return {}
        return self.roster if path == "/plugin/teammates" else self.outbox if "box=out" in path else []

    def _deliver_telegram(self, *_a): raise AssertionError("nothing goes to Telegram")


riv = Rivendell()
files: dict = {}
team._client = lambda iid=None: riv
team._download = lambda worker, share, f, cap: files[f["id"]]
team._start_queue = lambda: None
notices.emit = lambda *a, **k: None
notices.telegram_ok = lambda *a, **k: False


def fresh():
    team._cache.clear()


def turn(prompt, at, *events, **more):
    return {"prompt": prompt, "at": at, "model": "claude-opus-5-5", "effort": None, "status": "done", "attachments": [], "events": list(events), **more}


PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
T = 1766640000.0


def arrives(share, frm, kind, title, sent, *, turns=(), note="", thread=None, earlier=None, name=None, data=b"", pics=(), **meta):
    fs = []
    if kind == "session":
        files[f"{share}-t"] = gzip.compress(json.dumps({"v": 1, "title": title, "turns": list(turns), **({"earlier": earlier} if earlier else {})}).encode())
        fs = [{"id": f"{share}-t", "role": "transcript", "name": "transcript.json.gz", "bytes": 900}]
        for p in pics:
            pid = f"{share}-{p.split('.')[0]}"      # an id with a dot is refused, and the picture with it
            files[pid] = PNG
            fs.append({"id": pid, "role": "picture", "name": p, "bytes": len(PNG)})
        meta = {"project": "/kiln", "repo": "sample/kiln", "branch": "main", "turns": len(turns), "pictures": len(pics), "code": False, "thread": thread, **meta}
    else:
        files[f"{share}-f"] = data
        fs = [{"id": f"{share}-f", "role": kind, "name": name, "bytes": len(data)}]
        meta = {"name": name, "bytes": len(data)}
    team.on_share(riv, {"id": share, "kind": kind, "title": title, "note": note, "from": frm, "sentAt": sent, "expiresAt": None, "meta": meta, "files": fs})


# ── a phone at each level, before anything came ─────────────────────────────
ask("the list, Rivendell not installed", "GET", "rivendell/team")
integrations.installed = lambda owner: True
for level in ("run", "work", "admin"):
    ask(f"the list, at {level}", "GET", "rivendell/team", None, level)

# ── what comes in ───────────────────────────────────────────────────────────
t1 = turn("Why is the kiln cold?", T, {"type": "thinking", "ms": 900, "text": "The probe first."}, {"type": "tool", "id": "a1", "name": "Bash", "summary": "cat kiln.log", "detail": "cat kiln.log"},
          {"type": "tool_done", "id": "a1", "ms": 20, "output": "KILN_TOKEN=abc123", "is_error": False, "images": ["pic-1.png"], "patch": ["-1", "+2"]}, {"type": "text", "text": "The probe reads low."},
          {"type": "permission", "request_id": "r", "tool_name": "Bash", "summary": "rm"}, {"type": "result", "result": "The probe reads low.", "cost": 0.1, "elapsed": 9})
t2 = turn("[helper: Probe] Look at the seal", T + 60, {"type": "error", "message": "It stopped."}, status="running")
hop = {"from": ALEX, "title": "The first firing", "sent": "2026-12-20T09:00:00.000Z", "turns": [turn("Fire it", T - 900, {"type": "text", "text": "Fired."})]}
arrives("s1", SAM, "session", "Kiln test", "2026-12-24T09:00:00.000Z", turns=[t1], thread="a" * 16)
team.mark("s1", "opened")
arrives("s2", SAM, "session", "Kiln test", "2026-12-25T09:00:00.000Z", turns=[t1, t2], thread="a" * 16, note="Look at the seal", earlier=hop, pics=["pic-1.png"], code=True, commitSha="abcdef1")
arrives("p1", SAM2, "picture", "The curve", "2026-12-25T08:00:00.000Z", name="curve.png", data=PNG)
arrives("f1", ALEX, "file", "setup.sh", "2026-12-25T07:00:00.000Z", name="setup.sh", data=b"echo hello\n", note="Run this now")

# ── a chat of yours, with a helper, a secret, and a turn that is running ─────
mine = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop)["id"]
store.rename(mine, "Basket rules")
store.start_turn(mine, "e1" * 16, "Use SHOP_TOKEN=hunter2 to look", [])
store.append_event(mine, "e1" * 16, {"type": "text", "text": "Done."})
store.finish_turn("e1" * 16, "done", 0.0, 3)
arrives("b1", ALEX, "session", "Basket rules", "2026-12-25T10:00:00.000Z", turns=[turn("Use it", T + 10**8, {"type": "text", "text": "Rounded."})], thread=team.thread_of(mine))


def sent(sid, to, at, thread, **more):
    return {"id": sid, "kind": "session", "title": "Basket rules", "note": None, "meta": {"turns": 1, "pictures": 0, "code": False, "thread": thread, "trimmed": "outputs", "redacted": 1}, "from": ME, "to": to, "sentAt": at,
            "deliveredAt": None, "openedAt": None, "continuedAt": None, "dismissedAt": None, "expiresAt": None, "files": [], **more}


riv.outbox = [sent("o2", ALEX, "2026-12-25T06:00:00.000Z", team.thread_of(mine), deliveredAt="2026-12-25T06:00:02.000Z", openedAt="2026-12-25T06:10:00.000Z"),
              sent("o1", ALEX, "2026-12-24T06:00:00.000Z", team.thread_of(mine), deliveredAt="2026-12-24T06:00:02.000Z")]
with team._lock:
    out = team._out()
    out["threads"][team.thread_of(mine)] = mine
    team._write(team._out_path(), out)
fresh()
ask("the review of a chat", "GET", f"rivendell/team/preview?session={mine}")
ask("the review, at work", "GET", f"rivendell/team/preview?session={mine}", None, "work")
store.start_turn(mine, "e2" * 16, "And now?", [])
team.send("session", SAM["id"], "When it ends", session_id=mine, when="end")
ask("the review while a turn runs", "GET", f"rivendell/team/preview?session={mine}")
got = ask("the list", "GET", "rivendell/team")
rows = {r["id"]: r for r in got["inbox"]}
ask("the review of a teammate's chat", "GET", f"rivendell/team/preview?session={rows['s2']['session']}")
ask("the review of no chat", "GET", "rivendell/team/preview?session=" + "0" * 32)

# ── what the review doesn't say: whose turns it counts, and that steps were left out ──
big = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop)["id"]
store.rename(big, "Two at work")
aide = store.create_member(store.get_session(big), name="Probe", cwd=shop, profile_id=None, permission_mode=None, member={})["id"]
for sid, tid in ((big, "e3" * 16), (aide, "e4" * 16)):
    store.start_turn(sid, tid, "Look", [])
    store.append_event(sid, tid, {"type": "tool", "id": "x", "name": "Bash", "summary": "ls"})
    store.append_event(sid, tid, {"type": "tool_done", "id": "x", "output": os.urandom(3000).hex()})
    store.finish_turn(tid, "done", 0.0, 3)
ask("the review of a chat with a helper", "GET", f"rivendell/team/preview?session={big}")
doc = json.loads(gzip.decompress(team.pack_session(big)["payload"]))
log.append({"name": "whose turns those are", "body": [t["prompt"] for t in doc["turns"]]})
team._RAW_MAX, was = 1500, team._RAW_MAX
ask("the review of a chat too big for one share", "GET", f"rivendell/team/preview?session={big}")
packed = team.pack_session(big)
log.append({"name": "what was left out of it", "body": {"trimmed": packed["meta"]["trimmed"], "events": [[e["type"], sorted(e)] for t in json.loads(gzip.decompress(packed["payload"]))["turns"] for e in t["events"]]}})
team._RAW_MAX = was

# ── the copy that came, read ────────────────────────────────────────────────
ask("a received chat", "GET", f"sessions/{rows['s2']['session']}?tail=5")
ask("a received chat, its last turn", "GET", f"sessions/{rows['s2']['session']}?tail=1")
ask("what came before it", "GET", "rivendell/team/earlier?id=s2")
ask("nothing came before", "GET", "rivendell/team/earlier?id=p1")
log.append({"name": "why nothing runs in one", "body": team.refusal(store.get_session(rows["s2"]["session"])["origin"])})
log.append({"name": "what reading told the sender", "body": [s for s in stamps if "delivered" not in s and s != "/plugin/shares/s1/opened"]})

# ── a newer one takes its place, and Rivendell goes away ─────────────────────
gone = rows["s2"]["session"]
arrives("s3", SAM, "session", "Kiln test", "2026-12-25T11:00:00.000Z", turns=[t1, t2, turn("Again", T + 120)], thread="a" * 16)
ask("a chat that was replaced", "GET", f"sessions/{gone}?tail=5")

# ── what each press does on the desktop: whom it asks, what it marks, what it deletes ──
arrives("x1", ALEX, "session", "Old firing", "2026-12-10T09:00:00.000Z", turns=[t1], thread="c" * 16, earlier=hop, pics=["pic-1.png"])
arrives("x2", ALEX, "file", "old.sh", "2026-12-10T08:00:00.000Z", name="old.sh", data=b"echo old\n")
with team._lock:
    held = team._load()
    for k in ("x1", "x2"):
        held[k]["expires_at"] = 1.0
    team._save(held)
old = {k: dict(held[k]) for k in ("x1", "x2")}


def left():
    return {"its chat": bool(store.get_session(old["x1"]["session"])), "its folder": os.path.isdir(team._files_dir("x1")),
            "its pictures": any(os.path.isdir(os.path.join(team.config.UPLOAD_DIR, d)) for d in ("team-x1", old["x1"]["session"], *old["x1"]["turns"])),
            "the other's file": os.path.isfile(old["x2"]["file"]), "listed": sorted(k for k in team._load() if k in old)}


def press(name, sub):
    calls.clear()
    ask(name, "GET", sub, keep=False)
    for th in [t for t in threading.enumerate() if t.name == "team-behind"]:
        th.join(5)
    marks = {k: [w for w in (*team.STATES, "folded_into") if r.get(w)] for k, r in team._load().items() if k in ("x1", "x2", "s3")}
    log.append({"name": f"what it did: {name}", "body": {"asked Rivendell": sorted(calls), "marked": marks, "ran out, still there": left()}})


fresh()
press("reading a copy that ran out", f"sessions/{old['x1']['session']}?tail=5")
press("reading what came before it", "rivendell/team/earlier?id=x1")
press("counting a chat of yours", f"rivendell/team/preview?session={big}")
press("reading the list", "rivendell/team")
press("reading the list again at once", "rivendell/team")
with team._lock:
    for k, (_, rows_) in list(team._cache.items()):
        team._cache[k] = (0.0, [])      # long ago, and empty then
calls.clear()
late = ask("", "GET", "rivendell/team", keep=False)
for th in [t for t in threading.enumerate() if t.name == "team-behind"]:
    th.join(5)
log.append({"name": "the list, long after the last ask", "body": {"team in the answer": len(late["roster"]), "team at Rivendell": len(riv.roster), "asked behind it": sorted(calls)}})

fresh()
down[0] = True
ask("the list without Rivendell", "GET", "rivendell/team")

# ── two shares alike in all but their id: whose earlier text does each id give? ──
down[0] = False


def hop_of(words):      # one sender, one time, one title and one turn, whatever the words
    return {**hop, "turns": [turn("Same question", T - 900, {"type": "text", "text": words})]}


def before(share):
    got = ask("", "GET", f"rivendell/team/earlier?id={share}", keep=False)
    return got.get("error") or [got["from"]["id"] == ALEX["id"], got["sent"], got["title"], [t["answer"] for t in got["turns"]]]


for share, th, day in (("y1", "1", "10"), ("y2", "2", "10")):
    arrives(share, SAM, "session", "Twin", f"2026-12-{day}T09:00:00.000Z", turns=[t1], thread=th * 16, earlier=hop_of(f"Only in {share}."))
seen = {"y1": before("y1"), "y2": before("y2"), "an id nobody has": before("y9"), "no id": before("")}
arrives("y3", SAM, "session", "Twin", "2026-12-11T09:00:00.000Z", turns=[t1], thread="1" * 16, earlier=hop_of("Only in y3."))
seen.update({"y1, replaced by y3": before("y1"), "y3": before("y3"), "y2 after that": before("y2")})
team.mark("y2", "dismissed")
seen["y2, dismissed"] = before("y2")
log.append({"name": "the earlier chat, by share id", "body": seen})
twins = [store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop)["id"] for _ in range(2)]
for i, sid in enumerate(twins):
    store.rename(sid, "One title")
    for k in range(i + 1):
        store.start_turn(sid, f"{i}{k}" * 16, "Look", [])
        store.finish_turn(f"{i}{k}" * 16, "done", 0.0, 1)
log.append({"name": "the review of two chats with one title", "body": [{k: v for k, v in ask("", "GET", f"rivendell/team/preview?session={sid}", keep=False).items() if k in ("title", "turns")} for sid in twins]})

# ── ids, times and folders by fixed ones ────────────────────────────────────
ids: dict = {}
TIMES = ("created", "updated", "started", "ended", "ts", "at", "now", "asked")


def plain(x, key=""):
    if isinstance(x, dict):
        return {k: plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > T + 10**7 and x != T + 10**8:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(tmp.name, "/home/you")
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: m[0] if len(set(m[0])) < 3 else ids.setdefault(m[0], f"{len(ids) + 1:032x}"), x)
        x = re.sub(r"(?<![0-9a-f-])[0-9a-f]{16}(?![0-9a-f])", lambda m: m[0] if len(set(m[0])) < 3 else ids.setdefault(m[0], f"{len(ids) + 1:016x}"), x)
        x = re.sub(r"\bq-[0-9a-f]{12}\b", "q-000000000001", x)
        return re.sub(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{4,6}Z|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+\+00:00", "2026-12-25T12:00:00.000Z", x) if key == "sentAt" else x
    return x


new = "[\n" + ",\n".join(json.dumps(plain(r), ensure_ascii=False) for r in log) + "\n]\n"
at = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(at, "w", encoding="utf-8") as f:
        f.write(new)
    print(f"{len(log)} answers written")
    code = 0
else:
    with open(at, encoding="utf-8") as f:
        old = f.read()
    for a, b in zip(old.splitlines(), new.splitlines()):
        if a != b:
            print("was", a, "\nnow", b)
    print(f"{len(log)} answers, {'as recorded' if old == new else 'NOT as recorded'}")
    code = int(old != new)
sys.stdout.flush()
tmp.cleanup()
os._exit(code)
