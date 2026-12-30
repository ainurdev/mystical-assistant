"""Profiles: which agent and account run a session, and with what settings.

A profile is a named, server-side bundle (agent, account, model, permission
mode, effort, tool switches) that a session is *bound* to (sessions.profile_id)
rather than stamped from. Per knob, a value set by hand in that session wins,
then the profile's, then today's default (effective()). So editing a profile
reaches every session that uses it, from its next turn, except where that
session was set by hand. A turn the bridge runs on another login (the fallback
ladder's handover) moves the session to that login's profile, knobs kept
(follow_account), so the pickers never show a login it no longer runs on. A
resume of a cut turn is not such a move: once a pick has moved the binding
while the turn ran, the resume goes to the pick (resume_login).

save_pick() is the one writer of those hand-set values. It stores NULL for a
pick equal to the profile's. That way a client echoing the picker on every send
(both /run routes do) never pins a session, and picking the profile's value
again is how a knob goes back to following it.

Why a JSON file and not a table: a few rows, edited from one screen, read at
every turn start. It follows the project_config.py pattern: atomic replace,
beside the DB, git-ignored, re-read only when its mtime moves. A project's
default profile is a field in project_config.

What a profile is not: a credential store. A Claude account is an accounts.py
slot and an agent account lives in acp_agents; a profile only names one. This
replaces the dashboard's browser-only PROFILES card (lib/profiles.ts), whose
saved entries the dashboard imports here once.

Defaults: the first boot with no profiles.json seeds one profile per usable
Claude login, named by its alias or email (seed_defaults), and a login added
later gets its own from accounts (add_default). Once the file exists the
person owns the list, so a deleted default stays deleted.

A new session in a project with no default profile of its own gets the
bridge-wide one (default_profile): the one picked in PROFILES (a `settings`
row), else the first Claude profile on a usable login, which after seeding is
the first account added. So a new session is only unbound by unbinding it.
That holds for every way one is made (the servers, the bot, Rivendell, a run);
a VS Code or terminal session gets its project's Claude one when the bridge
first continues it (runner._adopt_native).

Stdlib only.
"""

import json
import os
import sys
import threading
import uuid

from bridge import accounts, acp_agents, config, once, outputstyles, project_config, providers, store

CLAUDE = "claude"
NAME_MAX = 32
ID_MAX = 64          # an agent's mode or effort id
_CLAUDE_ONLY = "Claude models run in a Claude profile"
# session column -> profile field, for the knobs a picker can hand-set
KNOBS = {"model": "model", "permission_mode": "mode", "effort": "effort", "style": "style"}

PATH = os.path.join(os.path.dirname(config.BRIDGE_DB), "profiles.json")
_lock = threading.RLock()
_cache: "tuple[tuple, list]" = ((), [])   # ((path, mtime_ns), rows)


@once.per_build
def _load() -> list:
    global _cache
    try:
        key = (PATH, os.stat(PATH).st_mtime_ns)
    except OSError:
        return []
    if _cache[0] != key:
        try:
            with open(PATH, encoding="utf-8") as f:
                rows = json.load(f)
        except (OSError, ValueError):
            rows = []
        rows = [r for r in rows if isinstance(r, dict) and r.get("id")] \
            if isinstance(rows, list) else []
        _cache = (key, rows)
    return [dict(r) for r in _cache[1]]


def _save(rows: list) -> None:
    global _cache
    os.makedirs(os.path.dirname(PATH), exist_ok=True)
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)
    os.replace(tmp, PATH)
    # mtime can be jiffy-coarse: two saves in one tick would look unchanged.
    _cache = ((), [])


def all_profiles() -> list:
    with _lock:
        return _load()


def get(pid) -> "dict | None":
    if not pid:
        return None
    return next((p for p in all_profiles() if p["id"] == pid), None)


def claude_slot_usable(slot: int) -> bool:
    return any(a["slot"] == slot and not a.get("disabled")
               for a in accounts.list_accounts())


