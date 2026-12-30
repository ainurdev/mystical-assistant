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
- **doesn't develop or watch.** Edit, Write, MultiEdit, NotebookEdit and Claude's session cron (CronCreate, CronDelete, CronList: they die with the turn's process, so a promised check never ran) are switched off for its runs
  (`butler.DENIED`), and its appended prompt carries `butler.NOTE`.
- **is always reachable.** While its turn runs, your message folds into that turn (`queue_manager`
  `prefer_steer_fn`). A queued message of yours goes ahead of the turns the Butler queues for itself
  (`FOLLOW_SENT_BY`).
- **runs tasks** (`butler_tasks` table): `butler_start` files them. Each starts in its own session
  (origin `butler`): code work (a `flow`) gets its own branch and worktree, other work runs in the
  project's checkout, and work with `node` runs on a paired machine through `node_run`. At most
  `MAX_RUNNING` work at once: one whose turn ended frees its slot before the Butler reviews it. A task with `after` waits for that task to be done.
- **recommends, never self-assigns** (`butler_recs.py`): optional work it found in its own project goes on
  a card under its reply (`butler_recommend`) with why it matters and where it came from
  (`provenance.py`: a task and a public finding of this board, checked). It isn't a task and takes no
  slot until a person presses Start, which files one task through `butler.add`. Dismiss can be undone.
  Work for another project is still a spin-off, and a `spin_off` row for its own project becomes a
  recommendation.
  Each can carry **your note** for the agent that gets it: `butler/recs/note {id, text, rev}` saves it and
  starts nothing, and it joins the brief, labelled as yours, in the transaction that files the task. So
  Start, Start all, Telegram and a yes in words all take the latest one, once. A save over an older `rev`
  is refused (409) and the card asks which to keep; after the start it is there to read only. What you are
  typing is a draft in `lib/recnotes.ts`, which the card saves before any Start. In Telegram, ✎ Add note
  sends a message you reply to. The Butler is told a note exists, not what it says.
- **hears back** once per batch: a child's turn end or card queues one debounced follow-up turn in the
  Butler with each task's facts (`describe`). `told` keeps it from hearing the same news twice, across
  restarts too (`boot`).
- **passes on cards without a model in between.** The board shows a child's pending question and
  permission cards with "Task #N · <its chat> ↗". Your tap goes to `butler/respond`, which answers the
  child's job directly. The Butler may answer a *question* you already answered in its chat
  (`butler_answer`, recorded in the task's note), never a permission.
  A client that may be behind (a phone) uses `butler/reply` instead: it names the board's Butler, the
  task, the job, the request, its kind and the card's own `reply`, and answers that exact card or none
  (`butler_replies.py`, `cardbind.py`). A card without `reply` can't be answered this way: its machine,
  or the one its task runs on, is older, or this device may not. When the machine the task runs on gives no
  answer, every desktop route says so (504, `unknown`), never that the card was closed: nothing is sent
  again by itself, and the card stays as that machine lists it (`cardbind.UNKNOWN`). Through the node port every way to
  answer a card asks what the task's own chat would (`dashboard/server.py` `_via_may_reply`).
- **Its other actions from a paired device** (make it a Butler, step down, add, start a recommendation, a
  task's state, clear, locks, mark read, Retro start, stop and drafts) ask the same (`_via_may_act`), again
  right before they count: the owner's own device at admin, or the device that made the Butler here. Work
  for another machine takes the first. A pin or dismissal is this machine's own, so a copy of another
  machine's Butler takes one too, from the owner's device at admin.
- **One hop** ([nodes.md](nodes.md)): a device at run reads and changes only what this machine holds. A
  board, or a page of it, that another machine holds is "not found" to it, and a task's plan kept there is
  left out (`butler.here_only`). The agent of a Butler that a guest's device made here, or one removed or
  turned off since, can't file or retry a task with `node` (`butler._stays_here`), nor write to one that is
  there, answer its question or cancel it, whoever filed it (`butler._agent_sends`), and what it reads of its
  board asks no other machine. A person allowed to can do all of that, on its board. Nor do the
  names and notes of its limits go there, which may be the guest's. Still open: the owner's own devices at work reading on, and at run or work having their
  Butler start work on another machine. Both go on as before.

- **Work for another machine is asked about again when it starts** (`bridge/butler_filing.py`): each such task
  keeps who filed or retried it, and it starts only while they may, on the pairing they had then. Otherwise
  it stays queued, "on hold, needs you", takes no slot, and a person allowed to starts it with Cancel and Run
  again. Tasks from before this hold on a Butler a paired device made here, and go as they did on any other.
  The Butler's agent retries one only while everyone in that record still may, and they stay in it.
  Words a paired device adds to one of those now need that device's say when it starts, as in any other.
- **A message goes to the attempt it was written for, or nowhere** (`butler.tell`): right before it goes into a
  turn, the queue or a brief, the task must still be that attempt, not cancelled, on the same machine and
  pairing, and whoever asked must still be allowed to. A cancelled task takes none: start it again first.
  Cancel and Run again take the Butler's messages still queued for the old chat back off the queue, and the
  Butler's chat says they didn't go out. What you typed into that chat yourself stays.
  When the machine a task runs on got the message and its answer was lost, nobody can say whether it has it: the
  sender is told so (504, `unknown`), the Butler's chat shows it, and it is neither queued nor sent again. One
  that never left, or that machine refused, waits in the queue as before.
  One that waits in the queue is asked all of this again right before it goes out, also after a restart
  (`butler.may_go`, `queue_manager`). If it may not, its row fails with the reason and the Butler's chat says so.
  Still open: a turn on another machine is started from a thread of its own, up to a minute after that.
- **A board action can name the attempt its board showed** (`POST butler/attempt`: `session_id`, `task`, `attempt`,
  `state`, `note?`). Every row on the board has `attempt`: the same through its turns and a restart, new
  each time the task is started again and when words set a done or failed one to work, also by an older version. Only an open attempt can be ended, and only a failed or cancelled one started
  again, once. Anything else, another attempt by then too: 409 with `stale`, and nothing was changed. The Butler's own
  machine compares. One in between passes on its status and words, not `stale`. No answer from there: 504 with
  `unknown`, so look at the board; the same request a second time can't do it twice. `butler/task` changes whatever
  attempt there is, as before. A client uses `butler/attempt` where the row has `attempt`, and never falls back.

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

Routine automatic checks may end in `[butler:quiet]`. The marker itself never
shows: `bridge/butler_quiet.py` and `hideQuiet` in both clients' `lib/butler.ts`
take it out of a check-in's own turns where it stands on the first or last line,
and the journal keeps it. The web clients leave a successful check-in out whole
only if no visible finding, card or user message would be lost; a kind of event
they don't know counts as visible. A child's ordinary completion can skip its duplicate ping while its
Butler follows it. If that Butler is in a turn or has a question open, and the follow-up still waits in
its queue after a minute (`LATE_S`), the task's own ping goes out after all (`ping_late`): bell and
Telegram, by your notification settings. The Butler's turn and its card are left alone, and it still
checks the result when it gets there. Errors, cards and report events retain their notification path.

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

## Follow-ups

What is still owed, by the owner or by an agent, in its own list on the board (`bridge/butler_followups.py`,
whose docstring has the reasoning). It is read from records that already exist: owner commitments, deferred
choices, agent promises and items set aside in Retro. Two kinds are new: a handoff the Butler records in a
checkpoint, and a message the owner saves from Updates or a pin. Nothing else becomes a follow-up, and
messages are never scanned for them.

- Asks are joined only by explicit identity (`replaces`, a Retro root, the same source and quote, or
  `follow_up`), never by title. Every source stays listed.
- Reading or acknowledging closes nothing. The owner defers, resolves with a result or reopens. A later ask
  reopens a resolved one, and a deferral comes back when its time passes.
- Your words count here exactly when recall counts them: both read `butler_memory.ledger`, and so does the
  Retro's reviewer. A check report an older board took for yours owes nothing, settles nothing, and gives
  back what it replaced. One you save yourself stays.
- Order goes by when something was said. A message nobody timed settles only what it names: it reopens
  nothing and never beats what you pressed.
- Live questions and permission cards stay where they are.
- `GET butler/followups` and `POST butler/followup/{save,defer,resolve,reopen}` run on the Butler's own
  machine. A paired device that may not read the chat gets neither the list nor its counts.

## What the Butler did, in its chat

A `butler_activity` event marks each thing the Butler did to an agent, where it happened in the chat:
started, queued, added to a brief, messaged, resumed (its session had ended), queued behind a turn and
delivered later, answered, reopened, failed. `bridge/butler_activity.py` writes them from the code that
did it, never from a tool call's name, so a refused message leaves none and a queued one says queued.
The note holds the brief or message as it was written, redacted, without the boilerplate the bridge
adds around it. `BotNote` (the same file in both apps) shows the first line and opens to all of it.

Something that happens between turns goes on the Butler's last turn, so an idle Butler chat polls every
6 seconds. Chats from before this get their notes when read (`past`), from the task rows and the
children's own turns. Answers and queueing left no reliable record there, so those stay out.
What is found is kept in memory, since it can't change once cards are recorded.

A Butler made here and run on another machine gets its between-turn notes when its chat is read
(`butler_activity.pull`): `GET butler?session=<id>&cards=<seq>` on that machine, which answers with that
chat's notes only, and only to a device that may read the chat. A machine that is off or older than
this leaves the chat as it was. Each note is stored once, by its id, in the turn it followed.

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

## Designs

A task that published a board with `show_design` has **Preview design** on its row, folded or not, in
progress or finished (`bridge/butler_designs.py`). It comes from the `design` events its chat already
journaled, so older tasks have it too: one query per board read. The newest opens in one click, the others
from the count beside it. The dashboard opens it as a tab beside the Butler, and its comments go to the
task; the phone opens the task's chat with the design over it. The `browser` tool's own view, `drive_page`
and screenshots are no design.

One on a paired machine opens in the dashboard too, whether the task runs there or the Butler lives there,
through the node proxy the design view already uses for a chat on that machine (`lib/machine.ts`), so its
pages, versions, references and comments are read and kept there. That needs `admin` on that machine, as
the node port asks. It is only named ("Design on arda") on the phone, below admin, when its chat has left
that machine, on a third machine, and when every page is an address: an address there opens only there.

## Tasks that may overlap

Two running tasks, or one and a finished one, that changed the same files of one repository get **May
overlap #n** on their rows (`bridge/butler_overlap.py`). Opened, a row lists the files, links to the other
row and opens either checkout in the read-only Git inspector. It is a potential conflict: nothing is
merged, locked or written, and no task is held back.

- A linked worktree only its task was in counts whole, from its fork to the files on disk. In any other
  checkout only files the task's own successful edits name count, and the rest is said to be uncredited.
- A move counts under both its paths. Work the base branch already holds, and the same change made on
  both sides, don't count. A branch built on the other's is compared from where they part.
- Same repository: one main checkout on one machine, or one origin. Never a matching path or folder name.
- A paired machine sends its own list with the summary the board asks it for. When it doesn't answer its
  last list is used and dated; an older Mystical, or a checkout that is gone, is said to be unchecked.
- Read with the board's Git badges (15 s, board open), for running tasks and the 8 newest finished ones.

The Butler gets the same in `butler_status`, in a follow-up about one of the tasks and, short, in its
briefing (`may_overlap`), and is told to have the combined result checked. The phone lists it on its board
(`GET butler/overlap`), Telegram in `/butler`. Neither has the inspector.

## Another machine

All of a Butler's state lives on the machine its session runs on. A Butler seen from another machine
(a mirror there, or a chat there whose turns run here) forwards the board and every action to its own
machine (`butler._forward`, allowed for `run` level and up in `node_peer`). So the viewer can shut down
and boot again and lose nothing: the board is read fresh from the Butler's machine, and the Butler's
machine recovers its own follow-ups on boot. A Butler made from another machine sends `butler: true`
with the session `node_run` creates there.

## Named locks

`butler_locks` limits how many of a Butler's tasks do one kind of thing at once. The contract, its limits and
how `run_checks` and the board plug in: [butler-locks.md](butler-locks.md).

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
