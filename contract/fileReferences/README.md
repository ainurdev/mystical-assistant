# Open a file an answer names (SES-16)

An agent's answer often names files, such as `src/basket.ts:12`. The app shows one row under such
an answer. A press on it asks the chat's desktop where the chat works, then shows the desktop,
project, checkout, folder, file and line. A second press hands that one file to Files (#72), which
does the reading. Nothing is asked before the first press.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/fileReferences/` | names in an answer, the lookup, the wording | yes |
| `mobile/src/fileReferences/` | the row and its page | yes |
| `contract/fileReferences/` | invented desktop answers, checks, patches | no, development only |

The view imports `../sidebar` and `shared/sessions` (`blocksOf`). Both
are in the combined app and not on this branch's base, `d256b929`.

## What counts as a name

- Only what the agent said (`text`) in a turn whose every result says `is_error: false`, with no error and no stop in it
  (`answersIn`). A missing flag proves nothing: desktops before `9e6a2f92` stored a failed result without one, and chats
  read from an editor's or a terminal's own record have no result at all. Nothing can be pressed there. The words of a
  `result` itself never count.
- Only in a chat the desktop made itself (`OWN` in `look.ts`), for a phone at `work` or `admin`. Copies, `team:`,
  `device-run:`, a row with `device`, another machine's chats and unknown origins have no row under their answers.
- Inline code in the agent's own paragraphs and lists, at most 20 names an answer. Paths in plain words count only
  with `prose`, which is Experimental on the desktop. Leave it out unless Experimental is known to be on there.
- Quotes, headings, code blocks, tables, links, pictures and HTML stay as they are. So do reports, plans, docs,
  team and hosted content, because only the `text` rows of a chat get a `NamedFiles`.
- Paths with `..`, `~`, `.git` or an unclear shape are listed with a reason and never repaired.

## The lookup

Three GETs on the first press and the same three on the second. Any difference opens nothing.

1. `/node/info`: this phone's access there. Run-only access can't open files.
2. `/node/api/sessions/<id>?cursor=1000000000&tail=1`: the chat's row. Its events aren't in the reply, but the
   prompts of its turns are. They are dropped, not kept or logged.
3. `/node/api/git/worktrees?project=`: the project's checkouts.

`POST chat/file-refs` isn't used. It needs admin. It answers with paths, never with contents, but when the chat's
folder doesn't have the file it gives the main checkout's path, or that of the one file there with the same end, and
nothing says so. A whole path in another project does come back marked (`elsewhere`). Contents come only from
`files/read`, and that one reads the main checkout when the branch has no worktree, also without a word. #72
therefore compares the list of worktrees right before and right after each read.

If the agent's shell went on in another worktree (`work_cwd`), both checkouts are shown and the person picks.
After the second press Files asks for the names at the top of that same checkout and reads the one file, once
(`useHandedFile`). Closing it, coming back to Files, the background, another chat or desktop don't read it again. "Look
again" does.

If a folder is missing from the list, nothing opens. The main checkout is never used in its place.

## Wiring for #62

Two patches are here as text, unapplied. Apply from the repo's root, after #72's folders are in:

```sh
git apply contract/fileReferences/files-line.patch        # #72: FileTarget gets `line?: number`
git apply contract/fileReferences/wiring.patch            # on 12a2ea3b + #72
# or, after the wiring patches of #89 and #95 on 12a2ea3b + #72 + #89 + #92 + #95:
git apply contract/fileReferences/wiring-after-95.patch
```

Use one of the two wiring patches. Without `files-line.patch` the file opens, but not at its line. Both wiring
patches also wire #72's Files tab. If that is in already, drop those hunks but keep `useHandedFile` and `onFileGone`.

```ts
// shell/App.tsx, once, outside render. `link` is the wrapped one the other features get.
const refs: FileReferences = createFileReferences({ link });      // { link: Pick<NodeLink, "request"> }
refs.forget(id);                                                  // in `fresh`: string | null

// round ChatBody
<FileReferencesHost
  refs={refs} nodeId={string} chatId={string} desktop={string} project={string | undefined}
  gate={gateOf({ access, level, chat })}                          // Gate | null, from the open Snapshot
  onOpen={(file: FileTarget) => void}                             // keep per desktop + chat, open Files
  onBrowse={() => void}                                           // open Files without a file
  onMoved={() => void session.open()}>                            // the chat works elsewhere now

// sessions/rows.tsx, only for "text" rows
<Markdown text={row.text} /><NamedFiles text={row.text} answer={row.answer} />   // boolean | undefined; only true counts

// shared/sessions/fold.ts: Row "text" gets `answer?: true`, set for `text` events only
const sure = answersIn(events) ? { answer: true as const } : {};

// Files tab: only for the desktop and chat it was named in, else null
const folder = useHandedFile({ file, folder: chat?.cwd ?? null, shown: !!at.machine && !!at.project, onGone: onFileGone });
<FilesDetail … folder={folder} openFile={file} onFileClosed={() => { setNamed(null); nav.back(); }} />
// onFileGone={(file) => setNamed((n) => (n?.file === file ? null : n))}
```

- #95 (`chatReports`) also exports a `gateOf`. In `shell/Chat.tsx` one of them needs another name; the
  second patch calls that one `reportGate`.
- `WithNamedFiles` goes outside `WithReports`. A report's text then still has no `NamedFiles` in it.
- **#104 (turn endings):** its patch still draws a failed result without a flag as a `text` row, and a `delivered` one
  too. Keep `answer` off every row that comes from a `result`, whatever #104 decides to draw. The two patches change different
  lines of `fold.ts`. In `sessions.check.ts` both add to the same list of allowed imports: keep both.
- **#102 (device runs):** its `ORDINARY` doesn't have `bridge`, the origin of an editor's chat once the bridge took it
  over (`runner.py`). With #102 as it is such a chat can't be opened at all. Every other origin that can be pressed here is ordinary there.
- `package.json`'s `check` runs `tsc -p` for `contract/files` and `contract/fileReferences`.

## Not in a release

`createFilesDemo`, `MockNamedFiles` and `Files it named` are added to `MOCK` in
`scripts/check-production.mjs`. Only `src/dev/mock.tsx` may import `contract/fileReferences/mock.ts`.

## On an Arda emulator

With the mock app, desktop Studio, project shop:

1. Open "One file it named". No request goes out until you press the row. The page names the main checkout,
   `src/basket.ts` and line 12. "Open in Files" goes to Files at that line; Back returns to the chat.
2. Open "Files it named" and press the row. Pick each name: `src/gone.ts` is refused by Files, `../outside.ts` and
   `~/notes.md` are refused here. `src/quoted.ts` and the link aren't in the list.
3. "Files it named, in a worktree" gives the same names in `wt/checkout`.
4. Press "In 15 seconds, move 'Files it named, in a worktree' to fix/rounding", open a file's page and wait. The
   second press opens nothing and says why.
5. Turn on "The agent of 'Files it named' went on in wt/checkout". The page now shows two checkouts and picks neither.
6. With a page open: send the app to the background and return; forget the desktop; go offline. None may open a file.
7. "An old error that named a file" has no row under its text.
8. Open a file, close it, open Files from the header: the folder's list and no file. The same after another chat was opened over it.
9. Android Back goes from a file to the names, then to the chat. Repeat at the largest text, on a narrow screen, in a
   light and a dark theme, with a keyboard and with TalkBack. On an iPhone, check that Files comes up after the page has gone.

## Limits

- An event doesn't say in which folder it was written. For a chat that was moved earlier the page says what is read
  now, not that it is the file the answer meant.
- #72 can't see a worktree that is removed or switched and is back as it was between its two looks at the list. In that
  moment the desktop reads the main checkout. Only a desktop that names the folder it read in can close this.
- The checkout is held, the contents aren't: Files shows the file as it is at the moment of the read.
- Turns from older desktops, and chats still run in an editor or a terminal, offer no files.
- Whether the file exists is known only when Files reads it.
- A bare `basket.ts` means the top of the checkout. Nothing is searched for.
- Projects without git, and worktrees on no branch, can't be opened: #72 needs a listed checkout with a branch.
- A chat whose origin this app doesn't know stays closed. A new origin on the desktop has to be added to `OWN` in `look.ts`.
