"""What the bridge's own handlers answer a phone about pictures, kept in answers.json beside this.

    python3 -B contract/gallery/real_pictures.py <a checkout at 89bc66d1>          compare
    python3 -B contract/gallery/real_pictures.py <a checkout at 89bc66d1> --write  record

For what contract/answers.json doesn't have: pictures written into the text, the mode of Send
images and its upload, and a figure an agent shows. It runs the first part of
contract/real_answers.py as it stands, so the same is real (the level check, whose chat it is, the
routes, the store, the job) and the same isn't (the signature, the agent). The files are invented
bytes in an empty temp folder, and each says in its last bytes whose it is.

PATH is empty, so there is no git: a chat's folder counts as its project's root, which for a
worktree of a repo would be the main checkout.
"""
import json
import os
import re
import sys

here = os.path.dirname(os.path.abspath(__file__))
front = os.path.join(os.path.dirname(here), "real_answers.py")
with open(front, encoding="utf-8") as f:
    exec(compile(f.read().split("# ── the core #63")[0], front, "exec"))  # noqa: S102 - our own file, up to its first question
from bridge import chat_images, gateway_tools  # noqa: E402

HEAD = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x14\x00\x00\x00\x0a\x08\x06\x00\x00\x00\x00\x00\x00\x00"
_plain = _handler


def _handler(cls, path, headers, box):  # noqa: F811 - the same one, telling whose bytes came back
    h = _plain(cls, path, headers, box)
    h._send = lambda data, code=200, ctype="", cache="": box.update(status=code, bytes=[ctype, data[len(HEAD):].decode()])
    return h


def picture(path, whose):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(HEAD + whose.encode())
    return path


def data(whose, mime="image/png"):
    return f"data:{mime};base64," + base64.b64encode(HEAD + whose.encode()).decode()


def q(s):
    from urllib.parse import quote
    return quote(s, safe="")


shop, other = os.path.join(base, "shop"), os.path.join(base, "other")
picture(f"{shop}/shots/a.png", "shop")
picture(f"{other}/b.png", "another project")
outside = picture(os.path.join(tmp.name, "private", "c.png"), "outside the work folder")
os.symlink(outside, f"{shop}/out.png")
os.symlink(f"{other}/b.png", f"{shop}/across.png")
with open(f"{shop}/notes.txt", "w", encoding="utf-8") as f:
    f.write("words")

on = [True]
experimental.enabled = lambda: on[0]
mine = ask("", "POST", "sessions", {"project": "/shop", "title": "Mine"}, "run", keep=False)["session"]["id"]
owners = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop)["id"]
elsewhere = store.create_session(CHAT, "/other", origin="dashboard", cwd=other)["id"]
mirror = store.create_session(CHAT, "/shop", origin="mirror:" + "9" * 32, cwd=shop)["id"]
stranger = store.create_session(777, "/other", origin="dashboard", cwd=other)["id"]


def inline(name, path, session=None, level="admin", more=""):
    ask(name, "GET", f"chat-images/file?session={session or owners}&path={q(path)}{more}", None, level)


# ── a picture written into the text ─────────────────────────────────────────
inline("in the text", "shots/a.png")
inline("in the text, at work in this phone's chat", "shots/a.png", mine, "work")
inline("in the text, at run in this phone's chat", "shots/a.png", mine, "run")
inline("in the text, up and out of the project", "../other/b.png")
inline("in the text, up and out of the work folder", "../../private/c.png")
inline("in the text, a whole path to another project", f"{other}/b.png")
inline("in the text, a whole path behind a blank", f" {other}/b.png")
inline("in the text, a whole path outside", outside)
inline("in the text, a link out of the work folder", "out.png")
inline("in the text, a link to another project", "across.png")
os.makedirs(os.path.join(config.UPLOAD_DIR, "loose"), exist_ok=True)
picture(os.path.join(config.UPLOAD_DIR, "loose", "e.png"), "an upload of no chat of this one")
os.symlink(os.path.join(config.UPLOAD_DIR, "loose", "e.png"), f"{shop}/upload.png")
inline("in the text, a link to an upload", "upload.png")
inline("in the text, not a picture", "notes.txt")
inline("in the text, another machine's mark", "node:" + "8" * 32 + ":/up/x/there.png")
inline("in the text, an address on the internet", "https://pictures.example.com/a.png")
inline("in the text, asked of a chat in another project", "shots/a.png", elsewhere)
inline("in the text, asked of another owner's chat", "b.png", stranger)
inline("in the text, asked of no chat, naming a project", "b.png", "e" * 32, more="&project=%2Fother")
inline("in the text, of a third machine's chat", "shots/a.png", mirror)
on[0] = False
inline("in the text, Experimental off", "shots/a.png")
on[0] = True

# ── a picture an agent shows ────────────────────────────────────────────────


def show(session, level):
    """A turn that shows two pictures, by the tool's own code; the turn's id and the figure as a phone reads it."""
    job = ask("", "POST", "run", {"session_id": session, "project": "/shop", "prompt": "Show me", "pick_once": True}, level, keep=False)["job_id"]
    said = gateway_tools._figure(store.get_session(session), runner.get_job(job), [f"{shop}/shots/a.png", f"{other}/b.png"], "  Before \n and after ", "compare")
    assert not said.get("isError"), said
    page = ask("", "GET", f"sessions/{session}?tail=5", None, "admin", keep=False)
    return job, next(e for e in page["events"] if e["type"] == "figure")


