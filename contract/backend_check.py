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
from bridge import models as claude_models  # noqa: E402
names = controls.split("CLAUDE_MODELS", 1)[1].split("];", 1)[0]
assert [{"id": i, "label": n} for i, n in re.findall(r'id: "(\w+)", label: "(\w+)"', names)] == claude_models._fallback(), "models"
efforts = controls.split("CLAUDE_EFFORTS", 1)[1].split("].map", 1)[0]
assert set(re.findall(r'"(\w+)"', efforts)) == config.MINIAPP_EFFORTS, "efforts"

with open(os.path.join(os.path.dirname(here), "shared", "node", "flow.ts"), encoding="utf-8") as f:
    flow = f.read()
with open(os.path.join(here, "mock", "starts.ts"), encoding="utf-8") as f:
    starts = f.read()
from bridge import flowsettings, paths, runner, skillflows  # noqa: E402

flow_id = re.compile(re.search(r"!/(\^\[a-z\].*?\$)/\.test\(f\.id\)", flow)[1])
assert all(flow_id.match(x) for x in flowsettings.FLOWS), "flow ids"
assert skillflows._LABEL.pattern.lower() == flow_id.pattern.strip("^$"), "a skill flow's id"
assert paths.BY.keys() == {"you", "guess"}, "who picked a flow"
trims = flow.split("FLOW_TRIMS", 1)[1].split("];", 1)[0]
assert tuple(re.findall(r'"(\w+)"', trims)) == runner._PONYTAIL_LEVELS, "trims"
assert set(re.findall(r"^  (\w+): \(v\)", flow, re.M)) == set(flowsettings._RUN), "a flow's run"
for name in flowsettings.FLOWS:     # the mock's steps, spread out as starts.ts has them
    const = {m[1]: m[2] for m in re.finditer(r"(GRILL|REVIEW|RETRO|AUDIT): Station = (\[.*?\])", starts)}
    const["...PARTS"] = steps = re.search(r"PARTS: Station\[\] = \[(.*)\];", starts)[1]
    const = {"...PARTS.slice(1)": steps.split("], ", 1)[1], **const}   # the longer name first
    row = re.search(rf"^  {name}: \[(.*)\],$", starts, re.M)[1]
    for k, val in const.items():
        row = row.replace(k, val)
    assert json.loads(f"[{row}]") == [list(st[:3]) for st in paths.PATHS[name]], f"the steps of {name}"

v = read("vectors.json")
p = v["pairing"]
for role in ("node", "device"):
    assert node_trust.proof(p["code"], role, p["fingerprint"], p["nonce_client"], p["nonce_node"]) == p[f"proof_{role}"], role
for s in v["signatures"]:
    assert node_trust.body_hash(s["body"].encode()) == s["body_sha256"], s["path"]
    assert node_trust.sign(s["secret"], s["method"], s["path"], s["ts"], s["nonce"], s["body"].encode()) == s["signature"], s["path"]
print(f"ok: routes, limits and vectors match {root}")
