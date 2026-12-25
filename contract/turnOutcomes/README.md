# Why a turn ended, on the phone (SES-08)

| Folder | What | Ships |
| --- | --- | --- |
| `shared/turnOutcomes/` | `endingOf`: a turn's row and events as a cause. `sayEnding`: that cause in words. No React, request, clock or storage | yes |
| `mobile/src/turnOutcomes/` | `TurnEnd`, one row under a turn. It has no button | yes |
| `contract/turnOutcomes/` | A real store's rows with invented content, the mock, checks, two patches | **never** |

Read from the desktop at `89bc66d1`. No package and no new route.

## What a desktop sends

- A failed turn's row has `outcome: {code, label, detail}` on every read (`bridge/outcomes.py`, `store.transcript`). `Turn` in `shared/node/wire.ts` doesn't name it. **Only `code` (and an agent's id) is taken.** `detail` can be an exception's own text.
- **A stop isn't a failure there:** `status: "done"`, no outcome, and a `stopped` event.
- `delivered` says that a failed turn holds a whole answer, but **the desktop gives it to every result it has no pattern for**, an unknown exception or a long API error too. See "Answer or error".
- At `run` there is no row, only events. A desktop from before `outcomes.py` gives no reason either. Then the form of the error is read with `limits.py`'s own patterns, and the row says that it is a guess.
- The desktop's text for `interrupted` and `limit` says that the work resumes. In a chat that a paired device made, and for agents other than Claude, it doesn't. These words say "may", and only where it can. An origin that isn't known counts as a paired device's.

| Cause | When |
| --- | --- |
| The 16 codes | The desktop said so, or an event or the error's form did (`basis`) |
| `newer` | A code this app has no words for |
| `mixed` | Status "done" together with a reason for failing |
| `unsaid` | Failed, and nothing here tells why. Also a malformed `outcome` |
| `unseen` | Over, with no end on record, or a status word that is new |

Null: it runs, nobody knows yet (`unclear`), it ended well, or its row is still to come.

## Answer or error

Two different faults of the fold: it printed errors' own words (`error.message`, a failing `result`), and it did the same, in red, to a failed turn's real answer.

A failing result is an answer only if the agent had said the very same words before, as a `text` message of its own in that turn, they don't have an error's form, and the desktop gave no reason other than `delivered`. `delivered` alone isn't enough: without that proof the row says "Failed" and sends you to the desktop, and the words are left out.

| Record | Read as |
| --- | --- |
| `is_error: true`, or any other truthy value | Failing |
| No `is_error` on a failed row (desktops before `9e6a2f92` kept none) | Failing, so it needs the same proof |
| `is_error: false` with an error's form, on a failed row | Failing |
| `is_error: false`, and the row failed later | An answer |

`withoutFailures(turn, events)` takes the errors' words out of `error`, `retry`, `result` and the `text` copies the program makes of its errors. All that is drawn, selected, read out or opened from a search goes through it. `endingOf` gets the original events, and returns only codes, counts, flags and one of two agent names.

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

Not applied here. Take **one**:

```sh
patch -p1 < contract/turnOutcomes/wiring.patch             # on cf376d05 or c0d0e9a5, without #89
patch -p1 < contract/turnOutcomes/wiring-after-89.patch    # on cf376d05 with #89's patch in
```

| File | Edit |
| --- | --- |
| `shared/node/wire.ts` | `Turn` gets `runtime?` and `outcome?`. #90's `LimitTurn` still fits |
| `shared/sessions/session.ts` | `draw()` calls `endingOf`, and folds `withoutFailures(t, events)`. Status, code, state and the next turn's id join the key of the kept rows: without them a reason that comes without a new event is never drawn |
| `shared/sessions/fold.ts` | A last row `{ k: "end", key: "<turn>:end", turn, ending }`. **An error's own words are no longer drawn**, neither from `error` nor from a failed `result` |
| `mobile/src/controls/search.ts` | `safeSnippet` on a hit, `withoutFailures` in `readMessage`: the desktop's search also looks through failing results |
| `mobile/src/sessions/{rows,Transcript,ChatBody}.tsx` | The row, its context, and `extras.limitRow` |
| `shared/sessions/sessions.check.ts` | One allowed import |
| `mobile/package.json`, `mobile/scripts/check-production.mjs`, `mobile/src/dev/mock.tsx` | One `tsc`, two marks, the mock |
| `contract/turnOutcomes/session.check.ts` | New. It needs the edits, so it comes with them |

```ts
endingOf(turn: EndedTurn, events: readonly RunEvent[], o: { state: "live" | "lingering" | "over"; row: "desktop" | "phone"; next?: { prompt?; sent_by? } | null }): TurnEnding | null
endingContext(now: Pick<Snapshot, "link" | "access" | "cards" | "chat">, desktop: string, limitRow?: boolean): EndingContext
withoutFailures(turn: EndedTurn, events: readonly RunEvent[]): readonly RunEvent[]
safeSnippet(hit: { kind: string | null; snippet: string }): string
sayEnding(ending: TurnEnding, context: EndingContext): { title: string; text: string; next: string | null; tone: "quiet" | "care" | "bad" }
<TurnEnd ending={row.ending} context={context} />
```

- **#90:** set `extras.limitRow: true` where `ChatLimit` is mounted, and not before. Its `said` has to come from the turn's events or result, since no row holds an error's words any more.
- **#102:** in `draw()`, filter for the fold and give `endingOf` the original row: `const { turn: shown, events } = withoutRunDetails(t, joinLive(own, now))`, then `endingOf(t, events, …)` and `foldTurn(shown, withoutFailures(t, events), …)`. `sessions.check.ts` needs that import allowed too. **`readMessage` needs the same two filters**, and its prompt from `shown`: this patch puts in only `withoutFailures`, so until then a found message can show a device run's report. For a hit, `safeHit` first, then `safeSnippet` on what it returns.
- **#84:** SES-08 in `contract/parity/parity.json` still says "reduced". #62 changes it once the app uses this.
- **Order:** #89's own patch misses three places at `cf376d05`: its `tsc -p` in `mobile/package.json`, its two marks in `check-production.mjs`, and `import { withEvents }` in `mobile/src/dev/mock.tsx`. Add those by hand first; then `wiring-after-89.patch` fits. #94's patch goes with either and meets this one only in those same three files.

## Release

`"withEndings"` and `"Turns that ended every way"` are in `MOCK` of `check-production.mjs` with either patch. No release may hold either.

## Checks

```sh
node --test contract/turnOutcomes/turnOutcomes.check.ts       # and session.check.ts, once patched
tsc -p contract/turnOutcomes/tsconfig.json
python3 -B contract/turnOutcomes/real_outcomes.py <a checkout of 89bc66d1>      # compares; --write records
```

`real_outcomes.py` puts 22 invented turns through a real store in a temporary folder. Every process and connection raises.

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
- An error with no known form, which the program also sent as the agent's message, can't be told from the agent's words. Where the desktop gave a reason other than `delivered`, the copy is taken out all the same.
- A search hit doesn't say that its turn failed, so an error with no known form can show in the list's snippet. Opening it leaves the words out. Only the desktop can close this, by marking such a hit.
- Tool output is the transcript's own, and stays.
- `interrupted` is the desktop's own inference from a turn without an end. So the words are "most likely".
- An error's own words can only be read on the desktop. Text the agent wrote itself is the chat's and stays.
- VoiceOver isn't told of a new end by itself: `accessibilityLiveRegion` is Android's.
- The dashboard's buttons (sign in, update Claude Code) aren't here. The row says where they are.
