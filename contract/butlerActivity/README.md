# What the Butler did, as cards in its chat on the phone

`butler_activity` is one record for each thing a Butler did to an agent: it started one, woke one, told it something, answered it. #89's row (`shared/eventRows`) already draws one, and it stays the only row there is. These folders add what that row leaves open. BUT-03, and BUT-11 on the phone.

| Before, at `9dc919f6` with #89 `8d948364` | Now |
| --- | --- |
| A quiet check-in is drawn, and its answer reads `[butler:quiet]` | The desktop's own rule: the marker goes, and a check-in that held nothing else isn't drawn. A card, a question, a finding or an unknown event keeps it |
| "Open its chat" for whatever chat id the record has | Only while this phone may read that desktop's chats, and that very desktop lists the chat |
| A record that comes twice is two cards | One card, in the first one's place |
| A card stored in a turn whose live list never had it draws the whole turn twice | Once |
| A late card for a turn that isn't read yet leaves a gap above it | It waits until that turn is read |
| No time, though a card between turns stands under the turn before | The time, on the phone's clock |
| "Not delivered" for a refusal, a lost answer and a failure nobody knows | Refused, Not confirmed, Failed |
| "Answered" where no answer is on record | Answer not recorded |
| A picture's address in the shut card's line | `[Picture]`, as in the opened text |

| Folder | What | Ships |
| --- | --- | --- |
| `shared/butlerActivity/` | The rules above, on plain data. No React, network, storage or log | yes |
| `mobile/src/butlerActivity/` | `ActivityCard` round #89's `EventRowView`, and `useTaskChats` | yes |
| `contract/butlerActivity/` | Invented chats, the mock, checks, `wiring.patch` | **never** |

Read from the desktop at `89bc66d1`. No package, route or permission is new.

## Wiring

First #89's `contract/eventRows/wiring.patch`, then this one. It is made against `9dc919f6` and isn't applied in this branch:

```sh
git apply --check contract/butlerActivity/wiring.patch && git apply contract/butlerActivity/wiring.patch
```

| File | Edit |
| --- | --- |
| `shared/sessions/fold.ts` | `withActivity(readEvents(…), events)`: same map, same keys |
| `shared/sessions/session.ts` | In `draw()`: `joinActivity`, `checkIns` and `hush`; a late card doesn't count as the oldest turn read; a turn's status is part of what makes it be folded again |
| `mobile/src/sessions/rows.tsx`, `Transcript.tsx`, `ChatBody.tsx` | The card, `useTaskChats`, and a line for a chat whose newest turns were all quiet |
| `mobile/src/shell/App.tsx` | `listed={data.chats}`. Without it no card has a button |
| `shared/sessions/sessions.check.ts` | `../butlerActivity/index.ts` on the allowed imports |
| `mobile/src/dev/mock.tsx`, `mobile/package.json`, `mobile/scripts/check-production.mjs` | The mock, one more `tsc`, and two marks that no release may hold: `withButlerActivity`, `Butler with nothing to tell` |

```ts
withActivity(read, events): ReadonlyMap<number, Read>          // over readEvents' own answer
joinActivity(stored, live, joinLive): readonly RunEvent[]       // in place of joinLive
checkIns(turns): ReadonlySet<string>                            // all of the chat's turns, oldest first
hush(turn, events): { quiet, events }                           // for those turns only; every event keeps its place
taskChats(now, listed): ReadonlyMap<string, ListedChat>         // the agents' chats that may be opened
<ActivityCard row open onOpen tasks={useTaskChats(now, listed, onOpenChat)} />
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

## Limits

- Keys and passwords are hidden by their form, by the desktop and by #89. One written as a plain word isn't found.
- A task's chat has no button until the sidebar's list has it, at most one refresh later. An archived one, one in a hidden project, and a copy whose own desktop is paired here too have none.
- At "run" the desktop gives a phone only its own newest turn, so cards between turns don't come.
- When a desktop lowers this phone's access, the button goes with the next read. What was already read stays until the chat is read again: that is the engine's rule for every row (#66, `session.ts` `lost`).
- A card between turns shows at the engine's next look, within 15 seconds. Nothing here asks for more, and nothing runs in the background.
- Cards from before the desktop kept any are made by it at a whole read, and have no queueing or answers in them.
- The desktop's own history paging and search are as they were. It searches no `butler_activity`.

## Checks

They need #89, #66 and both patches, so they run in #62's tree:

```sh
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/butlerActivity/tsconfig.json
node --import ../shared/themes/extless.mjs --test ../contract/butlerActivity/butlerActivity.check.ts
```

## On an emulator, for #62

Nothing here was drawn on a device. With both patches and the mock on, in Studio:

1. "Butler of the shop, sample": 13 cards, `[butler:quiet]` nowhere, and no turn "Task #4 works".
2. Open the first card: all of the brief, and `**#5**` as written. Scroll far away and back: still open.
3. #4 and #5 have "Open its chat", and Back returns to the Butler. #6 has none: that chat is Laptop's.
4. Leave the chat open, and in Settings press "In 15 seconds, the sample Butler sends a message between turns". Within 30 seconds one card more, at the end, and nothing you read moves. Again with Home in between.
5. "Butler with nothing to tell": it opens on one line and "Earlier messages". Press it until the first card is there.
6. Lower Studio to Run, and open a card again: no button. Unpair Studio: the chat and its cards are gone.
7. Restart Studio while the chat is open: no card twice.
8. TalkBack: a card reads title, state, note and time, then collapsed or expanded. Tab and Enter work. Back leaves the chat.
9. A dark and a light theme, 200% text, 320 wide.
10. `npm run check:production` in `mobile/`: both marks are in the development build and in no release.

## Pins and receipts

Checked in fresh copies of #62 `9dc919f6` with #89 `8d948364` and both patches: strict types of the app, of the check files and of this folder, the 10 checks here, and the checks of `shared/sessions` and #89. All exit 0. Without the patch, five of the faults in the first table were reproduced there.

The same with #68's own `shared/node` and `contract/mock` (`d256b929`): the types and the 10 checks pass. Two of `sessions.check.ts` don't, with or without this work: they need what #62 added to `shared/node` after #68.

The quiet rule was compared with the desktop's own `hideQuiet` on 205,350 invented turns, with no difference.