def _check_claude(account: str, model: str, mode: str, effort: str) -> None:
    # Lazy: the servers import this module, and these live in the Mini App's.
    from bridge.miniapp.server import normalize_model_effort, normalize_permission_mode
    if account and not (account.isdigit() and claude_slot_usable(int(account))):
        raise ValueError(f"no usable Claude account in slot {account!r}")
    ok, _, _ = normalize_model_effort(model, None)
    if not ok:
        raise ValueError(f"unknown model {model!r}")
    if mode and normalize_permission_mode(mode) is None:
        raise ValueError(f"unknown permission mode {mode!r}")
    if effort and effort not in config.MINIAPP_EFFORTS:
        raise ValueError(f"unknown effort {effort!r}")


def _check_agent(agent: str, account: str, model: str, mode: str, effort: str) -> None:
    """An agent's model and mode ids are its own (the pickers read them off its
    advertised options), so they're taken as given, except a Claude model
    (safety rule 4)."""
    if acp_agents.preset(agent) is None:
        raise ValueError(f"unknown agent {agent!r}")
    if account and (acp_agents.account(account) or {}).get("agent") != agent:
        raise ValueError(f"no {agent} account {account!r}")
    if acp_agents.is_claude_model(model):
        raise ValueError(_CLAUDE_ONLY)
    if len(mode) > ID_MAX or len(effort) > ID_MAX:
        raise ValueError(f"mode and effort must be at most {ID_MAX} characters")


def _clean(fields: dict, keep_id: "str | None" = None) -> dict:
    """A validated profile body; ValueError carries the message the UI shows."""
    name = str(fields.get("name") or "").strip()
    if not 1 <= len(name) <= NAME_MAX:
        raise ValueError(f"name must be 1-{NAME_MAX} characters")
    if any(p["name"] == name and p["id"] != keep_id for p in _load()):
        raise ValueError(f"a profile named {name!r} already exists")
    agent = str(fields.get("agent") or CLAUDE).strip()
    account = str(fields.get("account") or "").strip()
    model = str(fields.get("model") or "").strip()
    mode = str(fields.get("mode") or "").strip()
    effort = str(fields.get("effort") or "").strip()
    # A style is Claude Code's (bridge/outputstyles.py): another agent's profile has none.
    style = (outputstyles.clean(fields.get("style")) or "") if agent == CLAUDE else ""
    tools = fields.get("tools")
    if tools is not None and not (isinstance(tools, list)
                                  and all(isinstance(t, str) for t in tools)):
        raise ValueError("tools must be a list of deny rules or null")
    if agent == CLAUDE:
        _check_claude(account, model, mode, effort)
    else:
        _check_agent(agent, account, model, mode, effort)
    return {"name": name, "agent": agent, "account": account, "model": model,
            "mode": mode, "effort": effort, "style": style, "tools": tools}


def create(fields: dict) -> dict:
    with _lock:
        p = {"id": "p_" + uuid.uuid4().hex[:8], **_clean(fields)}
        _save(_load() + [p])
        return p


def update(pid: str, fields: dict) -> dict:
    with _lock:
        rows = _load()
        i = next((i for i, p in enumerate(rows) if p["id"] == pid), None)
        if i is None:
            raise KeyError(pid)
        merged = {**rows[i], **fields}
        # Every bound session would switch agents at once, past bind()'s 409.
        if str(merged.get("agent") or CLAUDE).strip() != (rows[i].get("agent") or CLAUDE):
            raise ValueError("A profile's agent can't change; make a new profile")
        # An agent keeps its sessions under the account's home: another account
        # can't resume them. Refused rather than left to fail at the next turn.
        if (rows[i].get("agent") or CLAUDE) != CLAUDE \
                and str(merged.get("account") or "").strip() != (rows[i].get("account") or "") \
                and store.profile_has_agent_session(pid):
            raise ValueError("Sessions on this profile already ran under its account; "
                             "make a new profile for the other account")
        rows[i] = {"id": pid, **_clean(merged, keep_id=pid)}
        _save(rows)
        return rows[i]


