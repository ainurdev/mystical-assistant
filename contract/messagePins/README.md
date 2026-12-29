# Pinned messages on the phone (SES-14)

Pin a message in a chat, list the chat's pins, go to one, and unpin it. For the shared Android and iPhone app.
Not the same as a starred chat (#87) or search (#69). Desktop behaviour is read at `89bc66d1`.

| Folder | What |
|---|---|
| `shared/messagePins/` | Which stored message a row is, one chat's pins, one change at a time, all the words. No React. |
| `mobile/src/messagePins/` | The button at a message, the list for the Session tab, the sheet before a change. |
| `contract/messagePins/` | Recorder, recorded answers, dev-only mock, checks, and the wiring as unapplied patches. |

## What the desktop does

- `GET message-pins?session=<id>`: the chat's pins, newest first: `{turn, seq, kind, text, at, attachments}`. `seq` is null for a prompt.
- `POST message-pins {session_id, turn, seq, pinned}`: `{ok: true}`. 400 for a malformed one, 404 for a chat or message it
  doesn't have. It compares nothing, so the last write counts. On is on and off is off, however often it comes.
- Both need full access (`admin`) and the owner's own device. A copy of another machine's chat is a 404. It isn't an experiment there.
- One set of pins for a chat, shown on the dashboard and on each device with full access.
- A pin isn't copied with its chat. One whose message went isn't listed.
- The list doesn't say whether a pinned answer was an error.

## What can be pinned

`(turn, seq)` names a message for good in a chat Mystical journals. A row's key on the phone is a place in a list, so it is never sent:
it finds the stored event, and that event gives the `seq`. The row must also say that event's words, since lists move: a turn ends, the app
comes back, an older page joins. A press carries what its row stood for when it was drawn. If that differs by now, nothing is asked.

| Message | Pin and unpin here |
|---|---|
| Prompt, message added to the work, question | Yes |
| Text of the agent | Only in a turn proven good: done, at least one result, each with `is_error: false`, no error or stop, and no `outcome` on its row |
| A result by itself | No. A pin on one leads to the text before it that says the same |
| Failed or stopped turn, one marked done with a reason for failing, or a result without the flag (desktops before `9e6a2f92`) | No. The list says "Text that may be an error". An outcome only ever takes proof away, "delivered" too |
| A device run's report, as a prompt or an added message | No |
| Text of a turn that still runs | When it is over |
| A message the chat doesn't show now, whatever hides it | On the desktop |
| The same words twice in a turn, while the phone's copy has no numbers for them | On the desktop |
| Turns an editor or a terminal made | On the desktop: their numbers are counted anew on each read (`answers.json`, `editor`) |
| Copies of another machine's chats, teammates' chats, hosted runs, chats of an unknown kind | On the desktop |

What a chat is follows `chatKind` in `shared/deviceRuns/guard.ts` at `d6460089`: "bridge" and a null origin are ordinary only when the row itself has
`device: null` and `team: null`. At `89bc66d1` "bridge" is written only by `runner._adopt_native`, over an editor's or a terminal's chat, and a null
origin is a Telegram chat's (`dispatch.py`, `tgtopics.py`). A page gives the stored row whole (`store.get_session`), so both fields are on it. A
missing field is no null, so the row must reach `recordOf` as it came. Stricter than there: `team:` is closed too. A pin opens no chat and gives no right.

## Where a pin leads

"Show in chat" and "Unpin" only for a message that exactly one row of the chat shows now. The jump and its mark look for the message by its own name each time, not by the row's key. Before what was read: how many turns, and a button that reads one page per tap.
Gone, hidden or not what the pin says: it says so, and does nothing. The list names a pin by kind, time and turn, never by its words.

## A change

1. Look: the message is on the screen, on this desktop, in this chat. Then who the phone is there, the message (at most 200 events), which must be what the phone shows, and the pins. It then says what changes and on whose screens.
2. Yes: the same is read again. Anything different stops it, and nothing is sent.
3. One POST. If its answer is lost, the pins are read once. If they don't show the change it is "not known". It is never sent again.

Nothing is kept on the phone, and nothing is queued offline. Leaving the app, losing access or unpairing ends an open look.

## Wiring

**It is in the app.** `mobile/src/shell/ChatTools.tsx` puts the pins round the chat and under the Session tab, with the lower of the access that the
lists and the open chat know (`latest.ts`, held by `tools.check.ts`). On stage 7 two things differ from what follows: the list a row's key counts in is
`joinActivity(own, now, joinLive)`, and `record().stored` leaves out a Butler's late card of a turn that wasn't read. Don't apply the patches: they are for older bases.

Apply **one**, both on `c0d0e9a5`, from the repo's root, with this branch's three folders in place. Neither is applied here.

```sh
patch -p1 < contract/messagePins/wiring.patch                # c0d0e9a5 alone
patch -p1 < contract/messagePins/wiring-after-89-104.patch   # after contract/turnOutcomes/wiring-with-siblings.patch of #104
```

The second needs the folders of #72 `cf2b4779`, #89 `8d948364`, #102 `d6460089`, #107 `876281b0` and #104 `b84d3d01`, and #104's
`wiring-with-siblings.patch` applied **once**. That patch has the wiring of #89 and #107 in it, so apply none of theirs.
Each brings `session.check.ts`, and the second one `siblings.check.ts` too, since they need the edits.

```ts
// shared/sessions/session.ts, on ChatSession: what the rows were folded from, taken in draw() itself. Memory only.
record(): { rows: readonly Row[]; turns: readonly Turn[]; stored: readonly StoredEvent[]; list(turn: string): readonly RunEvent[] };
// shared/messagePins. `link` is the one behind withholdReceived.
createPinBoards(o: { link: NodeLink; desktop(nodeId: string): DesktopClient }): PinBoards;
PinBoards.forget(nodeId: string | null): void;   // in `fresh`: every unpairing, and before a new pairing is used
// mobile/src/messagePins
usePinsAway(boards: PinBoards): void;            // once, in the app
usePinRecord(at: ReturnType<typeof useChatSession>): ChatRecord | null;   // null while `rows` isn't the snapshot's own array
ChatPins(p: { boards; nodeId; chatId; record; desktop; children });          // round ChatBody
RowPin(p: { row: ShownRow; children });                                      // round RowView in the transcript
useAim(list: RefObject<FlatListInstance | null>, data: readonly ShownRow[], onAim?: () => void); // gives onScrollToIndexFailed
PinnedMessages(p: PinnedMessagesProps);          // under SessionDetail, as its children
```

- `record()` belongs to one `draw()`: rows, turns, events and lists together. Never build it later from what the session holds by then.
- Its `list(turn)` is the list the keys count in: `joinLive(...)`, before any filter. A filter between it and `foldTurn` must keep
  length and order, as `withoutFailures` (#104) and `withoutRunDetails` (#102) do. Never give `record()` filtered events: the proof needs the errors. A row whose words a filter changed no longer says its event, so it gets no pin.
- With #102, opening stays with `chatAt` and `safeHit`: keep their `withheld` and `opens`. `HostedRun` in place of a chat is still to be wired as its README says; until then `withholdReceived` empties it. Pins are read only in a chat that is open already.

## From a search hit to its message (SES-15)

A hit opens a preview of its message. "Show it in the chat" there goes to the message's own row, from the search in a chat and from the one over
all chats. It uses the pins' rules for which row a message is, their mark and their scroll (`jump.ts`, `FoundJump.tsx`), and writes nothing.

- Refused, with the reason said: another desktop, chat or project; a turn made in an editor; words not proven to be an answer; a row that no longer says what the preview showed.
- Older turns are read with `ChatSession.loadOlder`, `JUMP_PAGES` for one press. Then a person chooses to read on. A page that
  comes after access is gone is dropped, not drawn.
- A touch in the chat, a letter in the draft, a panel or page over it, the background, leaving the chat or less access ends it, and nothing scrolls later.
- `contract/navigation/jump.check.ts` holds this in the app with a pretend list. That a screen really gets there was seen on the emulator only, with 130 turns: a list without
  known heights scrolls no further than it has drawn, so `useAim` goes on in steps while each gets further, and gives up after some seconds without.
- Stop takes the mark away. A touch ends the scrolling and leaves the mark for whoever gets there by hand.

## Mock and release

`withPins(specs)` and `addPins(world)` go in `mobile/src/dev/mock.tsx` only. The patches add `"withPins"` and `"Pins of every kind"` to `MOCK` in
`mobile/scripts/check-production.mjs`, so a release that holds the mock fails, a switch in the mock's panel, and this folder's `tsc` to `check` in `mobile/package.json`.

## Checks

    node --test contract/messagePins/messagePins.check.ts
    node --test contract/messagePins/session.check.ts                  
    node --test contract/messagePins/siblings.check.ts                 
    python3 -B contract/messagePins/real_pins.py <a checkout of 89bc66d1>    # compare; --write records

The recorder runs the desktop's own handlers on invented chats in a temp folder. A connection or a process raises.

## On the Arda emulator, with the mock

1. Studio, "Pins of every kind". A pin under each prompt except the device run's report, the question, "Leave the lids", and the agent's texts in turns 1, 2, 3 and 8. None for the agent in turns 4 to 7, 9 and 10.
2. Pin "The shelf is sorted.": the sheet names Studio, turn 1 of 10 and who sees it. Cancel: nothing changes. Again, Pin: "Pinned" under the message.
3. Right panel, Session: the pin is listed without its words. "Show in chat" closes the panel and marks the message. Unpin it from the list.
4. "Sixty shelves": pin something in the oldest turn, leave the chat, open it again. The list says how many turns before. Each tap reads one page, then "Show in chat" is there.
5. "Begun in an editor": its first turn has no pins, the second has. "Begun in Telegram" has them.
6. Development switches: "Lose the reply to the next pin" (it still says Pinned), Studio offline (the buttons are off, the list says it is old), lower access to work (pins go, the tab says why), unpair with the sheet open.
7. A teammate's chat has no pins and no such section. Laptop's chat with the same id as Studio's shows none of Studio's pins.
8. With the sheet open: go to the home screen and back, then tap Pin. It says it isn't as it was, and nothing is sent.
9. Android Back closes the sheet, then the panel, then the chat. It waits only while the one request is out.
10. Largest text at 320 dp, a light and a dark theme, TalkBack and a keyboard: nothing is cut, every button has a name and focus goes to the marked message.

## Limits

- The desktop's answer holds the pinned words and file paths. They reach the phone and are dropped as they are read. Only a change on the desktop could leave them out.
- **A race that can't be closed here:** the desktop compares nothing on a write. If someone pins or unpins the same message between the second look and the POST, the last one counts. The message can't become another one: the request names its turn and event for good. But a turn that fails in that moment can still get the pin; the list then calls it "Text that may be an error".
- After a lost answer the pins are read once. A request that arrives later still counts, and the next read shows it.
- A pin on a message the chat doesn't show can't be removed here: read its turn first, or use the desktop.
- Two rows that claim the same message count as none.
- A turn is proven by the desktop's own record. An error it stored as a good answer can't be told from one.
