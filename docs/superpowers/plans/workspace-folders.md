# Every Folder in a Workspace — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every folder Claude Code ever ran in becomes a project with its history, placed in a workspace by folder rules the bridge resolves, with a guided dashboard card to set them.

**Architecture:** The bridge resolves each project's workspace (`workspaces.resolve`) from hand assignments, then the deepest folder rule over its real folder, then DEFAULT, and sends it on every session and in the workspace listing. `native.scan` indexes every transcript. `folderscan.discover` groups projects under top folders for the card. The dashboard filters on the bridge's answer and keeps its own matching only as an old-bridge fallback.

**Tech Stack:** Python 3 stdlib (bridge), React + TypeScript (dashboard, `npm run check`), pytest.

**Spec:** `docs/superpowers/specs/workspace-folders.md`

## Global Constraints

- Python stdlib only; settings come from `bridge.config` (frozen at import); any test env goes in `tests/conftest.py`, never a test module's preamble.
- A newer dashboard against an older bridge must degrade: no `workspace` field → today's matching; `/local/workspaces/discover` 404 → no card.
- Rules are stored `~`-collapsed (`~/Work`); a rule may name any absolute folder except `/` and home itself.
- A rule's target is a workspace id or the literal `"hidden"`.
- Order of resolution: `assign[key]` > deepest folder rule > `"default"`.
- Groups that are no folder of the user's (`rivendell:jobs`, `team:shared`) resolve by `assign` only.
- Nothing hardcoded to one machine's paths; the temp areas are `tempfile.gettempdir()`, `/tmp`, `/private/var/folders`.
- Module docstrings carry the why; `shortcut:` comments name a deferred ceiling.
- Backend tests: `python3 -m pytest tests/ -q -n 6`; dashboard: `npm run check` in `bridge/dashboard/web`.

## Review Focus

- A project whose folder was deleted (dead Orca worktree): still listed, marked missing, and in the workspace its path's rule names. Pinned in Task 2.
- BASE_PATH itself under a rule while a deeper rule sends one in-base project elsewhere: the deeper rule wins for an in-base rel. Pinned in Task 1.
- A hand assignment over a `"hidden"` rule: the project shows, in the assigned workspace. Pinned in Task 1.
- A dashboard built from this branch against a bridge without `workspace`/`projects`/`discover`: sidebar still filters (old matching), no card, no error. Pinned in Task 5.
- Snooze then a brand-new top folder: the card comes back; the same tops again: it stays away. Pinned in Task 3.

---

### Task 1: Resolution in the bridge

**Files:**
- Modify: `bridge/workspaces.py` (`_folder`, `save`, `_shown`, new `resolve`, `group_key`, `HIDDEN`, `snoozed` in prefs)
- Test: `tests/test_workspaces.py`

**Interfaces:**
- Produces: `HIDDEN = "hidden"`; `group_key(row: dict) -> str` (port of web `lib/jobs.jobGroup`: `"team:shared"` for origin `team:*`; `"rivendell:jobs"` for origin `rivendell`/`rivendell:*`, project matching `^/\.bridge_uploads/(meetings|videos|video-[^/]+)(/|$)`, or `row["job"]["kind"]` set; `"claude-app:sessions"` for a project matching `/Claude/scratch-workspaces/`; else `row["project"]`); `project_folder(key: str, cwd: str | None) -> str | None` (absolute folder: `BASE_PATH + key` for an in-base rel, expanded `~` label, absolute label as is, `cwd` for `claude-app:sessions`, None for jobs/shared); `resolve(key: str, folder: str | None, d: dict | None = None) -> str` (workspace id or `HIDDEN`; `d` is a loaded listing to avoid re-reading the file per session); `set_prefs(last=None, display=None, snoozed=None)`; listing gains `"snoozed": [paths]`.

