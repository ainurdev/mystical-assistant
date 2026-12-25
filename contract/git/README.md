# Git and pull requests

The client is [`shared/git/`](../../shared/git/index.ts), the screens are `mobile/src/git/`. This folder has the mock desktops and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers in a temporary folder and writes `answers.json`. Git, `gh` and the model are played there, so nothing runs and nothing leaves the machine. The mock and the client are held to that file.

```sh
node --test contract/git/git.check.ts                       # Node 24
tsc -p contract/git/tsconfig.json
python3 -B contract/git/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## Wiring

```tsx
const git = createGitClient(link, nodeId);   // one for each desktop, kept as long as the app runs, never made in a render

detail: (tab, at) => tab === "git" && at.machine && at.project
  ? <GitDetail client={git} level={level} machine={at.machine} project={at.project}
      chatId={at.ref.id} folder={row ? folderOf(row) : null}
      checkout={picked}                              // a Checkout of shared/projects, only when someone picked one
      onPickCheckout={() => showTab("project")}
      onDraft={(text) => { putInComposer(at.ref, text); openChat(at.ref); }}
      onOpenFile={({ place, path }) => openFiles(place, path)}
      agent={asks ? "asks" : works ? "works" : null} onOpenChat={() => openChat(at.ref)} /> : null
```

- `link` is the app's one `NodeLink`. With shared/projects in the app that is `pins.link`.
- `folder` comes from the chat's row through `folderOf`, never from its branch. Null is right when it isn't known.
- `onDraft` fills the message box. It must not send.
- `onOpenFile` gives the whole `Place`: desktop, project, folder and branch. Pass all of it on. By project and path alone a file viewer can end up in the main checkout.
- The client remembers a write whose answer was lost, by folder, in memory. A second client for the same desktop, or an app that was killed, doesn't know of it.
- No packages beyond those of the sidebar.

## Which folder

At 89bc66d1 a request that names a project and a branch runs in the project's **main checkout** when that branch has no worktree any more, and answers `ok`. The recording "a push by project and branch, its worktree gone" shows it. So no write here names a branch to mean a folder. Every request sends the folder's own key (`rel` of `git/worktrees`) as its `project`, and a folder that is gone gets a 400.

`git/worktrees` and `git/branchstatus` are asked by the project's key: they list. `github/pr/status` is too: it opens no folder.

A place that isn't there any more, or is on another branch, gives `stale`. The screen offers what the folder is on now and waits for a press.

## Writes

`review(state, doing)` sends no write. `act(review, { confirmed: true })` takes a review once, reads folder, branch, commit and everything the step depends on again, and sends once, or gives `stale`.

| What comes back | Means |
|---|---|
| `declined` | Git or GitHub said no, in its words. For a pull request, the push before it can have worked |
| `clash` | The desktop tried the merge without starting it. Nothing changed |
| `uncertain` | No answer, a 5xx, or "git timed out". It may have been done |

After `uncertain` the folder takes no write until `settle(place)` has looked. That only reads. `not_seen` doesn't mean it failed: it can still be running there. Nothing is ever sent again by itself.

Only on a person's press: GitHub (`gh` runs there, and the desktop may send its own notices about failed checks), `fetch`, and a drafted message. The draft sends up to 8,000 characters of the files' diff to that desktop's Claude account. The diff is folder against last commit, so **unstaged edits of a partly staged file go along**, and the screen says so by file name first (GIT-O2).

## Levels

Everything needs `work`. At `run` the screen says so and asks nothing. `git-level`, what the agent may do, needs `admin`. That setting holds the agent, never a person's own button, here as on the dashboard. This client doesn't change it, and answers no card.

## What the desktop can't do for a phone

- **Two gaps stay.** Between the last look and the write, a few milliseconds, the folder can be switched to another branch, or everything in it unstaged. A commit then lands on that branch, or takes every change, because the desktop stages all when nothing is staged. Closing them needs the expected branch, commit and staged state in the request.
- No request id, so a lost answer can only be looked into, not asked about.
- A diff is always folder against last commit. The staged part can't be shown alone.
- It follows symbolic links before it runs git. A discard of a link would hit its target, so a discard whose diff names another file isn't offered.
- It takes 500 paths and drops the rest without saying so. More than that isn't offered.
- "No pull request" and "not signed in to GitHub" are the same answer.

Not offered: switching or deleting a branch, making or removing a worktree (shared/projects), choosing a branch's target, force, stash, committing on no branch, taking a commit back that a remote has, merging or reviewing a pull request, making an issue, changing the agent's level.

## The mock

```ts
const { world, git } = createGitDemo();          // createDemoWorld with git
addProjects(world, demoProjects()); addGit(world, demoGit());   // or on top of contract/projects; then its worktree list leads
```

Studio's `/shop` has a partly staged file and a move (`fix/rounding`), a pull request with a failed check and a review (`wt/checkout`), a branch never pushed (`feat/gift-cards`), one where both sides moved (`wt/both-moved`) and one that would clash (`wt/clash`). Laptop has `/shop` and `fix/rounding` too, with other commits. `/notes` has no remote.

At the desktop: `removeThere`, `race` (somebody acts right before the next write), `refuse(words)`, `level`, `drafts`, and any field of `at(project, branch)`. `ran` lists each write with the folder it ran in. Lost answers, networks and older desktops are the world's own `lose`, `down` and `lacks`.

Not modelled: hooks, submodules, renames across a commit, git's own merge results, `gh` errors beyond "not signed in", and the desktop's notices.
