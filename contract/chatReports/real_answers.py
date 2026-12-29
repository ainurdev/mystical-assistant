"""What the bridge's own code records and answers about reports and plans, kept in answers.json beside this.

    python3 -B contract/chatReports/real_answers.py <a checkout at 89bc66d1>          compare
    python3 -B contract/chatReports/real_answers.py <a checkout at 89bc66d1> --write  record

It runs the first part of contract/real_answers.py as it stands, so the same is real (the level
check, whose chat it is, the routes, the store, the job) and the same isn't (the signature, the
agent). The files are invented, in an empty temp folder. PATH is empty, so there is no git: a
chat's folder counts as its project's root, which for a worktree would be the main checkout.
"""
import json
import os
import re
import sys
from urllib.parse import quote

here = os.path.dirname(os.path.abspath(__file__))
front = os.path.join(os.path.dirname(here), "real_answers.py")
with open(front, encoding="utf-8") as f:
    exec(compile(f.read().split("# ── the core #63")[0], front, "exec"))  # noqa: S102 - our own file, up to its first question
from bridge import gateway_tools  # noqa: E402

on = [True]
experimental.enabled = lambda: on[0]
shop, other = os.path.join(base, "shop"), os.path.join(base, "other")
os.makedirs(other)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(text if isinstance(text, bytes) else text.encode())
    return path


mine = ask("", "POST", "sessions", {"project": "/shop", "title": "Mine"}, "run", keep=False)["session"]["id"]
owners = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop)["id"]
mirror = store.create_session(CHAT, "/shop", origin="mirror:" + "9" * 32, cwd=shop)["id"]
stranger = store.create_session(777, "/other", origin="dashboard", cwd=other)["id"]
write(f"{shop}/docs/kiln.md", "# Kiln\n\nIt was 1,240 degrees.\n")
write(f"{other}/docs/kiln.md", "# Another project's kiln\n")
write(f"{shop}/notes.json", "{}")
outside = write(os.path.join(tmp.name, "private", "x.md"), "outside")
os.symlink(outside, f"{shop}/docs/link.md")


# ── what show_report records ────────────────────────────────────────────────
def job_in(session, level):
    return ask("", "POST", "run", {"session_id": session, "project": "/shop", "prompt": "Report", "pick_once": True}, level, keep=False)["job_id"]


jobs = {mine: job_in(mine, "run"), owners: job_in(owners, "admin")}


def show(name, session, path):
    job = runner.get_job(jobs[session])
    n = len(job.events)
    said = gateway_tools._report(store.get_session(session), job, {"path": path, "title": "Kiln report", "summary": "How hot it was"})
    log.append({"name": name, "body": said if said.get("isError") else {**job.events[n]}})
    return job.events[-1]


show("shown in the phone's own chat", mine, "docs/kiln.md")
show("shown in the owner's chat", owners, "docs/kiln.md")
write(f"{shop}/docs/crlf.md", "a\r\nb\r\n")
show("shown, with CRLF", mine, "docs/crlf.md")
write(f"{shop}/docs/empty.md", "")
show("shown, empty", mine, "docs/empty.md")
write(f"{shop}/docs/latin.md", b"caf\xe9\n")
show("shown, no UTF-8", mine, "docs/latin.md")
write(f"{shop}/docs/large.md", "x" * (256 * 1024 + 1))
show("shown, over 256 KB", mine, "docs/large.md")
show("shown, outside the project", mine, outside)

runner._handle_control_request(runner.get_job(jobs[mine]), {"request_id": "req-plan", "request": {
    "subtype": "can_use_tool", "tool_name": "ExitPlanMode", "input": {"plan": "p" * 9000}}})
plan = next(e for e in runner.get_job(jobs[mine]).events if e["type"] == "permission")
log.append({"name": "a plan of 9000 characters", "body": {**plan, "detail": len(plan["detail"])}})


# ── the file, as it is now ──────────────────────────────────────────────────
def read(name, path, session=None, level="admin", long=False):
    got = ask(name, "GET", f"chat-report?session={session or owners}&path={quote(path, safe='')}", None, level)
    if long:                        # the request as it was, and of the text only how long it is
        log[-1]["body"] = {"keys": sorted(got), "text": len(got["text"])}


