# A project's code map on the phone (PROJ-10)

`shared/projectMap/` reads a map and holds every answer to one folder, `mobile/src/projectMap/` is the panel. This folder has made-up data and the checks. **No release build may import `contract/`.**

Read from the bridge at `89bc66d19f20123f6aa4c453c54c87c7da88aed9`. Check M01 holds the parts used here to this branch's source.

```sh
node --test contract/projectMap/projectMap.check.ts      # Node 22.18 or later
tsc -p contract/projectMap/tsconfig.json
```

## What the phone does

It only reads, with three `GET`s: `graph/state`, `graph/install` (is graphify there; asked only when the map is off) and `graph/html`. The page is read as text for its data. Its script, and the library it loads from the network, are never run. The map is shown as lists: parts, their items, and what each is linked with.

All of it needs `admin`, because no lower level lists these routes (`node_peer.py`; handbook PRJ-F14 asks whether reading should). Below that nothing is asked.

Building, refreshing, `explain`, installing graphify and turning maps on stay at the desktop. The panel gives the steps.

## Which folder a map is of

**What names the folder is the paired desktop the request goes to, and the `project` key in the request.** The phone makes the key from the path in that desktop's own list of checkouts (#70). `_abs_project` resolves that key and no other, and answers 400 for one that isn't there or isn't allowed. It doesn't fall back to the active project, unlike dev servers (#91).

**A commit names no folder.** A worktree starts at the commit of its main checkout, and two checkouts can stay on one. They differ in path, so also in key, and each has its own `graphify-out/`. The state's `head` is compared with the list's only to refuse two answers that contradict each other. That they agree is never taken as proof.

No answer says which folder it is about. An answer is tied to a folder only by being the answer to that request. So:

| What happens | What the phone does |
|---|---|
| A worktree is gone from the list | "moved". It never goes on in the main checkout |
| It is on another branch, at the same commit or not | "moved", pick it again |
| The folder or the map changes while the page is read | A full second look, list and all, has to find the same path, key, branch, commit and state. Else the page is thrown away |
| The panel closes, goes to the background or picks another checkout | Late answers land nowhere |
| The phone is unpaired or refused | Late answers land nowhere, and what was read is dropped |
| The desktop is silent | What was read stays, called old, and hands no file on |
| "Open the file" | A fresh look first. The file is handed on only if the folder and its map are as they were. Else the panel says why |

What this can't see: a folder removed and made again between two looks with the same path, branch, commit and map time, and a change after the last look. The routes give a folder no identity beyond its path. #72 has to hold its own read to the path and branch it is given.

The panel opens on the checkout the chat works in (`folder`), which the desktop's own Map tab doesn't. When that is gone, is no checkout of the project or was never named, it says so and shows nothing; the project's own folder is then a button. Only a press changes the folder. A turn in a worktree maps that worktree (`runner.py`), and no desktop screen shows that map. The phone can.

## What "out of date" means

The desktop compares two commits. So the panel says "from another commit", and that the map *may* be out of date:

- Changes that aren't committed never count.
- When one of the two commits isn't known the desktop says "not stale". The panel says that nobody can say.
- **A refresh that finds the same structure leaves the file as it was**, old commit included (graphify 0.9.22, `watch.py`). The desktop then goes on saying STALE, and a refresh changes nothing. That looks the same as one that failed, because `update_async` drops the reason. The panel says it can't tell, and gives the command that shows it.

## Why no build or refresh from here

#47's handbook says that these run local-only, with no model call. That holds only while the desktop has no `GRAPHIFY_BACKEND` of its own.

| | |
|---|---|
| **Known**, from the bridge's source | `local_only_env()` passes on a `GRAPHIFY_BACKEND` the bridge inherited, and says `none` only when there is none. Its docstring calls that the user's choice, which wins |
| **Known** | No route tells the phone whether one is set, which service it is, or what it costs |
| **Known** | A build writes `graphify-out/`, and the bridge's first one adds that folder to git's `info/exclude`. `explain` runs graphify with the same environment and leaves a time stamp in `graphify-out/cache` |
| **Inferred** | That a build of code asks no model. The bridge's comment says so, and 0.9.22's source agrees for `update` |
| **Not known** | Whether 0.9.97 would use an inherited backend here, and then send code or cost money |

So a review on the phone could not say where code goes, and there is none. `explain` is left out for the same reason, and because it isn't only a read. If the desktop's state one day says which backend is in force, this can be looked at again; check M01 goes red then.

The steps for a worktree are a command with `GRAPHIFY_BACKEND=none` in front, the value the bridge uses itself. When the desktop makes a map on its own, the panel reads the state every 3 s until that ends, while it is in front.

## The page's format

- **0.9.22: known from its source**, which writes `RAW_NODES`, `RAW_EDGES` and `LEGEND` as one line of JSON each. The fixtures here are invented in that form.
- **0.9.97: no evidence.** The bridge pins it for its Install and names the commands it was tried with, not the page's form. No page of either version was read.
- The bridge uses any version it finds and doesn't tell the phone which, so the phone can't go by the number. It goes by the form.
- **It fails closed.** A line that is missing or there twice, a field that is missing or of another type, a link to nothing, an id twice, or an unknown confidence: nothing of the page is shown, and the panel points to the desktop. A new field that is only added is ignored. A field that keeps its name and type but changes its meaning can't be noticed.

## Limits

- Past 5,000 items graphify writes only the parts.
- A page over 12 MB isn't read.
- What was read is in memory only, and gone with the panel, an unpairing or a refusal.

## Wiring for #62

A tab in the right panel: `{ key: "map", icon: "waypoints", label: "Map" }`. `waypoints` is the desktop's icon and isn't in `sidebar/icons.ts` yet; `puzzle` fits until then.

```tsx
const maps = new Map<string, MapClient>();                    // one for each desktop, kept
const mapOn = (id: string) => maps.get(id) ?? (maps.set(id, createMapClient(link, desktops.projects(id))), maps.get(id)!);

<ProjectMapPanel client={mapOn(at.machine.id)} level={desktops.level(at.machine.id)} machine={at.machine} project={at.project}
  folder={chat?.cwd ?? null}                                  // GET sessions' `cwd`, as ProjectDetail gets it
  onOpenFile={(file) => openInFiles(file)}                    // #72's `openFile`, called after a fresh look; leave out until Files is in
  onSettings={() => openSettingsOf(at.machine.id)} />         // #79; leave out until it is in
```

- `link` needs `bytes` (#64). Drop a desktop's client when it is unpaired or paired again, and give the panel `machine.state` "removed" at once: that is what clears it.
- `desktops.projects(id)` is #70's `ProjectsClient`, as it is. #70's pins stay as they are: this sends no prompt.
- Android Back goes one page back inside the map, then to the panel. The way back to the chat is the frame's.
- #92's docs and #72's Files stay theirs: this lists no folder and shows no file.

In `mobile/package.json`, add `tsc -p ../contract/projectMap/tsconfig.json` to `check`. In `check-production.mjs`, once a development build imports this mock, add the marks `MockMaps` and `mock-never-fetched`. For #84's map, PROJ-10's phone entry: `reduced: state and lists; build, refresh, explain, the switches and the install stay on the desktop`.

## On the emulator

`addMaps(world, projects)` (`world.ts`) gives the sample desktops maps of the checkouts they list. The keys below are of `MockMaps`, for the checks.

1. Open a chat, Details, **Map**. The panel stands on the chat's own checkout. In the mock's `sent`: one `graph/state`, and never anything but `GET`.
2. `states[TREE_KEY] = stateOf()`, so both checkouts are at one commit. A chat in the worktree: the line that says so, then **Show the map of the worktree**. The path changes, and the next request has the worktree's key.
3. **Open the map**, a part, an item, a link. Back, one page at a time, to the panel, then to the chat.
4. **Open the file** on an item: Files opens that path in that checkout. Then change the worktree's branch in `trees`, and later take the worktree out: no file opens either time, and the panel doesn't go to the main checkout by itself.
5. The steps under the map differ between the project's own folder and a worktree. There is no build button.
6. `states[PROJECT].building = true`, then `finish(PROJECT)`, and again with `finish(PROJECT, true)`.
7. Home while a map opens or a folder is checked, and back: no late page or file.
8. Offline with the map open: it stays, called old. Access down to `work`, or the phone removed: it goes.
9. `tool = { installed: false }` with `available: false`: desktop steps, no install button. `pages[PROJECT] = "<html>"`: "a form this app doesn't know".
10. Text at 200%, 320 dp wide, landscape, a light and a dark theme, TalkBack, a hardware keyboard.
