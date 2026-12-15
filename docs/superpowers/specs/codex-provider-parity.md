# Codex as a first-class provider

Status: draft for approval (2026-12-15). Branch `feat/codex-as-a-first-class-provider-on-par`.

## Goal

Codex does everything Claude and Kimi do in Mystical: Butler (as Butler and as a Butler
task), helpers / council / delegate / spawn_on_node, the model, effort and permission
pickers, git levels, work list Start and land, recovery, cards and questions, and all three
surfaces (bot, Mini App, dashboard). It also gets Mystical's MCP tools, shared MCPs and shared
skills. Claude and Kimi must not regress. Where the providers do the same job, that job goes
behind one provider interface, and no module asks "is this Codex?" any more.

## What we found

### Codex on this machine (2026-12-15)

- `codex-cli 0.177.4` at `/usr/bin/codex`, logged in with ChatGPT (team plan).
- The **`codex app-server`** subcommand is JSON-RPC over stdio, the v2 thread/turn/item API.
  - It has 110 client methods, 88 notifications and server→client approval requests.
  - Its schema was generated into `.mystical/scratch/codex-probe/{schema,ts}`.
- There is no `codex acp` and no `codex mcp-server`. The ACP adapter
  (`@agentclientprotocol/codex-acp`) wraps app-server and bundles its **own** older codex:
  0.160.1 in the global 2.2.2 install, 0.159 in the 2.1.1 pin that Mystical uses.
- **`model/list`** returns 13 models (9 listed, 4 hidden). Each has
  `supportedReasoningEfforts` (low…max, plus ultra, plus persistent on 6.3-Astra),
  `defaultReasoningEffort`, `isDefault` and upgrade hints.
  - The top tier, "codex astra", is **gpt-6.3-astra**. There are also gpt-6.2-astra and
    gpt-6-astra.
  - The default is gpt-6.2-sol. The cheaper models are Luna and Terra.
  - `~/.codex/config.toml` says `model = 'gpt-5.5'`, which is no longer in the catalog. That
    is the stale part: the picker must come from `model/list`, never from config or a
    hard-coded list.
- **Hooks** are stable and on. They follow Claude Code's design:
  - Events: PreToolUse, PermissionRequest, PostToolUse, Pre/PostCompact, SessionStart/End,
    UserPromptSubmit, SubagentStart/Stop and Stop.
  - PreToolUse answers `permissionDecision: allow|deny|ask`.
  - Hooks passed with `-c` load as `sessionFlags` but start **untrusted**. Tried:
    a `hooks.state."<key>".trusted_hash` entry in the Codex home's *user* config.toml makes
    them trusted. `-c` cannot carry trust. Codex's own `config/value/write` RPC writes that
    file, so Mystical never hand-edits its TOML.
- **MCP**: `thread/start.config` takes config.toml overrides. Tried: an injected
  `mcp_servers.<name>` started. HTTP servers take `url` plus `bearer_token_env_var`.
- **Skills**: SKILL.md in `.agents/skills`, `~/.agents/skills` and `.codex/skills`.
  - Observed: it also reads `~/.claude/skills`, but **not** a repo's `.claude/skills`.
  - `skills/list`, `skills/extraRoots/set` and `skills/config/write` exist.
  - It invokes a skill with `$name`.
- **Instructions**: `thread/start.developerInstructions`. A resumed thread keeps the
  instructions it started with (Orca found the same). AGENTS.md is read by Codex itself.
