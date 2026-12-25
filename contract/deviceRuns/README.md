# Device runs on the phone (TEAM-08, TEAM-09)

Read-only views of Rivendell device runs, for the shared Android and iPhone app. They make no request,
send nothing, and can't start, stop or retry a run. Desktop behaviour is read at `89bc66d1`.

| Folder | What |
|---|---|
| `shared/deviceRuns/` | Reads rows, turns and events the app already has. Pure. |
| `mobile/src/deviceRuns/` | `HostedRun`, `SentRuns`, `SendRunNote`. |
| `contract/deviceRuns/` | Recorder, recorded answers, dev-only mock, checks. |

## Two kinds of chat

| | Origin | Who may write | On the phone |
|---|---|---|---|
| Hosted: a teammate's run on this shared Mac | `device-run:<connection id>` | nobody, at any level | `HostedRun` in place of the chat, at `admin` on that very desktop |
| A copy of one, listed by another desktop | `mirror:<node id>`, with `mirror.origin` starting `device-run:` | nobody | `HostedRun`, which only says to look on the other desktop |
| A chat that asked for a run | any ordinary origin, "bridge" and null included | as before | the chat itself, plus `SentRuns` |

A title is never evidence. A hosted row's title is the first line of the asker's words, so it isn't shown.

## Where a state comes from

- **Hosted:** the `device` field of the chat's row in `GET sessions`, and whether `running` lists the chat.
  "Running" needs both a reading under 2 minutes old and that listing. Without an end on record it is
  otherwise "last seen" or "no end on record", also after a restart.
- **Asked for:** a `RunOnDevice` call in the chat. Sent and refused calls end alike in the record, so the
  app says "asked for", never "sent". The run's number and connection aren't recorded, nor that a Mac took it
  (that goes to Telegram only).
- **Came back:** a turn or steer with `sent_by: "mystical:device"`, or a queue row with
  `surface: "rivendell"` and the bridge's own first line. It has no number, so it is never matched to a call.

## Why no route is read

- `GET rivendell/devices` (admin) also returns each connection's address and a status text that can carry
  its token. The recorder shows a sample token coming through. Off macOS it also makes the desktop ask Rivendell.
- `GET sessions/<id>` of a hosted run returns the teammate's steps, which can hold `.env` values, already at `work`.
- There is no route for the runs a desktop sent out.

A safe status route would be a desktop change. None is assumed here.

## Wiring

The common guard is the app's. Nothing here patches it. These are the places it meets this folder:

1. **Guard:** `shared/node/rights.ts` `readOnly()` returns null for `device-run:…` at `admin`, so a composer is
   drawn. The desktop refuses every such turn. Origin or `mirror.origin` starting `device-run:` must be read-only
   at every level (`isHostedRun(row)`), with no draft, queue, upload, `run` or `sessions/<id>` read.
2. **List:** `shared/sessions/index.ts` `listed()` and `mobile/src/data/rows.ts` `chatsOf`: keep the raw row and call
   `hostedEntry(nodeId, row)`. When it isn't null, show its `title` and open `HostedRun`. Pass `contact` from that
   desktop's last `connect()` and list read, and `busy` as `chatId in running.status`, or null when unread.
   Give the sidebar nothing else of such a row: its branch and project aren't the app's to show or search.
3. **Opening by id** (link, pin, restored screen, found message, history): ask
   `chatAt(nodeId, chatId, lists)` before `sessions.session(…)`. Open only `"ordinary"`. `"hosted"` opens
   `HostedRun`. `"unknown"` shows `title` and opens nothing. Don't read `sessions/<id>` to find out. `lists` gives the
   raw rows of that one desktop: `GET sessions`, `session/brief` for a chat that isn't in it, and `history` when it was read.
   Keep `device`, `team` and `mirror` on them, null included: an adopted chat ("bridge") and Telegram's own (origin null)
   are ordinary only when the row itself says `device: null` and `team: null`. `history` doesn't say it, so there such a
   chat needs its brief. A chat this phone made
   (`shelf.own`) needs no row. If a page was read anyway, drop it when `isHostedRun(page.session)`.
   The list's age doesn't matter for this. It does for acting: that takes the desktop's own answer now.
