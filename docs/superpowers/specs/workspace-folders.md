# Every folder in a workspace

## Why

Mystical's sidebar splits projects into workspaces (bridge/workspaces.py), but
until now only the projects it happened to know (ones under BASE_PATH, plus
outside sessions that were running when the bridge looked) could be placed,
one by one. Someone who works across `~/Work`, `~/Personal` and Orca
worktrees wants each of those places to *be* a workspace, with their whole
history in it, without placing thirty repos by hand, and without anything
specific to one machine's folder names. It has to work for whoever installs
Mystical.

The owner's rule, in their words: every project is assigned to a workspace,
"whether the project is a simple session or a folder, even old folders with
old sessions", and "all folders and sessions inside a folder should be
specific to a workspace, like all inside Work, all inside Ainur, unless the
user sets some exceptions".

## Goals

- **Discover** every folder Claude Code has ever run in on this machine, old
  ones included, and the sessions in it.
- **Bring every one of those sessions into Mystical**, listed under its
  project and resumable, as the sessions under BASE_PATH already are.
- **Place by folder**: a workspace is given to a folder, and everything inside
  it (repos, Orca worktrees, one-off session folders, ones created later)
  lists there. A subfolder can be an **exception** that goes elsewhere.
- **Ask, guided**: a dashboard card finds the few top folders those projects
  live under, proposes a workspace for each, and lets the user accept, change,
  add exceptions, or hide a folder. Asked again only when a project turns up
  under a top folder nobody placed.
- **One answer everywhere**: the bridge decides each project's workspace and
  sends it with the session list; clients filter on it.

## Non-goals

- No Mini App or Telegram UI for this now (the bridge-side answer makes it
  possible later).
- Nothing moves on disk.
- No per-session placement: a session lists where its project does.

## Anti-goals (would make this a failure even if it works)

- Asking about every repo one by one.
- Anything hardcoded to the author's paths (`~/Work`, `~/Ainur`, Orca).
- Flooding the lists with test and temp folders (`/private/var/folders/…`
  from test runs, `/tmp/…`) with no way to put them away.
- A folder that silently lands nowhere: every discovered project resolves to
  exactly one workspace (or is hidden on purpose).

## How it works today (what this builds on)

- `bridge/workspaces.py`: workspaces, `assign` (group key → workspace id), and
  `folders` (folder rules `{path, ws}`, `~/`-paths only, deepest wins), stored
  in `workspaces.json`.
- Web `lib/folderrules.ts` matches rules in the sidebar today, only for `~/`
  keys (projects outside BASE_PATH); in-base keys are `/name` rels.
- `bridge/native.py`: `scan()` indexes transcripts under BASE_PATH only;
  `outside_project(cwd)` labels an out-of-base folder by its repo's main
  checkout, ~-collapsed (worktrees fold in); `_index_running` indexes live
  out-of-base sessions.