def delete(pid: str) -> None:
    with _lock:
        rows = _load()
        p = next((r for r in rows if r["id"] == pid), None)
        if p is None:
            raise KeyError(pid)
        _save([r for r in rows if r["id"] != pid])
    store.unbind_profile(pid, p.get("model") or None, p.get("mode") or None,
                         p.get("effort") or None, p.get("style") or None,
                         None if p.get("tools") is None else json.dumps(p["tools"]),
                         clear=(p.get("agent") or CLAUDE) != CLAUDE)
    project_config.drop_profile(pid)


def default_name(a: dict) -> str:
    """A seeded profile's name: the login's alias, else its email, else its slot."""
    return str(a.get("alias") or a.get("email") or f"Account {a['slot']}")[:NAME_MAX]


def add_default(slot: int) -> "dict | None":
    """One profile that just runs on this Claude login: its name and slot, every
    other knob left to the defaults. Never raises (an account add must not fail
    over it): a taken name falls back to "Account N", a taken "Account N" to
    nothing. None when nothing was made."""
    a = next((a for a in accounts.list_accounts()
              if a["slot"] == int(slot) and not a.get("disabled")), None)
    if a is None:
        return None
    for name in (default_name(a), f"Account {a['slot']}"):
        try:
            return create({"name": name, "account": str(a["slot"])})
        except (ValueError, OSError) as e:
            err = e
    print(f"[profiles] no default profile for account {slot}: {err}", file=sys.stderr)
    return None


def add_agent_default(agent: str, acct: str = "") -> "dict | None":
    """add_default for an agent account (bridge/acp_agents.py): a new account, or
    the machine login's first sign-in or TEST, gets one profile that runs on it,
    so the composer's PROFILE picker offers it without a trip to the editor.
    Only when no profile already runs on that agent and account (a deleted one
    comes back only by hand). Never raises."""
    from bridge import acp_agents               # lazy: acp_agents is leaf-level, keep it so
    p = acp_agents.preset(agent)
    if p is None:
        return None
    acct = acct or ""
    if any(r.get("agent") == agent and (r.get("account") or "") == acct for r in _load()):
        return None
    a = acp_agents.account(acct) if acct else None
    if acct and a is None:
        return None
    label = p["label"] if a is None else f"{p['label']} · {a['label']}"
    for name in (label[:32], f"{p['label']} {acct}"[:32]):
        try:
            return create({"name": name, "agent": agent, "account": acct})
        except (ValueError, OSError) as e:
            err = e
    print(f"[profiles] no default profile for {agent} {acct or 'machine login'}: {err}", file=sys.stderr)
    return None


def seed_defaults() -> None:
    """At boot, before anyone has touched profiles.json: one profile per usable
    Claude login, so the pickers offer the accounts without a trip to the editor.
    Once only: the file existing means the person owns the list from then on
    (a deleted default stays deleted), and with no login yet nothing is written,
    so the next boot still seeds."""
    if os.path.exists(PATH):
        return
    for a in accounts.list_accounts():
        add_default(a["slot"])


def effective(session: "dict | None") -> dict:
    """What this session's next turn runs with, knob by knob."""
    s = session or {}
    p = get(s.get("profile_id")) or {}
    raw = s.get("disabled_tools")
    if raw is not None:
        tools = store.parse_str_list(raw)
    elif p.get("tools") is not None:
        tools = list(p["tools"])
    else:
        tools = None                      # the caller's default applies
    out = {"profile_id": p.get("id"), "agent": p.get("agent") or CLAUDE,
           "account": p.get("account") or "", "disabled_tools": tools,
           "overrides": []}
    for col, field in KNOBS.items():
        out[col] = s.get(col) or p.get(field) or None
        if p and s.get(col):
            out["overrides"].append(col)
    if p and raw is not None:
        out["overrides"].append("disabled_tools")
    return out


def tools_for(session: "dict | None", default: "list | None" = None) -> list:
    """The deny rules this session's next run uses. `default` is
    store.default_disabled_tools() already read, by a caller doing many sessions."""
    t = effective(session)["disabled_tools"]
    if t is not None:
        return t
    return store.default_disabled_tools() if default is None else default


