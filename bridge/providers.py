"""What a provider is, in one table: every agent Mystical can run a session on.

Before this, "what can this agent do" was answered in a dozen places by its name:
agent_caps had Kimi's skill prefix, channel had a mode ladder for Claude and Kimi
(and none for Codex, so a Codex helper's mode wasn't narrowed), council guessed
Codex's read-only mode from whatever its last TEST named, rules and agent_tree
knew Kimi's folders, and gateway read `system_prompt` as "is this Claude". t3code
and Orca, which run Claude and Codex side by side, both keep provider differences
as capability flags on one adapter interface and never branch on a name; this is
that table for Mystical (spec: docs/superpowers/specs/codex-provider-parity.md).

A Provider says:
  driver     which module runs its turns: "claude" (runner.Job, `claude -p`),
             "acp" (bridge/acp.py) or "codex" (bridge/codex_app.py). An agent
             driver exposes the same functions (DRIVER_API), so AcpJob, council
             and gateway call `driver(...)`, never a protocol module by name.
  caps       what agent_caps.caps() returns: the UI's session brief reads it.
  ladder     rank -> this provider's own mode id, for narrowing a helper's mode
             to its chat's (channel). None: modes aren't narrowed, only "plan"
             for a reader, as before.
  read_only  the mode a council seat must run in; None = the agent's default,
             which the seat's watchdog then keeps from acting.
  modes      modes Mystical defines for this provider (Codex: its approval and
             sandbox pairs). Empty: the agent advertises its own over ACP.
  hook_events  hook events Mystical can deliver to it, and which may block.
  subagent_home  where an agent keeps its own sub-agents' folders (agent_tree).

The runtime id on jobs and turn rows stays "acp:<agent>" for every non-Claude
agent: the live DB holds such rows and master reads them. It means "an agent
runtime"; the provider says which driver runs it.

Stdlib only; nothing here may raise into a turn.
"""

from dataclasses import dataclass, field

CLAUDE = "claude"

# The functions an agent driver module exposes (bridge/acp.py, bridge/codex_app.py).
DRIVER_API = ("run_turn", "cancel", "answer", "set_options", "steer", "pause_for_card",
              "card_answered", "probe")

# Capability rows. Every value is something measured or read (agent_caps' docstring
# says which and when). The three keys after `skills_prefix` split what `system_prompt`
# used to stand for: native_ask (AskUserQuestion, so no gateway ask_user/run_project/
# goals), bg_tasks (background shell tasks the bridge waits on).
_CLAUDE_CAPS = {"steer": "native", "ask": "native", "block": True, "system_prompt": True,
                "subagents": "detailed", "usage": True, "compact": True, "tools_switch": True,
                "goals": True, "duplicate": True, "skills_prefix": "/",
                "native_ask": True, "bg_tasks": True}
# What ACP v1 promises and no more: a preset nobody has measured gets this.
AGENT_CAPS = {"steer": "soft", "ask": "gateway", "block": False, "system_prompt": False,
              "subagents": "opaque", "usage": False, "compact": False, "tools_switch": False,
              "goals": True, "duplicate": False, "skills_prefix": "/",
              "native_ask": False, "bg_tasks": False}
# Codex over `codex app-server` (0.177.4, read 2026-12-15): turn/steer is a real
# mid-turn message; an MCP call's timeout is ours to set (tool_timeout_sec), so a
# card can block it; developerInstructions sit outside the conversation;
# account/rateLimits gives the 5 h and weekly windows; thread/compact/start compacts.
# Skills are invoked as $name. No built-in denylist per run (tools_switch), and no
# duplicate yet (thread/fork, later).
_CODEX_CAPS = {**AGENT_CAPS, "steer": "native", "block": True, "system_prompt": True,
               "subagents": "events", "usage": True, "compact": True, "skills_prefix": "$"}

# Codex's permission modes: Mystical's own, the same for every account. Three ids are
# the ones codex-acp used, so profiles saved before keep their pick. Never emulated by
# auto-answering approvals: each is a real approvalPolicy and sandbox pair.
CODEX_MODES = (
    {"value": "read-only", "name": "Read only", "approval": "on-request", "sandbox": "read-only"},
    {"value": "ask", "name": "Ask first", "approval": "untrusted", "sandbox": "workspace-write"},
    {"value": "auto", "name": "Auto", "approval": "on-request", "sandbox": "workspace-write"},
    {"value": "full-access", "name": "Full access", "approval": "never", "sandbox": "danger-full-access"},
)
CODEX_DEFAULT_MODE = "auto"

# Hook events Codex 0.177 runs (its HookEventName list), in Claude's spelling, and the
# ones whose answer can stop the action.
CODEX_HOOK_EVENTS = ("UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PreCompact",
                     "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop", "Stop")
CODEX_CAN_BLOCK = ("UserPromptSubmit", "PreToolUse", "PermissionRequest", "Stop")


@dataclass(frozen=True)
class Provider:
    id: str
    label: str
    family: str
    driver: str
    caps: dict
    ladder: "dict | None" = None
    read_only: "str | None" = None
    modes: tuple = ()
    default_mode: "str | None" = None
    hook_events: tuple = ()
    can_block: tuple = ()
    subagent_home: "tuple | None" = None     # (env var, default dir) of its sessions' folders
    extra: dict = field(default_factory=dict)


