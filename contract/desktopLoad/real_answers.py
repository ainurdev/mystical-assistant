"""What bridge/sysinfo.py answers for GET sysinfo, with made-up numbers in place of a computer's.

    python3 -B contract/desktopLoad/real_answers.py <checkout of 89bc66d1>            compare
    python3 -B contract/desktopLoad/real_answers.py <checkout of 89bc66d1> --write    record

Only two files of the bridge are run, each by itself: sysinfo.py, and node_peer.py for its list of what a
level may ask. psutil is a stand-in, and so are the host name, the load average and the core count: no
processor, memory, disk, process or network of the machine this runs on is read. No server is started, and
no setting, store or pairing is opened. That the dashboard hands host_stats() on as it is, is read in
bridge/dashboard/server.py ("/local/sysinfo"), not run.
"""

import json
import os
import socket
import sys
import types

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
if len(args) != 1:
    sys.exit(__doc__)
root = os.path.abspath(args[0])


def fail(*_a, **_k):
    raise OSError("made up: this can't be measured")


def give(**fields):
    return lambda *_a, **_k: types.SimpleNamespace(**fields)


GB = 1024 ** 3
os.getloadavg = lambda: (3.2, 0.0, 0.0)
os.cpu_count = lambda: 8
socket.gethostname = lambda: "pretend-host.example"
socket.socket.connect = socket.socket.connect_ex = socket.create_connection = fail


def load(name, **modules):
    """One file of the bridge, run as a module of its own with these in place of what it imports."""
    kept = {k: sys.modules.get(k) for k in modules}
    sys.modules.update(modules)
    try:
        with open(os.path.join(root, "bridge", name), encoding="utf-8") as f:
            m = types.ModuleType(name[:-3])
            exec(compile(f.read(), name, "exec"), m.__dict__)
        return m
    finally:
        for k, v in kept.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v


def stats(cpu=lambda interval=None: 42.4, memory=give(used=9.4 * GB, total=31.2 * GB, percent=30.1), without=False):
    fake = types.ModuleType("psutil")
    fake.cpu_percent, fake.virtual_memory = cpu, memory
    fake.net_io_counters = give(bytes_sent=0, bytes_recv=0)
    fake.pids = lambda: [0] * 321
    return load("sysinfo.py", psutil=None if without else fake).host_stats()


bridge = types.ModuleType("bridge")
bridge.config, bridge.node_trust = types.SimpleNamespace(), types.SimpleNamespace()
allowed = load("node_peer.py", bridge=bridge).allowed

cases = [
    ("measured", stats()),
    ("busy", stats(cpu=lambda interval=None: 96.7)),
    ("the processor at 0", stats(cpu=lambda interval=None: 0.0)),
    ("the processor can't be measured", stats(cpu=fail)),
    ("memory can't be measured", stats(memory=fail)),
    ("memory at 0 percent", stats(memory=give(used=0.1 * GB, total=31.2 * GB, percent=0.3))),
    ("no psutil", stats(without=True)),
]
got = {
    "about": "Written by real_answers.py from the bridge at 89bc66d1, with made-up numbers.",
    "levels": {f"{m} {level}": bool(allowed(level, m, "sysinfo")) for m in ("GET", "POST") for level in ("run", "work", "admin")},
    "answers": [{"name": n, "method": "GET", "path": "/node/api/sysinfo", "status": 200, "body": b} for n, b in cases],
}
rows = ",\n".join(json.dumps(a) for a in got["answers"])
text = f'{{"about": {json.dumps(got["about"])},\n"levels": {json.dumps(got["levels"])},\n"answers": [\n{rows}\n]}}\n'
path = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote {len(cases)} answers")
else:
    with open(path, encoding="utf-8") as f:
        if f.read() != text:
            sys.exit("answers.json differs from what the bridge answers")
    print(f"ok: {len(cases)} answers as recorded")