def brief(session: dict, default_tools: "list | None" = None) -> dict:
    """The run-settings half of a session brief, defaults filled in, so both
    composers show what the next turn will actually run. A list passes
    `default_tools` (see tools_for)."""
    e = effective(session)
    mode = e["permission_mode"]
    if mode is None and e["agent"] == CLAUDE:
        mode = config.MINIAPP_PERMISSION_MODE
    elif mode is None:
        # A provider whose modes are Mystical's (Codex) runs its default on no pick
        # (codex_app.policy): say which, so the picker shows a real mode, as Claude's does.
        # An agent that advertises its own keeps None: only it knows its default.
        mode = providers.get(e["agent"]).default_mode
    return {"profile_id": e["profile_id"], "agent": e["agent"], "account": e["account"],
            "model": e["model"], "permission_mode": mode, "effort": e["effort"],
            "style": e["style"], "disabled_tools": tools_for(session, default_tools), "overrides": e["overrides"]}


def history(chat_id: int, include_archived: bool = False) -> list:
    """store.history rows with each session's run settings as brief() gives
    them, so a session opened from History shows its profile's values."""
    return [{**r, **brief(r)} for r in store.history(chat_id, include_archived=include_archived)]


def save_pick(session: dict, field: str, value: "str | None") -> None:
    """Save a person's pick for one knob, keeping the profile live. Unbound, a
    blank model or mode keeps the old pick (no picker offers one), but a blank
    effort is Auto and a blank style Not set, picks of their own, so they clear
    the column."""
    if field not in KNOBS:
        raise ValueError(field)
    p = get(session.get("profile_id"))
    if p is None:
        if value or field in ("effort", "style"):
            store.set_session_field(session["id"], field, value or None)
        return
    follow = not value or value == (p.get(KNOBS[field]) or None)
    store.set_session_field(session["id"], field, None if follow else value)


def _bind_moving(session: dict, new: "dict | None", scope: str) -> "dict | None":
    """With the EXPERIMENTAL switch on, a provider or an agent's account can change
    between turns (bridge/handoff.py). Returns a refusal, or None once the sessions
    are swapped and the next turn is told what it missed."""
    from bridge import handoff, runner   # lazy: both import this module
    why = handoff.refusal(session)
    if not why and session.get("parent_session"):
        why = "A helper stays on the provider it was started on."
    if not why and runner.live_job(session["id"]) is not None:
        why = "A turn is running. Change this after it finishes."
    if why:
        return {"error": why}
    handoff.prepare(session, new or {}, scope)
    return None


def bind(session: dict, pid: "str | None", scope: str = "whole") -> "tuple[dict, int]":
    """Bind (or with "" unbind) a session's profile. Binding clears the knobs
    set by hand so the new profile shows through; unbinding freezes what a
    Claude profile gave, so nothing changes under a running conversation, but
    drops an agent profile's (its ids mean nothing on Claude, where an unbound
    session runs). Another agent only before the first turn: an agent can't
    read another's history."""
    pid = (pid or "").strip() or None
    new = get(pid)
    if pid and new is None:
        return {"error": "no such profile"}, 404
    if pid and pid == session.get("profile_id"):
        # Re-picking it is no change: the knobs set by hand stay (save_pick
        # is how one goes back to following the profile).
        return {"ok": True, "profile_id": pid}, 200
    eff = effective(session)
    new_agent = (new or {}).get("agent") or CLAUDE
    history = (store.count_turns(session["id"]) or session.get("claude_session_id")
               or session.get("agent_session_id"))
    from bridge import experimental               # lazy, as above
    moving = (eff["agent"] != new_agent and history) or (
        session.get("agent_session_id") and ((new or {}).get("account") or "") != eff["account"])
    if moving and experimental.enabled():
        refused = _bind_moving(session, new, scope)
        if refused:
            return refused, 409
    else:
        if eff["agent"] != new_agent and history:
            return {"error": "This session already ran on another agent. Start a "
                             "new session with that profile."}, 409
        # Same agent, other account: the agent's saved session lives in the old
        # account's home, so the next turn couldn't resume it.
        if session.get("agent_session_id") and ((new or {}).get("account") or "") != eff["account"]:
            return {"error": "This session already ran under another account. Start a "
                             "new session with that profile."}, 409
    store.set_session_field(session["id"], "profile_id", pid)
    freeze = pid is None and eff["agent"] == CLAUDE
    for col in KNOBS:
        store.set_session_field(session["id"], col, eff[col] if freeze else None)
    if pid is None and session.get("disabled_tools") is None \
            and eff["disabled_tools"] is not None:
        store.set_disabled_tools(session["id"], eff["disabled_tools"])
    return {"ok": True, "profile_id": pid}, 200


