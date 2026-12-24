# Named locks for a Butler's agents

"Only two agents run tests at the same time", "three may call example.com". A Butler sets a limit on a
name, its agents take a slot before the operation and give it back after. Unlimited until set, any number
of names and slots. `butler.MAX_RUNNING` (tasks at once) is separate and unchanged.

Code: `bridge/butler_locks.py` (rules, storage, tools), `bridge/butler_locks_node.py` (paired machines).
Their docstrings hold the reasons. Tables: `butler_locks`, `butler_lock_slots`, `butler_lock_events`, `butler_lock_hubs`.

## Scope

- One Butler, all its tasks and their helpers, now and later, in every worktree and on every machine. Two
  Butlers with a `tests` lock have two locks. Chats no Butler owns aren't limited.
- Cooperative, except `tests` in `run_checks` (below). An agent asks because its prompt says so. A name like `api:example.com` blocks no network
  call and counts no requests per minute.
- A process that an agent detaches from its turn isn't followed.
- Limits stay on when a Butler steps down, because its tasks run on. Elevate it again to change them.

## Tools

`butler_locks`, a Butler only:

| action | does |
|---|---|
| `list` | limits, who uses, who waits, where it isn't enforced |
| `set` name, limit ≥ 1, note | creates or resizes. A new limit is steered into tasks that are in a turn now |
| `unlimited` name | lifts the limit, keeps the name and note |
| `remove` name | forgets it. Waiters go on |

`use_lock`, a Butler's task and its helpers only. The session comes from the gateway token, so no argument
can name another holder:

| action | does |
|---|---|
| `list` | limits, how full, and what this chat holds |
| `acquire` name, what, key, wait_seconds 0-40 | "You hold …" or "NOT acquired yet … number N in line" |
| `release` name, key | gives it back, or leaves the line |
| `cancel` name, key | leaves the line. Refused while holding |

Same session, name and key is one slot, so a repeated call is safe. `key` is for an agent that runs several
side by side. Names are compared lowercased, with spaces made `-`.

## Rules

- First come, first served by row id. Nobody passes a waiter. A waiter keeps its place when its turn ends
  and is woken when its turn comes: it has 5 minutes to acquire again, else the next in line goes and it
  keeps its place for when it asks.
- Lowering a limit takes no slot away. Raising or removing it promotes waiters in the same transaction.
- A manual slot ends with its turn: done, failed, stopped or crashed. A turn carried on after a usage limit
  or a restart keeps it. Stopping or failing a turn, or closing its task, takes it out of line too.
- A check's slot ends with its process, not its turn. After a restart its pid and start time decide.

## Paired machines

Rows live with the Butler. A node can't call its hub, so the hub long-polls the node for its tasks' lock
calls (`GET locks/calls`, `POST locks/answer`, run level, on the signed port).

| situation | what happens |
|---|---|
| hub doesn't answer | the agent is told not to run it. A check retries for 2 minutes, then its chat hears there is no verdict |
| node on an older Mystical, or EXPERIMENTAL off | no `use_lock` there. The Butler's list, the view's `unenforced` and the task's chat say so |
| node silent | its checks keep their slots for 1 hour, then are freed as `lost`. A manual slot goes when the hub gives up on the turn (5 minutes), also `lost`. Its work may still run, so the limit may be passed |
| a helper started on a node by a task there | has no `use_lock`: the task takes the slot for it. Its `run_checks` is limited as the task's |

A session there keeps which Butler it works for, and whether that Butler limits `tests`, across a restart
(`butler_lock_hubs`). The hub sends the second with each turn and each poll. Without an answer, a check there
runs only if the hub last said nothing limits `tests`, as everywhere without a limit. If a limit was set
meanwhile, or a slot was given up as lost, the hub counts that check as soon as it hears of it, past the limit
if need be.

## run_checks

A `tests` limit holds for `run_checks` without the agent asking. For a Butler's tasks and their helpers, now
and later, in any worktree and on a paired machine, and for the Butler's own checks. It is enforced where the
process is started (`gateway_tools._run_checks`), so no prompt can skip it.

What it does **not** cover: a test command in an agent's own shell, CI, `git push` hooks, anything you run, and
chats no Butler owns. Agents are told to run tests through `run_checks` and to take `tests` by hand otherwise.

Order of one check:

1. On record (`check_waits.start`, `queued`), with an id of its own.
2. A place in line (`check_slot`, on the check's own thread). The tool call answers after a few seconds with
   "waiting for a free `tests` slot" and the id. The agent carries on, or calls `wait_for` and ends its turn.
3. Its slot. `launch` makes `check_waits.began` and the process one step, so a cancel comes before both or after both.
4. The verdict, once, to the chat.
5. The slot goes back when nothing of the process group is left. A check that times out (`_CHECK_MAX_S`, 30 min)
   has its whole group ended. What one leaves running keeps the slot that long too, then is ended under a limit,
   and runs on without one. A process that leaves the group (`setsid`, a daemon) isn't followed.

- Each check is a slot, also several of one agent or the same command twice.
- `queued` with `held_up: waiting | unreachable` in the check's record is "in line". The task's row then reads
  "Waiting for a test slot", and "Waiting for checks" once it runs.
- Cancelling a task takes its waiting checks out of line on the machine they are on (`check_waits._out_of_line`).
  One that runs finishes silently and keeps its slot until then. Marking a task done takes them out too.
- A check has its own log, `.mystical/checks/<id>.log`, the last 20 per checkout. `checks.json` (known failures,
  remembered command) is per project and changed under a lock.
- Going down ends the checks' process groups (`gateway_tools.stop_checks`) and starts none that waited. The next
  boot tells their chats there is no verdict.
- Labels are the runners a command names ("pytest"), never the command. `use_lock`'s words are redacted.

## The board

`GET butler` has `locks` only while a limit is set: `{locks: [{name, limit, note, used, over, held, waiting, lost}], unenforced}`
(`butler_locks.board`). So nothing extra is polled, and a Butler on another machine shows its own. Each name is
one line, its users and its queue under it. `lost` is a slot given up on a machine that hasn't spoken since: it
may still run. `butler_status` ends with the same as text.

## Routes

- `GET butler/locks?session=<butler>` → `butler_locks.view`:
  `{locks: [{name, limit|null, note, by, updated, used, over, held: [slot], waiting: [slot]}], events, unenforced: [{node, name, why, tasks}]}`.
  A slot: `{id, session, task, seq, title, kind: manual|check, key, label, node, node_name, state, since, granted}`,
  `held` adds `unconfirmed` (its machine isn't answering), `waiting` adds `position` and `asleep`.
- `POST butler/locks {session_id, name, limit: n|null, note}` or `{…, remove: true}` → the new view.
- Both forward to the Butler's machine. An older one answers an error that names it.
- Every change publishes `butler:<id>` on pubsub, as the board's other changes do.
- Events, newest first: `limit` (from, to, by), `removed`, `queued`, `offered`, `acquired`, `lapsed`, `cancelled`,
  `released`, `lost`, with `why`. The last 500 or so per Butler are kept.
- A task that ended its turn to wait reads `live: waiting`, "waiting for the lock tests".
