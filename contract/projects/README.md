# Projects, worktrees and workspaces

The client is [`shared/projects/`](../../shared/projects/index.ts), the screens are `mobile/src/projects/`. This folder has the mock desktops and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers in a temporary folder and writes `answers.json`, and the mock and client are held to that file.

```sh
node --test contract/projects/projects.check.ts                       # Node 24
tsc -p contract/projects/tsconfig.json
python3 -B contract/projects/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## Wiring

### The link and the client

```ts
const pins = pinWorktrees(link, AsyncStorage);              // link: the native NodeLink
const app = createMystical({ link: pins.link, pairing });   // everything goes through pins.link
const places = createPlaces();                              // one for the app
const client = createProjectsClient(pins.link, nodeId);     // one for each desktop, kept, not made in a render
// unpaired: await pins.forget(nodeId); places.clear(nodeId);
```

`pinWorktrees` is not optional. A prompt to a chat whose worktree was removed runs **in the main checkout** at 89bc66d1, unless the request names its folder. The wrapper learns the folder from every chat row that passes and adds `cwd` to `run`, so the desktop answers 410 instead.

### Slots of the sidebar

```tsx
machines: { ...yours, ...sidebarMachine(level, workspaces) }   // canWorktree, workspaces, workspace
projects: sidebarProjects(list, workspaces)                    // workspaces null below admin

detail: (tab, at) => tab === "project" && at.machine && at.project
  ? <ProjectDetail client={client} level={level} machine={at.machine} project={at.project} workspace={name}
      folder={row?.cwd ?? null}
      onNewChat={(c) => { places.pick(c); nav.openSheet({ k: "new", machine: at.machine.id, project: at.project.id }); }} /> : null
runOptions: (m, p) => m && p ? <WorktreeChoice client={client} level={level} desktop={m.name} project={p} places={places} /> : null
machine: (m) => <DesktopPanel client={client} level={level} desktop={m.name}
  onChoose={(p) => nav.openSheet({ k: "new", machine: m.id, project: p.key })} onChanged={readListsAgain}>{connection}</DesktopPanel>
```

`runOptions` may already hold the permission mode: put both in it. `folder` is the chat row's `cwd`, never guessed from the branch.

### Starting a chat there

`shared/sessions` makes its chat in `start` with `createChat({ project })`, which is always the main checkout. It needs one additive field in `StartInput`:

```ts
/** Makes the chat when it has to be somewhere else than the main checkout. */
make?: () => Promise<Result<Chat>>;
// in start(): const made = await (input.make ?? (() => client.createChat({ project })))();
```

and `startWith` then takes no worktree decision of its own:

```ts
const placed = await placeStart(client, places, desktopName, r);        // throws the line to show; Start keeps the words
const got = await sessions.start({ nodeId: r.machine, project: r.project, text: r.text, shownMode: shownMode?.(r),
  make: async () => ({ ok: true, value: placed.chat }) });
```

`placeStart` sends no prompt. The rule for the first one stays that of `sessions.start`: it leaves only if the new chat's own `permission_mode` (`placed.mode`) is the one that was shown. Otherwise, or when either is unknown, the chat opens with the words as a draft. A desktop, a project or a profile can each give another mode, so none is assumed from the picks.

| At Start | What happens |
|---|---|
| A picked checkout | It is looked up again by path and branch, then the chat is made with that `cwd`, and the answer's `cwd` is compared |
| "New worktree", nothing picked | A branch from the message, off the main checkout's branch, then the chat in the folder the desktop named |
| "Main checkout", nothing picked | The project's own folder. The only way there, apart from picking it in the list |
| A picked worktree and "Main checkout" | Refused, with a line asking which |
| The worktree is gone, or on another branch | Refused. No chat. The pick stays until the person clears it |
| The desktop put the chat elsewhere | Refused. The empty chat is there, and nothing was sent in it |
| The worktree was made, the chat wasn't | The worktree becomes the pick, so Start again makes no second one |
| No answer about the worktree | Refused, with "Look at the list". The next Start skips a branch name that is there |

## What each level gets

| | run | work | admin |
|---|---|---|---|
| See projects, look through folders | yes | yes | yes |
| Chat in the main checkout | yes | yes | yes |
| Worktrees: list, make, remove; a chat in one | no | yes | yes |
| New project | no | yes | yes |
| Workspaces: list, make, choose where the desktop opens | no | no | yes |

At `run` the desktop would take a chat with a known `cwd`, but it won't list the worktrees, so there is nothing to pick from. Below `admin` every project lists in Default.

## Rules the client keeps

- A record of one desktop or project is refused by the client of another, unsent.
- Each write leaves once for one tap. `uncertain` means it may have been done: read the list again. Nothing changes networks.
- A worktree is removed only when it is on a branch, its state was read for certain, nothing in it is uncommitted, and nothing changed since the review. The branch always stays. Ignored files such as `.env` go with the folder; the screen says so.
- The workspace the phone shows is `SidebarPrefs`. `openDesktopOn` and `createWorkspace` change the desktop, and ask first.

## What the desktop can't do yet

None of this is built, and no code here pretends it is.

| | Missing | Until then |
|---|---|---|
| P1 | `git/worktree/remove` without force, with the head and state it was seen in | Two reads before a forced removal. A file saved in between is lost |
| P2 | The state of a checkout by its path, also on no branch | One on no branch can't be removed from the phone |
| P3 | `git/worktree` that refuses a branch that is open, with a key for a repeated request | The list is read first, and an old path in the answer is refused |
| P4 | Adding one workspace, and moving one project, without sending the whole set | Compared right before saving. Two changes in the same instant can still overwrite one another. Moving and renaming aren't offered |
| P5 | A folder on `queue/enqueue`, and a desktop that never falls back to the main checkout | **A queued prompt isn't guarded by the pins.** Don't offer the queue for a chat whose folder is gone |
| P6 | Workspaces to read below `admin` | Everything lists in Default |
| P7 | A clone that reports back after two minutes | It ends as `uncertain`, and the project turns up in the list |
| P8 | Removing or hiding a project | Not offered |
| P9 | In the sidebar's New chat: "Where it edits" that shows a picked worktree | The pick stands beside Start as "Instead, works in …" |

## The mock

```ts
const { world, projects } = createProjectsDemo();         // contract/mock's demo, with projects
const projects = addProjects(createDemoWorld(), specs);   // or on a world of your own
createMystical(world);
projects.get(IDS.studio)!.tree("/shop", "wt/checkout").files.push("x.ts");   // somebody edits there
```

It stands in front of each desktop's `handle`, so `world.lose`, `world.down` and `setLevel` work on these routes too. Studio and Laptop both have `/shop` with `wt/checkout`. `ranIn` lists the folder each turn ran in.
