# Files of a checkout

The client is [`shared/files/`](../../shared/files/index.ts), the panel is `mobile/src/files/`. This folder has the mock files and the checks. **No release build may import `contract/`.**

**Against every desktop there is today, files are read only.** The editor works against the mock alone, until a desktop has the save in [`proposed.ts`](../../shared/files/proposed.ts).

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers on invented repositories in a temporary folder and writes `answers.json`, and the client and the mock are held to that file.

```sh
node --test contract/files/files.check.ts                          # Node 24
tsc -p contract/files/tsconfig.json
python3 -B contract/files/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## Wiring

```tsx
const edits = createEdits();                          // one for the app, outside every screen
const client = createFilesClient(pins.link, nodeId);  // one for each desktop, kept, not made in a render
// unpaired: edits.forget(nodeId);

detail: (tab, at) => tab === "files" && at.machine && at.project
  ? <FilesDetail client={client} edits={edits} machine={at.machine} project={at.project} folder={row?.cwd ?? null} /> : null
```

- `folder` is the chat row's `cwd`, as the desktop sent it. Never work it out from a branch or a project. With `null` the panel says it doesn't know the folder and reads nothing.
- `pins` is `pinWorktrees` of `shared/projects`. A plain `NodeLink` works too: this client doesn't rely on the wrapper.
- Unsaved words live in `edits`, in memory. Before the app lets itself be closed or a desktop be unpaired, `edits.count()` says whether there are any.
- The panel needs `react-native-svg` and `react-native-safe-area-context`, which the sidebar already uses. Nothing else.
- A release check that looks for leaked mocks can look for `createFilesDemo`.

### A file from the Git tab

`openFile` shows one exact file at once, over the panel. It takes what `GitDetail`'s `onOpenFile` gives, whole:

```tsx
const [asked, setAsked] = useState<{ chat: string; file: FileTarget } | null>(null);   // chat: desktop and chat id of the slot

// tab "git"
onOpenFile={(file) => { setAsked({ chat, file }); nav.openDetail("files"); }}
// tab "files"
openFile={asked?.chat === chat ? asked.file : null}
onFileClosed={() => { setAsked(null); nav.openDetail("git"); }}
```

- ✕ and Android's Back both end in `onFileClosed`, after the question about unsaved words. Set `openFile` to null there, or the file opens again with the tab.
- A file opened by browsing doesn't call it: that one closes to Files.
- Keep the target with its chat, as above. One for another desktop or project is refused in words and nothing is sent, but it needn't be shown at all.
- The target's checkout may be another one than `folder`. The file is read there, and `folder` stays what the tab browses.

## What a phone can do

| | run | work, admin | with `file_save` (no desktop yet) |
|---|---|---|---|
| See the tree, find a file by name, search text | no | yes | yes |
| Read text, see a PNG, JPEG, GIF, WebP or BMP | no | yes | yes |
| Change a file | no | no | work and admin |

SVG and HTML are shown as text and never drawn or run. Text over 1 MB and pictures over 8 MB don't come: that is the desktop's limit. Other files show their size and type.

With `file_save`, these still stay read only: a link (open its target), text that isn't all UTF-8, mixed line ends, and more than 200,000 characters.

## Rules the client keeps

- A `Place` is one desktop, one project, one folder and one branch. `open` finds the folder in the desktop's own list of worktrees. If it isn't there, there is no list and no other checkout in its stead.
- At 89bc66d1 a branch without a worktree answers **from the main checkout, with ok**. `files/tree` says which folder it used, so that is compared. `files/read` and `files/grep` don't, so the list of worktrees is read before and after them, and an answer between two different lists is thrown away.
- `exact` opens a file another panel named: the same desktop and project, the same folder on the same branch, that path. A file that was deleted or moved gives the reason, and none near it is offered. A link is refused, because the desktop would send the file it leads to. Names are sent as they are, so `[id].ts` is only that.
- `confirmed` on a file says whether the desktop itself named the folder it read in. None does today, and the page says so under a file another panel asked for.
- There is no call for `files/write`. It has the same fallback, checks no version, and overwrites.
- A save leaves once, for one confirmed tap, after a look at what it changes. It names project, folder, branch, path and the version it started from.
- No answer to a save means it may have been done. The only way on is to read the file. Nothing is sent again by itself.
- A newer file there stops the save. The person picks which text stays.
- When the checkout is gone, the words stay to be copied. They are never offered to another checkout.

## What a desktop needs before phones can save (C11)

All six points are in [`proposed.ts`](../../shared/files/proposed.ts), with the types. In short:

1. `files/read` also answers `root`, `branch` and `version`, a hash of the bytes.
2. A new route, `POST files/save` with `{ project, root, branch, path, base, content }`, at level `work`. Not new fields on `files/write`, which an older desktop would skip and write all the same.
3. It works in exactly `root`, a checkout of `project` that is on `branch` now. Never a fallback. Else 409 `why: "checkout"`.
4. `path` is a regular file that is there, with no link on the way and not in `.git`. Else 409 `why: "file"`.
5. The bytes still hash to `base`, checked under one lock with the write, which is a side file renamed over the old one. Else 409 `why: "version"`.
6. It answers `{ ok, root, branch, path, version, size }`.

Only then does it list `file_save` in the `features` of `/node/info`. Reads would also be better off if `files/read`, `files/grep` and `files/tree` refused a branch that has no worktree.

## The mock

```ts
const { world, files } = createFilesDemo({ saves: true });   // Studio alone pretends to have file_save
// or, on a world that is there already, after addProjects:
const files = addFiles(world, demoFiles({ saves: true }));

