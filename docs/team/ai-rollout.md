# Rolling out agentic development to the team

How the team runs Claude Code (and other agents) safely and gets better at it. This page is
the process half of the AI dev workflow benchmark (December 2026, recs 4, 6 and the "for the
team itself" list). Four parts: sandbox every machine, vet every third-party tool, keep
context files small, and run the rollout through one champion.

## 1. Sandbox every machine

Claude Code's OS sandbox confines what Bash commands can touch. Writes stay in the project and
temp dirs, credentials such as `~/.ssh` and `~/.aws` can't be read, and outbound network goes
only to listed domains. `failIfUnavailable` makes Claude Code refuse to start rather than quietly
run unsandboxed. That matters for us because our agents read client-written text (staging
comments, portal messages, tickets), and that text can carry a prompt injection.

Put this in your **user** settings:

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "network": {
      "allowedDomains": [
        "github.com", "*.github.com", "*.githubusercontent.com",
        "registry.npmjs.org", "pypi.org", "files.pythonhosted.org"
      ],
      "allowLocalBinding": true
    }
  }
}
```

- **Which file.** Outside Mystical it's `~/.claude/settings.json`. Under Mystical, each
  account has its own config dir, so it's `~/.mystical/accounts/<n>/settings.json` (whatever
  `$CLAUDE_CONFIG_DIR` is in a session). Set it in every account you use.
- **Not in a repo.** Don't put it in a checked-in `.claude/settings.json`. A project file
  can't be trusted to keep it on, and it would change the sessions of everyone who opens the
  repo. Once we have managed settings, `enabled`, `failIfUnavailable` and
  `allowUnsandboxedCommands: false` move there, and then no repo can loosen them.
- **`allowUnsandboxedCommands: false`** stops the agent retrying a blocked command outside the
  sandbox. When something legitimate is blocked, add its domain or path to the settings; never
  turn the sandbox off for a session.
- **Platforms.** On macOS it works out of the box (Seatbelt). On Linux and WSL2, install
  `bubblewrap` and `socat` first (`sudo apt-get install bubblewrap socat`). If Ubuntu's
  AppArmor blocks `bwrap`, add a profile for it. Native Windows has no sandbox, so with
  `failIfUnavailable` Claude Code won't start there. Run it in WSL2.
  `allowLocalBinding` only has an effect on macOS.
- **More domains.** Add each one as a project needs it: a package mirror, a staging host.
  Keep the list short. Every domain on it is somewhere an injected prompt can send data.

**Tested** on macOS, Claude Code 2.1.337, 2026-12-10, in a headless session with exactly the
settings above:

| Probe | Result |
|---|---|
| `curl https://api.github.com` | 200, allowed |
| `curl https://example.com` | blocked (`CONNECT tunnel failed, response 403`) |
| `touch ~/probe` | blocked (`Operation not permitted`) |
| `touch ./probe` in the project | allowed |
| bind a port on 127.0.0.1 | allowed |

Not tested yet: Linux/WSL2, and a `git push` over SSH. Our remotes are HTTPS, which the
`github.com` entry covers.

## 2. Vet every third-party skill, plugin and tool before it touches a real repo

When we tried these tools hands-on, three of the four orchestration and knowledge tools did
something to the machine that we hadn't asked for:

| Tool | What it did on its own |
|---|---|
| Beads 1.3.4 | `init` set `core.hooksPath` to `.beads/hooks`, which silently turns off our `.githooks` pre-push gate. It auto-committed. Telemetry on by default. |
| OpenSpec | Telemetry on by default (PostHog). Opt out with `OPENSPEC_TELEMETRY=0` or `DO_NOT_TRACK=1`. |
| Vibe Kanban | Telemetry on by default. Agents launch with permissions skipped (`dangerously_skip_permissions`, Codex `danger-full-access`). Opens a browser on start. |
| Claude Squad 1.0.20 | Kill deletes the session's branch, committed work included, without asking. |

The supply-chain risk is real too: a backdoored Claude Code VS Code extension was one of the
period's biggest stories. So before anyone uses a new skill, plugin, MCP server or agent tool
on a client repo:

