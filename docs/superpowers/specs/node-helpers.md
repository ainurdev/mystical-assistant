# Helpers on another machine (spawn_on_node)

An agent starts helpers on another of the user's paired machines (a node: `nodes.md`). Two
reasons:
- The work has to happen there: a phone plugged into that machine, its toolchain, its files.
- This machine is short of RAM or CPU, so the work goes where there's room.

## What the agent sees

- `list_agents` lists the machines after the agents. It shows this machine's CPU, RAM and load, then
  each paired machine: online or not, its load, and whether it takes writers (our access there is
  work or admin) or only readers (run).
- `spawn_on_node {node, project?, tasks: [{brief, name?, write?}]}` starts them. `project` is the
  project's path on that machine, needed only when it isn't the same path as here.

## What a helper there is

It is a `delegate` helper whose turns run on that machine (`bridge/channel.py`: a member session of
the chat, with its node set as `bridge/node_run.py` does for a chat). So:
- It shows under the chat with the machine chip, with its own transcript, cards and Stop.
- Its final reply comes back to the main agent as a channel message and wakes it. A node turn's
  end now calls `channel.on_turn_end`, as a turn here does.
- It runs with that machine's logins and profile, in its copy of the project.
- It can't message the other agents (the gateway there doesn't know this chat). Its brief tells it
  that its final reply is its report.
- A reader works in the project's folder there, in plan mode.
- A writer gets its own git worktree there, on `helper/<name>-<id>` (POST /local/git/worktree on
  the node). `review_helper_changes` and `merge_helper_changes` fetch its work as one patch
  (`GET sync/patch`: commits and uncommitted files against the commit it started from, new files
  included, ignored files left out, nothing there touched). The patch is kept in this chat's
  `.mystical/helpers` and applied here as uncommitted changes, as a local writer's is.
- Merging or discarding removes the worktree and branch there.
- If this folder doesn't have the commit the writer started from, the merge says the two copies
  have moved apart and leaves it to the user (the sync card) or the agent.

## Approval

Every call shows a permission card that names the machine, the project there and each helper. Its
only options are:
- **Allow**: this call.
- **Always allow in this chat**: this machine, in this chat (`chat_config._nodes_ok`). Another
  machine, or another chat of the same project, still asks.
- **Deny**, with a note.

The rest is on purpose:
- No turn-wide allow, no project-wide allow, no global allow.
- The chat's helper setting (`auto`) and the user asking for agents in so many words don't skip it.
- SETTINGS ▸ Agent Tools can only switch the tool off.

## Refused

- Everything `delegate` refuses: the experimental switch off, a helper, a Rivendell job, a
  teammate's session, helpers off in the chat.
- A chat started here by a paired device (origin `node:`): it can't send work on to this machine's
  own peers. This is the one-hop rule `node_api.session_node` keeps.
- No machine paired, or the one named isn't answering.
- A writer on a machine where our access is run only.

## Node port

- `GET sysinfo` at run access, for the load in `list_agents`.
- `GET sync/patch` at work access, with the rest of `sync/*`.

## Pieces

| Where | What |
| --- | --- |
| `bridge/node_helpers.py` | machines and load, plan, card text, approval, start, a writer's review/merge/discard |
| `bridge/gateway.py` | `spawn_on_node`, its card (`NODE_SCOPES`), the machines in `list_agents` |
| `bridge/channel.py` | review, merge and discard hand a helper on a node to node_helpers; its result says where its copy is |
| `bridge/node_run.py` | the node session made in the helper's folder there; a turn's end goes to the channel |
| `bridge/node_sync.py` | `patch` |
| web `AskDock.tsx` | the card, drawn as delegate's |
| `tests/test_node_helpers.py` | the card and its reach, refusals, the member and its folder there, the patch, the port |
