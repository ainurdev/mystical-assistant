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
| A chat that asked for a run | any ordinary origin | as before | the chat itself, plus `SentRuns` |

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
3. **Opening by id** (link, notification, history) with no row: get the list first. If a page was read
   anyway, check `session.origin` with `isHostedRun` before storing or drawing it, and drop it.
4. **Chat:** in `shared/sessions/session.ts`, before `foldTurn`, pass the turn and its events through
   `withoutRunDetails`. It works before or after `withoutRunCommands` of `eventRows`. Give the original
   turns to `sentRuns({ nodeId, chatId }, …, { queue, partial })` and draw `SentRuns` above the composer.
5. **Search and found messages:** `mobile/src/controls/search.ts`, `Find.tsx`: `safeHit(hit, nodeId, row, returned)`
   drops hosted hits. `safePrompt(turn)` says who a prompt is from: a report isn't "You asked".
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
4. Search `MockDeviceRuns-private`: nothing from a hosted run, and no report's words. Those words must appear on no screen.
5. Lower the phone's access, unpair it, and take Studio offline while a run is open: the first two hide it, the last keeps it with its
   age and "doesn't answer".
6. Background the app for over 2 minutes: "Running" is gone until the list is read again.
7. Largest text, 320 dp, a light and a dark theme, TalkBack and VoiceOver: nothing cut, the page's title gets focus.
8. `opened` of every `MockDeviceRuns` is empty after all of this.

## Limits

- An agent's own answer may quote a report. That is the chat's text, and stays.
- A search hit deep inside a report can't be told apart while its chat is unread.
- A permission event in the chat's history keeps the request's text.
- When a hosted run ended isn't in its row.
