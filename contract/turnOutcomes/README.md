# Why a turn ended, on the phone (SES-08)

| Folder | What | Ships |
| --- | --- | --- |
| `shared/turnOutcomes/` | `endingOf`: a turn's row and events as a cause. `sayEnding`: that cause in words. No React, request, clock or storage | yes |
| `mobile/src/turnOutcomes/` | `TurnEnd`, one row under a turn. It has no button | yes |
| `contract/turnOutcomes/` | A real store's rows with invented content, the mock, checks, two patches | **never** |

Read from the desktop at `89bc66d1`, and `connection` from the change that added it. No package and no new route.

## What a desktop sends

- A failed turn's row has `outcome: {code, label, detail}` on every read (`bridge/outcomes.py`, `store.transcript`). `Turn` in `shared/node/wire.ts` doesn't name it. **Only `code` (and an agent's id) is taken.** `detail` can be an exception's own text.
- **A stop isn't a failure there:** `status: "done"`, no outcome, and a `stopped` event.
- `delivered` says that a failed turn holds a whole answer, but **the desktop gives it to every result it has no pattern for**, an unknown exception or a long API error too. See "Answer or error".
- At `run` there is no row, only events. A desktop from before `outcomes.py` gives no reason either. Then the form of the error is read with `limits.py`'s own patterns, and the row says that it is a guess.
- The desktop's text for `interrupted` and `limit` says that the work resumes. In a chat that a paired device made, and for agents other than Claude, it doesn't. These words say "may", and only where it can. An origin that isn't known counts as a paired device's.

| Cause | When |
| --- | --- |
| The 17 codes | The desktop said so, or an event or the error's form did (`basis`) |
| `newer` | A code this app has no words for |
| `mixed` | Status "done" together with a reason for failing |
| `unsaid` | Failed, and nothing here tells why. Also a malformed `outcome` |
| `unseen` | Over, with no end on record, or a status word that is new |

Null: it runs, nobody knows yet (`unclear`), it ended well, or its row is still to come.

## Answer or error

Two different faults of the fold: it printed errors' own words (`error.message`, a failing `result`), and it did the same, in red, to a failed turn's real answer.

**Only a result that the desktop marked as good (`is_error: false`), in a turn without a stop, is an answer.** That the agent said the same words as a message proves nothing: the program sends its own errors that way too.

| Record | Read as |
| --- | --- |
| `is_error: false`, and the row failed later | An answer |
| `is_error: true`, or any other truthy value | Failing |
| No `is_error` on a failed row (desktops before `9e6a2f92` kept none) | Failing |
| `is_error: false` with an error's form, or beside a stop, on a failed row | Failing |
| Any reason beside another status than "error", or a reason that can't be read (`{code: 7}`, `"crashed"`, `""`, `false`, `{}`) | Failing, whatever its results say |
| No `outcome`, or null | Normal. The status and the events decide |

A failing result isn't drawn, nor is a message that shares its words (the same, or 12 letters or more of one inside the other). The row says "Failed", and that the words are on the desktop.

**What that costs:** a failed turn's real answer is hidden too when the desktop marked its result as failed. The recorded `delivered` case is such a one. It has to be read on the desktop.

| | What it does |
| --- | --- |
| `withoutFailures(turn, events, { cut })` | Takes errors' words out of `error`, `retry`, `result` and `text`. All that is drawn, selected, read out or opened goes through it. Other messages, tool output and cards stay |
| `cut: true` | For a page that ends at a found message: the result after it isn't there. In a turn that didn't end well, that message isn't shown |
| `provenHit(hit, seen)` | A search hit's words. Those of a `text` or `result` stay only if they stand in a row with `answer: true` (#107) of that turn, chat and desktop, open on this phone now. Else a fixed line, and the hit still opens. It reads nothing |

### Shown is not proven

| | Says | Use it to |
| --- | --- | --- |
| `Row.k === "text"`, `ending.answer` | A **display role**: these words may be drawn. A turn that failed after a good result has them | Draw, and choose the end's words. **Never** to act |
| `Row.answer === true` | **Proof, when the row was drawn**: `!live && endedWell(turn) && answersIn(events)` | Offer something: named files (#107), a hit's words, a pin, an aside |
| `endedWell(row) && answersIn(stored)` | **Proof now**, for the whole turn | Decide right before acting |

The whole-turn check takes the turn's row **as the desktop sent it last** and **all** its stored events, unfiltered and not the live list: status "done", `outcome` missing or null, at least one result, each with `is_error: false`, no error and no stop. A failed, mixed, stopped, paused or running turn never passes. One event, one row's text or `ending` can't stand in for it.

A status or a reason can change without a new event. `draw()` has the status and the whole `outcome` in its key, so the row loses `answer` with the next read, and `sessions.watch` makes the search list look again. Whoever keeps a row, a text or a page of its own has to ask again before it acts:

- **#107:** its row disappears with `answer`. A page of names that is already open wouldn't close, so `WithNamedFiles` counts the proofs that were taken back into the gate, and #107 closes the page as for any other gate. A press that was answered before the phone read the change has opened its file. **#109:** go by `Row.answer`, or by the check itself; a text row alone proves nothing.
- **#110** `record()` and **#111** `saidIn()` do the whole check themselves, on original rows and events, and stay as they are. #111's hunk for the key is in here already, word for word.

`endingOf` gets the original event list, and returns only codes, counts, flags and one of two agent names.

## Who says what

| | Owner | Here |
| --- | --- | --- |
| Usage limit and credits: what happens next, and the answers | #90 `ChatLimit`, above the composer | With `extras.limitRow` the row names the cause and gives no advice |
| A card that waits | The card dock | No advice while one waits |
| Background commands and their Stop | #94, #89's rows | Only their number, counted as #94 does, and "still running" where a failed answer left the turn open |
| A teammate's device run | #102 `HostedRun`, in place of the chat | Nothing. Until that is wired such a chat can open at `admin`; its row then has a cause and no words of the run |
| A limit met in the past, a restart that wasn't carried on | #89 | Unchanged |

Advice is given on the chat's last turn only. It goes when a turn follows, a card waits, the desktop isn't connected, or this phone may only read.

## Wiring, for #62

Not applied here. Take **one**, both on `c0d0e9a5`:

```sh
patch -p1 < contract/turnOutcomes/wiring.patch                 # this folder's alone
patch -p1 < contract/turnOutcomes/wiring-with-siblings.patch   # with #72, #89, #102 and #107
```

The second needs the folders of #72 `cf2b4779`, #89 `8d948364`, #102 `d6460089` and #107 `876281b0`, and **none of their patches**: it has #89's and #107's in it, with the places where they miss each other put right. Of #102 it has the filters for the chat, the search and the found message. `HostedRun` in place of a chat, `SentRuns`, `SendRunNote` and the queue are still to be wired as its README says.

| File | Edit |
| --- | --- |
| `shared/node/wire.ts` | `Turn` gets `runtime?` and `outcome?`. #90's `LimitTurn` still fits |
| `shared/sessions/session.ts` | `draw()` calls `endingOf`, and folds `withoutFailures(t, events)`. Status, the whole `outcome`, state and the next turn's id join the key of the kept rows: without them a reason that comes without a new event is never drawn |
| `shared/sessions/fold.ts` | A last row `{ k: "end", key: "<turn>:end", turn, ending }`. **An error's own words are no longer drawn**, neither from `error` nor from a failed `result` |
| `mobile/src/controls/{search.ts,Find.tsx}` | `provenHit` on a hit, `withoutFailures` with `cut` in `readMessage`: the desktop's search also looks through failing results. A withheld hit is called "Found", and the search isn't marked in it |
| `mobile/src/sessions/{rows,Transcript,ChatBody}.tsx` | The row, its context, and `extras.limitRow` |
| `shared/sessions/sessions.check.ts` | One allowed import |
| `mobile/package.json`, `mobile/scripts/check-production.mjs`, `mobile/src/dev/mock.tsx` | One `tsc`, two marks, the mock |
| `contract/turnOutcomes/session.check.ts` | New. It needs the edits, so it comes with them |

Only in `wiring-with-siblings.patch`:

| File | Edit |
| --- | --- |
| `shared/sessions/fold.ts` | A `text` row's `answer` (#107) needs `!live`, `endedWell(turn)` and `answersIn(events)`. A `result`'s row never gets it |
| `shared/sessions/sessions.check.ts` | The one list of allowed imports: `eventRows`, `fileReferences/answered`, `deviceRuns`, `turnOutcomes` |
| `shared/sessions/index.ts` | `rawRows(nodeId)`: the desktop's rows as they came, so that "not said" and null stay different. `seen(nodeId, chatId)`: the rows of an open chat. Both go with the desktop. `watch(f)`: an open chat changed or closed |
| `mobile/src/controls/{search.ts,phone.ts,Find.tsx}`, `mobile/src/shell/App.tsx` | `lists` and `seen` reach the search. `transcripts.check()` takes an answer's words out of the list once no open chat proves them |
| `mobile/src/shell/Chat.tsx` | An open page of names closes when a proof is taken back (`useTakenBack`). #107's gate is null for a teammate's chat (`access` "received"), which #107 doesn't know yet |
| `mobile/src/sidebar/{types,model}.ts`, `rows.tsx` | A hit with `opens: false` keeps #102's title, also where the list has another, and a tap does nothing |
| `contract/turnOutcomes/siblings.check.ts` | New |

```ts
endingOf(turn: EndedTurn, events: readonly RunEvent[], o: { state: "live" | "lingering" | "over"; row: "desktop" | "phone"; next?: { prompt?; sent_by? } | null }): TurnEnding | null
endingContext(now: Pick<Snapshot, "link" | "access" | "cards" | "chat">, desktop: string, limitRow?: boolean): EndingContext
withoutFailures(turn: EndedTurn, events: readonly RunEvent[], o?: { cut?: boolean }): readonly RunEvent[]
endedWell(turn: { status?: unknown; outcome?: unknown }): boolean      // the row's half; the events' half is #107's answersIn
provenHit<H extends { nodeId; chatId; kind; snippet; message }>(hit: H, seen?: Seen): H & { withheld: boolean }      // SearchHit and SafeHit fit
type Seen = (nodeId: string, chatId: string) => readonly { k: string; turn: string }[] | null | undefined          // Row fits
sayEnding(ending: TurnEnding, context: EndingContext): { title: string; text: string; next: string | null; tone: "quiet" | "care" | "bad" }
<TurnEnd ending={row.ending} context={context} />
```

- **#90:** in the app. `extras.limitRow` is true only while its row says what happens next, so a row that couldn't be read leaves the advice here. Its `said` comes from the turn's events, inside the session.
- **#102:** first its filters, then these, and `endingOf` and `withoutFailures` always get the original row:

```ts
// session.ts, draw()
const { turn: shown, events } = withoutRunDetails(t, joinLive(own, now)), ending = endingOf(t, events, { state, row, next: after });
foldTurn(shown, withoutFailures(t, events), { live: going, ending });
// search.ts, a hit; `s.opens`, `s.withheld`, `s.title` and `s.message` are used from here on, never `h`'s
const safe = safeHit(h, o.lists), s = !safe || safe.withheld ? safe : provenHit(safe, o.seen);
if (!s) continue;
// search.ts, readMessage: `row` as the desktop sent it
const { turn, events } = withoutRunDetails(row, all), { byMystical } = safePrompt(row);
for (const e of withoutFailures(row, events, { cut: true })) …
```

  Its README still names `safeSnippet`. That is gone: `provenHit` takes its place.
- **#107:** without its `answer` on the rows, no hit shows an answer's words.
- **#84:** `answers.json` is one list of `{ name, body }`, as `contract/parity/check.py` reads "seen on the desktop, not asked of a route". With `wiring-with-siblings.patch` it still fails on DASH-10, PROJ-05 and SES-16: the app uses #72's and #107's screens then, and `parity.json` has to say what the phone has. SES-08 in `contract/parity/parity.json` still says "reduced". #62 changes it once the app uses this.
- **#94:** its patch goes with either and meets this one only in `package.json`, `check-production.mjs` and `mock.tsx`.

## Release

`"withEndings"` and `"Turns that ended every way"` are in `MOCK` of `check-production.mjs` with either patch. No release may hold either.

## Checks

```sh
node --test contract/turnOutcomes/turnOutcomes.check.ts       # and session.check.ts and siblings.check.ts, once patched
tsc -p contract/turnOutcomes/tsconfig.json
python3 -B contract/turnOutcomes/real_outcomes.py <a checkout>      # compares; --write records
```

`real_outcomes.py` puts 23 invented turns through a real store in a temporary folder. Every process and connection raises.

## On an emulator, for #62

Not run yet. With the mock on, in Studio:

1. "Turns that ended every way": scroll to the top. Each failed or stopped turn has one row at its end. `PRIVATE` is nowhere on the screen or in the accessibility tree. "Here is the whole list of rules." is an answer, not an error.
2. "Ended: signed out" says where to sign in. "Ended: a crash, made on another phone" doesn't say that it may go on by itself.
3. "Ends that make no sense" opens.
4. Send `broken`: while it runs nothing is said about its end. Then "Failed" and one background command. The mock gives no reason for a live turn, as an older desktop.
5. Send `long`, tap Stop: "Stopped", once, without red. Send another message: its advice is gone.
6. Send `approve` after a failure: no advice while the card waits.
7. Lose the desktop: the advice becomes "isn't connected now". Home, wait, come back: it is as before. Lower the access to Run, then unpair: the rows go with the chat.
8. TalkBack reads a row as one: title, reason, advice. A new end is announced once. Tab passes it by, since there is nothing to press. Back leaves the chat.
9. 200% text, 320 wide, a dark theme, a light one and Guldur: nothing is cut off.
10. With #90 in: "Turns that ended every way" ends on a limit. Its row above the composer has the advice, and the transcript has none.

## Limits

- `limits.py`'s patterns are copied for the guess. A desktop that changes its words makes it say less ("This phone wasn't told why"), and the recorder shows it.
- An error with no known form that the program sent as the agent's message, **and whose words are in no failing result or error of that turn**, can't be told from the agent's own. The open chat shows it. While a turn runs that is so for every such error, until its result comes. It gets no file actions, and no hit shows its words.
- A chat read from an editor's or a terminal's own record has no results. Its messages are shown as the desktop lists them, without file actions or words in a hit.
- **In the search:** hits in answers show a fixed line unless that chat is open on the phone and the turn is on record as good. What people wrote shows as before, as far as #102 lets it. A message found in a failed or running turn has to be read in the chat itself. A desktop that said with each hit whether its message is proven (its turn's results all good) would bring the words back. None does.
- An opened found message is what was read when it was opened. A change of its turn shows when it is opened again.
- The words you searched for are in the hit, so a hit always says that much.
- Tool output is the transcript's own, and stays.
- `interrupted` is the desktop's own inference from a turn without an end. So the words are "most likely".
- An error's own words can only be read on the desktop. Text the agent wrote itself is the chat's and stays.
- VoiceOver isn't told of a new end by itself: `accessibilityLiveRegion` is Android's.
- The dashboard's buttons (sign in, update Claude Code) aren't here. The row says where they are.