def follow_account(session: dict, slot: int) -> None:
    """A Claude turn is starting on another login than the bound profile's (the
    fallback ladder's handover, a resume, a routed run): bind the session to
    that login's profile, so both composers' PROFILE chip and its next turn go
    with it instead of back to the old login. Only the account changes: what
    the old profile gave is pinned on the session unless the new one gives the
    same. No Claude profile on that login (deleted): left as it is."""
    def login(p):
        return p.get("account") or str(accounts.DEFAULT_SLOT)   # "" = the ambient one
    eff = effective(session)
    if eff["agent"] != CLAUDE or login(eff) == str(slot):
        return
    new = next((p for p in all_profiles()
                if (p.get("agent") or CLAUDE) == CLAUDE and login(p) == str(slot)), None)
    if new is None:
        return
    sid = session["id"]
    store.set_session_field(sid, "profile_id", new["id"])
    for col, field in KNOBS.items():
        store.set_session_field(sid, col, None if eff[col] == (new.get(field) or None) else eff[col])
    if session.get("disabled_tools") is None and eff["disabled_tools"] != new.get("tools"):
        store.set_disabled_tools(sid, tools_for(session))


def resume_login(session: "dict | None", slot: "int | None",
                 runtime: "str | None" = None) -> tuple:
    """Where a resume of a cut turn runs (a restart's, an error's, a refilled
    limit's, a sign-in's), as start_streaming_job's (account_slot, runtime): the
    login the turn ran on, unless the session's Claude profile names another
    usable one by now. Then (None, None), the profile's own.

    The two differ only when the binding moved after the turn started: a pick
    in the PROFILE menu while it ran, or its profile edited. A handover moves
    the binding with the turn (follow_account), so it never shows up here.
    Resuming on the old login would follow it, and the chat went back to the
    account just left (2026-12-13). Unbound, on an agent, or with the profile's
    login gone: the turn's own login, as before."""
    eff = effective(session)
    if not eff["profile_id"] or eff["agent"] != CLAUDE or (runtime or "").startswith("acp:"):
        return slot, runtime
    bound = claude_slot(eff) or accounts.DEFAULT_SLOT
    if bound == (slot or accounts.DEFAULT_SLOT) or not claude_slot_usable(bound):
        return slot, runtime
    return None, None


DEFAULT_KEY = "default_profile"


def default_profile() -> "str | None":
    """The profile a new session gets when its project names none: the picked
    one, else the first Claude profile whose login is usable (or unset)."""
    rows = all_profiles()
    picked = store.get_setting(DEFAULT_KEY)
    if any(p["id"] == picked for p in rows):
        return picked
    return next((p["id"] for p in rows if (p.get("agent") or CLAUDE) == CLAUDE
                 and (not p.get("account") or (p["account"].isdigit()
                                               and claude_slot_usable(int(p["account"]))))),
                None)


def set_default_profile(pid: "str | None") -> None:
    """"" or None goes back to the first account's profile."""
    if pid and not get(pid):
        raise KeyError(pid)
    store.set_setting(DEFAULT_KEY, pid or None)


def project_default(project: str) -> "str | None":
    """The profile a new session in this project is bound to: the project's
    own, else the bridge-wide default."""
    pid = project_config.profile(project)
    return pid if get(pid) else default_profile()


def claude_default(project: str) -> "str | None":
    """project_default() when it runs on Claude, else None: for a session whose
    history is Claude's (a native one) or whose caller brings a Claude model
    (Rivendell), which an agent profile could only refuse."""
    p = get(project_default(project))
    return p["id"] if p and (p.get("agent") or CLAUDE) == CLAUDE else None


def set_project_default(project: str, pid: "str | None") -> None:
    if pid and not get(pid):
        raise ValueError("no such profile")
    project_config.set_profile(project, pid)


