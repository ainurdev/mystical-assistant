"""Screenshots of an implementation's result, on its pull request and its Rivendell task.

R12 of .mystical/docs/reports/AI dev workflow benchmark.md: a reviewer, or a client, should
see what a Rivendell implementation changed without checking out its branch (Linear's coding
sessions, Devin and Jules hand back with before/after shots). The run is told (`note`) to run
the app and leave before/after screenshots in <checkout>/.mystical/evidence/<request id>/.
When it ends, the worker (rivendell.Worker._attach_evidence) uploads each one to Rivendell's
task images, which answer with a public link, and puts the same Markdown in two places:

- the pull request's description, between two HTML comment marks, so a fix round that took
  new shots replaces the section instead of stacking a second one (`with_section`);
- a comment on the task, which Rivendell renders as Markdown.

Why the bridge uploads and not the agent: the agent reaches Rivendell through its MCP's
write_route, which carries JSON, never a file; GitHub has no API that takes an image for a
PR body at all. The bridge holds the token and already sends a design build's page the same
way (rivendell._built_file): the agent picks the folder's contents, never a path elsewhere,
and each file is opened without following a link and judged by size before it is read.

Names carry the layout: `<view>.before.png` and `<view>.after.png` make one Before/After row
under the caption "<view>"; any other image stands alone. A screenshot is a few hundred KB, so
reading a dozen into memory is fine.

shortcut: stills only. Rivendell's task images take PNG, JPEG, GIF, WebP and AVIF up to 10 MB,
and Mystical's recordings are webm (bridge/record.py), which nothing on Rivendell will link
publicly. A recording is named under the shots as not attached; the session's chat still has
it. Lift this with a Rivendell route that stores a clip.
shortcut: single-task runs only, like the goldfish review: a batch (_run_batch_queue) runs
Rivendell's step prompts as they are, and one PR's section for ten tasks wants a design.
"""

import os
import re
import stat
import tempfile
import uuid

TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif"}
_CLIPS = (".webm", ".mp4", ".mov")
MAX_BYTES = 10 * 1024 * 1024          # Rivendell's limit on a task image
MAX_FILES = 12                         # a PR description, not an album
OPEN, CLOSE = "<!-- mystical:evidence -->", "<!-- /mystical:evidence -->"
_SECTION = re.compile(rf"^{re.escape(OPEN)}[ \t]*\r?\n.*?^{re.escape(CLOSE)}[ \t]*$", re.M | re.S)


def folder(workdir: str, request_id: str) -> str:
    return os.path.join(workdir, ".mystical", "evidence", request_id)


def note(workdir: str, request_id: str) -> str:
    """What the run is told, with the folder made ready (and ignored by git) for it."""
    path = folder(workdir, request_id)
    try:
        from bridge import devserver             # local import: keeps this module light
        devserver.mystical_dir(workdir)          # writes .mystical/.gitignore if missing
        os.makedirs(path, exist_ok=True)
    except OSError:
        pass                                     # the agent can still make it
    return (
        "\n\n---\nShow the change, so whoever reviews the pull request sees it without checking out "
        "the branch. If the task changes anything a person can see (a page, a screen, a component, an "
        "email, a command's output), run the app and screenshot the part that changes: once before you "
        "change any code, then the same view when you are done. Use what this session has for it "
        "(drive_page or a headless browser for a web page, a simulator or device run for a phone app). "
        f"Save them in {path}/ as PNG, JPEG, GIF or WebP, each under 10 MB, at most {MAX_FILES}, named "
        "<view>.before.png and <view>.after.png (a new view has only .after); the name becomes the "
        "caption, so make it say what is shown, like checkout-empty-cart. Mystical uploads them when "
        "you finish and puts them in the pull request description and on the task: don't commit them "
        "or add them to the pull request yourself. Only still images are attached (an animated GIF "
        "counts), not recordings. If there is nothing to see (a refactor, a backend-only fix), skip "
        "this and say so in your summary.\n"
    )