const studio = files.get(IDS.studio)!;
studio.writeThere(folder, "src/basket.ts", "newer\n");       // an agent changes the file
studio.removePlace("/shop", "wt/checkout");                  // its worktree goes
studio.switchBranch(folder, "other");
studio.before("files/save", () => { … });                    // a race, right before the answer
world.lose("reply");                                         // the save lands, its answer doesn't
studio.saved                                                 // every save that was done
```

Leave `saves` out to see what a real desktop gives. When `addProjects` ran first, the worktrees are its own: remove or switch them there, not with `removePlace`.

## Flows for the emulators (#62)

Demo folder: `/home/you/work/.worktrees/shop/wt-checkout` on Studio, project `/shop`.

1. **Read.** Open Files beside a chat in that folder. The top names the worktree and its path. Open `src`, then `basket.ts`: its first line says `Studio, wt/checkout`. It is read only, with the reason.
2. **Find.** Search names for `delivery`. Search text for `stock400` and tap line 401: the file opens at its last line, marked.
3. **Kinds.** `assets/tiles.png` is drawn. `assets/shop.svg` and `public/index.html` are text. `data/export.csv` is too large. `elsewhere.txt` is refused.
4. **Worktree gone.** Remove the worktree. Opening a file gives the reason, and so does opening a folder or reading again, which also takes the list away. `Studio, main checkout` must never appear.
5. **Leave with changes** (`saves`). Edit, then close with ✕, and with Back on Android. Both ask. Keep for later, and it is listed under Not saved yet. Open another chat and come back: still there.
6. **Conflict** (`saves`). Edit, `writeThere`, save. The two texts are compared and nothing is written. Try both choices.
7. **Lost answer** (`saves`). Edit, `world.lose("reply")`, save. Only Check is offered. After it, `studio.saved.length` is 1.
8. **Gone while editing** (`saves`). Edit, `removePlace`, save. The words can be copied, and `studio.saved` is empty.
9. **From Git.** With the wiring above, the worktree `fix/rounding` in Git and its files in the mock (`addGit` first, then `addFiles`): open a changed file, press Open file. The head says `fix/rounding`. Back returns to Git, a second Back to the chat. Do it again with ✕, and from Files itself: that one closes to Files.
10. **From Git, gone.** Leave Git open, delete the file or remove the worktree there, press Open file. The reason is shown, never the main checkout's file. Back returns to Git.
11. **From Git, unsaved** (`saves`). Edit such a file, Back, Keep for later, then Open file again: the words are there.
12. **Text field.** With the keyboard open the buttons stay above it, at the largest text size too. Type quotes and two dashes on an iPhone and look at the review: React Native 0.88 has no prop to turn smart punctuation off, so they may come out curly.

## Not covered

- Unsaved words don't outlive the app.
- No new file, rename, delete or format. What changed is the Git tab's.
- A chat in a folder that isn't a checkout git lists shows the reason instead of files: a project without git, or one that is a folder inside a repository.
- A worktree on no branch: the desktop's routes take a branch, so it can't be asked for.
- iPhone smart punctuation in the text field, see flow 12. The review shows it before a save.
- PDF, video and sound aren't shown.
- Find by name leaves out what git ignores. The tree has it.
- A worktree that is removed and made again, or switched away and back, between the two looks at the list can't be told from one that stayed. `file_save` desktops close this by naming the folder in the answer.
- Git's panel starts anew when Back returns to it: it asks for its checkout again and its open row is closed.
- The file is shown as it is now, which may be newer than the difference in Git.