_PROVIDERS = (
    Provider("claude", "Claude", "Anthropic", "claude", _CLAUDE_CAPS,
             ladder={0: "plan", 1: "default", 2: "acceptEdits", 3: "auto", 4: "bypassPermissions"},
             read_only="plan"),
    Provider("codex", "Codex", "OpenAI", "codex", _CODEX_CAPS,
             ladder={0: "read-only", 1: "ask", 2: "ask", 3: "auto", 4: "full-access"},
             read_only="read-only", modes=CODEX_MODES, default_mode=CODEX_DEFAULT_MODE,
             hook_events=CODEX_HOOK_EVENTS, can_block=CODEX_CAN_BLOCK),
    Provider("kimi", "Kimi Code", "Moonshot", "acp", {**AGENT_CAPS, "skills_prefix": "/skill:"},
             ladder={0: "plan", 1: "default", 2: "default", 3: "auto", 4: "yolo"},
             read_only="default",
             hook_events=("UserPromptSubmit", "PreToolUse", "Stop", "PostToolUse", "PostToolUseFailure",
                          "SubagentStart", "SubagentStop", "PostCompact"),
             can_block=("UserPromptSubmit", "PreToolUse", "Stop"),
             subagent_home=("KIMI_CODE_HOME", "~/.kimi-code")),
    Provider("gemini", "Gemini CLI", "Google", "acp", dict(AGENT_CAPS), read_only="default"),
    # opencode asks by its preset's OPENCODE_PERMISSION, so a seat has no mode to set.
    Provider("opencode", "opencode", "", "acp", dict(AGENT_CAPS)),
)
_BY_ID = {p.id: p for p in _PROVIDERS}
# What an unknown agent id gets: ACP's floor, no ladder, no hooks.
_UNKNOWN = Provider("", "", "", "acp", dict(AGENT_CAPS))
# The ladder a provider without one narrows on: only a reader's plan, as before.
_PLAIN_LADDER = {0: "plan", 1: "default", 2: "default", 3: "default", 4: "default"}


def get(agent: "str | None") -> Provider:
    """The provider for an agent id; Claude for none."""
    if not agent:
        return _BY_ID[CLAUDE]
    return _BY_ID.get(agent) or Provider(agent, agent, "", "acp", dict(AGENT_CAPS))


def all_ids() -> tuple:
    return tuple(_BY_ID)


def caps(agent: "str | None") -> dict:
    return dict(get(agent).caps)


def ladder(agent: "str | None") -> dict:
    return get(agent).ladder or _PLAIN_LADDER


def family(agent: "str | None") -> str:
    return get(agent).family


def mode(agent: "str | None", value: "str | None") -> "dict | None":
    """One of the modes Mystical defines for this provider, or None."""
    return next((m for m in get(agent).modes if m["value"] == value), None)


def mode_rows(agent: "str | None") -> dict:
    """What a picker needs of the modes Mystical defines for this provider: the rows
    ({value, name}) and the one a chat with no pick runs. Empty for Claude (its own
    list is the UI's) and for an agent that advertises its own over ACP."""
    p = get(agent)
    if not p.modes:
        return {}
    return {"modes": [{"value": m["value"], "name": m["name"]} for m in p.modes], "default_mode": p.default_mode}


def agents_with_hooks() -> tuple:
    """Agent ids Mystical can deliver hooks to (rules), Claude first."""
    return tuple(p.id for p in _PROVIDERS if p.id == CLAUDE or p.hook_events)


def driver(agent: "str | None"):
    """The module that runs this agent's turns: bridge/acp or bridge/codex_app.
    None for Claude, whose turns are runner.Job's own."""
    kind = get(agent).driver
    if kind == "codex":
        from bridge import codex_app
        return codex_app
    if kind == "acp":
        from bridge import acp
        return acp
    return None


def driver_of(job):
    """The driver of a running AcpJob: by its runtime 'acp:<agent>'."""
    rt = getattr(job, "runtime", None) or ""
    agent = rt.split(":", 1)[1] if rt.startswith("acp:") else getattr(job, "agent", None)
    return driver(agent) or driver("opencode")


def usage(agent: "str | None", account: "str | None" = "", max_age: "float | None" = None) -> dict:
    """What this provider account has left, in the one shape every surface draws
    (bridge/provider_usage.py): its windows (name, used %, resets_at) and credits.
    Claude's account is its login slot."""
    from bridge import provider_usage
    a = get(agent).id or CLAUDE
    if a == CLAUDE:
        from bridge import accounts, profiles
        slot = int(account) if str(account or "").isdigit() else accounts.DEFAULT_SLOT
        m = accounts.meter(slot) if max_age is None else accounts.meter(slot, max_age)
        return provider_usage.from_claude({**m, "available": m.get("left") is not None}, slot)
    if max_age is None:
        return provider_usage.meter(a, account or "")
    return provider_usage.meter(a, account or "", max_age=max_age)


def usage_all(max_age: "float | None" = None, claude_rows: "list | None" = None) -> list:
    """Every provider account's usage, Claude's logins first."""
    from bridge import provider_usage
    if max_age is None:
        return provider_usage.all_meters(claude_rows=claude_rows)
    return provider_usage.all_meters(max_age, claude_rows=claude_rows)