job, kept = show(mine, "run")
ask("a turn that shows two pictures", "GET", f"run/{job}?cursor=0", None, "run")
assert all(p.startswith(f"{config.UPLOAD_DIR}/{job}/") for p in kept["images"]), "copied into the turn's own folder"
log.append({"name": "the figure, read back with its chat", "level": "admin", "method": "GET", "path": "a chat from its end", "body": kept})
refused = gateway_tools._figure(store.get_session(mine), runner.get_job(job), [f"{shop}/notes.txt"], "Words", "shown")
assert refused.get("isError"), "only pictures and clips are shown"
theirs, foreign = show(owners, "admin")
far = os.path.join(config.UPLOAD_DIR, "loose", "d.png")
picture(far, "nobody's upload")


def shown(name, path, level="run"):
    ask(name, "GET", f"attachment?path={q(path)}", None, level)


shown("shown", kept["images"][0])
shown("shown in the owner's chat, at run", foreign["images"][0])
shown("shown in the owner's chat, at work", foreign["images"][0], "work")
shown("shown in the owner's chat, at admin", foreign["images"][0], "admin")
shown("shown, its place in the project instead", f"{shop}/shots/a.png", "admin")
shown("shown, up and out of the uploads", f"{config.UPLOAD_DIR}/{job}/../../shop/shots/a.png", "admin")
shown("shown, another turn's by way of this one's folder", f"{config.UPLOAD_DIR}/{job}/../{theirs}/{os.path.basename(foreign['images'][0])}")
os.symlink(foreign["images"][0], os.path.join(config.UPLOAD_DIR, job, "their.png"))
os.symlink(f"{other}/b.png", os.path.join(config.UPLOAD_DIR, job, "project.png"))
shown("shown, a link to another chat's upload, at run", f"{config.UPLOAD_DIR}/{job}/their.png")
shown("shown, a link to another chat's upload, at admin", f"{config.UPLOAD_DIR}/{job}/their.png", "admin")
shown("shown, a link into a project", f"{config.UPLOAD_DIR}/{job}/project.png", "admin")
shown("shown, under no turn", far, "admin")
shown("shown, another machine's mark", "node:" + "8" * 32 + ":" + kept["images"][0], "admin")

# ── Send images: the mode, and the upload it needs in the text ──────────────
ask("the mode", "GET", "chat-images", None, "admin")
chat_images.set_mode("inline")
ask("the mode, in the text", "GET", "chat-images", None, "admin")
ask("the mode at work", "GET", "chat-images", None, "work")
ask("the mode at run", "GET", "chat-images", None, "run")


def paste(what, session, level="run", **body):
    return ask(what, "POST", "chat-images/upload", {**({"session_id": session} if session else {}), "data": data("pasted"), **body}, level)


paste("pasted", mine)
paste("pasted under a name", mine, name="phone-1.png")
paste("pasted under the same name again", mine, name="phone-1.png")
for ext, mime in (("jpg", "image/jpeg"), ("gif", "image/gif"), ("webp", "image/webp")):
    paste(f"pasted under a name, {ext}", mine, name=f"phone-1.{ext}", data=data("pasted", mime))
paste("other bytes under that name", mine, name="phone-1.png", data=data("another"))
paste("pasted into the owner's chat, at run", owners)
paste("pasted into the owner's chat, at work", owners, "work")
paste("pasted into the owner's chat, at admin", owners, "admin", name="phone-2.png")
paste("pasted into a third machine's chat", mirror, "admin")
paste("pasted into no chat yet", None, "admin", project="/shop")
paste("pasted, a kind no message holds", mine, data=data("svg", "image/svg+xml"))
config.UPLOAD_MAX_MB, was = 0, config.UPLOAD_MAX_MB
paste("pasted, too large", mine)
config.UPLOAD_MAX_MB = was
chat_images.set_mode("attachment")
paste("pasted after the owner chose attachments", mine, name="phone-3.png")
on[0] = False
paste("pasted, Experimental off", mine)
ask("the mode, Experimental off", "GET", "chat-images", None, "admin")

# ── ids, times and folders by fixed ones ────────────────────────────────────
text = json.dumps(log, ensure_ascii=False, indent=1)
for real, name in ((q(base), q("/home/you/work")), (base, "/home/you/work"), (q(tmp.name), q("/home/you")), (tmp.name, "/home/you")):
    text = text.replace(real, name)
ids = {}
keep = {"8" * 32, "9" * 32, "e" * 32}
text = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: m[0] if m[0] in keep else ids.setdefault(m[0], f"{len(ids) + 1:032x}"), text)
text = re.sub(r"fig-\d{13}", "fig-1766649600000", text)
text = re.sub(r"\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(-\d+)?", "2026-12-25_08-00-00", text)
text = re.sub(r'"(at|now|started|created|updated|elapsed|ms)": [\d.]+', r'"\1": 1766649600', text)
rows = json.loads(text)
out = os.path.join(here, "answers.json")
new = "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n"
if "--write" in sys.argv:
    with open(out, "w", encoding="utf-8") as f:
        f.write(new)
    print(f"{len(rows)} answers written")
else:
    with open(out, encoding="utf-8") as f:
        old = f.read()
    for a, b in zip(old.splitlines(), new.splitlines()):
        if a != b:
            print("was", a, "\nnow", b)
    print(f"{len(rows)} answers, {'as recorded' if old == new else 'NOT as recorded'}")
    sys.stdout.flush()
    os._exit(old != new)
sys.stdout.flush()
os._exit(0)
