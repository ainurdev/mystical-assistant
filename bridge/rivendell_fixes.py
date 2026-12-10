"""What a Rivendell implementation job does after its run: publish a locked run's
branch, then give the pull request's checks at most a few fix rounds.

Locked runs (R4 of the AI workflow benchmark). Rivendell's claim says
`untrusted` when a task of the job was made from a client's comment. Such a run
has no network (runner's locked mode), so it can't push: it leaves its work
committed on a feature branch, and `publish` pushes that branch and opens the
pull request from here, outside the sandbox. Before it does, `risky_files`
refuses a branch that adds a file git ignores or one named like a secret
(.env, a key): the run can read the checkout, and a push is the one way out it has.

Fix rounds (R6). Rivendell's claim says `fixRounds` (2). Once the pull request is
open the bridge waits for its checks (`wait_checks`). Red, it resumes the run's
session with the failing checks and the tail of their logs (`fix_prompt`), at most
that many times. Still red after the last round, the job ends FAILED with
`needsPerson` and that evidence (`needs_person`), and Rivendell tells the requester.
No checks at all, or checks still running after `ci_wait`, end the job as it is.
"""
import re
import threading

from bridge import github

# A file a run must not push for a locked job, whatever .gitignore says.
_SECRET_NAME = re.compile(
    r"(^|/)(\.env(\..*)?|.*\.pem|.*\.key|.*\.p12|id_(rsa|ed25519|ecdsa)(\.pub)?|\.npmrc|\.netrc|"
    r"credentials(\.json)?|.*secret.*\.(json|ya?ml))$", re.IGNORECASE)


def _git(workdir: str, *args: str, timeout: int = 15) -> "tuple[int, str]":
    rc, out, err = github._run("git", "-C", workdir, *args, timeout=timeout)
    return rc, (out if rc == 0 else err).strip()


def default_branch(workdir: str) -> str:
    """origin's default branch (origin/HEAD), else main."""
    rc, out = _git(workdir, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
    return out.split("/", 1)[1] if rc == 0 and "/" in out else "main"


def risky_files(workdir: str, base: str, head: str) -> list:
    """The files `head` adds or changes since `base` that git ignores or that are
    named like a secret: never pushed for a locked run."""
    rc, out = _git(workdir, "diff", "--name-only", "--diff-filter=AM", f"origin/{base}...{head}")
    if rc != 0:
        return []
    files = [f for f in out.splitlines() if f]
    ignored = set()
    if files:
        rc, out = _git(workdir, "check-ignore", "--no-index", *files)
        if rc == 0:
            ignored = set(out.splitlines())
    return [f for f in files if f in ignored or _SECRET_NAME.search(f)]


def publish(workdir: str, title: str, body: str) -> "tuple[bool, str]":
    """Push the branch a locked run left checked out and open its pull request,
    or find the one it already has. -> (True, the PR's url) or (False, why not)."""
    rc, head = _git(workdir, "rev-parse", "--abbrev-ref", "HEAD")
    base = default_branch(workdir)
    if rc != 0 or head in ("HEAD", base):
        return False, f"The run left no feature branch checked out (on {head or '?'}), so there is nothing to push."
    _git(workdir, "fetch", "--quiet", "origin", base, timeout=60)
    rc, ahead = _git(workdir, "rev-list", "--count", f"origin/{base}..{head}")
    if rc != 0 or ahead == "0":
        return False, f"The branch {head} has no commits beyond {base}, so there is nothing to push."
    risky = risky_files(workdir, base, head)
    if risky:
        return False, (f"Not pushed: the branch {head} adds files that are ignored or look like secrets "
                       f"({', '.join(risky[:5])}). A person should look at it.")
    rc, out, _ = github._run("gh", "pr", "view", head, "--json", "url", "-q", ".url", cwd=workdir)
    if rc == 0 and out.strip():
        rc, why = _git(workdir, "push", "origin", head, timeout=60)
        return (True, out.strip()) if rc == 0 else (False, f"Could not push {head}: {why}")
    ok, res = github.create_pr(workdir, head, base, title, body)
    return (True, res["url"]) if ok and res.get("url") else (False, f"Could not open the pull request: {res.get('output')}")


def wait_checks(url: str, stale: "str | None", stop: threading.Event, wait_s: float,
                grace_s: float = 120.0, poll_s: float = 30.0) -> "str | None":
    """The checks of the PR at `url` once they settle: "pass", "fail", None when
    it has none, "unchanged" when its head is still `stale` (the commit whose
    checks failed: the fix round pushed nothing) after `grace_s`, or "pending"
    when they still run after `wait_s` (or the worker stops). No checks within
    `grace_s` of the first look means the repository runs none."""
    waited = 0.0
    while True:
        head, state = github.pr_status(url)
        moved = stale is None or (head is not None and head != stale)
        if moved and state in ("pass", "fail"):
            return state
        if waited >= grace_s and (not moved or state is None):
            return "unchanged" if not moved else None
        if waited >= wait_s or stop.wait(poll_s):
            return "pending"
        waited += poll_s


def fix_prompt(round_no: int, cap: int, url: str, evidence: str, locked: bool) -> str:
    then = ("Commit the fix on the same branch and leave it checked out; Mystical pushes it."
            if locked else "Commit the fix and push it to the same branch.")
    return (f"The pull request {url} has failing checks. This is fix round {round_no} of {cap}: "
            f"after the last one a person takes over.\n\n"
            f"What failed:\n{evidence or '(gh could not say which checks failed; run the tests and linters yourself)'}\n\n"
            f"Find the cause and fix it. Don't skip, delete or weaken a test or a check to make it pass. "
            f"{then} Reply with a short summary of what you changed and the pull request link.")


def needs_person(rounds: int, url: str, evidence: str) -> str:
    """The error a job ends with when its checks stay red: the first line is the
    message, the rest the evidence."""
    word = "round" if rounds == 1 else "rounds"
    return (f"Needs you: the checks of {url} still fail after {rounds} fix {word}.\n\n"
            f"{evidence or 'gh could not say which checks failed.'}")