- [ ] **Step 1: Write the failing tests** in `tests/test_workspaces.py`:
  - `test_resolve_order`: with `assign={"~/Work/odd": "w-pers1"}`, rules `~/Work→w-work1`, `~/Work/sandbox→default`: `resolve("~/Work/x", HOME+"/Work/x") == "w-work1"`; `resolve("~/Work/sandbox/y", ...) == "default"`; `resolve("~/Work/odd", ...) == "w-pers1"`; `resolve("~/Elsewhere", ...) == "default"`.
  - `test_in_base_projects_follow_rules`: rule on BASE_PATH (collapsed) `→w-work1` and `<BASE_PATH>/special → w-pers1`: `resolve("/a", project_folder("/a", None)) == "w-work1"`, `resolve("/special", ...) == "w-pers1"`.
  - `test_hidden_rule_and_hand_override`: rule `~/tmpstuff → "hidden"` resolves `HIDDEN`; with `assign={"~/tmpstuff/x": "w-work1"}` that one resolves `"w-work1"`.
  - `test_jobs_and_shared_ignore_rules`: `resolve("rivendell:jobs", None)` is `assign` or `"default"` even with a rule on `/`-children.
  - `test_group_key_matches_the_sidebar`: the five cases above, one assert each.
  - `test_rules_may_name_any_folder_but_root_or_home`: `/srv/data` accepted (stored as is), `/` and `~` refused, `"hidden"` accepted as `ws`.
  - `test_snoozed_is_kept`: `set_prefs(snoozed=["~/Work"])["snoozed"] == ["~/Work"]`; a non-list refused.
  - Update the existing `test_bad_folder_rules_are_refused` row that expects `/srv/data` → "under your home" (now accepted: remove that row).
- [ ] **Step 2: Run** `python3 -m pytest tests/test_workspaces.py -q` — expect the new tests to FAIL (`resolve` undefined).
- [ ] **Step 3: Implement** the interfaces above in `bridge/workspaces.py`; `_folder` accepts absolute paths outside home (collapse under home only); `save` accepts `ws == HIDDEN` for rules; update the module docstring's folder-rules paragraph (rules match real folders now, bridge resolves).
- [ ] **Step 4: Run** `python3 -m pytest tests/test_workspaces.py -q` — PASS.
- [ ] **Step 5: Commit** `feat(workspaces): the bridge resolves a project's workspace from folder rules`.

### Task 2: Index every transcript; keep dead folders listed

**Files:**
- Modify: `bridge/native.py` (`scan`, `_index_running` docstring), `bridge/browser.py` (`gone`)
- Test: `tests/test_native.py`

**Interfaces:**
- Consumes: `native.outside_project(cwd) -> str` (exists).
- Produces: every transcript with a recoverable `cwd` is upserted (out-of-base: project `outside_project(cwd)` when the folder exists, else its `~`-collapsed cwd); `browser.gone(label)` is True for a `~/…` or absolute out-of-base label whose folder is gone.

- [ ] **Step 1: Write the failing tests**:
  - `test_scan_indexes_a_transcript_outside_base`: `_write_native("uuid-old-out", <tmp repo outside base>)`, scan → row exists, `project == <repo>`.
  - `test_scan_indexes_a_transcript_whose_folder_is_gone`: cwd a path that doesn't exist → row exists, `project == cwd` (collapsed form if under home), and `browser.gone(row["project"])` is True.
  - Replace `test_scan_skips_session_outside_base` (its premise is gone) with the first test.
  - Keep `test_scan_skips_internal_oneshot` passing for an out-of-base one-shot too (add one assert).
- [ ] **Step 2: Run** `python3 -m pytest tests/test_native.py -q` — FAIL on the new tests.
- [ ] **Step 3: Implement**: in `scan`, index out-of-base transcripts (title from `first_user_text`, `updated=mtime`, origin from `recover_meta`); drop `_title_outside` if nothing else needs it. In `browser.gone`, return True for a `~`/absolute out-of-base label whose expanded folder isn't a dir (still False for `"~"` and `.worktrees/` rels).
- [ ] **Step 4: Run** `python3 -m pytest tests/test_native.py tests/test_native_activity.py tests/test_browser*.py -q` — PASS.
- [ ] **Step 5: Commit** `feat(native): index every Claude Code session, wherever it ran`.

### Task 3: Discovery and its route

**Files:**
- Create: `bridge/folderscan.py`
- Modify: `bridge/dashboard/server.py` (GET `/local/workspaces/discover`; `/local/workspaces` listing gains `projects`)
- Test: `tests/test_folderscan.py`

**Interfaces:**
- Consumes: `workspaces.resolve`, `workspaces.project_folder`, `store.list_sessions_all(chat)` rows, `browser.list_projects()`.
- Produces: `discover(chat: int) -> {"tops": [Top], "unplaced": int, "snoozed_hit": bool}`, where `Top = {"path": str, "label": str, "temp": bool, "projects": [{"key", "folder", "sessions": int, "last": float, "workspace": str}], "sessions": int, "last": float, "workspace": str, "placed": bool}`; `top_of(folder: str) -> tuple[str, bool]` (path, is_temp); `project_map(chat) -> {key: workspace}`. `unplaced` counts tops with `placed == False` and not temp-and-hidden; `snoozed_hit` is True when every unplaced top's path is in `snoozed`.

