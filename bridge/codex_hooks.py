"""Mystical's hooks on Codex: the git level's live check and the rules, per run.

Codex 0.177 runs hooks the way Claude Code does (PreToolUse answers allow, deny or
ask; Stop can keep it working), and takes them on its command line (`-c hooks.<Event>
=[...]`), where they exist for that one process. That is Claude's delivery too
(`--settings` per run), so nothing in your config.toml is a hook of ours and a
terminal `codex` never runs one. Kimi, which has no per-run hooks, needs a managed
block in its config instead (rules.py).

Trust. Codex refuses to run a hook it hasn't been told to trust, and `-c` can't carry
trust: it lives in the user config as `hooks.state."<key>".trusted_hash`, where key is
the hook's place (`/<session-flags>/config.toml:pre_tool_use:0:0`, event, group,
handler) and the hash is of its definition. Tried 2026-12-15 on 0.177.4: such an entry
makes a `-c` hook trusted, and only a hook with that exact definition in that place.
So every hook here has a definition that never changes (the chat rides in the env, not
the command line: gitlevel.py --hook-env), and each event keeps the same order (the
git check first), so its key never moves. ensure_trust() asks app-server itself to list
them and writes their entries with Codex's own config/value/write. Mystical never edits
that TOML by hand, and trusts nothing but its own hooks: one only present on our command
line, at the place and with the hash we put there.

shortcut: the trust is per Codex home, written once per bridge process on the first
Codex turn there (a second of a probe). Adding a home (a Codex account) trusts it on its
first turn the same way.

Stdlib only. Nothing here may raise into a turn.
"""

import json
import os
import shlex
import sys
import threading

from bridge import providers, rules

_lock = threading.Lock()
_trusted: set = set()            # Codex homes whose entries this process wrote or saw


# The git check may wait on an ASK card (gitlevel._card): its timeout is a card's, not a
# script's. Codex runs a hook that times out as if it said nothing, so the hook gives up
# first (gitlevel.CARD_WAIT) and refuses.
GIT_CHECK_TIMEOUT = 3600


