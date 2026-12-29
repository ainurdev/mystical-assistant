# Terminals of a desktop

The client is [`shared/terminals/`](../../shared/terminals/index.ts), the panel is `mobile/src/terminals/`. This folder has the mock desktop terminals and the checks. **No release build may import `contract/`.**

The desktop runs the shell. The phone draws what it prints and sends keys. The live connection is the app's native `TerminalStreams` ([`stream.ts`](../../shared/terminals/stream.ts), in `mobile/modules/node-link`). Where a build has none, the panel lists terminals and can end one, and New and opening one are off, with the reason above them.

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`. T01 reads the numbers out of `bridge/`; the rest of the mock follows that code by hand.

```sh
node --test contract/terminals/terminals.check.ts
tsc -p contract/terminals/tsconfig.json
```

## Wiring

```tsx
// One for each desktop, kept outside every screen: it remembers a `create` nobody heard back from.
const client = createTerminalsClient(link, nodeId, streams);   // streams: TerminalStreams, or null

detail: (tab, at) => tab === "terminals" && at.machine && at.project
  ? <TerminalsDetail client={client} machine={at.machine} project={at.project} folder={row?.cwd ?? null} shield={shield} /> : null
```

- `folder` is the chat row's `cwd`, as the desktop sent it. Never work it out from a branch or a project. With `null` nothing can be opened in the project; the home folder still can.
- Pass `link` as it is. The client sends the exact folder itself.
- `shield` is the one pairing uses (`mobile/src/shell/shield.ts`). It hides the page from screenshots and the app switcher from the first protected line until the page is left. Android draws the page in its own window, which takes over that cover only when it is made, so `TerminalPage` makes it again once the cover is there, and nothing can be typed before. Without `shield`, or when the phone refuses, the line works and says that it isn't covered.
- The tab has to be let through in the shell's list of tabs: `terminals` is there but filtered out.
- No new dependency. The panel uses #62's sidebar controls and themes, `react-native-svg` and `react-native-safe-area-context`.
- A release check that looks for leaked mocks can look for `createTerminalsDemo` and `addTerminals`.

| File in `mobile/src/terminals/` | |
|---|---|
| `TerminalsDetail` | The tab: the chat's folder, New, the list, a creation nobody answered |
| `TerminalPage` | One terminal over the whole phone |
| `Grid` | The rows, the colours, and how many letters fit |
| `Keys` | The key row, and typing by line or by key |
| `Protected` | One line as dots, for a password |
| `parts` | Reading, notes, and the question before ending one |

## The native part

`stream.ts` has the types and, above them, all that native must do. In short: a signed websocket to `GET /node/term/<id>?replay=1` over the saved endpoint and pin, whole masked binary frames, a ping every 20 s, everything in order, no reconnecting by itself, no logging, and an end to every stream in the background.

A stream belongs to the one `open` call that made it. Native keys its sockets and callbacks by a fresh number for each `open`, never by desktop or terminal id, and keeps no "current" terminal. After `close()` or `ended` it drops what is still queued, both ways, and `send` is `false`. The client also ignores events of any stream but its current one (T12), but it can't take back keys that native sends late.

One rule matters to people at the desktop: it writes to each window of a terminal in turn, so a phone that stops reading can hold up the others for up to 60 s. With more than 1 MB waiting for JavaScript, end the stream as `dropped`.

## What a phone can do

| | run | work | admin |
|---|---|---|---|
| See, open, use and end the terminals it opened | no | yes | yes |
| The same for the desktop's own and other phones' | no | no | yes |
| Open one in a checkout or in the home folder | no | yes | yes |

## Rules the client keeps

- Looking opens nothing. `create` and `close` take `{ confirmed: true }` and leave once, for one tap.
- A `Checkout` is one desktop, project, folder and branch, found in the desktop's own list and looked up again right before `create`. If it went or changed branch, nothing is opened, and nothing elsewhere.
- At 89bc66d1 a branch without a worktree opens **in the main checkout, with ok**. So `create` always sends `cwd_rel`, which gives that folder or a 400. See "Where a new one starts".
- No answer to `create` means it may be open. Nothing is asked again. A person looks at what is new there, wherever it started, opens or ends it, and says so. Until then that desktop's New is off.
- Keys leave only while the terminal is live. Nothing is kept for later. Keys that went out just before a drop are never repeated; the page says to look first.
- A lost link is not an ended shell. Only the desktop's 4001 says ended, and only 4004 says gone. A drop is tried again 6 times; a refusal, a removed phone or another machine's answer is not.
- Leaving, Back, the background and unmounting let go of a terminal. The shell goes on.
- Two terminals with one title get the start of their id behind it.
- Output is only drawn. Titles, links, clipboard writes and text direction marks are dropped, and questions from a program get no answer. 2,000 rows are kept.

## Where a new one starts

**Before anything is asked for:** which desktop answers and this phone's level; the list of terminals; and that the desktop's own list of the project's checkouts has exactly this folder, once, on the same branch as when it was picked. Anything else, or no answer, and no request to open leaves.

**What the desktop does with `cwd_rel`:** it follows links, and wants a folder that is there, inside the places Mystical may work. Else 400, and nothing starts. It doesn't compare the folder with the project or the branch: those are labels on the terminal. If the folder goes in the last moment, the shell starts in the desktop service's own folder, and the answer still names the one asked for.

**After it:** the answer's folder, the checkout again, and where the new shell is by the list (`where`).

| What happened | What a person sees |
|---|---|
| The folder is gone, or on another branch, before the request | The reason. Nothing opened |
| Gone when the desktop looks | The reason. Nothing opened |
| It is a link out of the workspace | The same |
| It is a link to another folder in the workspace | Opened there. A warning with that folder |
| It changed branch while it opened | Opened. A warning with the branch |
| The shell couldn't enter it | Opened elsewhere. A warning with where |
| The look after it failed | Opened. A warning that it couldn't be checked |

With a warning the page doesn't attach: nothing is shown, no key goes. It gives the start of the terminal's id and its folder. Go on here, leave it, or end just that one. Nothing is asked for again.

When the answer to `create` was lost as well, `look` lists all that is new and that no other device is named for, also in other folders, marked as such. At `work` these are this phone's own. With full access one may be the desktop's own: compare the folder and the time, and leave it alone when in doubt.

Not seen: a folder that was removed and made again by hand, as long as git still lists it; and on a desktop that can't say where a shell is, `where` is only the folder it was started with.

## Ending one

The question needs a look that worked: it names the program, the folder and the start of the id as they are then. The request goes to that desktop, for that id, once. A client of another desktop refuses it, also when the ids are the same.

The desktop decides, by the signature, at that moment. At `run` it answers 403. At `work` a phone ends only what it opened; for any other id, and for one that ended, it says "no such terminal", and nothing ends. The two can't be told apart, and the page says so. No answer means unknown: only looking again is offered.

## Something private

A phone app can't promise that a password stays private. This is who gets what:

| | Line | Keys | Protected |
|---|---|---|---|
| This app shows it | yes | no, but up to 40 letters are in the field, where the phone's services can read them | as dots |
| This app keeps it | until sent, or the page or this way of typing is left | until Enter, a key of the row, 40 letters, or as in Protected | until Send, or the field, page, app or connection is left |
| Leaves | with Send or Enter | with each letter | with Send, to what was shown |

- **The app** logs none of it, stores none of it, announces none of it, asks for no suggestions and no autofill, and never reads or writes the clipboard: a paste is the phone's own, into the field like typing. It can't wipe a text from memory: it only lets go of it.
- **The phone** may show the last letter for a moment, and read letters or dots out. That is the person's setting, and the app leaves it alone.
- **The keyboard** gets every letter. It is told not to suggest or learn, and may not listen. What a person pasted stays on the clipboard as they copied it, until they copy something else or the phone drops it. The app says so under the field, and doesn't clear it.
- **The program at the desktop** decides whether it shows what it gets. What it shows is kept there (256 KB) and is seen by every window of that terminal. At a shell's own prompt a password is shown, run, and may go into its history.

So Keys says this before its first letter. Protected names the program, folder and desktop it goes to, says when that is a shell at its prompt, and reads it again after Send. If the program, the folder or the connection isn't as shown, or another window came, nothing leaves. What stays open: the program can change in the moment between that and the letters' arrival, and behind `ssh` or `tmux` only that name is seen.

**Never use a real password with the mock.** Its terminals remember every key.

## The mock

```ts
const { world, terminals, streams, failNext, dropOnKeys } = createTerminalsDemo();
// or, on a world that is there already, after addProjects and addFiles:
const made = addTerminals(world);