1. **Read it.** A skill or plugin is prompts plus hooks plus scripts. Read every hook and
   script. Look for network calls, writes outside the project, `git config` and anything that
   runs on install.
2. **Run it somewhere disposable first**: a scratch `HOME` (`HOME=$(mktemp -d)`) and a
   throwaway repo, inside the sandbox above.
3. **Diff what it changed.** Compare `git config --list --show-origin` before and after
   (watch `core.hooksPath`), look at `git log` for commits you didn't make, `git branch` for
   branches that vanished, and `ls -a ~` for new dot-dirs.
4. **Check telemetry.** Find out whether it's on by default and how to turn it off. Set the
   opt-out (often `DO_NOT_TRACK=1`) before first use.
5. **Check destructive defaults.** What do delete, kill and cleanup do to branches and
   worktrees? What permission mode does it start agents in?
6. **Pin the version** you vetted, and vet again when you upgrade.
7. **Record the verdict** in the shared plugin repo (below): tool, version, date, what it does
   unasked, opt-outs, and yes/no.

## 3. Keep context files small

A study at ICLR 2026 (arXiv 2602.11988) found that big AGENTS.md/CLAUDE.md files give no gain in task success and raise cost
by more than 20%, and files written by an LLM slightly hurt. So:

- **CLAUDE.md is an index of about 100 lines.** It holds what the repo is, the one thing that
  bites everyone, how to run tests, the conventions, and which skills exist. Everything else
  goes in a skill or a check.
- **Symlink it as AGENTS.md** (`ln -s CLAUDE.md AGENTS.md`), so Codex and other agents read the
  same file.
- **Incident lore goes in skills.** "This test flakes when the machine is busy" belongs in a
  skill that loads when a test is red, not in every session's context.
- **The most-violated conventions become checks** whose failure message says how to fix it.
  If a rule is already broken in many places, ratchet it: freeze today's offenders in a
  baseline that may only shrink, and fail anything new.

This repo does all four. `CLAUDE.md` is 70 lines and `AGENTS.md` links to it. The flaky-test
lore is in the `bridge-tests` skill. "Never set env in a test module" is
`tests/test_conventions.py`, a ratchet over the 41 older modules that still do it.

## 4. Run the rollout through a champion

Anthropic's Champion Kit and DORA's AI Capabilities Model point the same way: one owner, a
clear policy, small batches and a short shared wiki of durable patterns.

- **Champion:** _(to be named)_. They own this page, the shared plugin repo and the vetting
  verdicts, run the weekly review below, and are who people ask first.
- **Shared, versioned plugin repo.** It holds the team's skills, hooks and settings snippets,
  plus the vetting log. Install it as a Claude Code plugin, pinned by tag, so everyone runs the
  same reviewed version and an upgrade is a PR. Seed it with two or three skills that have
  already earned their place, not a catalogue.
- **Measure from system data, not self-report.** Self-reports overstate gains (METR's
  perception gap; about 30 points in a Stanford sub-study). Claude Code exports cost, tokens,
  edit accept/reject and active time over OpenTelemetry. Never rank people by lines of code or
  AI share.

### 30-day plan

| Week | Goal | Done when |
|---|---|---|
| 1 | Safe by default | Every machine has the sandbox settings (and bubblewrap on Linux/WSL2). Each person has opened one PR with it on. The vetting checklist is in the plugin repo. |
| 2 | One shared way of working | The plugin repo exists, tagged `v0.1`, with 2-3 seeded skills, and everyone has it installed. Each active repo's CLAUDE.md is an index under ~100 lines, with an AGENTS.md symlink. |
| 3 | Practice | Each person ships small batches with an agent and posts one pattern that worked, or one that didn't, to the shared channel. The champion folds repeats into the wiki or a skill. |
| 4 | Look back | Review cost per merged PR, rework and review wait from system data. Keep, change or drop each practice. Set the next 30 days. |

Budget a learning curve of roughly 30-100 hours per person. People are often slower during it,
and that's expected, not a sign to stop. Every quarter, re-test the work we've marked "too hard
for agents": the frontier time horizon is doubling roughly every 3.6 months.
