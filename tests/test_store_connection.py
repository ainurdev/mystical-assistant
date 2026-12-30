"""Every store call opens the database, asks and closes. With nothing else open, each close folded
the write-ahead log into the file and deleted it, and the next open made it again: 66 logs in 12 s
on a live bridge (2026-12-30), and most of what a small read or write took.
Run: python -m pytest tests/test_store_connection.py -q"""

import json
import os
import subprocess
import sys

# In a process of its own: a connection another test left open would keep the log too.
_CALLS = """
import json, os
from bridge import config, store
store.init()
logs = []
for i in range(3):
    store.set_setting("k", str(i))
    store.get_setting("k")
    logs.append(os.stat(config.BRIDGE_DB + "-wal").st_ino if os.path.exists(config.BRIDGE_DB + "-wal") else None)
print(json.dumps([store.get_setting("k"), logs]))
"""


def test_the_log_is_made_once_not_once_per_call(tmp_path):
    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = subprocess.run([sys.executable, "-c", _CALLS], capture_output=True, text=True, cwd=repo,
                         env={**os.environ, "BRIDGE_DB": str(tmp_path / "b.db")})
    assert out.returncode == 0, out.stderr
    value, logs = json.loads(out.stdout)
    assert value == "2"
    assert logs[0] is not None and len(set(logs)) == 1, logs
