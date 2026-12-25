# Plans, checks, reports and other records in a chat, on the phone

The desktop records 39 types of event. The chat's fold (`shared/sessions/fold.ts`, #66) draws some of them; the others were one grey line, "Not shown on the phone yet". These rows take that line's place, and say more of the kinds the fold flattened.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/eventRows/` | `readEvents`: a turn's events as rows. No React, no network, nothing stored | yes |
| `mobile/src/eventRows/` | `EventRowView`, one row. From the app it uses only `../sidebar` and the shared folders | yes |
| `contract/eventRows/` | The desktop's events with invented content, the mock, checks, `wiring.patch` | **never** |

Read from the desktop at `89bc66d1`. No package is needed.

## Wiring

**Done in the app**, by hand beside #86's. What follows is how, for a branch that has these folders and not the edits. `wiring.patch` was made against `bdde897b` and fits `0ecbbdda` too:

```sh
git apply --check contract/eventRows/wiring.patch && git apply contract/eventRows/wiring.patch
```

| File | Edit |
| --- | --- |
| `shared/sessions/fold.ts` | A row `{ k: "event", key, turn, row: EventRow }`. `readEvents(turn.id, events, o)` once per turn, over the very list the fold walks. The pages a web tool read go under its output |
| `mobile/src/sessions/rows.tsx`, `Transcript.tsx`, `ChatBody.tsx` | The row, and `extras.events` handed down to it |
| `shared/sessions/sessions.check.ts` | `../eventRows/index.ts` on the allowed imports; the unknown event is an `event` row now |
| `mobile/src/dev/mock.tsx`, `mobile/package.json`, `mobile/scripts/check-production.mjs` | The mock, one more `tsc`, and two marks that no release may hold: `withEvents`, `Records of every kind` |
| `contract/eventRows/session.check.ts` | New: the rows inside the fold. It needs the edits, so it comes with them |

After #86's `wiring.patch`, this one doesn't apply as it is: `mobile/package.json`, `check-production.mjs`, `mock.tsx` and one hunk of `sessions.check.ts` clash. Each is a list that both add to, so take both sides.

```ts
readEvents(turn: string, events: readonly RunEvent[], o: { live: boolean }): ReadonlyMap<number, { row: EventRow } | { into: string }>
// not in the map: the fold's own, go on as before. `into`: it went into that row, draw nothing.
keyAt(read, turn, i): string                 // the row that shows event i: for a jump from a search hit
textOf(row, whole?): string                  // a row's words, for a search in the chat
stepExtra(event): string                     // what a tool's end has and a step has no place for
frameOf(text)                                // a message another agent or Mystical sent, or null

