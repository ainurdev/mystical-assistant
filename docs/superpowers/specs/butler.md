# Butler: one chat that manages the others

## Why

On 2026-12-12/13 the user worked on one project from two machines (arda, gondor) across several chats.
The chat they used most, the one that knew the project best, kept getting busy watching a CI run or a
deploy, so they juggled two or three chats by hand. They asked for one chat that is always free: they
describe bugs, features and extra context to it, it runs the work in other sessions, follows them, passes
on their questions and permission cards, and reports what each one committed, where, and its PR. And a
visual board of every task: its steps, its questions, its permission requests.

## What it is

A **Butler** is a chat with `sessions.butler` set (`{since, by}`). Any top-level chat can become one:
from the new-chat screen (`POST sessions {butler: true}`), from the chat's menu (`butler/elevate`), or
by its own agent's `become_butler` tool when the user wants that. `butler/step-down` turns it back.

A Butler:
- **doesn't develop or watch.** Edit, Write, MultiEdit and NotebookEdit are switched off for its runs
  (`butler.DENIED`), and its appended prompt carries `butler.NOTE`.
- **is always reachable.** While its turn runs, your message folds into that turn (`queue_manager`
  `prefer_steer_fn`). A queued message of yours goes ahead of the turns the Butler queues for itself
  (`FOLLOW_SENT_BY`).
- **runs tasks** (`butler_tasks` table): `butler_start` files them. Each starts in its own session
  (origin `butler`): code work (a `flow`) gets its own branch and worktree, other work runs in the
  project's checkout, and work with `node` runs on a paired machine through `node_run`. At most
  `MAX_RUNNING` run at once. A task with `after` waits for that task to be done.
- **hears back** once per batch: a child's turn end or card queues one debounced follow-up turn in the
  Butler with each task's facts (`describe`). `told` keeps it from hearing the same news twice, across
  restarts too (`boot`).
