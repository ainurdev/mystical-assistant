# A desktop's release notes, read on the phone

AUTO-11 and REL-15. Settings gets a row for each desktop that answers, "What changed on Studio". It opens one page with the updates that desktop recorded, as plain text.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/releaseNotes/` | Reading and cleaning (`notes.ts`), the one request (`reader.ts`), the words | yes |
| `mobile/src/releaseNotes/` | `ReleaseNotesPage` | yes |
| `contract/releaseNotes/` | Invented notes, the real handlers' answers, checks | **never** |

## The two capabilities

| | What it is on the desktop | On the phone with this |
| --- | --- | --- |
| AUTO-11 | A row for each update, written at a start after the checkout moved, and one for what waits upstream (`bridge/whatsnew.py`) | All rows the desktop sends: words, commits, when, who wrote them |
| REL-15 | Files written by hand: `docs/changes/*.md`, `docs/releases/*.md` | A change's own note comes inside its update's row, with the state it shows in. The files themselves have no route of their own: the page says which folders |

The app's own notes: nothing records any, so none are shown or made up. Its version is on #106's page.

## The route, at `89bc66d1`

| Request | Level | What it does there |
| --- | --- | --- |
| `GET /node/api/changelog` | admin; 403 at run and work | Selects the newest 50 rows and works out the checkout's folder name |

`real_answers.py` got the answers from the real gate and handler, and fails if a read changes the store or a file, or tries a process, a thread or a connection. As with every signed request, the node port also notes when this phone was last seen; that part is stubbed there.

Never asked, on purpose:

| Route | Why |
| --- | --- |
| `GET update` | Has the version, but can start a model's summary and rewrite or drop the waiting row |
| `GET changelog/media/*` | Pictures and clips. The page only says that there is one |
| `GET notices`, `POST notices` | The bell's (#103). The read mark is everybody's at that desktop, so it is neither changed nor shown |
| `GET live`, `POST update`, `POST restart`, … | They belong to updating, which stays on the desktop |

## What the page holds to

- **One request for each opening, and one for each press of "Read again".** None by itself: not after the background, not when the desktop comes back, and not when lost access or the pairing is given back.
- **It doesn't claim a version.** "Recorded at a start" isn't what runs now: a later start can record nothing (another branch, history rewritten). A waiting row can have been taken since. The page says both, and that a change listed may not be on the phone.
- **Text only.** Addresses and what has the form of a key are taken out, control and reordering marks too. Markup stays as typed. The filter is a net for the unexpected; it can't prove that a sentence holds no secret. The compare address, picture names, checkout folder and read mark are dropped when the answer is read.
- **Limits:** 50 updates, 20 lines each, 200 characters a line. What was cut or can't be read is said.
- **In memory, while the page is open.** What becomes of notes on screen:

| What happened | Notes | A reply still on its way |
| --- | --- | --- |
| The lists find lower access, or that the desktop removed this phone | gone. Given back, it takes a press | dropped |
| Its own read is refused (401, 403), or another machine answers it | gone | – |
| The page is closed, or the desktop forgotten | gone, and the page sends nothing more. Paired again, it doesn't open by itself | dropped |
| The app goes to the background | stay, with the time they were read | dropped |
| The desktop doesn't answer, or fails | stay, with the time they were read | – |
| The lists find another machine at the address, or a refusal for the network, the clock or the signature (`Machine.trouble`) | gone, until the lists reach the desktop itself and somebody presses. Silence in between changes nothing | dropped |

- **How soon it hears.** Another machine is told from silence by `Machine.trouble`, which `data/rows.ts` leaves out for plain silence. The page needs no new field. It hears what #62's `desktops.ts` hears: its reads every 10 s, and an open chat that goes offline. What a workspace, profile, queue, bell or settings call meets isn't passed on at `b3750f19`, so it reaches this page with the next read of the lists. To close that gap, `Desktops` could take `heard(machine: string, problem: Problem): void`, which calls its own `failed` when `aboutLink(problem)`. This page would follow without a change.
- **Two desktops of one name** have the names the lists give them (`tellApart`), and each page has its own reader.

## How the app uses it

`mobile/src/shell/App.tsx` keeps `useReleaseNotes(data.machines)` and draws the page in the shell's `over`, on the guarded link.

- **The way in** is a row for each online desktop in the settings sheet itself (`SettingsHub`'s `desktops` slot), and not one of its
  `links.more`: a desktop's settings are a `Modal` of their own, and this page would be a second one from below it.
- Keep the hook: with a plain state, a page open at unpairing came back by itself when that desktop was paired again.
- The page of #92 shows the docs of a chat's project. In a chat of the Mystical checkout, `docs/changes` and `docs/releases` are among its shelves; nothing here links to it.
- **Release:** only `mock.ts` and `releaseNotes.check.ts` import `contract/`. `check-production.mjs` looks for `MockReleaseNotes` and `invented-note-never-shown`.
- **What the map's two lines still lack:** pictures, news when an update lands, and notes for the app itself.

## Checks

```sh
python3 -B contract/releaseNotes/real_answers.py <a checkout of 89bc66d1>
node --test contract/releaseNotes/releaseNotes.check.ts
cd mobile && npm run check          # also the strict types of the page, the mock and the check file
```

## On Arda's emulator, for #62

Nothing here was drawn on a device. With the mock on:

1. Settings, "What changed on Studio": "Not taken yet" has one row, "Recorded updates" 46. "Writes that left this phone" is unchanged.
2. Unfold "Usage limits, answers and a calmer sidebar": two lines say when they show and that Studio has a picture. The Links line says "[address left out]" and "[left out]". No text can be pressed. `invented-note-never-shown` is nowhere.
3. Scroll to the end, unfold the last row, fold it: the list keeps its place. Android Back closes the page and leaves Settings open.
4. "Studio doesn't answer", Read again: the notes stay, with the time they were read. Turn it off: nothing is read until you press.
5. "In 30 seconds, lower Studio to Work" with the page open: the notes go, and the page says where to raise access. Back at Everything it offers "Read the notes" and asks nothing by itself.
6. Take Studio's phone off its list with the page open: the notes go. Forget Studio and pair it again: no page opens by itself.
7. "Studio is too old for release notes": it says so.
8. Laptop at Work: no request, and why. With "Laptop lets this phone do everything": its one update, never Studio's.
9. Press Read again, go Home at once, return: "You left the app before the notes came", or the notes. Nothing is read by itself.
10. TalkBack: the outcome is spoken when it changes, a row says folded or unfolded, a change is read as one. Tab and Enter reach every row and button.
11. 200 % text, 320 dp wide, on its side, a dark and a light theme: no words are cut off.
12. `npm run check:production`.
