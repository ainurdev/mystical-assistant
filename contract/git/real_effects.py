"""What the desktop's Git writes do when something changes after the phone looked.

    python3 -B contract/git/real_effects.py <checkout of 89bc66d1>            compare
    python3 -B contract/git/real_effects.py <checkout of 89bc66d1> --write    record

The real bridge/git.py with the real git, on repositories made here, in a temporary folder, for
one case each. Their `origin` is a bare folder beside them. No settings or hooks of this machine
are read, no other protocol than a file is allowed, and `gh` is not started: for a pull request
only the push is real. real_answers.py is the sibling that shows which folder a route picks and
that a route takes nothing to compare with.

Each case looks first, as a phone does, then something changes, then the desktop's own function
runs with exactly what its route would pass on. effects.json says what came of it.
"""

import json
import os
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-git-effects-")
home = os.path.realpath(tmp.name)
path = os.environ.get("PATH", "/usr/bin:/bin")
os.environ.clear()
os.environ.update(HOME=home, PATH=path, TMPDIR=home, LC_ALL="C", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_ALLOW_PROTOCOL="file",
                  GIT_TERMINAL_PROMPT="0", GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_COMMITTER_NAME="Sample",
                  GIT_COMMITTER_EMAIL="sample@example.com", BASE_PATH=home, BRIDGE_DB=os.path.join(home, "bridge.db"),
                  TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555")
sys.path.insert(0, root)
from bridge import git as g, github  # noqa: E402

n = 0


def sh(cwd, *a):
    p = subprocess.run(["git", "-C", cwd, *a], capture_output=True, text=True, timeout=20)
    if p.returncode:
        raise RuntimeError(f"{a}: {p.stderr}")
    return p.stdout.rstrip("\n")


def put(cwd, name, text):
    os.makedirs(os.path.dirname(os.path.join(cwd, name)), exist_ok=True)
    with open(os.path.join(cwd, name), "w", encoding="utf-8") as f:
        f.write(text)


def read(cwd, name):
    try:
        with open(os.path.join(cwd, name), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


def repo():
    """A checkout on `work`, one commit ahead of its origin, with a.txt, b.txt and [id].txt, i.txt in it."""
    global n
    n += 1
    far, cwd = os.path.join(home, f"{n}.git"), os.path.join(home, str(n))
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", far], check=True, timeout=20)
    subprocess.run(["git", "init", "-q", "-b", "main", cwd], check=True, timeout=20)
    for f in ("a.txt", "b.txt", "[id].txt", "i.txt"):
        put(cwd, f, "one\n")
    sh(cwd, "add", "-A")
    sh(cwd, "commit", "-qm", "start")
    sh(cwd, "remote", "add", "origin", far)
    sh(cwd, "push", "-qu", "origin", "main")
    sh(cwd, "checkout", "-qb", "work")
    sh(cwd, "push", "-qu", "origin", "work")
    put(cwd, "a.txt", "one\nmine\n")
    sh(cwd, "commit", "-qam", "mine")
    return cwd


files = lambda cwd, rev="HEAD": sorted(sh(cwd, "show", "--format=", "--name-only", rev).split())  # noqa: E731
subject = lambda cwd, rev="HEAD": sh(cwd, "log", "-1", "--format=%s", rev)  # noqa: E731
staged = lambda cwd: sorted(sh(cwd, "diff", "--cached", "--name-only").split("\n")) if sh(cwd, "diff", "--cached", "--name-only") else []  # noqa: E731
out = {}


def case(name, reviewed, changed, did):
    out[name] = {"reviewed": reviewed, "then": changed, "did": did}


# ── commit ──────────────────────────────────────────────────────────────────
r = repo(); put(r, "a.txt", "staged\n"); sh(r, "add", "a.txt"); put(r, "b.txt", "not meant\n"); put(r, "secret.env", "x\n")
sh(r, "restore", "--staged", "a.txt")
ok, _ = g.commit(r, "only a")
case("commit staged, index emptied", ["a.txt"], "everything was unstaged", {"ok": ok, "committed": files(r)})
r = repo(); put(r, "a.txt", "staged\n"); sh(r, "add", "a.txt"); put(r, "b.txt", "x\n"); sh(r, "add", "b.txt")
ok, _ = g.commit(r, "only a")
case("commit staged, one more staged", ["a.txt"], "b.txt was staged too", {"ok": ok, "committed": files(r)})
r = repo(); put(r, "b.txt", "staged\n"); sh(r, "add", "b.txt"); sh(r, "checkout", "-q", "main")
ok, _ = g.commit(r, "for work")
case("commit staged, other branch", "work", "the folder was switched to main", {"ok": ok, "main": subject(r, "main"), "work": subject(r, "work")})
r = repo(); put(r, "b.txt", "seen\n"); put(r, "b.txt", "never seen\n")
ok, _ = g.commit_paths(r, "b", ["b.txt"])
case("commit files, edited after", {"b.txt": "seen\n"}, "b.txt was edited", {"ok": ok, "b.txt": sh(r, "show", "HEAD:b.txt") + "\n"})
r = repo(); put(r, "[id].txt", "mine\n"); put(r, "i.txt", "not meant\n")
ok, _ = g.commit_paths(r, "id", ["[id].txt"])
case("commit files, a name with brackets", ["[id].txt"], "nothing", {"ok": ok, "committed": files(r)})

# ── push, pull request ──────────────────────────────────────────────────────
r = repo(); far = r + ".git"; sh(r, "checkout", "-q", "main"); put(r, "b.txt", "x\n"); sh(r, "commit", "-qam", "not for anyone")
ok, _ = g.push(r)
case("push, other branch", "work", "the folder was switched to main, which had a commit of its own", {"ok": ok, "origin/main": subject(far, "main"), "origin/work": subject(far, "work")})
r = repo(); far = r + ".git"; put(r, "secret.env", "x\n"); sh(r, "add", "secret.env"); sh(r, "commit", "-qm", "never seen")
ok, _ = g.push(r)
case("push, one more commit", "mine", "a commit was made", {"ok": ok, "origin/work": subject(far, "work")})
r = repo(); far = r + ".git"; put(r, "b.txt", "x\n"); sh(r, "commit", "-qam", "never seen"); asked = []
github.remote_slug = lambda cwd: "example/shop"
real_run = github._run
github._run = lambda *a, **k: real_run(*a, **k) if a[0] == "git" else (asked.append(list(a)), (0, "https://github.com/example/shop/pull/1", ""))[1]
ok, _ = github.create_pr(r, "work", "main", "T")
case("pull request, one more commit", "mine", "a commit was made", {"ok": ok, "origin/work": subject(far, "work"), "gh": asked[0][1:3]})

# ── stage, unstage, discard ─────────────────────────────────────────────────
r = repo(); put(r, "b.txt", "seen\n"); put(r, "b.txt", "never seen\n")
ok, _ = g.stage(r, ["b.txt"])
case("stage, edited after", {"b.txt": "seen\n"}, "b.txt was edited", {"ok": ok, "staged": sh(r, "show", ":b.txt") + "\n"})
r = repo(); put(r, "b.txt", "picked by hand\n"); sh(r, "add", "b.txt"); put(r, "b.txt", "the rest\n")
ok, _ = g.stage(r, ["b.txt"])
case("stage, partly staged after", "b.txt not staged", "part of b.txt was staged", {"ok": ok, "staged": sh(r, "show", ":b.txt") + "\n"})
r = repo(); put(r, "[id].txt", "mine\n"); put(r, "i.txt", "not meant\n")
ok, _ = g.stage(r, ["[id].txt"])
case("stage, a name with brackets", ["[id].txt"], "nothing", {"ok": ok, "staged": staged(r)})
r = repo(); os.symlink("b.txt", os.path.join(r, "link")); put(r, "b.txt", "not meant\n")
ok, _ = g.stage(r, ["link"])
case("stage, a link", ["link"], "nothing", {"ok": ok, "staged": staged(r)})
r = repo(); put(r, "b.txt", "x\n"); sh(r, "checkout", "-q", "main")
ok, _ = g.stage(r, ["b.txt"])
case("stage, other branch", "work", "the folder was switched to main", {"ok": ok, "on": sh(r, "branch", "--show-current"), "staged": staged(r)})
r = repo(); put(r, "b.txt", "only in the index\n"); sh(r, "add", "b.txt"); put(r, "b.txt", "one\n")
ok, _ = g.unstage(r, ["b.txt"])
case("unstage, staged again after", "b.txt as it was", "another version was staged, and is nowhere else", {"ok": ok, "staged": sh(r, "show", ":b.txt") + "\n", "folder": read(r, "b.txt")})
r = repo(); put(r, "b.txt", "seen\n"); put(r, "b.txt", "an hour of work, never seen\n")
ok, _ = g.discard(r, ["b.txt"])
case("discard, edited after", {"b.txt": "seen\n"}, "b.txt was edited", {"ok": ok, "folder": read(r, "b.txt")})
r = repo(); put(r, "[id].txt", "mine\n"); put(r, "i.txt", "not meant\n")
ok, _ = g.discard(r, ["[id].txt"])
case("discard, a name with brackets", ["[id].txt"], "nothing", {"ok": ok, "i.txt": read(r, "i.txt")})

# ── undo, merges ────────────────────────────────────────────────────────────
r = repo(); put(r, "b.txt", "x\n"); sh(r, "commit", "-qam", "never seen")
ok, _ = g.undo_commit(r)
case("undo, one more commit", "mine", "a commit was made", {"ok": ok, "newest": subject(r)})


def moved(branch):
    """origin gains a commit on `branch`, from somebody else."""
    r = repo(); other = r + "-other"
    subprocess.run(["git", "clone", "-q", "-b", branch, r + ".git", other], check=True, timeout=20, capture_output=True)
    put(other, "theirs.txt", "x\n"); sh(other, "add", "-A"); sh(other, "commit", "-qm", "theirs"); sh(other, "push", "-q")
    return r


r = moved("main"); sh(r, "fetch", "-q"); sh(r, "checkout", "-q", "main")
ok, _ = g.pull(r)
case("pull, other branch", "work", "the folder was switched to main", {"ok": ok, "main": subject(r, "main")})
r = moved("work"); sh(r, "fetch", "-q"); sh(r, "checkout", "-qb", "side", "--track", "origin/work")
sh(r, "reset", "-q", "--hard", "origin/main"); put(r, "b.txt", "side\n"); sh(r, "commit", "-qam", "side")
ok, _, _ = g.merge_upstream(r)
case("merge, other branch", "work", "the folder was switched to side", {"ok": ok, "side has theirs": read(r, "theirs.txt") is not None})
r = moved("main"); sh(r, "fetch", "-q"); sh(r, "checkout", "-qb", "side")
ok, _, _ = g.merge_upstream(r, "origin/main")
case("base merged in, other branch", "work", "the folder was switched to side", {"ok": ok, "side has theirs": read(r, "theirs.txt") is not None, "on": sh(r, "branch", "--show-current")})

# ── what stays available ────────────────────────────────────────────────────
r = moved("work"); put(r, "b.txt", "x\n"); before = [sh(r, "rev-parse", "HEAD"), sh(r, "status", "--porcelain"), sh(r, "for-each-ref", "refs/heads")]
ok, _ = g.fetch(r)
case("fetch", "work", "nothing", {"ok": ok, "folder, index and branches as before": before == [sh(r, "rev-parse", "HEAD"), sh(r, "status", "--porcelain"), sh(r, "for-each-ref", "refs/heads")], "behind": g.status(r)["behind"]})
r = repo(); put(r, "[id].txt", "mine\n"); put(r, "i.txt", "not meant\n")
case("the diff of a name with brackets", ["[id].txt"], "nothing", {"files": g.diff(r, "[id].txt").count("diff --git ")})
r = repo(); put(r, "b.txt", "x\n"); sh(r, "add", "b.txt"); put(r, "b.txt", "x\nnot staged\n")
case("the text for a drafted message", "b.txt, its staged part", "nothing", {"holds the unstaged edit": "not staged" in g.diff_multi(r, ["b.txt"])})

text = json.dumps({"about": "Written by contract/git/real_effects.py from the real bridge/git.py of 89bc66d1.", "cases": out}, indent=1, ensure_ascii=False) + "\n"
file = os.path.join(here, "effects.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote {len(out)} effects from {root}")
else:
    with open(file, encoding="utf-8") as f:
        same = f.read() == text
    print(f"{len(out)} effects, {'no difference' if same else 'DIFFERENT'}")
    sys.exit(0 if same else 1)