- [ ] **Step 1: Write the failing tests** in `tests/test_folderscan.py` (pin `HOME`/BASE via existing conftest values; build rows with `store.upsert_native_session`):
  - `test_top_folders`: `top_of(BASE_PATH + "/x") == (collapsed BASE_PATH, False)`; `top_of(HOME + "/Work/a/b") == ("~/Work", False)`; `top_of(HOME) == ("~", False)`; `top_of(tempfile.gettempdir() + "/q")[1] is True`; `top_of("/srv/data/x") == ("/srv", False)`.
  - `test_discover_groups_and_counts`: two projects under `~/Work`, one under `~/Personal` → two tops, counts and `last` right, every project's `workspace == "default"`, `placed False`, `unplaced == 2`.
  - `test_a_rule_places_a_top`: rule `~/Work → w-work1` → that top `placed True`, its projects `"w-work1"`, `unplaced == 1`.
  - `test_snooze`: `set_prefs(snoozed=["~/Personal", "~/Work"])` → `snoozed_hit True`; add a project under `~/Other` → `snoozed_hit False`.
  - `test_discover_route_and_listing_projects`: GET `/local/workspaces/discover` 200 with `tops`; GET `/local/workspaces` has `projects` with each discovered key.
- [ ] **Step 2: Run** `python3 -m pytest tests/test_folderscan.py -q` — FAIL (module missing).
- [ ] **Step 3: Implement** `bridge/folderscan.py` (docstring: why tops, why temp proposes Hidden) and the two route changes; cache `discover` per chat on the tuple of `~/.claude/projects` subdir mtimes plus `workspaces.json` mtime.
- [ ] **Step 4: Run** `python3 -m pytest tests/test_folderscan.py tests/test_workspaces.py -q` — PASS.
- [ ] **Step 5: Commit** `feat(workspaces): discover the folders your sessions live in`.

### Task 4: The answer on the wire; hidden out of bot and Mini App

**Files:**
- Modify: `bridge/dashboard/server.py` (`_sessions_payload`: add `"workspace"` per session), `bridge/miniapp/server.py:~616` (projects) and its sessions list, `bridge/dispatch.py:~754` (bot session list), `bridge/node_mirror.py` (pass `workspace` through if it copies fields by name)
- Test: `tests/test_workspace_wire.py`

**Interfaces:**
- Consumes: `workspaces.group_key`, `workspaces.project_folder`, `workspaces.resolve`, `workspaces.HIDDEN`.
- Produces: each `/local/sessions` item has `workspace: str`; `workspaces.is_hidden_row(row, d=None) -> bool` used by the bot and Mini App to drop rows/projects.

- [ ] **Step 1: Write the failing tests**:
  - `test_sessions_carry_their_workspace`: rule `~/Work → w-work1`, a native row under `~/Work/r` → `_sessions_payload(chat, None)` item has `workspace == "w-work1"`; an in-base row → `"default"`.
  - `test_hidden_rows_leave_the_bot_and_mini_app`: rule on the row's folder → `"hidden"`; the Mini App projects/sessions answer and the bot's list source exclude it; with a hand assignment it's back.
- [ ] **Step 2: Run** `python3 -m pytest tests/test_workspace_wire.py -q` — FAIL.
- [ ] **Step 3: Implement**; load the listing once per payload and pass it as `d`.
- [ ] **Step 4: Run** `python3 -m pytest tests/test_workspace_wire.py tests/test_workspaces.py tests/test_node_mirror.py -q` — PASS.
- [ ] **Step 5: Commit** `feat(workspaces): every session says its workspace; hidden folders leave the bot and Mini App`.

### Task 5: Dashboard filters on the bridge's answer

**Files:**
- Modify: `bridge/dashboard/web/src/api.ts` (`SessionBrief.workspace?: string`; `WorkspaceSet.projects?: Record<string,string>`, `snoozed?: string[]`; `FolderRule.ws` may be `"hidden"`; `api.discoverFolders()` typed), `src/lib/folderrules.ts`, `src/lib/workspaces.ts`, `src/App.tsx` (`wsOf`, `inWs`, `revealWorkspace`, `wsNews`, hidden filter)
- Test: `src/lib/folderrules.check.ts`