- **passes on cards without a model in between.** The board shows a child's pending question and
  permission cards with "Task #N · <its chat> ↗". Your tap goes to `butler/respond`, which answers the
  child's job directly. The Butler may answer a *question* you already answered in its chat
  (`butler_answer`, recorded in the task's note), never a permission.

## Outcomes and attention

The Butler checks the original brief, later corrections, current result, reports
and live cards with `butler_inspect`. Its `butler_task` completion needs the latest
successful stopped turn, an outcome note and a literal quote from that result.
The model judges whether the evidence covers the goal. The bridge verifies its
source and freshness. A human can still set the outcome directly on the board.
`butler_status` supports `which=attention` and a Unix timestamp in `since`.

`butler_recall` searches this board's human messages, Retro submissions and
recorded decisions. `butler_remember` keeps an exact quote with a task or project
scope. Later evidence can replace an earlier record. Acknowledging a promise
leaves the result outstanding for Retro. Only selected project decisions can
travel into new briefs. To forward a choice the Butler needs the live request,
matching headers and choices and an explicit human source such as “#12 use
staging”. Ambiguity leaves the actual card open. Permissions stay with the owner.

## Quiet follow-ups and Updates

Routine automatic checks may end in `[butler:quiet]`. The web clients suppress
that successful check-in only if no visible finding, card or user message would
be lost. A child's ordinary completion can skip its duplicate ping while its
Butler follows it. Errors, cards and report events retain their notification path.

Updates reads public text, results and presentation cards across all attempts,
including cleared tasks, through `GET butler/updates`. The shortcut for reports
and findings uses event types and text cues. All messages stay searchable.
`POST butler/read` marks only the supplied entries. Both routes run on the
Butler's own machine. Telegram also supports `/butler updates [search]`.
New task reports presented with `show_report` keep a UTF-8 snapshot up to
256 KiB. Older and larger reports retain the available summary and file link.

Clear hides terminal tasks and frees board capacity. Numbers stay stable,
failed or missing prerequisites still block dependents, and requeuing keeps
earlier attempts available in Updates and Retro.

## States

`state` is the Butler's record: waiting → queued → running → done | failed | cancelled. Only the
Butler or you set done: the bridge knows a turn ended, not whether the work is finished.

`live` is what the session is doing: starting, working, needs (a card), parked (usage limit),
waiting (wait_for: CI run, PR checks, port, time; or WaitForSession), stopped (turn ended, awaiting the
Butler's verdict), stalled (a working turn silent for `STALL_S`), done, failed, cancelled.

## Keeping a Butler across compactions

The durable key is the Mystical session on the machine that runs the Butler.
A model can compact its context without moving its board or starting another agent.

- `butler_briefing` reads current tasks and dependencies, recent outcomes, human
  decisions and commitments, agent checkpoints and report links. Each section
  has a page limit. Use `next_page` for more. Recent unrecorded human messages
  are excerpts to check against their sources. They grant no authority.
- The runner adds a short briefing to the next ordinary prompt after a reported
  compaction, a large context drop, a provider handoff or a failed turn. It also
  refreshes every 20 turns for providers that have no compaction signal. Slash
  commands keep their original form. The journal keeps the user's input alone.
- `butler_checkpoint` pins exact public evidence from `butler_changes` or
  `butler_history`. A later passage in the same scope can resolve or replace it.
  The owner's decisions, refusals and commitments still use `butler_remember`
  and submitted Retro answers. An agent checkpoint cannot authorize a task.
- `butler_changes` advances a separate bookmark for each attempt. A page
  carries two positions so a late event still arrives after the next instruction.
  Pass the returned `from` to replay it. `butler_history` opens long passages by
  source and offset across retries. Only the owner can mark Updates read.
- Filing or restoring a task makes room in the same transaction. The target
  is 60 visible tasks. The newest 20 successes stay unless the 200-row limit
  requires space. Only completed successes are eligible. Live jobs, active
  prerequisites, task commitments and unread highlights stay on the board.
  When those protections leave too little room, the entire batch rolls back.
  Manual Clear still covers failed and cancelled tasks too.
- `butler_search_tasks` includes the archive. `butler_reopen` restores the task
  by number and keeps its original session. Only a separate `butler_tell`
  sends new instructions. A retry still starts a fresh attempt.
- `butler_health` checks capacity, observed compactions, last briefing,
  commitments, repeated retries and possible duplicate titles. The board uses
  cheap counters from its existing response. Compactions count provider signals
  since tracking began. A drop in context alone only triggers a refresh.

## Progress

Each task's progress bar is its session's plan: `chat_plan`, or its built-in task list mirrored in
(`chatplan.from_todos`). Children are told to keep one. A node child's plan is read through the node's
`/local/worklist` API.

## Another machine

All of a Butler's state lives on the machine its session runs on. A Butler seen from another machine
(a mirror there, or a chat there whose turns run here) forwards the board and every action to its own
machine (`butler._forward`, allowed for `run` level and up in `node_peer`). So the viewer can shut down
and boot again and lose nothing: the board is read fresh from the Butler's machine, and the Butler's
machine recovers its own follow-ups on boot. A Butler made from another machine sends `butler: true`
with the session `node_run` creates there.

## Surfaces

- Dashboard: the board above the Butler's transcript, a back-link banner in each task's chat, a Butler
  option on new chat, elevate and step-down in the chat menu, 🛎 in the lists.
- Mini App: the same board as a strip and sheet, 390px first.
- Telegram: `/butler` (its board as text; your next messages go to it), `/butler new`. Card pings name
  the task and its Butler. A Butler's tasks are never the bot's default chat (`store.latest_session`).
- `wait_for` gained `kind: run` (a GitHub Actions run), so children stop watching CI in their turns.

## Not built

- A node child gets no worktree here. It's told to make its own branch there, and its branch and PR
  aren't read.
- A Butler's tasks can't be Butlers. Two-level management isn't needed yet.
- The `told` mark is per task, not per card. A card answered and re-raised with the same id would be
  told once.