def offered_providers() -> list:
    """The providers a provider picker offers: Claude, then each agent preset
    installed on this machine. One not installed is left out: its pick could
    only fail (docs/superpowers/specs/provider-picker.md)."""
    rows = [{"id": CLAUDE, "label": "Claude"}]
    rows += [{"id": p["id"], "label": p["label"], **providers.mode_rows(p["id"])}
             for p in acp_agents.available() if p.get("installed")]
    return rows


def for_provider(agent: str, project: "str | None" = None,
                 session: "dict | None" = None) -> dict:
    """The profile a provider pick binds: the session's own when it already runs
    there, else the project's default, the bridge default, the first profile on
    that provider, in that order. None of those: a new one named for it on its
    default login, knobs unset, made once. ValueError for a provider that isn't
    offered (unknown, or not installed)."""
    agent = (agent or "").strip() or CLAUDE
    if agent not in {p["id"] for p in offered_providers()}:
        raise ValueError(f"{agent!r} isn't a provider this machine can run")
    on = lambda p: bool(p) and (p.get("agent") or CLAUDE) == agent   # noqa: E731
    if session and on(get(session.get("profile_id"))):
        return get(session["profile_id"])
    for pid in ((project_config.profile(project) if project else None), default_profile()):
        if on(get(pid)):
            return get(pid)
    rows = all_profiles()
    if agent == CLAUDE:
        # A Claude profile on a login that's gone would only fail its turn.
        mine = next((p for p in rows if on(p) and (not p.get("account") or (
            p["account"].isdigit() and claude_slot_usable(int(p["account"]))))), None)
    else:
        mine = next((p for p in rows if on(p)), None)
    if mine:
        return mine
    with _lock:   # two quick picks make one profile, not two
        mine = next((p for p in all_profiles() if on(p)), None)
        if mine:
            return mine
        label = CLAUDE.title() if agent == CLAUDE else (acp_agents.preset(agent) or {}).get("label") or agent
        taken = {p["name"] for p in all_profiles()}
        name = label[:NAME_MAX]
        n = 2
        while name in taken:
            name = f"{label[:NAME_MAX - 4]} {n}"
            n += 1
        return create({"name": name, "agent": agent, "account": "", "tools": None})


def api_provider(body: dict, session: "dict | None") -> "tuple[dict, int]":
    """POST …/provider/profile {agent, project?, session_id?}: which profile a
    provider pick binds (made if none), for the client to bind through its
    usual PROFILE path, switch dialog and all. Binds nothing itself."""
    project = str(body.get("project") or (session or {}).get("project") or "") or None
    try:
        p = for_provider(str(body.get("agent") or ""), project, session)
    except ValueError as e:
        return {"error": str(e)}, 400
    return {"ok": True, "profile_id": p["id"], "profile": p}, 200


def claude_account_refusal(agent: str) -> str:
    """Why a session on another agent can't take a Claude account (or any
    runtime but its own): a claude id would land beside the agent's history."""
    label = (acp_agents.preset(agent) or {}).get("label") or agent
    return f"This session runs on {label}; it can't be run on a Claude account."


def claude_slot(eff: dict) -> "int | None":
    """A Claude profile's account as the slot start_streaming_job takes."""
    a = eff.get("account") or ""
    return int(a) if eff.get("agent") == CLAUDE and a.isdigit() else None


def refusal(eff: dict, chat_id) -> "str | None":
    """Why this session's bound profile can't run right now, or None. Never
    a silent fallback to another login (the ladder.resolve_agent rule). An
    agent profile answers acp_agents.run_problem: owner's chat only, installed,
    its account still there, no Claude model."""
    if eff["agent"] != CLAUDE:
        return acp_agents.run_problem(acp_agents.preset(eff["agent"]), eff["account"],
                                      chat_id, eff["model"])
    slot = claude_slot(eff)
    if slot is not None and not claude_slot_usable(slot):
        name = (get(eff.get("profile_id")) or {}).get("name") or "?"
        return (f"Profile {name!r} runs on Claude account {slot}, which is gone "
                f"or disabled. Edit the profile or pick another.")
    return None


