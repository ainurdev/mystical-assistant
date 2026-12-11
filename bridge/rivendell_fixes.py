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


# What a locked run may not change: CI runs it with the network and the repository's
# secrets the run itself never had.
_CI_CONFIG = re.compile(
    r"^(\.github/|\.gitlab-ci\.yml$|\.gitlab/|\.circleci/|\.buildkite/|\.woodpecker|\.drone\.yml$|"
    r"Jenkinsfile|azure-pipelines\.yml$|bitbucket-pipelines\.yml$|\.travis\.yml$|cloudbuild\.ya?ml$)")

# The bridge's own git, run outside the sandbox on a checkout a locked run wrote in:
# no hook (a hooks path may point into the checkout, as husky's does), no fsmonitor.
_SAFE_GIT = ("-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false")
# A branch the bridge pushes: a plain name, so it can't read as an option or a refspec ("+main").
_BRANCH = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]*$")


def _git(workdir: str, *args: str, timeout: int = 15) -> "tuple[int, str]":
    rc, out, err = github._run("git", "-C", workdir, *_SAFE_GIT, *args, timeout=timeout)
    return rc, (out if rc == 0 else err).strip()


def default_branch(workdir: str) -> "str | None":
    """origin's default branch as GitHub says it, never the checkout's own
    refs/remotes/origin/HEAD (a locked run can rewrite those). None when it can't say."""
    rc, out = _git(workdir, "ls-remote", "--symref", "origin", "HEAD", timeout=60)
    m = re.search(r"^ref: refs/heads/(\S+)\tHEAD$", out, re.MULTILINE) if rc == 0 else None
    return m.group(1) if m else None


# Where the bridge keeps origin's base branch for one publish: fetched by force, so a ref
# the run forged in refs/remotes is never what the branch is checked against.
_BASE_REF = "refs/mystical/base"


def current_branch(workdir: str) -> "str | None":
    rc, out = _git(workdir, "rev-parse", "--abbrev-ref", "HEAD")
    return out if rc == 0 else None


def risky_files(workdir: str, base_ref: str, head: str) -> "list | None":
    """The files any commit of `head` since `base_ref` adds or changes that git
    ignores, that are named like a secret, or that configure CI: never pushed
    for a locked run. Every commit counts, not just the end result (a secret
    added and then deleted is still in what a push sends); renames count as adds.
    None when git can't say (no history shared with the base): refused too."""
    rc, _mb = _git(workdir, "merge-base", base_ref, f"refs/heads/{head}")
    if rc != 0:
        return None
    rc, out = _git(workdir, "log", "--format=", "--name-only", "--no-renames", "--diff-filter=AM",
                   f"{base_ref}..refs/heads/{head}", "--")
    if rc != 0:
        return None
    files = sorted({f for f in out.splitlines() if f})
    ignored = set()
    if files:
        rc, out = _git(workdir, "check-ignore", "--no-index", "--", *files)
        if rc not in (0, 1):                          # 1: none ignored
            return None
        ignored = set(out.splitlines())
    return [f for f in files if f in ignored or _SECRET_NAME.search(f) or _CI_CONFIG.search(f)]


def publish(workdir: str, title: str, body: str, branch: "str | None" = None) -> "tuple[bool, str]":
    """Push the branch a locked run left checked out and open its pull request,
    or find the open one it already has. -> (True, the PR's url) or (False, why not).
    The first push (`branch` None) only makes a new branch on GitHub: the run must
    not choose a deploy branch or a teammate's. A fix round's push names the
    branch the first one made, and the run must still be on it."""
    rc, head = _git(workdir, "rev-parse", "--abbrev-ref", "HEAD")
    base = default_branch(workdir)
    if base is None:
        return False, "GitHub would not say which branch is the repository's default, so nothing was pushed."
    if rc != 0 or head in ("HEAD", base):
        return False, f"The run left no feature branch checked out (on {head or '?'}), so there is nothing to push."
    if not _BRANCH.match(head) or ".." in head:
        return False, f"Not pushed: the branch name {head!r} is not a plain one. A person should look at it."
    if branch is not None and head != branch:
        return False, f"Not pushed: the fix round left {head} checked out, not {branch}. A person should look at it."
    if branch is None:
        rc, _out = _git(workdir, "ls-remote", "--exit-code", "--heads", "origin", f"refs/heads/{head}", timeout=60)
        if rc != 2:                                   # 2: no such branch; 0: it exists; else: can't tell
            return False, (f"Not pushed: {head} already exists on GitHub, or GitHub could not say. "
                           f"A locked run only pushes a new branch. A person should look at it.")
    rc, why = _git(workdir, "fetch", "--quiet", "--no-recurse-submodules", "origin",
                   f"+refs/heads/{base}:{_BASE_REF}", timeout=60)
    if rc != 0:
        return False, f"Could not fetch {base} to check the branch against it, so nothing was pushed: {why}"
    rc, ahead = _git(workdir, "rev-list", "--count", f"{_BASE_REF}..refs/heads/{head}", "--")
    if rc != 0 or ahead == "0":
        return False, f"The branch {head} has no commits beyond {base}, so there is nothing to push."
    risky = risky_files(workdir, _BASE_REF, head)
    if risky is None:
        return False, f"Not pushed: git could not compare {head} with {base}. A person should look at it."
    if risky:
        return False, (f"Not pushed: the branch {head} changes files that are ignored or look like secrets "
                       f"({', '.join(risky[:5])}), or that configure CI. A person should look at it.")
    rc, why = _git(workdir, "push", "--no-verify", "--no-recurse-submodules", "origin",
                   f"refs/heads/{head}:refs/heads/{head}", timeout=60)
    if rc != 0:
        return False, f"Could not push {head}: {why}"
    slug = github.remote_slug(workdir)
    if slug is None:
        return False, "Pushed, but the checkout has no GitHub remote to open the pull request on."
    rc, out, _ = github._run("gh", "pr", "list", "-R", slug, "--head", head, "--state", "open",
                             "--json", "url", "-q", ".[0].url")
    if rc == 0 and out.strip():
        return True, out.strip()
    rc, out, err = github._run("gh", "pr", "create", "-R", slug, "--base", base, "--head", head,
                               "--title", title, "--body", body or "", timeout=40)
    m = github._PR_URL_RE.search(out + err)
    return (True, m.group(0)) if rc == 0 and m else (False, f"Could not open the pull request: {(out + err).strip()}")


def pr_in(text: str, repo: "str | None") -> "dict | None":
    """The first pull request `text` links in `repo` (owner/repo, any case), as
    {url}; any repository's when `repo` is None. None when it links none there."""
    for m in github._PR_URL_RE.finditer(text or ""):
        slug = github._parse_slug(m.group(0).split("/pull/")[0])
        if repo is None or (slug or "").lower() == repo.lower():
            return {"url": m.group(0)}
    return None


def wait_checks(url: str, stale: "str | None", stop: threading.Event, wait_s: float,
                grace_s: float = 300.0, poll_s: float = 30.0) -> "str | None":
    """The checks of the PR at `url` once they settle: "pass", "fail", None when
    it has none, "unchanged" when its head is still `stale` (the commit whose
    checks failed: the fix round pushed nothing) after `grace_s`, or "pending"
    when they still run after `wait_s` (or the worker stops). No checks within
    `grace_s` of the first look means the repository runs none. `stale` None is
    the first look, at whatever the PR holds."""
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
