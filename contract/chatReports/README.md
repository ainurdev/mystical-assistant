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
| `GET chat-report` needs `admin` and Experimental, and answers `{text}`. No version, no date | Calls it "Today's file, not the recorded report", always |
| It stops at 400,000 characters and doesn't say so | Says that it may go on |
| **Asked by `session`, it takes the project the chat is in at that moment.** After a move that is another project's file, with a 200. Asked by `project`, it takes the one that is named | Asks by the project the person was shown |
| **An event of a moved chat looks like any other.** Its path, name and size don't say in which project it was shown | Can't tell, and says so before the choice |
| In a copy of a third machine's chat it reads this machine's file, also with a 200 | Doesn't ask, and says why |
| A path counts from the main checkout. A worktree elsewhere gives `../…`, which is always a 404 | Doesn't ask, and says why |
| A plan keeps its first 8,000 characters | Says so at that length |

The size on record proves nothing: another file can have it too.

## Today's file: what is known when

| When | What is established |
| --- | --- |
| Before the press, nothing asked | This phone's last picture of the chat: desktop, project, folder, access. That the chat works in its project's own folder, and that the event names a plain relative text file. **Not** where the report was written, whether the chat was moved earlier, or whether the file exists |
| On screen before the press | Desktop, project, "Main checkout", the relative path, and that it may be a different file even with the same name and size |
| After the press, before the file is asked for | Fresh from that desktop: still admin (`session/brief`), the same chat, project and folder, run by that desktop, and this very event in it (`sessions/<chat>?tail=1&before=<seq + 1>`, the report's own turn) |
| The request | `chat-report?project=…&path=…`. The project is in the request, so a chat that moves right then changes nothing |
| After it | The same two questions again. Any difference and the text is thrown away |

Anything that doesn't fit before the read stops it: no file is asked for. One yes is one read. After the background, an error or a change there is a new choice to look at first.

It is read only for a chat in its project's own folder. In a worktree, a project outside the projects folder or a chat without code, the file stays on the desktop, and the row says so.

## Wiring, for #62

The patches hold every edit outside these folders and are **not applied here**. Take one of the two, on `9dc919f6` with the folders of #89 (`8d948364`) and #92 (`3b82b95c`):

```sh
git apply contract/eventRows/wiring.patch
git apply contract/chatReports/wiring.patch                # without #94

git apply contract/eventRows/wiring.patch
git apply contract/backgroundControls/wiring.patch         # #94, 85aa8b3f
git apply contract/chatReports/wiring-after-94.patch
```

With #94 both sides stay: its `background` slot and `WithBackground`, and inside that `WithReports` and `detail`. Its slot draws #89's row without `detail`, which is right: a background row has none.

| File | Edit |
| --- | --- |
| `shared/eventRows/read.ts`, `rows.ts` | A report and a proposal row carry their `event`, as slot rows do |
| `mobile/src/eventRows/EventRowView.tsx` | `detail?: (row) => ReactNode`: what is behind an open row, in place of its own texts. Null leaves them |
| `mobile/src/sessions/rows.tsx`, `Transcript.tsx`, `ChatBody.tsx` | `detail` handed down |
| `mobile/src/shell/Chat.tsx`, `App.tsx` | `WithReports` round `ChatBody`, `reports.forget(id)` in `fresh`, the renderer |
| `mobile/src/dev/mock.tsx`, `mobile/package.json`, `mobile/scripts/check-production.mjs` | The mock, one more `tsc`, two marks that no release may hold: `MockReports`, `Reports, kept and not` |

#86's `wiring.patch` edits the last three lists too. Take both sides.

```tsx
const reports = createReports({ link });                      // one for the app, over the ruleless link
const drawText: RenderText = (text) => <MarkdownText text={text} />;     // outside render

<ChatReports reports={reports} nodeId={…} chatId={…} desktop="Studio" renderText={drawText}
  gate={gateOf({ access: now.access, level: now.desktop?.rights.level, chat: now.chat })}>
  <ChatBody … extras={{ ...own, events: { slots, onOpenChat, detail: recordDetail } }} />
</ChatReports>
```

- `reports.forget(id)` with every pairing and unpairing; `null` for all.
- `chat` needs `cwd` and `work_cwd`, which the desktop sends (`PlacedChat`). Without `cwd` no file is offered.
- `session/brief` and the page bring the chat's whole row, its deny rules (`disabled_tools`) too. Only id, project, folders, machine, origin and the one event are looked at, and nothing is kept. Use the link behind `ruleless`, as above.

### The renderer

`renderText(text: string) => ReactNode` draws Markdown that is already here. Meant for `MarkdownText` of #92 (`3b82b95c`), of whose props only `text` is used. Without one, or when it throws, the same words are drawn plain, with headings and code.

- Outside code blocks no picture and no link in Markdown form reaches it: `[log](https://…)` is `log (https://…)`, a picture `[Picture: …]`. So #66's `Markdown`, which opens links, would have none to open either. Still don't give it one that turns bare addresses into links or runs HTML.
- A text comes in pieces, by heading or about 3,000 characters, at most 150 lines, so #92's limit of 300 blocks isn't met. A code block or a table that is cut goes on as one.
- A link to a definition further down (`[a][1]`) stays as written.
- Drawn views (`drawView`) aren't passed: #80 owns those. #92 then lists their rows.

## What it promises

- **One yes, one read.** Opening a chat, a row, the recorded copy or the choice asks for nothing. No second try by itself. All five questions are `GET`s about this chat and this file.
- **No other way in.** The path is the event's own, never typed, and shown before it is asked for. One that can't be shown as it is isn't offered. No writing, commenting or answering: a plan is answered in the chat.
- **Nothing old stays.** Another access, project or folder, leaving the chat or unpairing closes the page and throws a late answer away. The background drops a file that was read, and the choice stands there again. A recorded copy stays open over the background, like the chat it belongs to.
- **Nothing kept or logged.** A file is in memory while its page is open.
- **Keys and passwords** are hidden by #89's rules, copied into `text.ts`, so the page doesn't show what the row hid. One written as a plain word isn't found. Once both are in a tree, export them from `shared/eventRows/text.ts` and drop the copy.
- **Android's Back** closes the contents, then the page.

## What it can't do

- **Whether today's file is the report's file can't be known** when the chat was moved before this phone opened it. That is why it is a choice with a warning, and never called the report. Only the desktop could record a project and a hash with the event.
- **The report's turn crosses the network again**, up to the report, twice with each read: there is no smaller answer that holds one event.
- A report that only came live has no place in the chat yet. It is looked for in the last turn. When another turn began since, or two are alike, no file is shown until the chat is opened again.
- A report of the owner's own chats without a copy can't be read at `work` or `run`.
- A chat moved to another folder has that folder's path rewritten in its events, so its copy can have another size and is then said to be perhaps incomplete. An event that was rewritten since this phone read it no longer fits, and no file is shown.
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
2. "No copy, and changed since": **Look for today's file**. The page names Studio, the project, Main checkout and `docs/kiln.md`, and warns. Nothing was asked yet. **Read today's file**: 681 B then, 706 B now. "No copy, the same size" says that this proves nothing.
3. "A copy that lost its end": both the copy and the file, and the way between them.
4. "Its file is gone", the worktree, "Names no text file" and the malformed one: each says why, and the chat goes on.
5. With a file open: Home, wait, come back. The text is gone and the choice stands there again. "Writes that left this phone" stays at None.
6. With a page open, lower Studio to Work with the 15 seconds switch: the page closes, and rows without a copy say that the access doesn't include it.
7. Take the phone off Studio's list with a page open: it closes.
8. "Studio doesn't answer", then read a file: it says so, with the choice under it.
9. The plans at the end: formatted, no button that answers. The second says that the desktop keeps 8,000 characters.
10. Press the address in a report: nothing happens. No request leaves for a picture.
11. TalkBack: the page's title is read first, then where the text is from. A keyboard: Tab, Enter and Escape or Back.
12. A dark and a light theme, 200% text, 320 wide.
13. `npm run check:production`: both marks are in the development build and in no release.

## Pins

Desktop `89bc66d1`; base #68 `d256b929`; joined with #62 `9dc919f6`, #89 `8d948364`, #92 `3b82b95c`, and once more with #94 `85aa8b3f`; read, not joined: #66 `c80bbf19`, #71 `50adfb5f`, #84 `cdb17151`, #85 `570c78f6`.