<EventRowView row open onOpen slots={EventSlots} onOpenChat={(chatId) => …} />
```

`onOpenChat` gets a chat id of the same desktop and is only called by a press. Without it there is no button. Whether that chat may be read is the shell's to ask, as for any other.

## Slots: events that have an owner

Nine kinds keep a plain row until their owner draws them. **`event` is the object the desktop sent, with every field**, also those this app has no name for. It is in memory only: these folders never draw, log or store it. The fold keeps the first object while a turn grows, so a card that is a memo on it isn't drawn again.

```tsx
const slots: EventSlots = {                                             // once per chat, in a useMemo
  data:   ({ event }) => <ChatView event={event} />,                                      // #80
  design: ({ event }) => <DesignCard event={event} chatId={chatId} chat={chat} />,        // #88
  figure: ({ row }) => <PictureStrip pictures={all.filter((p) => p.at === row.key)} all={all} />,   // #85
};
<ChatBody … extras={{ ...extras, events: { slots, onOpenChat } }} />
```

These three were type-checked, not run, with #80 `17b22bbb`, #85 `570c78f6` and #88 `93fbdc15`.

| Kind | Owner | Without it |
| --- | --- | --- |
| `data` | #80 views | Plain row |
| `design` | #88 boards | Plain row. `board`, and `session` where a desktop sends it, are on `event` |
| `figure` | #85 gallery | Plain row. No picture is asked for |
| `offer`, `spinoffs` | #78 flows | Plain row. The offer's hidden prompt stays out |
| `recommendations` | #71 Butler | Plain row |
| `delegation`, `merge` | #82 Team | Plain row |
| `limit` (`ratelimit`) | #77 usage, for a record's own look. Not #90, see below | Plain row |

## Starting a dev server stays a step, without its command

**The fold as it is at `bdde897b` and `0ecbbdda` shows the command.** It copies `summary`, `detail` and `stat` into the Work step, and an old approval's summary into "Asked for approval: …" and "Allowed: …". The patch closes that with the first line of `foldTurn`:

```ts
const events = withoutRunCommands(given);
```

Take that line even if the rest of the patch waits. It gives the same list with every event in its place, so keys and jumps don't change, and it changes none of the objects it is given.

| At `89bc66d1` | Name in the event | Where the command is |
| --- | --- | --- |
| Claude Code | `mcp__verify__Run` | `summary` (120 characters), `detail` (all of a longer one), and `stat` of a failed call: the error's text |
| Codex | `mcp__mystical__run_project` | `summary`: its arguments, `action=start, command=…`. An approval's `summary` is Codex's own message |
| An ACP agent | The agent's own title | `summary`, `detail`, and the title itself if the agent puts it there |
| Any, through `call_tool` | `mcp__mystical__call_tool` | `summary`. The desktop refuses that call, but it is on record |

The first two are found by name, `call_tool` by the inner tool its summary names, and a title by the word `run_project` in it. Of such a call are left: a name, its ids, its time, `action=start`, `action=stop` or no text where the record has that alone, whether the call failed, and "result not recorded" where it ended. Nothing says that a server runs: `run_project` calls "Could not start it" a good answer.

- #91's `lastAsked` (`8498f754`) answers the same as on the raw text for Claude's Run, and still doesn't see `run_project`: the name isn't changed into Claude's.
- The live card before an Allow comes from `pending` and not from here. It has to show the command to the person who decides (#66, #86).
- The end of a step whose start isn't in the list can be such a call's, so its output isn't shown.
- Search: the desktop looks only in `text`, `result` and `steer` events (`chat_search.py`), so none of these calls is in a hit. `keyAt` gives a key only.

### When the record doesn't say which tool it was

Then it can be a dev server's, so the row says "the record doesn't say which tool, so its details aren't shown", with the outcome that is known:

| Record | Signal |
| --- | --- |
| `call_tool` whose inner name comes after the arguments, is cut, or is missing | `tool=` isn't whole before the arguments. One among the arguments doesn't count |
| A title with `call_tool` in it | The word. Its summary has no fixed form |
| A step or approval without a name | The desktop's own stand-ins: `tool`, `mcp__mystical__tool`, or only ACP's kind, `execute` or `other` |
| An ACP approval under a new title | Its request id begins with `acp-`, a guarded call is still open, and no other open step has its title |

The price: a harmless call in one of these forms loses its words too, on the phone only. A call with a name keeps everything, also `call_tool` with a whole inner name, another server's `run_project`, and Bash.

**What can't be told apart.** An ACP agent's event has a title, an id and the command, and neither its server, its real tool name nor its kind. So a dev server started under a title like "Start the app" reads the same as a shell command of that title, and both are shown. So is an approval with such a title when no guarded call is open. To close that the desktop has to record the tool's real name. Hiding every titled ACP call would hide all of such an agent's shell work, so that isn't done. The command as an agent writes it in an answer or gives to Bash is shown as well. **This limit stands in the app**, and `contract/eventRows/privacy.check.ts` keeps it on record.

## Work in the background

A row says "Background command 2" or "Background monitor 2", how it stands, how it ended, whether the agent hears of it, and how long the turn waits. It never has the command, the agent's name for it, or the words of its end, and there is nothing to open. The number is #94's own (`commandsOf`), so its page and this row agree.

#94 needs none of those words from here: `refOf` takes `row.key`, `row.turn` and the event. Its `wiring.patch` (`b19b670b`) makes `background` a slot in `shared/eventRows/rows.ts` and hands the event over. **Apply this folder's patch first, then #94's.** Those two lines of `rows.ts` are its to change, so they aren't changed here. Without it the row carries no event at all. Its button must not carry the agent's own name for the command either: that is a text of the agent's, and it can hold what the command holds. The number is the name.

The Bash or Monitor step that started the command is a step like any other, and still shows it in the Work row.

## A limit in the past, and one to act on

`limit` is the record that a turn met a limit. It has no button and says nothing about now. #90's `ChatLimit` reads the desktop and stands above the composer. Don't put it in the `limit` slot: an old record would then offer an answer to a newer wait.

## Coverage

| Capability | Events |
| --- | --- |
| FLOW-09 | `plan` |
| AUTO-05 | `checks` |
| TOOL-01 | `report` |
| TOOL-08 | `rule` |
| BUT-03 | `butler_activity` |
| SES-05, SES-06 | `resume`, `retry` |
| SES-09 | `background`, `background_done`, `background_set`, as one row that changes |
| AGT-07 | `switch` |
| TEAM-08 | `divider` |
| VIS-03, VIS-04, VIS-11 | `browser_mode`, `browser`, `computer_state` |
| SEC-09 (record only) | `secret_request`, `secret_answered` |
| SEC-01 (part) | The plan that waits for a yes (`ExitPlanMode`), and its outcome |
| SES-03 (part) | Messages from other agents (`⇄`) |
| SES-01 (part) | Malformed events, ends without a step, pages a tool read |
| DASH-03 | Unknown types |
| Plain row and slot | TOOL-11 `data`, VIS-01 `design`, VIS-07 `figure`, FLOW-13 `offer`, FLOW-12 `spinoffs`, BUT-09 `recommendations`, AGT-10 `delegation` and `merge`, SES-07 `ratelimit` |

## What it promises

- **Order and keys.** A row stands where its first event came, under `<turn>:<place>` like the fold's other rows. A later end changes it there.
- **Outcomes are what was recorded.** `ok`, `refused`, `failed`, `stopped` and `unknown` (no word on how it went) are apart in words, not by colour alone. `waiting` is only for a person's answer.
- **Inert.** No link, picture, HTML or command in a text does anything. A picture in Markdown becomes `[Picture: …]`.
- **Left out on purpose.** A rule's `why` (it holds the stopped command or a protected path), all but the last part of a path, all but the host of an address, an offer's prompt.
- **Keys and passwords** are hidden by their form. One written as a plain word isn't found.
- **It asks for nothing.** No request, storage, log or write. Access, unpairing and late answers stay with the session: when it drops its rows, these are gone.
- **Long texts.** At most 200,000 characters are kept and 4,000 drawn at once, with "Show more".

## Not here, and whose it is

| Gap | Owner |
| --- | --- |
| A whole report when the event has no `snapshot` (`GET chat-report`) | #62, a new client method |
| Stop and "tell the agent" on a background command | #94, in the `background` slot that its patch adds |
| Answering a plan, a key or any other live card | #66 and #86. A row here never answers |
| The whole command in the record of an answered approval | #66 and #86 |
| Pictures under steps | #85 |
| A turn's own prompt that another agent sent | #62 and #82; `frameOf` is exported |
| Offers, views and designs after the answer, as the desktop places them. Here they stand where they came | #62, with #80 for views |
| Markdown in reports and plans: shown as written, since the sessions' Markdown opens links | Open; #62 to assign |
| The parity record for the lines above | #62, once the app uses this |

A desktop names at most 40 failures of a check, so the row then says "40 or more".

## Checks

```sh
tsc -p contract/eventRows/tsconfig.json
node --test contract/eventRows/eventRows.check.ts      # and session.check.ts, once the patch is applied
python3 -B contract/eventRows/real_events.py           # its docstring says how to name the desktop checkout
```

`real_events.py` puts invented content through the desktop's own code where that can run alone (19 events). The other 21 samples are typed by hand. It starts no process and reaches no network.

Pins: the rows were checked in the fold at `bdde897b` (`shared/node` tree `6f6e5979`, last changed in `73070bfb`; `contract/mock` tree `166f18a4`) and at `0ecbbdda` (`shared/node` tree `10a6e514`, the same as #68's `d256b929`; `contract/mock` tree `77cb3fa1`, `d256b929`'s and 14 lines more). The guard for `run_project` ran in the fold at `0ecbbdda` only; at `bdde897b` the patch was seen to fit.

## On an emulator, for #62

With the mock on, in Studio:

1. "Records of every kind": no line says "Not shown on the phone yet". Open a check, a plan and a report. Markup is words, and nothing is loaded.
2. "Records, a long history": scroll far up, open a report, scroll away and back. It is still open. Then go to the newest message.
3. "Records that make no sense": it opens. "Show more" adds to a long text without a stall.
4. Send `records`: the background command's row changes where it stands. `PRIVATE-BG` is nowhere in "Records of every kind".
5. Send `unfinished`: rows without an end say that it isn't known, and none says it went well.
6. While `records` runs: Home, wait, come back. Then lose the desktop, and lower its access: the rows follow the chat and none stays behind.
7. Search for a word that is only in a record, and jump to it.
8. In "Records of every kind", open the Work row with Run and `run_project` in it: `PRIVATE-RUN` is nowhere on the screen or in the accessibility tree. #91's mark says a stop was asked for.
9. TalkBack: a head reads title, outcome and note, and says collapsed or expanded. Tab and Enter work from a keyboard. Back leaves the chat, whatever is open.
10. A dark and a light theme, 200% text, 320 wide: nothing is cut off sideways.
11. `npm run check:production` in `mobile/`: both marks are in the development build and in no release.