4. **Chat:** in `shared/sessions/session.ts`, before `foldTurn`, pass the turn and its events through
   `withoutRunDetails`, after `joinLive`. It works before or after `withoutRunCommands` of `eventRows`. It also
   takes the request out of a recorded approval. Never pass `pending` cards through it: `sameCard` compares
   their words, and they must show all that is asked. Give the original
   turns to `sentRuns({ nodeId, chatId }, …, { queue, partial })` and draw `SentRuns` above the composer.
5. **Search:** in `mobile/src/controls/search.ts` and `Find.tsx`, pass every hit through `safeHit(hit, lists, from)` before
   it is stored. Null: leave it out. Draw, read out and copy only what it returns. With `withheld`, don't mark the search in
   it. Without `opens`, a tap does nothing, and the sidebar's hit must not fall back to opening the chat by its id.
   `from` is the hit's turn or steer when that chat is loaded; without it, words cut out of the middle of a sent
   message are withheld, whoever sent it.
   Any other filter for a snippet comes after `safeHit`, never before it, and works on what it returned:
   `const safe = safeHit(h, lists, from); if (!safe) continue; const snippet = safe.withheld ? safe.snippet : safeSnippet(safe);`
   (`safeSnippet` is `turnOutcomes`'). Keep `opens` and `withheld` from `safe`.
   **Found message** (`readMessage`): drop the page when `isHostedRun(page.session)`, and pass its turn and that turn's events
   through `withoutRunDetails` before building the parts. `safePrompt(turn)` says who a prompt is from: a report isn't "You asked".
6. **Queue:** `withoutReport(row)` is for drawing only. Move, edit and remove need the original row.
7. **Approval card:** `<SendRunNote card desktop />` above the buttons of a permission card. It adds no answer.
8. **Key by desktop and chat**, `(chatId, nodeId)`, everywhere. Two desktops can use one id, and two
   connections one name. Only the connection's id is in a row.

`team:` origins (received shares) are a separate feature with their own view.

## Mock and release

`addDeviceRuns(world)` puts the invented runs on the mock desktops: call it in `mobile/src/dev/mock.tsx` only.
Add `"MockDeviceRuns"` and `"Check the basket on a real screen"` to `MOCK` in `mobile/scripts/check-production.mjs`,
so a release that contains them fails. Add `tsc -p ../contract/deviceRuns/tsconfig.json` to `check` in `mobile/package.json`.

## Checks

    node --test contract/deviceRuns/deviceRuns.check.ts
    python3 -B contract/deviceRuns/real_answers.py <a checkout of 89bc66d1>      # compare; --write records

The recorder runs the desktop's own code on invented runs in a temp folder. A connection to anywhere raises.

## On an emulator, with the mock

1. Studio, chat list: five "A teammate's device run · shop #81" rows, and no asker's words. Open each: running, finished,
   failed, stopped, cancelled. No composer. Android Back returns to the list.
2. Laptop: its copy of Studio's run is never shown as running, and its own run under an id that Studio also uses shows no
   details, because the phone has `work` there.
3. Studio, "Check the basket on a real screen": the row above the composer opens the page. Back closes only the page.
   The chat stays writable.
4. Search `MockDeviceRuns-private`: nothing from a hosted run, and no report's words. Those words must appear on no screen,
   in no label a screen reader says, and in nothing copied. The approval in "Check the basket…" reads "Allowed: a test on a shared Mac".
5. Lower the phone's access, unpair it, and take Studio offline while a run is open: the first two hide it, the last keeps it with its
   age and "doesn't answer".
6. Background the app for over 2 minutes: "Running" is gone until the list is read again.
7. Largest text, 320 dp, a light and a dark theme, TalkBack and VoiceOver: nothing cut, the page's title gets focus.
8. `opened` of every `MockDeviceRuns` is empty after all of this.

## Limits

- An agent's own answer may quote a report. That is the chat's text, and stays.
- In a chat that isn't loaded, a hit in the middle of any long sent message is withheld, also a person's own.
- The desktop's list leaves out archived chats, those idle for 30 days, and helpers. Hits in them can't be placed
  unless `history` has the row, and don't open.
- An origin a newer desktop adds can't be placed until `ORDINARY` in `guard.ts` has it.
- A copy of another machine's Telegram chat can't be placed: "no origin" and "not said" are both null there.
- An ACP agent names tools in its own words. A title that doesn't start with the tool's name isn't recognised.
- A denied run can still read "The request broke off. A run may still have been sent": the approval and the call share no id.
- When a hosted run ended isn't in its row.
