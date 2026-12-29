# Git and pull requests

The client is [`shared/git/`](../../shared/git/index.ts), the screens are `mobile/src/git/`. This folder has the mock desktops and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers in a temporary folder and writes `answers.json`. Git, `gh` and the model are played there, so nothing runs and nothing leaves the machine. The mock and the client are held to that file. `real_effects.py` runs the real `bridge/git.py` with the real git on throwaway repositories in a temporary folder, with something changed between the look and the write, and writes `effects.json`.

```sh
node --test contract/git/git.check.ts                       # Node 24
tsc -p contract/git/tsconfig.json
python3 -B contract/git/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
python3 -B contract/git/real_effects.py <checkout of 89bc66d1>   # the same
```

## Wiring

```tsx
const memory = createGitMemory(storage);                    // one for the app, over its AsyncStorage
const git = createGitClient(link, nodeId, { memory });      // one for each desktop, never made in a render
// a desktop is forgotten: await memory.forget(nodeId)
// its access here drops to "run", or it unpaired this phone: memory.dropAccess(nodeId)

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
- Pass no `proposed`. No desktop has what it names. With it left out the phone sends nothing that changes files, the index, a branch or a commit, and nothing that publishes. Fetch still works, see [Fetch](#fetch).
- `memory` keeps drafts while the app runs, by desktop, folder and branch. They aren't stored. It drops them by itself when a desktop answers that this phone's access is gone, but the app has to say so when it learns it elsewhere.
- In development: `createGitClient(link, id, { memory, proposed: PROPOSED })` with `PROPOSED` from `contract/git/mock.ts`, and only for a mock with `checked` on.
- In `mobile/scripts/check-production.mjs`, add `createGitDemo`, `MockGit` and `git/checked` to `MOCK`. All three are only in `contract/git/mock.ts`. Not `ProposedChecked`: it is a type and is in no bundle.
- No packages beyond those of the sidebar.

## Which folder

At 89bc66d1 a request that names a project and a branch runs in the project's **main checkout** when that branch has no worktree any more, and answers `ok`. The recording "a push by project and branch, its worktree gone" shows it. So no write here names a branch to mean a folder. Every request sends the folder's own key (`rel` of `git/worktrees`) as its `project`, and a folder that is gone gets a 400.

`git/worktrees` and `git/branchstatus` are asked by the project's key: they list. `github/pr/status` is too: it opens no folder.

A place that isn't there any more, or is on another branch, gives `stale`. The screen offers what the folder is on now and waits for a press.

## What works on a desktop as it is

| | 89bc66d1 | Mock with `checked` |
|---|---|---|
| Changes, diffs, history, branches, what comes in | yes | yes |
| Pull request, checks, reviews, issues | yes, on a press | yes |
| Ask the remote what is new (`git/fetch`). It updates remote-tracking refs, see [Fetch](#fetch) | yes, on a press | yes |
| A drafted message | yes, after a warning | yes |
| Hand a commit, a push or a pull request to the agent, as an unsent message | yes | not shown |
| Stage, unstage, throw away | **no** | yes |
| Commit, take a commit back | **no** | yes |
| Push, open a pull request | **no** | yes |
| Pull, merge, bring in the base | **no** | yes |

`review` answers `unbound` for every **no**, before anything is sent. The screen has no button for it, says what to finish at the desktop and in which folder, and keeps the words.

### Fetch

Fetch is not read-only. At 89bc66d1 `POST git/fetch` runs `git fetch --quiet` in that folder (`bridge/git.py`, `fetch`), with the desktop's own login, 20 seconds at most, one at a time for a repository, and never a password prompt. It downloads what is new and moves the remote-tracking refs, such as `origin/main`, which every worktree of that repository shares. So "to bring in" can change for all of them.

- **Run**, with real git on a throwaway repository (`effects.json`, "fetch"): the commit the folder is on, its changed and staged files and its local branches were as before, and it then counted one commit to bring in.
- **Not run**: a repository whose own git settings give fetch more to do, such as pruning or writing to local branches. The route adds no flags, so those settings count.

It merges nothing and publishes nothing. It isn't held to a review because it takes nothing the phone reviewed. It is noted like a write before it leaves. After a lost answer that folder takes no other step, after a restart too, until a person presses "Look what became of it". That look only reads. It never says "done": the time of the last fetch is one for all worktrees, git moves it for a fetch that then fails, and the dashboard fetches by itself. So it says whether the desktop has been to the remote since, or shows no sign of it.

### Why

A write route of 89bc66d1 takes a folder, for some steps paths, and nothing to compare with. What else is sent is not read ("a commit that says what it was reviewed on"). Looking once more before sending makes the gap shorter and doesn't close it. All of this was run, `effects.json`:

| Step | Held to at the desktop | What happened when something changed after the look |
|---|---|---|
| Commit what is staged | the folder | Index emptied: **every change was committed**, an untracked `secret.env` too. One more file staged: it went in. Folder on another branch: committed there |
| Commit named files | the folder and the names | A newer content went in, never seen |
| Push | the folder | On another branch: that one was pushed. One more commit: it was pushed |
| Pull request | the folder, both branch names | One more commit: it was pushed. GitHub itself was not asked |
| Stage | the folder and the names | A newer content, a part picked by hand replaced, another branch |
| Unstage | the folder and the names | A version that was only in the index was lost |
| Throw away | the folder and the names | Newer work was lost for good |
| Take back the last commit | the folder | Another commit was taken back |
| Pull, merge, bring in the base | the folder; the base's name | Merged into another branch |

Two happen without anybody changing anything. Git reads `[id].ts` as a pattern, so `i.ts` is staged, committed and thrown away with it. And a link stands for the file behind it.

Read in the code, not run: none of these routes looks at a question the agent has open, and none answers one. A phone's push would go through beside it. Run: with the agent's level at "off", a commit and a push over these routes still run. See [Levels](#levels).

### The proposed write

`shared/git/proposed.ts` has the shape and what a desktop must do for it. It is a route of its own, `git/checked`, which 89bc66d1 answers with 404. `read` takes the desktop's mark before it reads the rest. The write carries that mark with folder, branch, commit and an `id`, and the desktop compares and acts in one step, or answers 409.

`review(state, doing)` sends no write. `act(review, { confirmed: true })` takes a review once, looks again, and sends once. A 409, a 404 or any other no ends it. Nothing is tried another way.

| What comes back | Means |
|---|---|
| `stale` | It changed. Nothing was done |
| `declined` | Git or GitHub said no, in its words. For a pull request, the push before it can have worked |
| `clash` | The desktop tried the merge without starting it. Nothing changed |
| `uncertain` | No answer, a 5xx, or "git timed out". It may have been done |

A write is noted in storage before it leaves (`mystical.git.open`: folder, branch, commit, names and a commit's subject, no code). If it can't be noted, it isn't sent. After `uncertain`, or when the app was killed meanwhile, the folder takes no write until a person presses "Look what became of it" (`settle`). That only reads. `not_seen` doesn't mean it failed. Nothing is sent again by itself, on return or at start.

## What leaves the desktop

Only on a person's press: GitHub (`gh` runs there, and the desktop may send its own notices about failed checks), `fetch`, and a drafted message. The draft sends up to 8,000 characters of the files' diff to that desktop's Claude account. The diff is folder against last commit, so **unstaged edits of a partly staged file go along**, and the screen says so by file name first (GIT-O2). It isn't offered when a name is a pattern to git, or a file's diff is about another file: more than was named would go. The files go as they are at that moment, so an edit made right then goes too. That gap stays, and the screen says it.

## Levels

Everything needs `work`. At `run` the screen says so and asks nothing. Reading `git-level`, what the agent may do, needs `admin`. The desktop lets a device set that level for a chat it runs itself from `run` on, read in the code. This client doesn't change it, and answers no card.

Two different questions, and neither answers the other:

- **May this phone ask?** The desktop's pairing level for it, checked at the desktop for each request. All Git routes here need `work`, fetch too.
- **May the agent commit or push by itself?** The agent's Git level: off, ask, commit or push. `bridge/gitlevel.py` puts it in the agent's own hooks, and says there that a person's dashboard buttons and terminal "don't pass through any of this". It doesn't hold fetch, for the agent either. It doesn't name phones. That the routes a phone uses don't look at it was run for commit and push, and read in the code for the others.

So a level of "off" is not why this phone doesn't push, and "push" would not let it. Whether that level should ever count for a person's request is for the owner to decide. Nothing here assumes it.

## What the desktop can't do for a phone

- It can't hold a write to what was looked at. See above.
- A diff is always folder against last commit. The staged part can't be shown alone.
- "No pull request" and "not signed in to GitHub" are the same answer.

Not offered: switching or deleting a branch, making or removing a worktree (shared/projects), choosing a branch's target, force, stash, committing on no branch, taking a commit back that a remote has, merging or reviewing a pull request, making an issue, changing the agent's level.

## The mock

```ts
const { world, git } = createGitDemo();                  // createDemoWorld with git, desktops as they are
const { world, git } = createGitDemo({ checked: true }); // with the proposed write; the client needs `proposed: PROPOSED` too
addProjects(world, demoProjects()); addGit(world, demoGit());   // or on top of contract/projects; then its worktree list leads
```

Studio's `/shop` has a partly staged file and a move (`fix/rounding`), a pull request with a failed check and a review (`wt/checkout`), a branch never pushed (`feat/gift-cards`), one where both sides moved (`wt/both-moved`) and one that would clash (`wt/clash`). Laptop has `/shop` and `fix/rounding` too, with other commits. `/notes` has no remote.

At the desktop: `checked`, `removeThere`, `race` (somebody acts at the moment of the next write), `refuse(words)`, `level`, `drafts`, and any field of `at(project, branch)`. `ran` lists each write with the folder it ran in. Lost answers, networks and older desktops are the world's own `lose`, `down` and `lacks`.

Not modelled: hooks, submodules, renames across a commit, git's own merge results, `gh` errors beyond "not signed in", and the desktop's notices.
