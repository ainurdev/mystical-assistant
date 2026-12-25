# A chat's reports and plans, whole, on the phone

What is behind an open report or plan row of #89: the text, formatted, and where it comes from. The rows, their titles and outcomes stay #89's.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/chatReports/` | What is on record, the one read of a file, the text cut into pieces, the words. No React, nothing stored | yes |
| `mobile/src/chatReports/` | `ChatReports` round the chat, `recordDetail` for a row. From the app it uses only `../sidebar` and `shared/chatReports` | yes |
| `contract/chatReports/` | The desktop's own answers, the mock, the check, `wiring.patch` | **never** |

Read from the desktop at `89bc66d1`. No package and no desktop change is needed.

## What the desktop does

`answers.json` has what its own code recorded and answered, with invented files.

| Fact | So the phone |
| --- | --- |
| A report event has a `snapshot` only in a Butler's task and in a chat that another device made, this phone's own included, and only up to 256 KB of UTF-8 | Shows that copy when there is one, and asks for no file |
| `GET chat-report` needs `admin` and Experimental, and answers `{text}`. No version, no date | Calls it "The file as it is now, not the recorded report", always |
| It stops at 400,000 characters and doesn't say so | Says that it may go on |
| **It looks the path up in the project the chat is in now.** After a chat moved, `docs/kiln.md` is the other project's file, with a 200 | Asks `GET session/brief` after the file came, and shows nothing unless project, folder and machine are as this phone knew them |
| In a copy of a third machine's chat it reads this machine's file, also with a 200 | Doesn't ask, and says why |
| A path counts from the main checkout. A worktree elsewhere gives `../…`, which is always a 404 | Doesn't ask, and says why |
| A plan keeps its first 8,000 characters | Says so at that length |

The size on record is the only thing to compare with. Another size is said: changed since, or another file. The same size "doesn't prove that it's unchanged".

## Wiring, for #62

`wiring.patch` holds every edit outside these folders and is **not applied here**. It fits `9dc919f6` with #89's folders and its `wiring.patch`, and #92's folders:

```sh
git apply contract/eventRows/wiring.patch && git apply contract/chatReports/wiring.patch
```

| File | Edit |
| --- | --- |
| `shared/eventRows/read.ts`, `rows.ts` | A report and a proposal row carry their `event`, as slot rows do |
| `mobile/src/eventRows/EventRowView.tsx` | `detail?: (row) => ReactNode`: what is behind an open row, in place of its own texts. Null leaves them |
| `mobile/src/sessions/rows.tsx`, `Transcript.tsx`, `ChatBody.tsx` | `detail` handed down |
| `mobile/src/shell/Chat.tsx`, `App.tsx` | `WithReports` round `ChatBody`, `reports.forget(id)` in `fresh`, the renderer |
| `mobile/src/dev/mock.tsx`, `mobile/package.json`, `mobile/scripts/check-production.mjs` | The mock, one more `tsc`, two marks that no release may hold: `MockReports`, `Reports, kept and not` |

After #86's `wiring.patch` the last three lists clash, as #89's do. Take both sides.

```tsx
const reports = createReports({ link });                      // one for the app, over the ruleless link
const drawText: RenderText = (text) => <MarkdownText text={text} />;     // outside render

<ChatReports reports={reports} nodeId={…} chatId={…} desktop="Studio" renderText={drawText}
  gate={gateOf({ access: now.access, level: now.desktop?.rights.level, chat: now.chat })}>
  <ChatBody … extras={{ ...own, events: { slots, onOpenChat, detail: recordDetail } }} />
</ChatReports>
```

- `reports.forget(id)` with every pairing and unpairing; `null` for all.
- `chat` needs `cwd`, which the desktop sends (`PlacedChat`). Without it only the project is compared.
- `session/brief` brings the chat's whole row, its deny rules (`disabled_tools`) too. Only id, project, folder and machine are looked at, and nothing is kept. Use the link behind `ruleless`, as above.

### The renderer

`renderText(text: string) => ReactNode` draws Markdown that is already here. Meant for `MarkdownText` of #92 (`4aaf59ec`), of whose props only `text` is used. Without one, or when it throws, the same words are drawn plain, with headings and code.

