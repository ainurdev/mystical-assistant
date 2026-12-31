# Sync a chat's changes to the machine you're using

A chat runs on another paired machine (a node: `nodes.md`) and leaves uncommitted work
there. You look at that chat from a different machine and want to try the work *here*:
run it, open it on the phone plugged in here, build it, before anything is committed or
pushed. Today the only way is commit, push, pull: slow, and it puts untested work on a
remote.

Words: **there** is the machine the chat's work is on. **Here** is the machine you are using.

## What you can do, by what is here

The project is matched the way the sidebar already matches it (`web lib/nodes.ts`
mergeProjects): the GitHub remote, else the same path when neither has a remote.

| Here | Buttons |
| --- | --- |
| The project is here | **SYNC TO WORKTREE**: a worktree of your copy, in the exact state there. **MATCH MY CHECKOUT**: your main checkout in the exact state there. |
| Not here, it has a remote | **CLONE AND MATCH**: clone from the remote with this machine's own git login, then match the checkout. |
| Not here, a git repo with no remote | **COPY HERE**: the repo comes over the paired link as a git bundle (history included), then the checkout is matched. |
| Not here, not a git repo | **COPY FILES HERE**: a file-by-file copy over the paired link (below). |

Only the buttons that apply are shown. After a sync, the card has **OPEN** (the worktree, or
the project), **RE-SYNC** when the work there changed since, and **UNDO** (match) or
**REMOVE** (worktree).

**Exact state** means the same commit checked out, the same branch name, and the same
uncommitted changes, untracked files included, ignored files left out (`.gitignore`, so no
`node_modules` or build output). The changes stay uncommitted here, as they are there, so
GIT here shows the same diff.

## How it works

1. **Snapshot there**, without touching that machine's branch, index or files: a temporary
   index (`GIT_INDEX_FILE`), `git add -A`, `write-tree`, `commit-tree` with HEAD as its
   parent, kept on a hidden ref `refs/mystical/snap/<id>`. Its tree hash tells "changed
   since your sync" cheaply.
2. **Send what's missing.** This machine says which commits it has; there, `git bundle
   create` packs only the rest (the snapshot, plus any base commits never pushed). A base
   already on the remote is fetched from the remote instead. The bundle comes in pieces
   (a byte range per signed request), because the node port answers whole bodies and never
   forwards a stream (`node_peer`).
3. **Apply here.** Fetch the bundle onto `refs/mystical/from/<node>/<id>`, check out the base
   commit (on the same branch name when it points there, else detached), then lay the
   snapshot's files over it with the index left at the base, deleting what the snapshot
   deleted. The result is the base commit plus uncommitted changes, as there.
   - Worktree: `git.worktree_path_for`, branch `sync/<node name>-<hash of its id, the project and the branch>/<branch there>`, kept through a rename. RE-SYNC
     updates the same worktree.
   - Match my checkout: first your own uncommitted work is stashed (`mystical sync: before
     <node> <time>`) and your previous HEAD noted. UNDO puts both back. Refused while a turn
     runs in that checkout.
   - Clone: into the projects root at the same path as there when it's free, else by name.
4. **No git**: a manifest there (path, size, mtime, sha256; a default list of folders left
   out: `node_modules`, `.venv`, `dist`, `build`, `target`, `.next`), and only the files that
   differ come over. Files the last copy made and that are gone there are removed; nothing
   else here is deleted. Python on both ends, so the same on Linux, macOS and WSL, with no
   rsync needed.

## Where the card shows

In a chat whose work is on another machine (a mirror, or a chat that runs on a node), when
that machine has uncommitted changes in the chat's project: on the turn that made them, and
at the top of GIT. It shows the file count and `+/-`, the base commit, and whether you have
that commit.

## Safety

- Only between the owner's own devices: `mine`, at `work` or `admin` (the levels that can
  already read the project's files and git). Never a guest.
- This machine asks, the other one answers: one hop holds. Nothing is pushed anywhere and
  nothing changes on the machine the work is on.
- Syncing writes files only. Nothing synced runs until you run it.
- MATCH MY CHECKOUT and CLONE confirm first, saying what is set aside and where it goes.
- A path in the snapshot or the manifest that would land outside the target (`..`, absolute,
  a link out) is refused (the `chat_files._within` fence).

## Mystical itself

The bridge runs from its own checkout. **MATCH MY CHECKOUT** on that repo, then ⟳, makes
the synced code live, and **UNDO** then ⟳ goes back. **SYNC TO WORKTREE** plus a **TRY**
button starts a second Mystical from the worktree on a spare port (the bridge-eyes
`throwaway.py` way, with its own state), so the live one keeps running.

## Left out, on purpose

- Sending changes back the other way: not wanted (decided 2026-12-06).
- A live mirror during a turn: half-written files mid-turn, and traffic on every edit.
- Merging. If your checkout has its own edits, MATCH sets them aside; it never merges them
  in.

## Pieces

| Where | What |
| --- | --- |
| `bridge/node_sync.py` | snapshot, bundle in ranges, manifest, apply, undo records |
| `node_peer.ALLOW` (`work`) | `GET sync/(status|snapshot|bundle|part|manifest|blob)` |
| `/local/sync/*` | there: the reads above (dashboard/server.py) |
| `/local/nodes/<id>/sync/(plan|start|undo|remove)` | here |
| web `components/SyncCard.tsx` | above the composer in a chat whose work is on another machine; RE-SYNC by the tree hash |

A branch of yours that is behind the commit there moves forward (as a pull would) and UNDO moves
it back; one that went its own way is never moved (the commit is checked out detached).
shortcut: the card sits above the composer only, not at the top of GIT.