**Interfaces:**
- Produces: `sessionWorkspace(set, s: {workspace?: string} & Listed, key) -> string` = `s.workspace ?? groupWorkspace(set, key)`; `groupWorkspace(set, key)` = `set.projects?.[key] ?? assign ?? rule ?? "default"`; `HIDDEN_WS = "hidden"`.

- [ ] **Step 1: Write the failing checks** in `folderrules.check.ts`: a session with `workspace: "w-x"` resolves `"w-x"` whatever the rules; without it, old matching applies (old-bridge case); `groupWorkspace` prefers `projects[key]`; a `"hidden"` answer is neither DEFAULT nor any workspace.
- [ ] **Step 2: Run** `node --import ./tools/strict-assert.mjs src/lib/folderrules.check.ts` — FAIL.
- [ ] **Step 3: Implement**; in `App.tsx`, `wsOf` uses `sessionWorkspace`; `inWs` uses `groupWorkspace`; sessions/groups whose answer is `"hidden"` are filtered like `scopeHidden` (out of every tab but PLUGINS).
- [ ] **Step 4: Run** `npm run check` in `bridge/dashboard/web` — all pass.
- [ ] **Step 5: Commit** `feat(dashboard): the sidebar files sessions where the bridge says`.

### Task 6: The Sort your folders card

**Files:**
- Create: `bridge/dashboard/web/src/lib/sortfolders.ts`, `src/lib/sortfolders.check.ts`, `src/components/hud/SortFolders.tsx`
- Modify: `src/components/hud/WorkspacesSettings.tsx` (button **Sort folders** replaces Split by folder and its `folders`/`split` code; the FOLDERS list offers **Hidden** as a target and lists today's per-project HIDE entries under it, each with an Unhide), `src/App.tsx` (show the card on open)

**Interfaces:**
- Consumes: `api.discoverFolders()` (Task 5), `saveWorkspaces(workspaces, assign, images?, folders?)`, `setWorkspacePrefs({snoozed})` (add to `lib/workspaces.ts`, POST `/local/workspaces/prefs`).
- Produces: `propose(discovery, set) -> {rows: Row[], newWorkspaces: Workspace[]}` where `Row = {path, label, target: string /* ws id | "hidden" | "new:<name>" */, children: Row[]}`; `toRules(rows, set) -> {workspaces, folders}` (one rule per top whose target differs from DEFAULT-by-fallback, plus one per changed child; `"new:<name>"` becomes a new `w-…` id).

- [ ] **Step 1: Write the failing checks** (`sortfolders.check.ts`): existing rule/assignment kept over proposals; a top named like an existing workspace (case-insensitive) → that id; BASE top → `"default"`; temp top → `"hidden"`; a top with ≥ 3 projects and no match → `"new:<Folder>"`; otherwise `"default"`; children fold under a shared intermediate folder when ≥ 2 projects share it; `toRules` makes exactly one rule per top plus one per changed child and creates each `new:` workspace once.
- [ ] **Step 2: Run** `node --import ./tools/strict-assert.mjs src/lib/sortfolders.check.ts` — FAIL.
- [ ] **Step 3: Implement** `sortfolders.ts`, then `SortFolders.tsx` (HUD panel per the mystical-assistant-design skill; layout per the spec's sketch: top rows with select of workspaces + "New workspace “<name>”" + "Hidden", expandable children, **Later** = `setWorkspacePrefs({snoozed: tops})`, **Save** = one `saveWorkspaces` call). App shows it when `discover.unplaced > 0 && !discover.snoozed_hit`; a 404 shows nothing.
- [ ] **Step 4: Run** `npm run check` — pass; screenshot the card with the **bridge-eyes** skill and look at it.
- [ ] **Step 5: Commit** `feat(dashboard): a guided card sorts your folders into workspaces`.

### Task 7: setup.sh pointer and full verification

**Files:**
- Modify: `setup.sh` (recap: one line after the dashboard row)
- Test: `tests/test_setup_script.py` (assert the line is present)

- [ ] **Step 1: Write the failing test**: `"sort your folders into workspaces" in setup.sh text` (case-insensitive).
- [ ] **Step 2: Run** `python3 -m pytest tests/test_setup_script.py -q` — FAIL.
- [ ] **Step 3: Add** `row 🗂 workspaces "open the dashboard to sort your folders into workspaces"` to the recap.
- [ ] **Step 4: Run** the full suites: `python3 -m pytest tests/ -q -n 6` (0 failures) and `npm run check` in `bridge/dashboard/web` and `bridge/miniapp/web` (0 failures).
- [ ] **Step 5: Commit** `feat(setup): point at the dashboard's folder sorting`.
