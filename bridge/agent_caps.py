"""What each kind of agent can do, in one table.

The bridge grew up on Claude, so "can this session do X" was answered by asking
whether it was Claude: `startswith("acp:")` in the runner, `claude_only_refusal`
in the routes, `agent !== "claude"` in the composers. With the EXPERIMENTAL
switch on, those read this table, and the UI gets the same answers in the session
brief (`caps`), so a surface never guesses.

Every value here is something measured or read, not hoped for:

  steer  "native": a stream-json user message folds in at the next tool boundary.
         "soft": ACP v1 has no mid-turn message. Kimi Code 2.4.1 answers a second
         session/prompt with -32600 turn.agent_busy (tried 2026-11-06). So the
         bridge waits for the running tool, sends session/cancel and prompts the
         same session on the same connection (acp.soft_steer). The same test
         showed the context survives: the agent knew what it had been told and
         which commands had finished.
  ask    "native": AskUserQuestion. "gateway": the ask_user tool (bridge/gateway.py).
         Kimi Code times an MCP call out at 60 s (tried 2026-11-06), so on an
         agent a card can't block a tool call: the turn pauses with the same
         cancel, and the answer is the next prompt on that connection.
  block  Whether an MCP tool call may wait on a person. Claude's may; an agent's
         may not (above).
  system_prompt  Whether the bridge's instructions can go outside the conversation.
         Codex: developerInstructions on thread/start (codex app-server 0.177).
  native_ask, bg_tasks  AskUserQuestion is native (no gateway ask_user); it has
         background shell tasks the bridge waits on. Both Claude's alone.

Codex over `codex app-server` (2026-12-15, 0.177.4): steer "native" (turn/steer
folds a message into the running turn), block True (the gateway's
tool_timeout_sec is set per run, so a card can hold the call).

A preset nobody has measured gets the conservative row (AGENT): what ACP v1
promises and no more.

Stdlib only; nothing here may raise into a turn.
"""

from bridge import experimental, providers

CLAUDE = "claude"

# The rows themselves live in bridge/providers.py, one per provider; AGENT is the
# floor an unmeasured preset gets. native_ask/bg_tasks split what system_prompt used
# to stand for in the gateway (see providers' docstring).
AGENT = providers.AGENT_CAPS

# Tokens of history a provider's new session can take. Kimi's and the others'
# real windows aren't reported at session/new, so a known model name decides and
# anything else gets the common floor. Only the switch dialog reads this.
WINDOW_DEFAULT = 200_000
_WINDOWS = (("k3-256k", 256_000), ("1m", 1_000_000), ("opus", 200_000), ("sonnet", 200_000))
# Leave room for the work itself: history may fill this share of the window.
WINDOW_SHARE = 0.7


def caps(agent: "str | None") -> dict:
    """The capability row for an agent id ("claude" or a preset id)."""
    return providers.caps(agent)


def window(model: "str | None") -> int:
    m = (model or "").lower()
    return next((n for key, n in _WINDOWS if key in m), WINDOW_DEFAULT)


def history_budget(model: "str | None") -> int:
    """Tokens of chat history the switch may send a new session directly."""
    return int(window(model) * WINDOW_SHARE)


def brief(agent: "str | None") -> "dict | None":
    """The session brief's `caps`: None while the switch is off, so a client
    keeps its old rules and nothing about the payload's meaning changes."""
    return caps(agent) if experimental.enabled() else None