const studio = made.terminals.get(IDS.studio)!;
studio.openThere({ path, project, branch });     // someone opens one at the desktop
studio.removePlace("/shop", "wt/checkout");      // the worktree goes
studio.before("POST terminals", () => { … });    // a race, right before the answer
studio.links.set(rel, "/home/you/work/shop");    // the checkout's folder is a link now
studio.strays = "/srv/bridge";                   // the next shell can't enter its folder
studio.drop();                                   // every live link goes, the shells don't
world.lose("reply");                             // it is done, its answer doesn't come
made.dropOnKeys("after");                        // the link goes right after the next keys
[...studio.all.values()][0]!.keys                // every message of keys that arrived
```

The pretend shell knows `help`, `ls`, `colors`, `long`, `wide`, `wait`, `full`, `ask`, `tricks` and `exit`. `ask` takes a line without showing it, as `sudo` does. It runs nothing.

When `addProjects` or `addFiles` ran first, the worktrees are theirs: remove or switch them there.

## Flows for the emulators (#62)

Demo folder: `/home/you/work/.worktrees/shop/wt-checkout` on Studio, project `/shop`.

1. **Look.** Open Terminals beside a chat in that folder. The worktree and its path are named. One terminal is listed, elsewhere on Studio. No `POST` in `world.traffic`, and `opens` is empty.
2. **New.** Tap New terminal once. The page opens with a prompt in that worktree. Type `ls`, Send. Then `colors`, `wide` and `long` in light and dark themes, at the largest text size too. Scroll up during `long`: it stays, and Newest goes to the end.
3. **Keys.** `full` fills the screen; the arrows show as keys, `q` leaves (switch Line to Keys first). `wait`, then ^C. Ctrl and then `c` does the same. Check that Backspace works in Keys on both systems, with an empty field too.
4. **Size.** Open the keyboard, turn the phone, press A+ and A−. The page follows, and `sizes` holds the last size, not each step. The keys stay above the keyboard.
5. **Leave.** Press Back on Android. The terminal is still listed. Open it again: the same screen. Send the app to the background and return: it connects again by itself.
6. **Shared.** Open Studio's own terminal. It keeps the other window's size and scrolls sideways, until Fit to this phone.
7. **Drop.** `dropOnKeys("after")`, send a line. It connects again and asks whether that arrived. `keys` holds the line once. Then `world.down.add("lan")` and `studio.drop()`: after the tries, Connect again. The line in the field stays.
8. **End.** Tap End…, then Back: only the question closes. End it: gone from the list. In another, type `exit`: it says the shell ended.
9. **Lost answers.** `world.lose("reply", (r) => r.method === "POST" && /terminals$/.test(r.path))`, then New: the panel asks whether it opened, and New is off. Look now, open it, Done. The same for End, with `/close$/`: Check now.
10. **Wrong place.** `removePlace`, then New: the reason, and nothing opened. `Studio, main checkout` must never appear in its stead.
11. **Access.** Give the phone Run while a terminal shows: it is cut, then refused, with the reason. Laptop (work) doesn't list what is open there by others.
12. **No native part.** Pass `null` for streams: the banner, New off, rows don't open, End works.
13. **Inert.** `tricks` prints `a word back done`: no link, no new title, no clipboard.
14. **Keys asks first.** Switch Line to Keys: the warning comes before the field. Then type quickly, with Enter and a letter right after it: `keys` holds each letter once. On an iPhone check Backspace in an empty field; the row has one too.
15. **Protected.** Send `ask`, then switch to Protected. It names sudo, the folder and Studio. Send made-up words: `keys` holds them once, and neither the field nor the output shows them. At the prompt it says that nothing asks, and the button says so too. No suggestions above the keyboard, and with the shield no screenshot.
16. **It lets go.** Type made-up words in Protected, then each of: Home and back, the app switcher, Back, Line, `studio.drop()`, End… and Keep it. The field is empty every time, and `keys` has none of them. In Keys, the field is empty too.
17. **Somewhere else.** Set `links`, then `strays`, before New. The page warns, `opens` stays empty, and typing isn't offered. Go on here attaches. End it… ends that one only. With `world.lose("reply", …)` as well, Look now lists it as not in the folder you asked for.
18. **Reading out loud.** With TalkBack and VoiceOver, and made-up words only: the names of the three ways, the warning, and what each field says by itself. Don't change a person's own settings for it.
19. **Small screens.** Protected at the largest text size with the keyboard open: the output keeps a few rows and the rest scrolls.

## Not covered

- The screen isn't a whole xterm: rows don't fold again when the width changes, joined emoji take their parts' width, and there is no mouse, no picture and no paste mode. Programs that ask the terminal something get no answer and may wait a moment.
- Lines longer than 4,000 characters aren't sent.
- Privacy from the phone, its keyboard and its services: see "Something private". Android may also keep what is in a field while it puts an app away, if it does so before the field is emptied.
- If the projects folder is itself a link, the folder in the answer can be written differently and give a needless warning.
- For a phone with full access the list can't say which phone opened a terminal, so a person settles a lost creation.