def api_list() -> dict:
    return {"profiles": all_profiles(), "default": default_profile(), "providers": offered_providers(),
            "project_defaults": {k: v for k, v in project_config.profiles_by_project().items()
                                 if get(v)}}


def api_write(body: dict) -> "tuple[dict, int]":
    """POST …/profiles: {action: create|update|delete|default, id?, …fields}.
    default with id "" goes back to the first account's profile."""
    action = body.get("action")
    try:
        if action == "create":
            return {"ok": True, "profile": create(body)}, 200
        if action == "update":
            return {"ok": True, "profile": update(str(body.get("id") or ""), body)}, 200
        if action == "delete":
            delete(str(body.get("id") or ""))
            return {"ok": True}, 200
        if action == "default":
            set_default_profile(str(body.get("id") or "").strip() or None)
            return {"ok": True, "default": default_profile()}, 200
    except KeyError:
        return {"error": "no such profile"}, 404
    except ValueError as e:
        return {"error": str(e)}, 400
    return {"error": "action must be create, update, delete or default"}, 400


# What only a Claude session can use, and why, for the routes that refuse the
# rest (both servers). The UI hides them on an agent session; this is the
# backstop for a stale tab or a Mini App that doesn't know yet.
CLAUDE_ONLY = {
    "tools": "Tool and MCP switches are Claude's (--disallowedTools)",
    "policy": "The usage-limit fallback is Claude's account ladder",
    "autocompact": "Compaction is Claude's",
    "goal": "Goals need the goals MCP, which only Claude sessions load",
    "duplicate": "A copy forks Claude's transcript; an agent's would start with no history",
}


def claude_only_refusal(session: "dict | None", what: str) -> "str | None":
    """None on a Claude session; else why `what` (a CLAUDE_ONLY key) isn't offered."""
    agent = agent_for(session)
    if agent == CLAUDE:
        return None
    from bridge import experimental             # lazy, as below
    if what == "goal" and experimental.enabled():
        return None                             # the gateway's goal tools (bridge/gateway.py)
    from bridge import acp_agents                # lazy, as add_agent_default
    label = (acp_agents.preset(agent) or {}).get("label", agent)
    return f"{CLAUDE_ONLY[what]}; this session runs on {label}."


def agent_for(session: "dict | None", profile_id=None, project=None) -> str:
    """The agent a run or a pick is for: the session's, else the one a fresh
    session would be bound to (that profile_id, else the project's default,
    as runner._resolve_session binds it), else Claude."""
    if session:
        return effective(session)["agent"]
    p = get(profile_id) or get(project_default(project))
    return (p or {}).get("agent") or CLAUDE


def run_values(model, mode, effort, agent=CLAUDE) -> tuple:
    """Validate a run's or a pick's model/mode/effort for the agent it runs on.
    Returns (error or None, model, mode, effort); blanks become None. Claude's
    go through the Mini App's normalizers. Another agent's ids are its own and
    pass as given, except a Claude model (safety rule 4); unknown ones are a
    log row in the turn (acp.Turn.apply)."""
    if agent != CLAUDE:
        m, p, e = (str(v or "").strip() or None for v in (model, mode, effort))
        if acp_agents.is_claude_model(m):
            return _CLAUDE_ONLY, None, None, None
        if len(p or "") > ID_MAX or len(e or "") > ID_MAX:
            return f"mode and effort must be at most {ID_MAX} characters", None, None, None
        own = providers.get(agent).modes
        if p and own and not providers.mode(agent, p):
            # Mystical defines this provider's modes (Codex: approval + sandbox pairs), so an
            # id outside them could only run as the default: refused here, not in the turn.
            return f"{agent} has no mode {p!r}: one of {', '.join(m['value'] for m in own)}", None, None, None
        return None, m, p, e
    from bridge.miniapp.server import normalize_model_effort, normalize_permission_mode
    ok, m, e = normalize_model_effort(model, effort)
    if not ok:
        return "invalid model", None, None, None
    p = normalize_permission_mode(mode)
    if (mode or "").strip() and p is None:
        return "invalid permission_mode", None, None, None
    return None, m, p, e