- `~/.claude/projects/<encoded cwd>/<uuid>.jsonl`: every Claude Code session on
  the machine; `transcript_jsonl.recover_meta(path)` gives its real `cwd`.
  (On the author's machine: ~30 folders, 92 transcripts.)
- Settings ▸ Workspaces: the board (drag projects), FOLDERS (rules), Split by
  folder (in-base only).

## Approaches considered

1. **Folder rules, matched in the sidebar.** Extend today's client matching to
   in-base projects. Smallest change, but only the dashboard knows the answer,
   and each client (and each paired machine's view) re-derives it.
2. **Folder rules, decided by the bridge.** *(Picked.)* Same rules; the bridge
   resolves every project's workspace and sends it with sessions and project
   lists. More change now, one answer for every surface and machine.
3. **One assignment per project, written by the card.** Simple data, but a new
   repo under `~/Work` isn't placed until someone assigns it: contradicts
   "everything inside Work".

## The design

### 1. Resolution (bridge, `bridge/workspaces.py`)

`resolve(key, folder) -> workspace id | "hidden"`:

1. `assign[key]`, when the user placed this group by hand (the board's drag).
2. Else the deepest folder rule whose path is `folder` or a parent of it.
3. Else DEFAULT.

**A project lives in one workspace, decided by the project's folder, not each
session's cwd** *(author's call)*: a session in an Orca worktree of
`~/Work/repo` belongs to project `~/Work/repo` (the owner asked earlier for
"each repo to be the project"), so it follows `~/Work`'s rule, wherever the
worktree sits. This keeps "a group's workspace is that of its sessions" true.

`folder` is the project's absolute folder: BASE_PATH joined with an in-base
rel, the `~`-expanded label of an outside project, the session's cwd for a
group that isn't a folder (Claude app scratch sessions). Rules stay stored
`~`-collapsed; the `~/`-only restriction on rules is lifted: a rule may name
any absolute folder (BASE_PATH itself included), since matching now happens
on real paths, not on keys. Groups that aren't folders of the user's
(Rivendell jobs, Shared) resolve by `assign` only, as today.

A rule's target may be a workspace id or `"hidden"`. Hidden projects are
indexed (resumable by id, kept in the DB) but listed nowhere: not in the
sidebar (PLUGINS aside, as with HIDE), and not in the Telegram bot's or the
Mini App's project and session lists either *(author's call: otherwise
indexing every transcript floods those two with test and temp folders)*. A hand
assignment of a project overrides a hidden rule over its folder, as it does
any rule. Today's per-project HIDE (`project_config.hidden_projects`) stays as
it is; Settings ▸ Workspaces shows both (folder rules to Hidden, and hidden
projects) in one list *(author's call)*.

### 2. Discovery (bridge, new `bridge/folderscan.py`)

`discover() -> {tops: [...], unplaced: int}`:

- Sources: each transcript dir in `~/.claude/projects` (the cwd of its newest
  transcript via `recover_meta`), the bridge DB's sessions, and BASE_PATH's
  project scan (browser.py). Deduplicated by project.
- Project = in-base: `rel(main_checkout(cwd))`; out-of-base:
  `outside_project(cwd)`. A cwd that no longer exists still counts (old
  sessions), labelled by its own path *(author's call)*: a deleted worktree's
  repo can't be found from disk any more, and guessing it from the path is
  fragile. Such projects still land in the right workspace, since rules match
  by path (a dead `~/orca/workspaces/x/y` follows `~/orca`'s rule), and the
  card counts them under their top folder, so they never add a question.
- **Top folder** of a project:
  - in BASE_PATH → BASE_PATH itself;
  - under home → the first folder below home (`~/Work`, `~/orca`);
  - your home itself → `~`;
  - the OS temp areas (`tempfile.gettempdir()`, `/tmp`, `/private/var/folders`)
    → one "Temporary folders" top, proposed **Hidden**;
  - anything else → its first path component (`/srv`, `/mnt`).
- Each top: `{path, projects: [{key, folder, sessions, last}], sessions, last,
  resolved}` where `resolved` is what `resolve` answers now and `placed` says
  whether a rule or assignment decided it (vs. falling to DEFAULT).
- `unplaced`: tops with no rule over them and no project assigned by hand.
- Cached by the transcript dir's mtimes, like `native._scanned`.

Route: `GET /local/workspaces/discover` (dashboard). The card saves through the
existing `POST /local/workspaces` (`folders` already rides there).

### 3. Indexing everything (bridge, `bridge/native.py`)

`scan()` indexes every transcript, not only those under BASE_PATH: in-base as
today, out-of-base with `outside_project(cwd)` as its project. Bridge-internal
one-shots stay skipped. `_heal_outside` stays. Hidden projects are still
indexed (the user can unhide). This replaces "only live out-of-base sessions
are indexed" in `_index_running`'s docstring.

### 4. The answer on the wire

- `/local/sessions` (and the node mirror's copy of it) gives each session a
  `workspace` field: `resolve(jobGroup-equivalent key, folder)`. The bridge
  needs the same group key the sidebar uses (Rivendell jobs, Shared, Claude
  app, else project); `lib/jobs.jobGroup` is ported as a small Python
  function next to `resolve`, with a check that both agree on fixtures.
- The dashboard's `workspaceOf` uses a session's `workspace` when present,
  and its own assign+rules matching only for an older bridge (no field). A
  group's workspace is that of its sessions; an empty group (a discovered
  project with no session row yet, or a node's listed project) is resolved by
  the `/local/workspaces` listing, which gains `projects: {key: workspace}`
  for every discovered project.
- `"hidden"` filters out of every sidebar tab except PLUGINS (HIDE's rule).

### 5. The guided card (dashboard)

Shown on dashboard open when `discover().unplaced > 0` and not snoozed; also
from Settings ▸ Workspaces ▸ **Sort folders**, which replaces Split by folder.

```
 SORT YOUR FOLDERS ─────────────────────────────────────────
 Mystical found 31 projects with sessions, in 6 folders.
 Each folder goes to one workspace; everything inside it follows.

 ~/Ainur              3 projects · 210 sessions   [ Ainur      ▾]
 ~/Work              14 projects · 120 sessions   [ Work (new) ▾]  ▸
 ~/Personal           6 projects ·  40 sessions   [ Personal   ▾]  ▸
 ~/orca               6 projects ·  30 sessions   [ Work       ▾]  ▾
     orca/projects/personal   1 · 9               [ Personal   ▾]  exception
     orca/workspaces          5 · 21              [ Work       ▾]
 ~                    1 project  ·   2 sessions   [ Ainur      ▾]
 Temporary folders    4 projects ·   6 sessions   [ Hidden     ▾]

                                         [ Later ]  [ Save ]
```

- Each top's select: existing workspaces, **New workspace "<folder name>"**,
  **Hidden**. Expanding a top lists its projects, folded into the intermediate
  folder they share where two or more do (`orca/workspaces` above); each of
  those rows can be expanded again *(author's call)*. Changing a row makes it
  an exception: a rule on that folder or project.
- **Proposals** (pre-filled, all editable): a top whose name matches an existing
  workspace (case-insensitive) → that one; BASE_PATH → DEFAULT; temporary
  folders → Hidden; a top with ≥ 3 projects → a new workspace named after it;
  everything else → DEFAULT. Existing rules and assignments win over proposals.
- **Save** writes one rule per top (plus exceptions) and creates the new
  workspaces, in one `POST /local/workspaces`. **Later** snoozes the card until
  a top folder appears that wasn't in the set it was snoozed with (kept in
  `workspaces.json` as `snoozed: [top paths]`).
- Brand: the HUD panel style (mystical-assistant-design skill).

### 6. setup.sh

After the bridge starts, the recap prints one line pointing at the dashboard:
"Open the dashboard to sort your folders into workspaces." No terminal UI.

### 7. Migration

Existing `assign` entries and `folders` rules are kept and win over proposals.
Today's `~/`-only rule check is relaxed (section 1), so existing rules stay
valid. Nothing else changes in `workspaces.json` except the new `snoozed` key.

## Constraints

- Python stdlib only; `config` is frozen at import (BASE_PATH read from it);
  tests pin the environment in `tests/conftest.py`.
- The dashboard client may be newer than the bridge: no `workspace` field and
  a 404 on `/discover` must degrade (old matching; no card).
- Paired machines *(author's call)*: in a node's own view the dashboard
  already uses that node's workspace set (`useNodeWorkspaces`, `keyThere`), so
  there the node's own resolved `workspace` is used. On ALL, nothing changes
  from today: a node's sessions are matched against this machine's set as they
  are now (a node's workspace ids mean nothing here). `node_mirror` passes the
  field through and nothing more.

## Left to the builder

- Discovery's cache details and its cost ceiling (it must stay well under a
  second on a warm cache for ~100 folders).
- Exact copy and layout of the card within the HUD system.
- How the board (drag) and the FOLDERS list in Settings present rules vs.
  hand assignments, as long as both stay editable there.