- **Approvals**: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`
  and `item/permissions/requestApproval`. Each is answered
  `{decision: accept|acceptForSession|decline|cancel}`.
- **Questions**: `item/tool/requestUserInput` and `mcpServer/elicitation/request`.
- **Steering**: `turn/steer {threadId, expectedTurnId, input}`. This is a native mid-turn
  message.
- **Stop**: `turn/interrupt {threadId, turnId}`.
- **Context and usage**: `thread/tokenUsage/updated` carries a `modelContextWindow`.
  `account/rateLimits/updated` has a 300-minute and a 10080-minute window, the same shape as
  Claude's 5 h and 7 d meters.
- **Threads**: `thread/compact/start`, `thread/fork` and `thread/resume {threadId,
  excludeTurns}`.
- **Policy values**:
  - `approvalPolicy`: `untrusted|on-request|never|{granular}`
  - `sandbox`: `read-only|workspace-write|danger-full-access`

### How t3code and Orca do it (clones in `.mystical/scratch/ref/`)

- Both drive Codex through **`codex app-server`**, never ACP or `exec --json`. Both drive
  Claude through its own SDK, and both put the two behind one adapter interface.
  - t3code: `ProviderAdapter` with `openSession/startTurn/steerTurn/interruptTurn/
    respondToRuntimeRequest`.
  - Orca: `StructuredAgentSessionAdapter`.
- Provider differences are capability flags (`steering`, `fork`, `compact`, `threadGoal`,
  `approvalEnforcement`), never checks on the provider's name.
- MCP servers go in the per-thread `config` as `mcp_servers.<name>`. Neither writes the
  user's config.toml for that.
- Permission maps:
  - Orca: full-access = never + danger-full-access; auto = on-request + workspace-write;
    ask = on-request + read-only.
  - t3code: approval-required = untrusted + read-only.
- t3code's rule, which we adopt: **never emulate a mode by auto-answering approvals.**
- Resume is `thread/resume {excludeTurns: true}`. If the thread is "archived", they call
  `thread/unarchive` and retry. If a fresh thread has "no rollout", they start a new one.
- Models come from `model/list` with cursor paging.

### Mystical today

- **Claude**: `claude -p` stream-json in `runner.Job`.
- **Everyone else** (Kimi, Codex, opencode, Gemini): one ACP client (`bridge/acp.py`) in
  `runner.AcpJob`, with presets in `bridge/acp_agents.py`.
- The per-provider facts are scattered:

  | Where | Provider-specific code |
  |---|---|
  | `agent_caps._OVERRIDES` | Kimi's `/skill:` prefix |
  | `channel._MODE_AT` | the Claude and Kimi mode ladders, with no row for Codex |
  | `council._read_only_mode` | Codex's mode, as its last TEST named it |
  | `rules.py` / `hooks_config.py` | Kimi's config.toml block |
  | `agent_tree.py` | Kimi's sub-agent folders |
  | `mcp_share._AGENT_SOURCES` | a config reader per agent |
  | `gateway.tools_for` | uses `caps["system_prompt"]` to mean "is Claude" |

- **Codex specifically** is a preset row running `npx @agentclientprotocol/codex-acp@2.1.1`.
  What is broken or stale:
  1. It runs a bundled codex 0.159, eighteen releases behind the installed 0.177.4, not the
     user's own binary.
  2. The model list is whatever codex-acp maps, not `model/list`. Efforts per model are lost.
  3. It has no steering. ACP soft-steer cancels the step the model is on, but app-server has
     a real `turn/steer`.
  4. An MCP call can't block on a card: it gets the ACP 60 s pause dance, but Codex's
     `tool_timeout_sec` is configurable.
  5. It has no hooks, so no rules and only git-level layer 2. ASK and COMMIT are not held
     at all in auto mode.
  6. The prompt pack rides in the first user message. Codex has `developerInstructions`.
  7. It has no usage meters, although rate limits arrive on every turn.
  8. Its mode ids come from codex-acp, and the channel's narrowing has no Codex ladder, so a
     Codex helper's mode isn't narrowed.
  9. Its skills reach it only by accident, through `~/.claude/skills`. A project's
     `.claude/skills` reaches it only through skill_share's `.agents/skills` links.
  10. No Codex account exists on this machine (`~/.mystical/agent-accounts.json` is absent),
      so the path has had no recent real use.

## Capability matrix

`today → target`. A blank cell means no change.

| Capability | Claude | Kimi (ACP) | Codex today (codex-acp) | Codex target (app-server) |
|---|---|---|---|---|
| Transport | claude -p stream-json | ACP v1 | ACP v1 via codex-acp 2.1.1 (codex 0.159) | **native `codex app-server`, the user's codex** |
| Model list | live (models.py) | ACP config options | ACP options as codex-acp maps them | **`model/list`, efforts per model, default flagged** |
| Effort | yes | thought_level | thought_level | **per-model `supportedReasoningEfforts` on turn/start** |
| Permission modes | plan/default/acceptEdits/auto/bypass | plan/default/auto/yolo | codex-acp's ids | **read-only / ask / auto / full-access** (below) |
| Live mode/model switch | yes | set_config_option | set_config_option | **applied on the next turn/start, steer-safe** |
| Steer mid-turn | native | soft (cancel + reprompt) | soft | **native (`turn/steer`)** |
| Ask card blocks a tool call | yes | no (pause, answer as next prompt) | no | **yes (`tool_timeout_sec` raised)** |
| Permission cards | yes | yes | yes | yes, with acceptForSession as "allow for chat" |
| System instructions | --append-system-prompt | first prompt | first prompt | **developerInstructions** (resent in the prompt when the thread compacts) |
| Mystical MCP (gateway) | yes | yes | yes (session/new) | yes (`mcp_servers.mystical` in thread config) |
| Shared MCPs | gateway find/call | gateway | gateway | gateway |
| Shared skills | .claude/skills | .agents/skills links, `/skill:` | links, `/` (wrong) | **links, `$name`** |
| Rules (hooks) | per-run settings | managed block in config.toml | none | **per-run `-c` hooks, trusted once via config/value/write** |
| Your own hooks (HOOKS tab) | settings.json | config.toml | none | **list + add/remove in `~/.codex/hooks.json`** |
| Git level layer 1 (live hook) | PreToolUse | none | none | **PreToolUse** |
| Git level layer 2 (git hooks) | yes | yes | yes | yes |
| Git level layer 3 (note) | system prompt | pack | first prompt | developerInstructions |
| Subagents in the tree | detailed | opaque (folders) + hooks | none | **collab items as rows + Subagent hooks** |
| Usage meters | yes | no | no | **yes (`account/rateLimits`)** |
| Context meter | yes | usage_update | usage_update | `thread/tokenUsage` (real window) |
| Compact | yes | no | no | **`thread/compact/start`** |
| Resume / recovery | --resume | session/resume or load | session/resume | `thread/resume`, unarchive retry, fresh thread on no rollout |
| Butler / task | yes | yes | yes | yes (and `become_butler`, now caps-driven) |
| Council seat | yes | yes | yes, mode from TEST | yes, `read-only` is static |
| Helpers / delegate / spawn_on_node | yes | yes | yes, mode not narrowed | yes, narrowed by the provider ladder |
| Images | paths in the prompt | paths | paths | **`localImage` input items** + paths |
| Login | accounts.py | LOG IN (`kimi login`) | hint only | **LOG IN (`codex login --device-auth`)**; key account via `account/login/start` |
| Duplicate chat | yes | no | no | no (later: `thread/fork`) |
| Tool switches (⚒) | yes | no | no | no (Codex can't take a per-run built-in denylist) |

opencode and Gemini stay on the generic ACP row, unchanged.

## The shared provider interface

New module **`bridge/providers.py`**. This is the one place that knows what a provider is.
Everything that branched on a provider's name reads it instead.

```python
@dataclass(frozen=True)
class Provider:
    id: str                 # "claude", "codex", "kimi", "opencode", "gemini"
    label: str
    family: str             # council's cross-family rule
    driver: str             # "claude" (runner.Job) | "acp" (bridge/acp.py) | "codex" (bridge/codex_app.py)
    caps: dict              # what agent_caps.caps() returns today, plus the keys below
    ladder: dict            # rank -> mode id (channel narrowing); None = no narrowing
    read_only: str | None   # the mode a council seat must run in
    modes: tuple            # modes Mystical defines for it; () = the agent advertises its own
    hooks: HookSpec | None  # events it can run, which can block, how they're delivered
    skills: SkillSpec       # dirs it reads, invoke prefix
    mcp_source: Callable | None    # its own configured MCP servers (mcp_share)
    subagents: Callable | None     # rows for agent_tree
