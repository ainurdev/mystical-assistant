# What the Butler did, as cards in its chat on the phone

`butler_activity` is one record for each thing a Butler did to an agent: it started one, woke one, told it something, answered it. #89's row (`shared/eventRows`) already draws one, and it stays the only row there is. These folders add what that row leaves open. BUT-03, and BUT-11 on the phone.

| Before, at `9dc919f6` with #89 `8d948364` | Now |
| --- | --- |
| A quiet check-in is drawn, and its answer reads `[butler:quiet]` | The desktop's own rule: the marker goes, and a check-in that held nothing else isn't drawn. A card, a question, a finding or an unknown event keeps it |
| A check-in that told something stands under its whole prompt: each brief again, orders to the model, and `[butler:quiet]` in them | That prompt isn't drawn, as on the desktop (`Transcript.tsx` at `cc07d702`). By the turn's `sent_by`, never by its words |
| "Open its chat" for whatever chat id the record has | Only where that very desktop lists the chat as this Butler's task with this number, and this phone may read its chats |
| After access is lost, the cards of a chat this phone could drive stay until the chat is read again | They go with the first word of the loss |
| A record that comes twice is two cards | One card, in the first one's place |
| A card stored in a turn whose live list never had it draws the whole turn twice | Once |
| A late card for a turn that isn't read yet leaves a gap above it | It waits until that turn is read |
| No time, though a card between turns stands under the turn before | The time, on the phone's clock |
| "Not delivered" for a refusal, a lost answer and a failure nobody knows | Refused, Not confirmed, Failed |
| "Answered" where no answer is on record | Answer not recorded |
| A picture's address in the shut card's line | `[Picture]`, as in the opened text |
| The opened brief shows its Markdown marks, and so does the shut card's line | `SentText`: Markdown to read, and **Original** for the same text as it was written. Nothing in either can be pressed |
| The step that sent a brief has the start of it beside the card, with Codex up to 200 characters | The step's name, how it ended and no words of it (`shared/eventRows/runs.ts`) |

| Folder | What | Ships |
| --- | --- | --- |
| `shared/butlerActivity/` | The rules above, on plain data. No React, network, storage or log | yes |
| `mobile/src/butlerActivity/` | `ActivityCard` round #89's `EventRowView`, `useActivity` and `ActivityGone` | yes |
| `contract/butlerActivity/` | Invented chats, the mock, checks, `wiring.patch` | **never** |

Read from the desktop at `89bc66d1`. No package, route or permission is new.

## Wiring

**Done in the app**, by hand beside #86's and #71's. For a branch that has these folders and not the edits: first #89's `contract/eventRows/wiring.patch`, then this one, made against `9dc919f6`:

```sh
git apply --check contract/butlerActivity/wiring.patch && git apply contract/butlerActivity/wiring.patch
```

| File | Edit |
| --- | --- |
| `shared/sessions/fold.ts` | `withActivity(readEvents(…), events)`: same map, same keys |
| `shared/sessions/session.ts` | In `draw()`: `joinActivity`, `checkIns` and `hush`; a late card doesn't count as the oldest turn read; a turn's status is part of what makes it be folded again |
| `mobile/src/sessions/rows.tsx`, `Transcript.tsx`, `ChatBody.tsx` | The card, `useActivity`, the rows without hidden cards, `ActivityGone`, and a line for a chat whose newest turns were all quiet |
| `shared/sessions/index.ts`, `mobile/src/data/rows.ts`, `mobile/src/sidebar/types.ts` | A listed chat keeps `task`: whose task it is, from the desktop's `butler_of` |
| `mobile/src/shell/App.tsx` | `lists={{ seen, listed }}`: the chat's desktop in `data.machines`, `undefined` only while `data.loading` and `null` when it isn't there, and `data.chats`. It is required: without it no loss heard by the list reaches the cards |
| `shared/sessions/sessions.check.ts` | `../butlerActivity/index.ts` on the allowed imports |
| `mobile/src/dev/mock.tsx`, `mobile/package.json`, `mobile/scripts/check-production.mjs` | The mock, one more `tsc`, and two marks that no release may hold: `withButlerActivity`, `Butler with nothing to tell` |

```ts
withActivity(read, events): ReadonlyMap<number, Read>          // over readEvents' own answer
joinActivity(stored, live, joinLive): readonly RunEvent[]       // in place of joinLive
checkIns(turns): ReadonlySet<string>                            // all of the chat's turns, oldest first
hush(turn, events): { quiet, events }                           // for those turns only; every event keeps its place
taskOf(listRow): { butler, n } | undefined                      // whose task a listed chat is
guardOf(session): { get, subscribe, tell(seen) }                // whether the cards may be shown now
shownRows(rows, gate), foldKey(row, gate)                       // the rows without them; what is kept open
taskChat(row, now, seen, gate, listed): ListedChat | undefined  // the chat a card leads to
const activity = useActivity(at, { seen, listed, onOpen })
<ActivityCard row open onOpen activity={activity} />
```

