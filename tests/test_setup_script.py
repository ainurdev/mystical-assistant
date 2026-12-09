"""setup.sh runs under macOS's bash 3.2, which reads the bytes of a multibyte
character after an unbraced ``$VAR`` as part of the name: ``"$KIMI_PKG…"``
became ``$KIMI_PKG\\xe2`` and died under ``set -u``. Brace a variable that is
followed by non-ASCII text."""
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPTS = [REPO / "setup.sh", REPO / "bin" / "mystical"]


def test_no_unbraced_variable_runs_into_non_ascii():
    bad = []
    for path in SCRIPTS:
        if not path.exists():
            continue
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if re.search(r"\$[A-Za-z_][A-Za-z_0-9]*[^\x00-\x7f]", line):
                bad.append(f"{path.name}:{n}: {line.strip()}")
    assert not bad, "brace these as ${VAR}:\n" + "\n".join(bad)


def test_the_recap_points_at_sorting_folders_into_workspaces():
    # docs/superpowers/specs/workspace-folders.md §6: the dashboard's card does it.
    text = (REPO / "setup.sh").read_text(encoding="utf-8").lower()
    assert "sort your folders into workspaces" in text
