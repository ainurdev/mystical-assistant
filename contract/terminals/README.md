# Terminals of a desktop

The client is [`shared/terminals/`](../../shared/terminals/index.ts), the panel is `mobile/src/terminals/`. This folder has the mock desktop terminals and the checks. **No release build may import `contract/`.**

The desktop runs the shell. The phone draws what it prints and sends keys. **There is no live connection in the app yet:** that needs a native `TerminalStreams` ([`stream.ts`](../../shared/terminals/stream.ts)). Until then the panel lists terminals and can end one, and New and opening one are off, with the reason above them.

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
  ? <TerminalsDetail client={client} machine={at.machine} project={at.project} folder={row?.cwd ?? null} /> : null
```

- `folder` is the chat row's `cwd`, as the desktop sent it. Never work it out from a branch or a project. With `null` nothing can be opened in the project; the home folder still can.
- Pass `link` as it is. The client sends the exact folder itself.
- The tab has to be let through in the shell's list of tabs: `terminals` is there but filtered out.
- No new dependency. The panel uses #62's sidebar controls and themes, `react-native-svg` and `react-native-safe-area-context`.
- A release check that looks for leaked mocks can look for `createTerminalsDemo` and `addTerminals`.

| File in `mobile/src/terminals/` | |
|---|---|
| `TerminalsDetail` | The tab: the chat's folder, New, the list, a creation nobody answered |
| `TerminalPage` | One terminal over the whole phone |
| `Grid` | The rows, the colours, and how many letters fit |
| `Keys` | The key row and the field |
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
- At 89bc66d1 a branch without a worktree opens **in the main checkout, with ok**. So `create` always sends `cwd_rel`, which gives that folder or a 400. The answer's folder and the checkout are checked after it. If they don't match, the terminal is shown with a warning and takes no keys until the person goes on or ends it.
- No answer to `create` means it may be open. Nothing is asked again. A person looks at what is new there, opens or ends it, and says so. Until then that desktop's New is off.
- No answer to `close` means look at the list.
- Keys leave only while the terminal is live. Nothing is kept for later. Keys that went out just before a drop are never repeated; the page says to look first.
- A lost link is not an ended shell. Only the desktop's 4001 says ended, and only 4004 says gone. A drop is tried again 6 times; a refusal, a removed phone or another machine's answer is not.
- Leaving, Back, the background and unmounting let go of a terminal. The shell goes on.
- Two terminals with one title get the start of their id behind it.
- Output is only drawn. Titles, links, clipboard writes and text direction marks are dropped, and questions from a program get no answer. 2,000 rows are kept.

## The mock

```ts
const { world, terminals, streams, failNext, dropOnKeys } = createTerminalsDemo();
// or, on a world that is there already, after addProjects and addFiles:
const made = addTerminals(world);

const studio = made.terminals.get(IDS.studio)!;
studio.openThere({ path, project, branch });     // someone opens one at the desktop
studio.removePlace("/shop", "wt/checkout");      // the worktree goes
studio.before("terminals", () => { … });         // a race, right before the answer
studio.drop();                                   // every live link goes, the shells don't
world.lose("reply");                             // it is done, its answer doesn't come
made.dropOnKeys("after");                        // the link goes right after the next keys
[...studio.all.values()][0]!.keys                // every message of keys that arrived
```

The pretend shell knows `help`, `ls`, `colors`, `long`, `wide`, `wait`, `full`, `tricks` and `exit`. It runs nothing.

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

## Not covered

- The screen isn't a whole xterm: rows don't fold again when the width changes, joined emoji take their parts' width, and there is no mouse, no picture and no paste mode. Programs that ask the terminal something get no answer and may wait a moment.
- Lines longer than 4,000 characters aren't sent.
- A password typed in Keys isn't shown in the field, but a screen reader may still say its letters, and the keyboard app sees them.
- When the shell can't enter the folder after all, the desktop starts it elsewhere without saying so. The place in the page's title comes from the list and shows it.
- If the projects folder is itself a link, the folder in the answer can be written differently and give a needless warning.
- For a phone with full access the list can't say which phone opened a terminal, so a person settles a lost creation.
