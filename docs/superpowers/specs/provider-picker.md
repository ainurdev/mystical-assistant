# Provider picker: Claude, Kimi or Codex per chat

Status: built (2026-12-15). Branch `feat/provider-picker-switch-claude-kimi-codex`.

## What was there already

The user's screenshot showed no way to choose a provider. The machinery existed, but you
could only reach it through a control that doesn't say "provider":

- **A chat's provider is its bound profile's `agent`** (`bridge/profiles.py`). Profiles
  bundle agent + account + model/mode/effort. The live bridge already had a `Codex`
  profile (agent `codex`, ambient login).
- **The PROFILE menu switches it.** In the COMPACT composer it is the usage ring at the
  end of the rail (the `94% 4d19h` in the screenshot), named by login email, not provider.
- **Switching with history is built** (`bridge/handoff.py`, `SwitchDialog.tsx`, the Mini
  App's own dialog). It is behind the EXPERIMENTAL switch, which is on:
  - The first time on a provider, the next turn starts a fresh session there and gets the
    chat as text: prompts, answers and notes in the prompt, tool output in
    `.mystical/handoff/<chat>.md`. The dialog lets you send the whole chat or the last 5
    turns, and says when it won't fit the new model's window.
  - Back on a provider that already had a session here, that session is resumed and is
    told only the turns since it left.
  - A turn that is running refuses the move (`profiles._bind_moving`). A helper stays on
    the provider it started on.
- The model, mode and effort pickers already follow the session's agent
  (`lib/agents.agentPickers`; Codex efforts come per model from `model/list`).

So this work adds no new switch path. It adds a control named for what it does, and
reuses the profile bind, the handoff and the dialog.

## Decisions

1. **The pick is a provider; it binds a profile.** `profiles.for_provider(agent, project,
   session)` returns which profile a provider pick binds, in this order:
   1. the session's own profile, if it already runs on that provider (no change)
   2. the project's default profile, if it is on that provider
   3. the bridge-wide default profile, if it is on that provider
   4. the first profile on that provider
   5. none exists: a new profile named for the provider (`Codex`, `Kimi Code`) on its
      default login (account `""`), with no knobs set. You can edit or delete it in
      SETTINGS ▸ AI & PROFILES like any other.
   Picking a specific login or a profile's preset stays the PROFILE menu's job.
2. **Which providers are offered:** Claude, plus each agent preset that is installed on
   this machine (`acp_agents` presets with `installed`). Kimi and Codex are the ones
   installed today; opencode or Gemini show up when installed. One that isn't installed
   is not offered: its pick could only fail.
3. **Context across a switch** is the existing handoff, unchanged: a fresh session on the
   new provider seeded with the chat as text (or a resume plus what it missed). We do
   not translate transcripts between formats (see `handoff.py`'s docstring).
4. **Mid-turn:** the provider control is disabled while a turn runs, with the reason
   *Switch after this turn*. The bridge refuses it too (409), for a stale tab.
5. **EXPERIMENTAL off:** a chat with no turns can still change provider (that was always
   allowed). A chat with history shows the control disabled with *Turn on Experimental
   to move a chat between providers*. Claude-only and Kimi-only users see no change in
   behaviour.
6. **New chats.** The sidebar's `+`, a project's `+ NEW` and Create project all open the
   new-session screen (`FreshLaunch`) on an empty chat already bound to the project's
   default profile. That screen gets a **RUNS WITH** row: the provider chips, that
   provider's model, and a *More settings* link that opens the composer's settings
   popover (mode, effort, git level, device, helpers). So every entry point leads to one
   place to set the chat up, with a sensible default. No second picker was added to the
   entry menus themselves.
7. **Mini App:** its composer's settings sheet gets the same provider chips over its
   PROFILE list, through the same bridge route and its existing switch dialog.

## Surfaces

| Surface | Where | Route |
|---|---|---|
| Dashboard composer | PRESET popover, a *Provider* row under *Device* | `POST /local/provider/profile` then the PROFILE bind |
| Dashboard new chat | FreshLaunch *Runs with* row | same |
| Mini App | composer settings sheet, over PROFILE | `POST /api/provider/profile` then `/api/session/profile` |
| Bot | unchanged: `/profile` already binds any profile | — |

A chat on a paired node picks among that node's profiles. The provider row is hidden
there, because those profiles live on the other machine.

## Tests

- `tests/test_provider_picker.py`: the resolution order, creating a missing provider's
  profile once (not again on a second pick), refusing an unknown or uninstalled provider,
  both routes, and a full switch: Claude → Codex → Claude on one session through
  `profiles.bind`, with the handoff prepared and the running-turn refusal.
- `lib/providers.check.ts`: which providers are offered and why one is disabled.

## What the live check found

Run on this branch's code against the real `claude` and `codex` logins, with the bridge's
DB in a temp dir: one chat, Claude → Codex → Claude.

- The first run failed its Codex turn: no model was picked, so Codex used
  `~/.codex/config.toml`'s `model = 'gpt-5.5'`, which is out of the catalogue ("not
  supported with a ChatGPT account"). Every chat switched to Codex with an unset model
  would have hit it. **Fix** (`codex_app.run_turn`): with no model picked, the turn
  names `model/list`'s default, the same model the picker's AGENT DEFAULT row names.
- After the fix: Claude was told a code word. Codex, on a fresh thread seeded by the
  handoff, answered it. Back on Claude, the chat resumed Claude's own session
  (`claude_session_id` kept) and Claude knew Codex had answered and what it said.
