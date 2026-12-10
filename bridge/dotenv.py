"""Read .env into os.environ at the start of every bridge process.

run.sh loads .env with `set -a; . ./.env` and launches the bridge, but a ⟳ (the
rail's go-live, bridge/selfupdate.exec_self) replaces the process with os.execv,
which keeps the old process's environment. So an .env edit never reached a
restarted bridge: on 2026-12-10 BASE_PATH stayed on the old folder through every
⟳ until a full stop/start. The entry script calls load() before anything imports
bridge.config (which freezes the environment at import), so every start, however
it began, runs what .env says now.

Stdlib only and no bridge imports: it runs before config exists. Plain KEY=value
lines with optional quotes and `export`, which is what setup and `mystical config`
write; shell expansion is not done. A key removed from .env keeps its old value.
"""

import os


def load(path: str) -> None:
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        return
    for line in lines:
        s = line.strip()
        if s.startswith("export "):
            s = s[len("export "):].lstrip()
        key, sep, value = s.partition("=")
        if not sep or s.startswith("#") or not key.isidentifier():
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        else:
            value = value.split(" #", 1)[0].strip()
        os.environ[key] = value