## What a card says

| Record | Card |
| --- | --- |
| `started` | Started, or Started again. The brief |
| `queued`, `added` | Queued, Added to the brief. Not started |
| `sent` | Messaged, while it was working |
| `resumed` | Resumed: it had finished, failed or stopped |
| `held` | Message queued. Not delivered at that time |
| `delivered` | Delivered, as its next turn |
| `answered` | Answered, through the Butler or in its chat. Each question with its answer |
| `reopened` | Reopened. Nothing was sent |
| `failed`, a message | **Refused**, and why |
| `failed`, `reach` | **Not confirmed**. The desktop writes "didn't arrive" also when the other machine's answer was lost (`node_run._post_run`), so it may have arrived |
| `failed`, a start | **Failed**, and why |
| Anything newer | Not known |

- **Each card tells of its own moment and never changes.** No id joins a queued message to its delivery, and the same words can be sent twice, so two cards are never tied together.
- **Unanswered isn't a state here.** No record says whether the agent replied, so no card says it did or didn't. #71's board has what waits.
- "Through the Butler" can be a person's words: "Tell…" on the board is recorded as the Butler's (BUT-F5).

## When access is lost

Two parts of the phone can hear it first, and one is enough: the open chat (refused, not found, not paired, removed there), or the list of desktops (not in it, removed, or at "own"). In the same drawing the cards, their opened text and their buttons are gone. This part leaves every other row as the same object in the same place. The open chat (#66) drops them itself, with the cards, once it knows the phone was removed or may no longer read the chat.

They come back when nobody says so any more **and** the chat was read to its end after that. An answer that was on its way and comes in while the loss is known doesn't count. Nor does the list alone, or a desktop that is merely offline. Then they are shut, also those that were open.

**Before the phone hears** nothing here can know. The list is read every 10 seconds in the foreground and the open chat about every 15, and neither in the background or without a connection. Until then the cards are what was last read. A press goes to the desktop, which decides again.

## Which chat a card leads to

All of these, or there is no button:

1. **Desktop**: the open chat's node id is the listed chat's node id, from that desktop's own signed answer.
2. **Chat**: the card's `session` is the listed chat's id, and not this chat's own.
3. **Butler**: the listed chat's `butler_of.butler` is the id of this open chat.
4. **Task**: its `butler_of.seq` is the card's `n`.
5. **Made there**: its `origin` is `butler`. A copy of another machine's chat has `mirror:…`, and what it says of a Butler is that machine's word.
6. **Now**: the desktop is online, lists all chats to this phone, and the chat's own connection may read chats. One chat fits, not two.

The desktop looks `butler_of` up in its board's table by the task's current chat. An earlier attempt's chat isn't that any more, so its card has no button. A title is never compared. All of it is looked at again at the press.

## A Butler that runs on another machine

Made on one desktop, with its own turns on another: what it does between turns is recorded only there. The first desktop fetches it when its own dashboard opens the chat (`butler_activity.pull`), and never for a phone's read. `shared/butlerActivity/between.ts` asks the second one itself, `GET butler?session=<chat there>&cards=<seq>`, over the phone's own pairing.

**Only for a chat that is proven to be the one**, each time anew:

| Who says it | What |
| --- | --- |
| The first desktop, by its list | `butler`, `node` and `node_session` of this chat, and no other chat there names the same pair |
| The first desktop, by the chat's page | The same machine and chat, in the stored `node` |
| This phone | Paired with exactly that machine |
| The second desktop, now | Full access (`/node/info`), and by `session/brief`: a Butler, no copy, `origin` is `node:<first desktop>` |

Limit of the proof: the second desktop knows which device made the chat and not for which chat. That half is the first desktop's word alone. A change on either side drops all that was read.

**What is shown.** A shut line under the transcript, "2 more from Laptop", that opens to the cards in that machine's order (`seq`). None is put into the transcript: the two number their turns differently, and by time a card can fall under the wrong one. No card has a way to a chat. A card the first desktop has too, by its id or by its own count (`butler.cards`), isn't shown twice.

**Else one line**: newer activity may be there, and why this phone can't show it: not paired, not enough access, no answer, not provable, or an answer it can't read. Nothing else is tried, and never that chat's transcript.

Every 15 seconds while the chat is on screen, 5 pages of 200 at most, the newest 400 kept, in memory only. A change of access or pairing, another chat there, the background or a closed chat voids what is on its way.

Wired in `shared/sessions/index.ts` (`sessions.between`, told by `chats`, `heardAccess`, `removed`, `forget`, `suspend`) and `mobile/src/sessions/ChatBody.tsx` (one line). `App.tsx` needs nothing. `remote.ts` has the two invented desktops, `between.check.ts` the checks.

## Against the desktop itself

`real.json` is what the node port, the routes, the board, the queue and the check-in at `cc07d702` answered over an invented Butler: a prompt, two tasks, words into a turn, a check-in with nothing to tell, a finding, words held and delivered, a task past the list's cutoff, a chat from before the cards, and a long brief in Markdown with the rows of the calls that sent it. `sentText.check.ts` draws that last one in the app itself. `realButler.check.ts` gives those answers to the phone's client and engine one after the other.

```sh
mkdir -p .mystical/scratch/pin && git archive cc07d702 bridge | tar -x -C .mystical/scratch/pin
python3 -B contract/butlerActivity/real_butler.py .mystical/scratch/pin      # --write records
```

The rows of the engine (`Snapshot.rows`) still have a check-in's prompt; `shownRows` is what leaves it out. Anything else that draws `rows` has to go through it.

## Limits

- A task's chat unused for 30 days comes in the list's `old_tasks`, which `shared/sessions` doesn't read. Its cards have no button until that is handed over in `listed`: `taskOf` and `taskChat` take those rows as they are.

- Keys and passwords are hidden by their form, by the desktop and by #89. One written as a plain word isn't found.
- A task's chat has no button until the sidebar's list has it, at most one refresh later. An archived one, one in a hidden project, and a copy whose own desktop is paired here too have none.
- At "run" the desktop gives a phone only its own newest turn, so cards between turns don't come.
- A card between turns shows at the engine's next look, within 15 seconds. Nothing here asks for more, and nothing runs in the background.
- Cards from before the desktop kept any are made by it at a whole read, and have no queueing or answers in them.
- The desktop's own history paging and search are as they were. It searches no `butler_activity`.

## Checks

They need #89, #66 and both patches, so they run in #62's tree:

```sh
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/butlerActivity/tsconfig.json
node --import ../shared/themes/extless.mjs --test '../contract/butlerActivity/*.check.ts'
```

## Where others edit the same files

Keep both sides, and run the checks of both together:

- **#86 `ec810887`**: `session.ts` (next to the import of the fold), the allowed imports in `sessions.check.ts`, `dev/mock.tsx`, `package.json`, `check-production.mjs`.
- **#94 `96043fbc`**: `App.tsx` and `Chat.tsx` round `ChatBody`, `dev/mock.tsx`, `package.json`, `check-production.mjs`, and #89's own rows.
- **#95 `0266958c`**: `ChatBody.tsx`, the signatures of `Transcript` and `RowView`, `case "event"`, the `ChatBody` lines of `App.tsx`, `dev/mock.tsx`, `package.json`, `check-production.mjs`. In `case "event"` a Butler's row goes to `ActivityCard`, and any other to `EventRowView` with #95's `detail`. `Transcript` reads `shownRows`, not `now.rows`.

## On an emulator, for #62

Nothing here was drawn on a device. With both patches and the mock on, in Studio:

1. "Butler of the shop, sample": 13 cards, and nowhere `[butler:quiet]`, "[mystical]" or "Treat task output". "The totals are right now." stands there without a prompt above it, and your own two prompts stay.
2. Open the first card: all of the brief, with **#5** in bold. "Original" shows `**#5**` as written, and "Formatted" goes back. Scroll far away and back: still open.
3. #4 and #5 have "Open its chat", and Back returns to the Butler. #6 has none: that chat is Laptop's.
4. Leave the chat open, and in Settings press "In 15 seconds, the sample Butler sends a message between turns". Within 30 seconds one card more, at the end, and nothing you read moves. Again with Home in between.
5. "Butler with nothing to tell": it opens on one line and "Earlier messages". Press it until the first card is there.
6. Open a card and lower Studio to Run: within 10 seconds the cards and the messages are gone, unless this phone made the chat: then its newest turn stays. Raise it again and open the chat again: the cards are back, shut. Unpair Studio: the chat and its cards are gone.
7. Restart Studio while the chat is open: no card twice.
8. TalkBack: a card reads title, state, note and time, then collapsed or expanded. Tab and Enter work. Back leaves the chat.
9. A dark and a light theme, 200% text, 320 wide.
10. `npm run check:production` in `mobile/`: both marks are in the development build and in no release.

## Pins and receipts

Checked in fresh copies of #62 `9dc919f6` with #89 `8d948364` and both patches: strict types of the app, of the check files and of this folder, the 16 checks here, and the checks of `shared/sessions` and #89. All exit 0. Without the patch, five of the faults in the first table were reproduced there.

The first version (`c686ce30`, 10 checks) also ran with #68's own `shared/node` and `contract/mock` (`d256b929`): its types and checks passed. Two of `sessions.check.ts` didn't, with or without this work: they need what #62 added to `shared/node` after #68. The rules for lost access and task links came after that, and ran on #62's pin only.

The quiet rule was compared with the desktop's own `hideQuiet` on 205,350 invented turns, with no difference.