def collect(workdir: str, request_id: str) -> "tuple[list, list]":
    """The images the run left, as [(name, bytes, mime)] sorted by name, and a line for each
    file that can't go up. Missing folder: ([], [])."""
    root = folder(workdir, request_id)
    try:
        names = sorted(os.listdir(root))
    except OSError:
        return [], []
    shots, skipped = [], []
    for name in names:
        ext = os.path.splitext(name)[1].lower()
        if ext in _CLIPS:
            skipped.append(f"{name}: a recording; only still images can be attached")
            continue
        if ext not in TYPES:
            continue
        if len(shots) >= MAX_FILES:
            skipped.append(f"{name}: over {MAX_FILES} images")
            continue
        data, why = _read(os.path.join(root, name))
        if data is None:
            if why:
                skipped.append(f"{name}: {why}")
            continue
        shots.append((name, data, TYPES[ext]))
    return shots, skipped


def _read(path: str) -> "tuple[bytes | None, str]":
    """A regular file's bytes, never through a link or a pipe, judged by size before reading."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None, ""
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None, ""
        if st.st_size > MAX_BYTES:
            return None, f"{-(-st.st_size // (1024 * 1024))} MB, over 10 MB"
        with os.fdopen(fd, "rb", closefd=False) as f:
            return f.read(), ""
    finally:
        os.close(fd)


def _split(name: str) -> "tuple[str, str | None]":
    """"cart.before.png" -> ("cart", "before"); "cart.png" -> ("cart", None)."""
    stem = os.path.splitext(name)[0]
    base, _, side = stem.rpartition(".")
    if base and side.lower() in ("before", "after"):
        return base, side.lower()
    return stem, None


def _caption(stem: str) -> str:
    return stem.replace("-", " ").replace("_", " ").strip() or "screenshot"


def section(linked: list, skipped: "list | None" = None) -> str:
    """Markdown for [(name, url)]: a Before/After table per view that has both, else the image."""
    views: dict = {}
    for name, url in linked:
        stem, side = _split(name)
        views.setdefault(stem, {})[side or "solo"] = url
    parts = ["### Screenshots"]
    for stem, v in views.items():
        cap = _caption(stem)
        if "before" in v and "after" in v:
            parts.append(f"**{cap}**\n\n| Before | After |\n| --- | --- |\n"
                         f"| ![{cap}, before]({v['before']}) | ![{cap}, after]({v['after']}) |")
        else:
            for side in ("before", "after", "solo"):
                if side in v:
                    label = cap if side == "solo" else f"{cap}, {side}"
                    parts.append(f"**{label}**\n\n![{label}]({v[side]})")
    if skipped:
        parts.append("Not attached: " + "; ".join(skipped) + ".")
    parts.append("_Taken by the agent that made the change._")
    return "\n\n".join(parts)


def with_section(body: str, sec: str) -> str:
    """`body` with its evidence section replaced by `sec`, or `sec` added at the end. A section
    is the marks on lines of their own, as written here: a mark quoted in the text (PR #26's
    description named it in prose) is text, never the start of what gets replaced."""
    block = f"{OPEN}\n{sec}\n{CLOSE}"
    body = body or ""
    m = _SECTION.search(body)
    if m:
        return body[:m.start()] + block + body[m.end():]
    return f"{body.rstrip()}\n\n{block}\n" if body.strip() else f"{block}\n"


def update_pr(url: str, sec: str) -> str:
    """Put `sec` in the description of the pull request at `url`. '' when done, else why not."""
    from bridge import github                     # local import: subprocess-heavy
    rc, out, err = github._run("gh", "pr", "view", url, "--json", "body", "-q", ".body", timeout=30)
    if rc != 0:
        return (err or out).strip() or "gh pr view failed"
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as f:
        f.write(with_section(out.rstrip("\n"), sec))
        tmp = f.name
    try:
        rc, out, err = github._run("gh", "pr", "edit", url, "--body-file", tmp, timeout=30)
    finally:
        os.unlink(tmp)
    return "" if rc == 0 else ((err or out).strip() or "gh pr edit failed")


def multipart(field: str, filename: str, data: bytes, mime: str) -> "tuple[bytes, str]":
    """One file as multipart/form-data: (body, Content-Type)."""
    boundary = uuid.uuid4().hex
    safe = filename.replace('"', "").replace("\r", "").replace("\n", "")
    head = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{safe}\"\r\n"
            f"Content-Type: {mime}\r\n\r\n").encode()
    return head + data + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"