def git_check_command() -> str:
    return " ".join(shlex.quote(a) for a in (
        sys.executable, "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "gitlevel.py"), "--hook-env"))


def _handler(command: str, timeout: int = 30) -> dict:
    return {"type": "command", "command": command, "timeout": timeout}


def every_hook() -> dict:
    """The whole set Mystical may ever pass Codex, each event in its fixed order: what
    ensure_trust() trusts. A run passes a subset (hooks_for), every hook in the same place."""
    out = {"PreToolUse": [{"matcher": "Bash", "hooks": [_handler(git_check_command(), GIT_CHECK_TIMEOUT)]}]}
    for e in _rule_events():
        out.setdefault(e, []).append({"hooks": [_handler(rules.dispatcher_command(e))]})
    return out


def _rule_events() -> list:
    """Every Codex event a rule in the catalogue can use, in a fixed order."""
    p = providers.get("codex")
    out = []
    for r in rules.CATALOG:
        if "codex" in r["agents"]:
            out += [e for e in r["events"] if e in p.hook_events and e not in out]
    return sorted(out)


def hooks_for(session: "dict | None") -> dict:
    """This run's hooks: the git check (every chat's run), and the dispatcher for each
    event a rule is on for here. The git check is PreToolUse's first group and a
    dispatcher always its event's last, so a kept hook's key never moves."""
    if not session:
        return {}
    want = set(rules.events_on("codex", session.get("project"), session))
    git = git_check_command()
    out = {}
    for event, groups in every_hook().items():
        keep = [g for g in groups if g["hooks"][0]["command"] == git or event in want]
        if keep:
            out[event] = keep
    return out


def _toml(v) -> str:
    """A value in TOML's inline form: what `-c key=value` reads."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, str):
        return json.dumps(v)          # a JSON string is a valid TOML basic string
    if isinstance(v, list):
        return "[" + ", ".join(_toml(x) for x in v) + "]"
    if isinstance(v, dict):
        return "{" + ", ".join(f"{json.dumps(k) if not k.isidentifier() else k} = {_toml(x)}"
                               for k, x in v.items()) + "}"
    raise TypeError(type(v))


def cli_args(hooks: dict) -> list:
    """`-c hooks.<Event>=[...]` for each event."""
    out = []
    for event, groups in hooks.items():
        out += ["-c", f"hooks.{event}={_toml(groups)}"]
    return out


def ensure_trust(argv: list, env: dict, home: str) -> bool:
    """Trust Mystical's own hooks in this Codex home, once per process. True when they
    are trusted (or were already). Never raises."""
    with _lock:
        if home in _trusted:
            return True
    from bridge.acp import AcpError, AcpClosed, Conn
    conn = None
    try:
        conn = Conn([*argv, *cli_args(every_hook())], env=env, cwd=os.path.expanduser("~"),
                    on_notify=lambda m, p: None,
                    on_request=lambda rid, m, p: (_ for _ in ()).throw(AcpError(-32601, m)))
        conn.request("initialize", {"clientInfo": {"name": "mystical-assistant", "version": "1"}}, 30)
        conn.notify("initialized", {})
        res = conn.request("hooks/list", {"cwds": [os.path.expanduser("~")]}, 30)
        ours = {g["hooks"][0]["command"] for gs in every_hook().values() for g in gs}
        for d in res.get("data") or []:
            for h in d.get("hooks") or []:
                if (h.get("source") == "sessionFlags" and h.get("trustStatus") != "trusted"
                        and h.get("command") in ours and h.get("key") and h.get("currentHash")):
                    conn.request("config/value/write", {
                        "keyPath": f'hooks.state."{h["key"]}".trusted_hash',
                        "value": h["currentHash"], "mergeStrategy": "upsert"}, 30)
        with _lock:
            _trusted.add(home)
        return True
    except (AcpError, AcpClosed, OSError) as e:
        print(f"[codex hooks] trust in {home}: {e!r}", file=sys.stderr)
        return False
    finally:
        if conn:
            conn.close()


def trust_user_hooks(commands: set, home: "str | None" = None) -> int:
    """Trust hooks you added in Settings (hooks_config) to Codex's hooks.json: only those
    commands, from that file. Returns how many it trusted. Never raises."""
    from bridge import acp_agents
    from bridge.acp import AcpError, AcpClosed, Conn
    p = acp_agents.preset("codex")
    exe = acp_agents._resolve(p["cmd"][0]) if p else None      # noqa: SLF001
    if not exe:
        return 0
    env = acp_agents.env_for(p, None)
    if home:
        env["CODEX_HOME"] = home
    conn, n = None, 0
    try:
        conn = Conn([exe, *p["cmd"][1:]], env=env, cwd=os.path.expanduser("~"), on_notify=lambda m, q: None,
                    on_request=lambda rid, m, q: (_ for _ in ()).throw(AcpError(-32601, m)))
        conn.request("initialize", {"clientInfo": {"name": "mystical-assistant", "version": "1"}}, 30)
        conn.notify("initialized", {})
        res = conn.request("hooks/list", {"cwds": [os.path.expanduser("~")]}, 30)
        for d in res.get("data") or []:
            for h in d.get("hooks") or []:
                if (h.get("source") == "user" and str(h.get("sourcePath") or h.get("key") or "").find("hooks.json") >= 0
                        and h.get("command") in commands and h.get("trustStatus") != "trusted"):
                    conn.request("config/value/write", {"keyPath": f'hooks.state."{h["key"]}".trusted_hash',
                                                        "value": h["currentHash"], "mergeStrategy": "upsert"}, 30)
                    n += 1
    except (AcpError, AcpClosed, OSError) as e:
        print(f"[codex hooks] trust yours: {e!r}", file=sys.stderr)
    finally:
        if conn:
            conn.close()
    return n
