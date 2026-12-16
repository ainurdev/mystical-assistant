"""Unit tests for bridge/github.py slug parsing. Run: python tests/test_github.py"""

import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import github as gh  # noqa: E402


def test_parse_slug():
    for url in ("https://github.com/owner/repo.git", "https://github.com/owner/repo",
                "git@github.com:owner/repo.git", "https://github.com/owner/repo/",
                "https://GitHub.com/owner/repo.git"):
        assert gh._parse_slug(url) == "owner/repo", url
    assert gh._parse_slug("https://github.com/owner/repo.io") == "owner/repo.io"
    for url in ("https://gitlab.com/owner/repo.git", "git@bitbucket.org:owner/repo.git",
                "", "not a url", "https://github.com/owner"):
        assert gh._parse_slug(url) is None, url


def test_remote_slug_and_origin_slug_with_and_without_a_remote():
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    assert gh.remote_slug(d) is None
    assert gh.origin_slug(d) is None
    assert gh.origin_slug(os.path.join(d, "nope")) is None
    subprocess.run(["git", "-C", d, "remote", "add", "origin",
                    "https://github.com/acme/widget.git"], check=True)
    assert gh.remote_slug(d) == "acme/widget"


def test_remote_slugs_reads_every_fetch_remote():
    """A fork tracks its upstream under another name — every remote counts,
    but a push-only mirror url is some other repo."""
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    subprocess.run(["git", "-C", d, "remote", "add", "origin",
                    "git@github.com:ainurdev/apex.git"], check=True)
    subprocess.run(["git", "-C", d, "remote", "add", "nr",
                    "https://github.com/nationalerijschool/apex.git"], check=True)
    subprocess.run(["git", "-C", d, "remote", "set-url", "--push", "origin",
                    "git@github.com:acme/pushmirror.git"], check=True)
    assert gh.remote_slugs(d) == {"ainurdev/apex", "nationalerijschool/apex"}
    assert gh.remote_slugs(tempfile.mkdtemp()) == set()    # not a repo


def test_origin_slug_reads_config():
    """The no-subprocess reader agrees with git, and isn't fooled by a pushurl
    or by a second remote's url."""
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    subprocess.run(["git", "-C", d, "remote", "add", "upstream",
                    "git@github.com:other/fork.git"], check=True)
    subprocess.run(["git", "-C", d, "remote", "add", "origin",
                    "git@github.com:acme/widget.git"], check=True)
    subprocess.run(["git", "-C", d, "remote", "set-url", "--push", "origin",
                    "git@github.com:acme/pushmirror.git"], check=True)
    assert gh.origin_slug(d) == "acme/widget" == gh.remote_slug(d)


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)