```

- **Drivers** share one surface, the functions AcpJob already calls on `acp`:
  `run_turn`, `cancel`, `answer`, `set_options`, `steer`, `pause_for_card`, `card_answered`,
  `probe`.
  - `runner.AcpJob` calls `providers.driver(job)` instead of `acp.` directly.
  - `bridge/acp.py` keeps its code. Its `soft_steer` becomes its `steer`.
- **Caps** gain three keys, so `gateway.tools_for` stops reading `system_prompt` as "is
  Claude":
  - `native_ask`: AskUserQuestion is native.
  - `native_goals`: goals are native.
  - `bg_tasks`: it has background shell tasks to wait on.
  - Claude's and Kimi's tool lists stay byte-identical, and a golden test pins them.
- **`agent_caps`** stays the façade the UI brief and existing tests read. `caps()` returns
  `providers.get(id).caps`.
- **The runtime id stays `acp:<agent>`** in turn rows and jobs. Old rows are in the live DB,
  and master reads that DB. Code reads it as "an agent runtime", and the provider says which
  driver runs it.

## Codex transport: native app-server

**Choice: a stdlib JSON-RPC client for `codex app-server`** (`bridge/codex_app.py`). It
reuses `acp.Conn` for the process group, framing, kill and stderr tail, because that code is
protocol-agnostic. Each turn starts one process, the same model as every agent today.

Why this transport and not the alternatives:

- **Not a codex-acp pin bump.** It bundles its own codex, which always lags the user's, and
  ACP v1 cannot express steer, per-model efforts, rate limits, hooks trust or developer
  instructions.
- **Not `codex exec --json`.** It has no approvals (cards), no steer and no interrupt short
  of a kill.
- **app-server** is what Codex's own IDE extension, t3code and Orca use. It drives the user's
  installed codex, so "current models" stays true when they update.
- **Risk:** the CLI calls app-server "experimental".
  - We pin nothing, but we record a **tested floor (0.177)**. An older codex gets a plain
    "update Codex" refusal.
  - Unknown notifications are ignored, as acp.py ignores unknown update kinds.
  - We do **not** send `experimentalApi`: everything we use is in the stable v2 surface. The
    probe ran without it.

### One Codex turn

1. **Spawn the process**: `codex app-server` with `-c` hooks (below), in the env from
   `acp_agents.env_for`. That env is the existing allow-list, plus `CODEX_HOME` for an
   account and the hook/git-level env.
2. **Handshake**: `initialize`, then the `initialized` notification. Then `account/read`.
   - No account when one is required → `needs_login`, parked for sign-in like Kimi's -32000.
   - A key account with no login in its home → `account/login/start {type: apiKey}` once.
3. **Open the thread**: `thread/start` for a new chat, `thread/resume {excludeTurns}` for one
   that has a thread id. Both send:
   - `model`, `cwd`, `approvalPolicy`, `sandbox` (from the mode)
   - `developerInstructions` (the prompt pack, new threads only)
   - `config`, which carries:
     - `mcp_servers.mystical`: the gateway relay, `tool_timeout_sec: 3600`
     - `model_reasoning_effort`
     - `sandbox_workspace_write.network_access: true` in auto, so `git fetch` and
       `npm i` behave as they do for Claude

   If the resume fails:
   - "archived" → `thread/unarchive`, then resume again.
   - "no rollout" or not found → a fresh thread, with a log row saying the history couldn't
     come along (and the handoff summary, when EXPERIMENTAL is on).
4. **Save the thread id** in `sessions.agent_session_id` before the prompt, as now.
5. **Run the prompt**: `turn/start {threadId, input: [text, localImage…], model, effort,
   approvalPolicy, sandboxPolicy}`. Its `turnId` is kept for steer and interrupt.
6. **Map notifications to the job's events**. These are the same rows `acp.Turn` writes:

   | Codex notification | Job event |
   |---|---|
   | `item/agentMessage/delta` | `text` (buffered) |
   | `item/reasoning/summaryTextDelta` | `thinking` |
   | `item/started` / `item/completed` for commandExecution | `tool` / `tool_done` with output |
   | the same for fileChange | `tool` / `tool_done` with a patch |
   | the same for mcpToolCall | MCP tool rows |
   | the same for webSearch | tool rows |
   | the same for collabAgentToolCall / subAgentActivity | subagent rows |
   | `turn/plan/updated` | todos and chat plan |
   | `thread/tokenUsage/updated` | ctx_tokens and window |
   | `account/rateLimits/updated` | the account's meter |
   | `turn/completed` | result: done, interrupted or failed |
   | `error` | error row |

7. **Approvals become pending cards.** Allow → `accept`. "Allow for this chat" →
   `acceptForSession`. Deny → `decline`. Stop → `cancel`.
   - `item/tool/requestUserInput` becomes a question card.
   - `mcpServer/elicitation/request` becomes `decline` (it's not ours to answer), with a log
     row.
   - Any other server request gets -32601, so nothing hangs.
8. **The turn ends**: close stdin, then `Conn.close()` sweeps the group.

Live controls go through the same driver functions:

- **Steer**: `turn/steer {threadId, expectedTurnId, input}`. If it is refused (the turn just
  ended), the message queues as now.
- **Stop**: `turn/interrupt`, then every card `cancel`, with the grace kill as in acp.
- **Model or mode switch mid-turn**: saved, and applied on the next `turn/start`. That is
  the earliest point app-server takes it; it shows a log row.
- **Compact**: `/compact` typed to a Codex chat becomes `thread/compact/start`.

### Permission modes

These are Mystical-defined ids, the same for every Codex account. Three of them keep the ids
codex-acp used, so saved profiles keep working.

| Mode | approvalPolicy | sandbox | Rank (narrowing) | Claude analogue |
|---|---|---|---|---|
| `read-only` | on-request | read-only | 0 | plan |
| `ask` | untrusted | workspace-write | 1–2 | default / acceptEdits |
| `auto` *(default)* | on-request | workspace-write + network | 3 | auto |
| `full-access` | never | danger-full-access | 4 | bypassPermissions |

- Approvals are never auto-answered to fake a mode.
- A council seat runs `read-only`, and that is now static, not "whatever the last TEST named".

### MCPs, skills, instructions

- **Mystical MCP and shared MCPs**: one gateway relay as `mcp_servers.mystical`, the same
  relay and scoped token every agent gets. Its tool calls may now block on a card (caps
  `block: True`), so `ask_user` behaves like Claude's.
- **The user's own Codex servers**: still loaded by Codex from its config. `mcp_share` reads
  them as now, through `providers.codex.mcp_source`, so they can be shared to other agents.
- **Skills**: `skill_share.sync(cwd)` already links `.claude/skills ↔ .agents/skills`, which
  Codex reads, so Codex needs no second mechanism. The invoke prefix becomes `$`, so the
  composer's skill picker inserts `$name`. The Claude-only gate still applies.
- **Instructions**: `prompt_pack.agent_pack` goes in as `developerInstructions` on a new
  thread.
  - A resumed thread keeps the instructions it started with. When the pack changes or the
    thread compacts (`thread/compacted`), the pack rides in the next prompt, which is
    today's agent behaviour.
  - AGENTS.md stays Codex's own.

### Git levels on Codex

All three layers apply, as on Claude:

1. **A live PreToolUse hook.** Codex runs a fixed hook command,
   `python3 -I bridge/gitlevel.py --hook-env`, injected with `-c` on each run.
   - It reads the chat and project from env (`MYSTICAL_GIT_SESSION`,
     `MYSTICAL_GIT_PROJECT`), so the command and its trust hash never change.
   - The hook answers in the PreToolUse shape Claude and Codex share: deny at OFF, ask at
     ASK (and at COMMIT for a push), allow what the level grants.
   - **Trust**: on boot, and when a Codex account is added, Mystical asks that Codex home's
     app-server for `hooks/list` and writes `hooks.state.<key>.trusted_hash` for **only its
     own hooks**, with `config/value/write`.
   - A terminal `codex` never sees these hooks: they exist only on Mystical's command line.
2. **Git's own hooks**: `pushgate.git_level_env`, the same as Kimi. This holds OFF against
   anything, scripts included.
3. **The note** in developerInstructions.

**Known limit, which makes Codex stricter, not looser.** Codex's workspace-write sandbox
keeps `.git` read-only, so a commit in `auto` asks Codex for escalation, which shows as a
card. At COMMIT or PUSH a commit may therefore still ask once per chat ("allow for this
chat"). `full-access` has no sandbox and commits freely. The smoke test records which
happens.

### Rules and your own hooks

- **Rules** (`bridge/rules.py`): a rule's `agents` gains `codex` for every event Codex
  supports. Codex gets them per run through `-c`, the same delivery Claude gets through
  `--settings`. No managed block is needed. `mask_secrets` stays Claude-only:
  `updatedToolOutput` is unverified on Codex.
- **The HOOKS tab** (`bridge/hooks_config.py`): it lists Codex's hooks from `hooks.json` and
  the `[hooks]` table, and can add or remove entries in `~/.codex/hooks.json`.
  - JSON, so it is written atomically.
  - A hook you add is trusted for you, because adding it is the trust decision. The
    dashboard is the only writer, as for Claude and Kimi.

## Migration: keeping Claude and Kimi safe

Each step is one commit and is green on its own.

1. **Golden tests first.** Pin, as they are today:
   - `agent_caps.caps()` for every agent
   - `gateway.tools_for` names for a Claude chat, a Kimi chat and a Kimi helper
   - the channel ladders, rules' agent lists, and the Kimi hooks block text
   - the ACP argv and env for Kimi
2. **Add `providers.py`** and point the scattered readers at it: agent_caps, channel,
   council, rules, hooks_config, agent_tree, mcp_share, skill_share, gateway. The golden
   tests show Claude and Kimi unchanged.
3. **Driver dispatch in AcpJob.** acp stays the driver for Kimi, opencode and Gemini, with
   no code change in acp beyond `soft_steer → steer`.
4. **Add `bridge/codex_app.py`** and `tests/fake_codex_app_server.py`, a scripted app-server
   like `fake_acp_agent.py`. Then flip the Codex preset to `["codex", "app-server"]` and
   remove the codex-acp row. Old Codex thread ids resume through `thread/resume`, and an id
   that won't resume falls back to a fresh thread with a note.
5. **Codex hooks**: trust writer, rules, gitlevel `--hook-env`, HOOKS tab.
6. **Usage meters** for agent accounts: Codex fills them; others show none, as today.
7. **Frontend and Mini App.**
   - Copy: "over the Agent Client Protocol" becomes per-provider.
   - Per-model efforts in the effort picker.
   - A Codex column in RULES and HOOKS.
   - The Codex LOG IN button.
   - Meters on the AGENTS card.
   - `*.check.ts` for each.
8. **Bot**: `/profile` and `/model` lists are data-driven already. Check them, and add a test
   for a Codex profile's list.

## Test plan

- **Unit, no network:**
  - `test_providers.py`: the registry, and the golden rows for Claude and Kimi.
  - `test_codex_app.py` against the fake app-server, covering:
    - handshake; model/list into the options cache, with efforts per model
    - thread start, and resume plus unarchive retry plus no-rollout fallback
    - delta, reasoning, command, file and MCP items into rows
    - command and file approvals into cards: accept, acceptForSession, decline, cancel
    - requestUserInput into a question card
    - steer, interrupt with the grace kill, token usage, rate limits
    - needs-login and the key-account login
    - `config.mcp_servers.mystical` and the `-c` hooks on the argv; env allow-list, no
      bridge secrets
    - unknown notification and request handling
  - `test_gitlevel.py`: `--hook-env` decisions in Codex's PreToolUse payload shape.
  - `test_rules.py` / `test_hooks_config.py`: the Codex rows, trust writes only for
    Mystical's own hooks, and hooks.json writes.
  - `test_multi_agent.py` / `test_council.py`: the Codex ladder narrowing and the static
    read-only seat.
  - `test_gateway_tools.py`: Codex gets block=True with `ask_user`, and Claude's and Kimi's
    lists are unchanged.
- **Existing suites**: `python3 -m pytest tests/ -q -n 6` and `npm run check` in both web
  apps.
  - **Baseline on this branch before any change**: 5 tests fail, all environment-bound:
    - `test_map_command` ×4: no graphify here
    - `test_site_browser` ×1: it picks up the real `~/.cache/ms-playwright`
  - These are reported, not fixed here unless trivial.
- **Live smoke**, on a worktree bridge instance:
  - Setup: own ports, `BRIDGE_DB` in /tmp, the bot not polling, never the live bridge.
  - For **Codex**, one scripted chat proves:
    - the model pick (gpt-6.3-astra, then a cheap one) and the permission mode
    - a `mystical` MCP tool call (`chat_plan`) and a shared skill by `$name`
    - a spawned helper (delegate)
    - the git level: OFF refuses a commit, ASK puts up a card, PUSH lets a commit through
  - The same smoke path on **Claude** shows no regression.
  - The same smoke path on **Kimi**, **if Kimi Code is signed in.** It isn't on this
    machine (`~/.kimi-code` is absent), so that run will need you to press LOG IN for Kimi
    first, or it is reported as not run.

## Not in this change

- Duplicate chat via `thread/fork`, and Codex's `thread/goal/*` as native goals. Mystical's
  gateway goals already work for Codex.
- One long-lived app-server per session. Per-turn processes are what every agent does
  today, and `turn/steer` covers the main reason to keep one.
- Moving Kimi to the live git-level hook (layer 1). Kimi has the hooks to do it, but this
  change keeps Kimi's behaviour fixed. It is listed as a follow-up.
- opencode and Gemini stay on generic ACP.

## Found in the live smoke (worktree bridge, real Codex 0.177.4)

What the fake app-server couldn't show, fixed and covered by tests since:

- **MCP tool approval is an elicitation.** Outside full-access, Codex asks before every MCP
  tool call with `mcpServer/elicitation/request` tagged `_meta.codex_approval_kind:
  "mcp_tool_call"`. Declining it as a form left `chat_plan` unreachable. Mystical's own
  servers now run with no card in Auto and Full access, and card in Ask first and Read only
  (Claude's default mode cards them too); any other server's call is a permission card.
- **A hook's `ask` is refused by Codex** ("unsupported permissionDecision:ask") and the command
  runs as if no hook spoke. ASK is now a Mystical card the git hook waits on
  (`gitlevel._card` → `gateway._git_ask`), and with no gateway to ask through it refuses.
- **A blocking agent's card answer was lost**: `gateway.answer_card` dropped the row for every
  ACP job before the waiting call read it, so a Codex card answer read "No answer".
- **`.git` is read-only in workspace-write**: a commit the level (or a card) allowed still
  failed. The repo's git dirs are writable roots when the level isn't OFF.
- **`GIT_LEVEL_FILE` didn't reach agents** (their env is an allow-list), so a hook read the
  default file. It rides with the git-level env now.
