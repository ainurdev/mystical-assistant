"""bridge/fillers.py against the cases it shares with the page's copy (lib/fillers.check.ts)."""
import json
import os

import pytest

from bridge import fillers

CASES = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                    "bridge", "dashboard", "web", "src", "lib", "fillers.cases.json"), encoding="utf-8"))["cases"]


@pytest.mark.parametrize("chosen, heard, said, left", CASES)
def test_a_shared_case(chosen, heard, said, left):
    assert fillers.leave_out(said, chosen, heard) == left
    assert fillers.leave_out(left, chosen, heard) == left       # once is enough
