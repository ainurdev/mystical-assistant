"""Holds contract/ against the bridge's own code.

    python3 -B contract/backend_check.py [a checkout, default this one]

routes.json: each route's level is the lowest one node_peer.allowed() lets through.
shared/node: the file limits, permission modes and efforts it copies are the bridge's own.
vectors.json: node_trust makes the same proofs and signatures from the same inputs, so
the Kotlin and Swift code can be tested against these numbers without a desktop.
Name another checkout to compare with work that isn't merged. It opens no port and
starts no bridge, and everything config reads at import points at an empty temp folder.
"""

import json
import os
import re
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(here)
tmp = tempfile.TemporaryDirectory(prefix="mystical-contract-")
os.environ.update(HOME=tmp.name, BASE_PATH=tmp.name, BRIDGE_DB=os.path.join(tmp.name, "bridge.db"),
                  ACCOUNTS_DIR=os.path.join(tmp.name, "accounts"), TELEGRAM_BOT_TOKEN="12345:TESTTOKEN",
                  ALLOWED_CHAT_IDS="555", DASH_TOKEN="test")
sys.path.insert(0, root)

from bridge import node_peer, node_trust  # noqa: E402


def read(name):
    with open(os.path.join(here, name), encoding="utf-8") as f:
        return json.load(f)


for r in read("routes.json")["routes"]:
    path = r["path"].replace("{id}", "0123456789abcdef" * 2)
    lets = [lv for lv in node_trust.LEVELS if node_peer.allowed(lv, r["method"], path)]
    assert lets and lets[0] == r["level"], (r, lets)
for r in read("routes.json")["proposed"]:
    path = r["path"].replace("{key}", "draft-0001")
    assert not node_peer.allowed("run", r["method"], path), f"{path} exists now: move it out of proposed"

# The limits and lists shared/node keeps a copy of: no route tells them.
from bridge import config  # noqa: E402

with open(os.path.join(os.path.dirname(here), "shared", "node", "attach.ts"), encoding="utf-8") as f:
    attach = f.read()
with open(os.path.join(os.path.dirname(here), "shared", "node", "controls.ts"), encoding="utf-8") as f:
    controls = f.read()
assert f"FILE_MAX_BYTES = {config.UPLOAD_MAX_MB} * 1024 * 1024;" in attach, "UPLOAD_MAX_MB"
assert f"FILE_MAX_COUNT = {config.UPLOAD_MAX_COUNT};" in attach, "UPLOAD_MAX_COUNT"
assert f"BODY_MAX_BYTES = {node_peer.MAX_BODY // 1024 // 1024} * 1024 * 1024;" in attach, "MAX_BODY"
modes = controls.split("CLAUDE_MODES", 1)[1].split("];", 1)[0]
assert set(re.findall(r'id: "(\w+)"', modes)) == config.MINIAPP_PERMISSION_MODES, "permission modes"
efforts = controls.split("CLAUDE_EFFORTS", 1)[1].split("].map", 1)[0]
assert set(re.findall(r'"(\w+)"', efforts)) == config.MINIAPP_EFFORTS, "efforts"

v = read("vectors.json")
p = v["pairing"]
for role in ("node", "device"):
    assert node_trust.proof(p["code"], role, p["fingerprint"], p["nonce_client"], p["nonce_node"]) == p[f"proof_{role}"], role
for s in v["signatures"]:
    assert node_trust.body_hash(s["body"].encode()) == s["body_sha256"], s["path"]
    assert node_trust.sign(s["secret"], s["method"], s["path"], s["ts"], s["nonce"], s["body"].encode()) == s["signature"], s["path"]
print(f"ok: routes, limits and vectors match {root}")
