# How a project looks, on the phone (PROJ-04)

A project's logo, icon, letters and colour as its desktop shows them, and changing its name, icon
and colour there. Read from the desktop's source at 89bc66d1. `answers.json` holds what its real
handlers said over invented projects (`real_answers.py`); the mock and the checks are held to it.

A project is its desktop's id and its key there (`/shop`). Its name, colour, folder label,
workspace, order and filters never pick what is changed.

## Routes

| Route | Lowest access | For |
|---|---|---|
| `GET projects` | run | names, colours, marks. The app reads it anyway; the slice asks only when the page is opened, before a save and after one |
| `GET /node/info` | paired | who this phone is there. Asked once more before a save |
| `GET project-mark/logo/<sha256>.<ext>` | admin | one picture, over `NodeLink.bytes`, at most 512 KB |
| `GET project-mark/repo?project=` | admin | the names of at most 24 pictures the repository tracks, on a press |
| `POST project/settings` | admin | `{project, name}` or `{project, mark}`, never both |

A phone paired as somebody's guest is always at `run` there, so it can't reach `admin`: only a
device of the desktop's owner can. This slice asks for no access and opens none.

Never sent: `cwd` and `cwd_rel` (the route follows them in place of the project), `logo_data`,
`project-mark/pick` and `project-mark/style` (they change many projects, and the second costs usage),
and `GET project/settings` (it answers for the desktop's active project when it doesn't know the one
asked for, and holds commands and addresses).

## What the desktop does, and the app says

- Everyone who uses that desktop sees the change: dashboard, Mini App, other paired devices. The
  Telegram bot goes by the folder. The folder, files, chats and other settings stay.
- It has no version on a name or a mark. The app reads access and project again right before the
  write and stops on any difference, also another repository in the same folder. A change made at the
  desktop in the moment between that read and the write is still overwritten. Closing that needs the
  desktop to take the state it was reviewed on, for example an `expect` field answered with 409.
- A logo dropped at the desktop is deleted there once no project wears it. The review says so.
- The repository's own icon is worn by itself until something is chosen. No route brings that back,
  so "back to letters and the usual colour" is the only reset of a mark, and the review says so.
- Name and mark in one request can be half done (a bad mark is refused after the name was saved).
- After no answer, a 5xx or an unreadable one it isn't known whether it was done. Nothing goes out
  again; the page asks the person to look. A review can be confirmed once.

## Pictures

Only a PNG, JPEG or still WEBP whose sha256, type and size (512 KB, 512 x 512 pixels in all, 2048 on
a side) are right is drawn. An SVG is never asked for. Two at a time, in memory only, 12 MB in all.
Each is asked for once; one that got no answer again with a later list, three times at most. Until
then, and whenever it can't be shown, letters stand there. A 403 on a picture, on the list of pictures or
on a save drops every picture of that desktop, those on their way too, until it says again who this phone
is. An access that was taken and that no answer has told of yet isn't known here: the lists are read every 10 s.

Left to the desktop:

- **A picture from the phone.** The route takes one (`logo_data`, 512 KB), but the app can't shrink
  one: that needs `expo-image-manipulator`, a new native module (#62). Then: pick with the picker the
  app has, shrink to 256 px as PNG, check it with `proveLogo`'s size rules, and send it with the mark
  under the same review.
- Automatic background: a dashboard reads the logo's pixels for it. The phone draws none unless light
  or dark was chosen.
- Icons outside the 40 the dashboard offers first are drawn as letters, and stay as they are there.
- "Pick logos" and "Style with AI".

## Wiring for #62

`shell.patch` is the whole of it, against b3750f19 (`git apply contract/projectAppearance/shell.patch`).
It isn't applied here. On 25a7e8f7 `App.tsx`, `Chat.tsx`, `mock.tsx`, `package.json` and
`check-production.mjs` moved, so place those hunks by hand.

```ts
const marks: AppearanceBook = createAppearanceBook(pins.link);        // above pins, under ruleless
const marksEditor: AppearanceEditor = createAppearanceEditor(marks);
const link = ruleless(marks.link);                                    // what createDesktops gets
```

- `<AppearanceProvider value={marks}><TileCtx.Provider value={ProjectMark}>` round the shell. `TileCtx`
  is new in `sidebar/parts.tsx`; every `ProjectTile` (sidebar rows, New chat, Project tab) then draws the mark.
- `ProjectDetail` gets `appearance?: ReactNode`, filled with
  `<ProjectAppearance editor={marksEditor} machine={m} project={p} level={level} onChanged={() => void desktops.refresh()} />`.
- `marks.forget(id)` where a desktop is forgotten or paired anew, `marks.retry(id)` on "Try again" and
  pull to refresh, `marks.trim` on `memoryWarning`.
- `shared/projects/client.ts` and `tintOf` let a theme's ink (`var(--acc)`) through as a colour.
- Release: `MockAppearance` joins the words `check-production.mjs` looks for. Nothing outside
  `contract/` and `src/dev/` imports `mock.ts` or `samples.ts`.
- Parity: PROJ-04's `phone` can then read "reduced: shows and changes name, icon and colour; no upload,
  no automatic picks", with `needs` "native".

- #84's map check on whole trees of b3750f19: passes alone and with this slice wired. With #85 (570c78f6)
  laid over, it says `contract/gallery/answers.json: entry 20 has no status`. That is #84's and #85's to settle.

## Checks

```sh
node --test contract/projectAppearance/appearance.check.ts
tsc -p contract/projectAppearance/tsconfig.json
python3 -B contract/projectAppearance/real_answers.py <tree of 89bc66d1> <empty folder>
```
