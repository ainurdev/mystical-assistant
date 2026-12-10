# Jobs on a client's words run locked down, and CI gets two fix rounds

A Rivendell implementation job whose task was made from a comment (staging feedback, the portal, a Not quite) quotes what a client wrote, and an agent can't tell a request from an instruction. Such a job now runs **locked down**: Claude Code's sandbox with no network at all, no web tools, no MCP servers, no packs or hooks, and an env cut down to what `claude` itself needs. That takes away the outbound leg of the "lethal trifecta" (private data, untrusted content, a way out), the leg the 2026 Rovo leak went through. The run commits on a feature branch; the bridge, outside the sandbox, pushes it and opens the pull request. Rivendell decides which jobs these are and says `untrusted` on the claim. Decided 2026-12-10 (benchmark recommendation R4).

Every implementation job, locked or not, then gets at most **two CI fix rounds**: the bridge waits for the pull request's checks, and while they are red it resumes the run's session with the failing checks and the tail of their logs. Red after the second round, the job ends FAILED with `needsPerson` and that evidence, and Rivendell tells the requester (`AI_JOB_NEEDS_PERSON`). Rivendell sends the cap as `fixRounds` on the claim; an older Rivendell sends none, and nothing is watched. Decided the same day (R6, Stripe's two-round cap).

## Considered Options

- **bypassPermissions plus the sandbox's network allowlist** (not picked): checked on claude 2.1.341, bypassPermissions approves the sandbox's own network prompt, so `curl https://example.com` got a 200 with an empty allowlist and with a dummy one. `dontAsk` refuses it (the proxy answers 403), so a locked run runs in `dontAsk` with its tools allowed by name.
- **Allow GitHub and the package registries** (not picked): a push or a package request is enough to carry the repository out. With no network the run relies on the checkout's installed dependencies; the bridge does the one push the job needs.
- **Lock down every code-writing job** (not picked, the operator's call): it would cost every job its MCP tools and env, for jobs whose prompts only teammates wrote.

## Consequences

- The bridge never pushes a branch that adds a file git ignores or one named like a secret (`.env`, a key): the run can read the checkout, and the push is its only way out. Such a job ends FAILED saying which files.
- A locked queue-mode batch runs as the one turn the claim's `prompt` holds: the composer queue has no locked mode.
- Boot recovery never resumes an untrusted session (locked, or the tools-off kinds such as meeting notes): its resume would run with every tool. The session is marked `untrusted` before its first turn. Before this, a restart could resume a tools-off meeting-notes run with tools.
- A locked run refuses to start on another agent (ACP) or a paired machine: only Claude Code has the sandbox. With no sandbox on the machine (`failIfUnavailable`), it fails instead of running open.
- Waiting for CI holds the instance's slot, for up to `ci_wait` (30 minutes by default) per round; checks still running after that end the job as it is, saying so.
