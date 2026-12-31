"""bridge/fillers.py against the cases it shares with the page's copy (lib/fillers.check.ts)."""
import json
import os

import pytest

from bridge import fillers

SHARED = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                    "bridge", "dashboard", "web", "src", "lib", "fillers.cases.json"), encoding="utf-8"))


@pytest.mark.parametrize("chosen, heard, said, left", SHARED["cases"])
def test_a_shared_case(chosen, heard, said, left):
    assert fillers.leave_out(said, chosen, heard) == left
    assert fillers.leave_out(left, chosen, heard) == left       # once is enough


@pytest.mark.parametrize("said, edited, ok", SHARED["follows"])
def test_an_edit_is_told_from_another_text(said, edited, ok):
    assert fillers.follows(said, edited) is ok
