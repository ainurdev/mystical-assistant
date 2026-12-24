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
  folder on that machine all of the call's tasks work in: its full path there, or its path under that
  machine's projects folder. Left out, it is the chat's own project there. Any other field (`cwd`, a
  task's `project`) is refused with where the folder goes: it used to be dropped, and the chat's own
  project was used.

## Which folder

- That machine resolves it, before any card (`node_helpers.folder_there`): `GET /local/projects?dir=`,
  which every paired version answers at every access level, after realpath and its own containment
  check. So its allowed roots and symlinks decide, and nothing new is open to a paired machine.
- A named folder is read as a project key and as a full path there (or `~/…`). When both exist and
  differ, the call is refused and asks for one that can only be one of them.
- Left out: the chat's own mapping for that machine, else the project's "always run on" path, else the
  same key. A stale mapping, or a project that isn't there, is a refusal. Never another folder.
- A refusal says the machine, the full path it looked for, its projects folder, and a folder of the
  same name there if it has one. Nothing is started and no card shows.
- A machine that doesn't say its projects folder (before 2026-12-08) is refused: the card couldn't show
  the full path.
- The helper's folder goes along when its session is made and with each turn. A machine that can't use it
  refuses the turn; an older one that opens another folder is caught by what it opened.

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
- A writer sent to another project keeps its work there. Merging applies a patch only when
  the two repos have the same git origin (ssh and https are one; a port that isn't the default, and case
  in the path outside GitHub, GitLab and Bitbucket, count). A commit both have is not enough: a fork has
  it, and so does a repo that once fetched it. When neither has an origin, or both have the same path
  as one, history can't tell two projects made from one template apart. Then the folder there must be this
  project's own: the user's mapping for it, or the same project key, as it was when the helper started
  (naming another folder in the call makes no mapping, and neither does a later change). The writer's
  starting commit must also be on a branch here. Anything else is refused and left
  there: a patch of new files fits anywhere. The agent is told at the start, in the report and on a merge, with the worktree, branch and patch file.
- If this folder doesn't have the commit the writer started from, the merge says the two copies
  have moved apart and leaves it to the user (the sync card) or the agent.

## Approval

Every call shows a permission card with the machine, the full folder there, whether the agent named it
or it is the default, what readers and writers do with it, and each helper. The dashboard and Mini App
draw it from the card's `target` (`SpawnTarget.tsx`), never cut; Telegram and older clients get the same
in `detail`. What starts is what the card showed: the call is planned again on the answer, and if the
folder has changed since, nothing starts. Its
only options are:
- **Allow**: this call.
- **Always allow this folder in this chat**: this folder on this machine, in this chat
  (`chat_config._nodes_at`). Another folder, machine or chat still asks. An allow from before folders
  were kept (`_nodes_ok`) covers only the chat's own project there, never a folder the agent names.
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
| web `SpawnTarget.tsx` (both apps) | the machine and folder on the card |
| `tests/test_node_helper_folder.py` | the folder: forms, refusals, drift, what an allow covers, other-project patches, on the real routes |
| `tests/test_node_helpers.py` | the card and its reach, refusals, the member and its folder there, the patch, the port |