def read_in(name, project, path, level="admin"):
    """By the project it names, as the phone asks: no chat decides whose file it is."""
    ask(name, "GET", f"chat-report?project={quote(project, safe='')}&path={quote(path, safe='')}", None, level)


def turn_of(name, session):
    """The report's own turn, up to the report: what the phone holds its event against."""
    seq = next(e["seq"] for e in ask("", "GET", f"sessions/{session}?tail=1", None, "admin", keep=False)["events"] if e["type"] == "report")
    ask(name, "GET", f"sessions/{session}?tail=1&before={seq + 1}", None, "admin")
    s, last = log[-1]["body"]["session"], log[-1]["body"]["events"][-1]
    log[-1]["body"] = {"session": {k: s.get(k) for k in ("id", "project", "cwd", "work_cwd", "node", "origin") if k in s}, "events": [{k: v for k, v in last.items() if k != "at"}]}


def brief(name, session=None, level="admin"):
    got = ask(name, "GET", f"session/brief?session={session or owners}", None, level)
    row = log[-1]
    if "session" in (got or {}):    # the fields that are looked at, and the names of the rest
        s = got["session"]
        row["body"] = {"session": {k: s.get(k) for k in ("id", "project", "cwd", "work_cwd", "node", "mirror") if k in s}}


read("read", "docs/kiln.md")
read("read at work", "docs/kiln.md", mine, "work")
read("read at run, in the phone's own chat", "docs/kiln.md", mine, "run")
read("read in a third machine's chat", "docs/kiln.md", mirror)
read("read in another owner's chat", "docs/kiln.md", stranger)
read("read, gone", "docs/none.md")
read("read, up and out", "../other/docs/kiln.md")
read("read, a whole path outside", outside)
read("read, a link out", "docs/link.md")
read("read, not a text report", "notes.json")
read("read, behind a blank", " docs/kiln.md")
read("read, with CRLF", "docs/crlf.md")
read("read, no UTF-8", "docs/latin.md")
write(f"{shop}/docs/huge.md", "y" * 400_001)
read("read, over 400,000 characters", "docs/huge.md", long=True)
brief("where the chat is")
read_in("read in the named project", "/shop", "docs/kiln.md")
read_in("read in the named project at work", "/shop", "docs/kiln.md", "work")
read_in("read in a project outside the projects folder", "/../private", "x.md")
turn_of("the report in its turn", owners)
brief("where the chat is, at work", mine, "work")
brief("where the chat is, at run", mine, "run")
brief("where a third machine's chat is", mirror)
brief("where no chat is", "e" * 32)
on[0] = False
read("read, Experimental off", "docs/kiln.md")
brief("where the chat is, Experimental off")
on[0] = True
store.rehome(owners, "/other", other)
read("read after the chat moved", "docs/kiln.md")
brief("where the chat is after it moved")
read_in("read in the named project after the chat moved", "/shop", "docs/kiln.md")
turn_of("the report in its turn after the chat moved", owners)

# ── ids, times and folders by fixed ones ────────────────────────────────────
text = json.dumps(log, ensure_ascii=False, indent=1)
for real, name in ((quote(base, safe=""), quote("/home/you/work", safe="")), (base, "/home/you/work"), (quote(tmp.name, safe=""), quote("/home/you", safe="")), (tmp.name, "/home/you")):
    text = text.replace(real, name)
ids = {}
keep = {"9" * 32, "e" * 32}
text = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: m[0] if m[0] in keep else ids.setdefault(m[0], f"{len(ids) + 1:032x}"), text)
rows = json.loads(text)
out = os.path.join(here, "answers.json")
new = "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n"
if "--write" in sys.argv:
    with open(out, "w", encoding="utf-8") as f:
        f.write(new)
    print(f"{len(rows)} answers written")
    code = 0
else:
    with open(out, encoding="utf-8") as f:
        old = f.read()
    for a, b in zip(old.splitlines(), new.splitlines()):
        if a != b:
            print("was", a, "\nnow", b)
    print(f"{len(rows)} answers, {'as recorded' if old == new else 'NOT as recorded'}")
    code = old != new
sys.stdout.flush()
os._exit(code)