- Outside code blocks no picture and no link in Markdown form reaches it: `[log](https://…)` is `log (https://…)`, a picture `[Picture: …]`. So #66's `Markdown`, which opens links, would have none to open either. Still don't give it one that turns bare addresses into links or runs HTML.
- A text comes in pieces, by heading or about 3,000 characters, at most 150 lines, so #92's limit of 300 blocks isn't met. A code block or a table that is cut goes on as one.
- A link to a definition further down (`[a][1]`) stays as written.
- Drawn views (`drawView`) aren't passed: #80 owns those. #92 then lists their rows.

## What it promises

- **One press, one read.** Opening a chat, a row, or the recorded copy asks for nothing. No second try by itself, no other route.
- **No other way in.** The path is the event's own, never typed, never drawn: a row shows the file's name. No writing, commenting or answering: a plan is answered in the chat.
- **Nothing old stays.** Another access, project or folder, leaving the chat or unpairing closes the page and throws a late answer away. The background drops a file that was read, and "Read it again" is a button. A recorded copy stays open over the background, like the chat it belongs to.
- **Nothing kept or logged.** A file is in memory while its page is open.
- **Keys and passwords** are hidden by #89's rules, copied into `text.ts`, so the page doesn't show what the row hid. One written as a plain word isn't found. Once both are in a tree, export them from `shared/eventRows/text.ts` and drop the copy.
- **Android's Back** closes the contents, then the page.

## What it can't do

- **A chat that was moved before this phone opened it** can't be told: the desktop then confirms the new place. Only the size, and the project named above the text, hint at another file. It needs a desktop change: a hash of the file, and the folder, in the event.
- A report of the owner's own chats without a copy can't be read at `work` or `run`.
- A chat moved to another folder has that folder's path rewritten in its events, so its copy can have another size and is then said to be perhaps incomplete.
- The steps of a chat's plan (`plan` events) have no longer text in the event. They stay #89's row.
- A jump in the contents starts the list at that heading. What is before it is under "Back to the beginning".

## Coverage

TOOL-01, the `report` event, and SEC-01 in part, the plan that waits for a yes (`ExitPlanMode`). The parity record (#84, `GET chat-report`) is #62's to change once the app uses this.

## Checks

```sh
node --test contract/chatReports/chatReports.check.ts            # Node 24, or 22 with type stripping
tsc -p contract/chatReports/tsconfig.json
python3 -B contract/chatReports/real_answers.py <a checkout at 89bc66d1>      # --write to renew the record
```

## On an emulator, for #62

None of this ran on a device. With the patch and the mock, in Studio, "Reports, kept and not":

1. "With its copy": the text is right in the row. "Long, with its copy": **Read the report**, **Contents**, a heading far down, then Back twice. The chat is where it was.
2. "No copy, and changed since": **Read the file as it is now**. The page says 681 B then and 706 B now. "No copy, the same size" says that this proves nothing.
3. "A copy that lost its end": both the copy and the file, and the way between them.
4. "Its file is gone", the worktree, "Names no text file" and the malformed one: each says why, and the chat goes on.
5. With a file open: Home, wait, come back. The text is gone and **Read it again** is there. "Writes that left this phone" stays at None.
6. With a page open, lower Studio to Work with the 15 seconds switch: the page closes, and rows without a copy say that the access doesn't include it.
7. Take the phone off Studio's list with a page open: it closes.
8. "Studio doesn't answer", then read a file: it says so, with **Try again**.
9. The plans at the end: formatted, no button that answers. The second says that the desktop keeps 8,000 characters.
10. Press the address in a report: nothing happens. No request leaves for a picture.
11. TalkBack: the page's title is read first, then where the text is from. A keyboard: Tab, Enter and Escape or Back.
12. A dark and a light theme, 200% text, 320 wide.
13. `npm run check:production`: both marks are in the development build and in no release.

## Pins

Desktop `89bc66d1`; base #68 `d256b929`; joined with #62 `9dc919f6`, #89 `205b79bf` and #92 `4aaf59ec`; read, not joined: #66 `c80bbf19`, #71 `50adfb5f`, #84 `cdb17151`, #85 `570c78f6`.
