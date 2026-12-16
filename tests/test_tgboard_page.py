"""The widget pages (bridge/widgets/): Telegram's limits on each page, and the Node
checks of their scripts (tests/widgets/*.check.mjs, one file per ticket), skipped
without Node."""

import glob
import os
import re
import shutil
import subprocess
import zlib

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = sorted(glob.glob(os.path.join(ROOT, "bridge", "widgets", "*.html")))
CHECKS = sorted(glob.glob(os.path.join(ROOT, "tests", "widgets", "*.check.mjs")))


def test_every_page_keeps_inside_telegrams_limits():
    assert PAGES
    for page in PAGES:
        raw = open(page, "rb").read()
        name = os.path.basename(page)
        assert len(raw) <= 32768, name
        assert len(zlib.compress(raw, 9)) <= 4096, name
        text = raw.decode()
        assert not re.search(r"https?:|//[a-z]|@import|url\(", text, re.I), f"{name} loads nothing from outside"
        assert "@font-face" not in text, name
        assert not re.search(r"<(input|button|select|textarea|form)\b", text, re.I), f"{name}: Telegram strips form controls"
        assert "var(--tg-theme-text-color)" in text and "system-ui" in text, name


def test_the_page_script_checks():
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    for check in CHECKS:
        r = subprocess.run([node, check], capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, os.path.basename(check) + ": " + r.stdout + r.stderr
