# Explain or translate a passage of an answer (SES-17)

Under a proven answer of an own chat stands one quiet row, "Explain or translate". It opens a page over the chat:
pick a part, pick the words, look at all that is sent, confirm once, read the answer. The desktop does the work.
The phone keeps, logs and copies nothing.

- `shared/chatAside/`: the rules. `said.ts` what counts as an answer, `passage.ts` the exact passage, `ask.ts` the reads and the one write, `words.ts` what is said.
- `mobile/src/chatAside/`: `ChatAsideHost` round a chat, `AskAside` under an answer, `AsidePage`.
- `contract/chatAside/`: the sample desktop's side, the checks, and the wiring as two patches for older bases. Never in a release.

## What the desktop does (89bc66d1, read in its code; no live desktop was asked)

`POST /node/api/chat/explain {session_id, text, context}` and `.../translate {..., target}`: multi_api.post, chat_aside.py.

| | |
|---|---|
| Access | `admin` only |
| 409, 403, 400, 404, 502 | Experimental off, that action off, empty or over 2,000 characters, no such chat, the call gave nothing |
| The call | Claude Haiku once, no tools, on the computer's default Claude login, whichever agent the chat uses. About 33,000 tokens by the desktop's own measure |
| Not checked there | whether the words are in the chat, who said them, and whose chat it is. So the phone settles that, twice |
| What stays there | a copy in Claude's own records (native.py), up to 200 characters of a failed reply in the bridge's error output, and the answer in memory until a restart |
| Context | 4,000 characters to explain; to translate one line, the first 600 |

The owner chose in this task to send, and to say on the review that a copy stays. The review also names the login and the possible cost.

## What can leave the phone

Only text that `saidIn` passed: a `text` event, whole, of a turn that says "done" with **no reason for failing**, whose every
result says `is_error: false`, with no error or stop, and that doesn't look like a program's error. The words around the passage come from the
same part of that same text. `saidIn` runs when the row is drawn, when the page opens, and right before the write, on the
desktop's rows as they are then.

**A turn marked done that also gives a reason for failing (#110)** can supply neither. Any value but a missing one or null
counts as a reason: a known code, an unknown one, an empty string, 0, `false`, a list.

As it was at c0d0e9a5, outside this folder. In the app all three are settled:

1. `Turn` in shared/node/wire.ts has no `outcome`, though rows keep it at runtime. At c0d0e9a5 nothing reads it, so such a turn is drawn as any other finished one.
2. The cache key in `draw()` (shared/sessions/session.ts) has neither status nor reason. A row that changes without a new event keeps its old rows, and an old `said`. Both patches add them.
3. #104's joint wiring puts `outcome?.code` in that key and calls only a non-empty text code a contradiction (`hasFailed`, `endingOf`). `{code: 7}` or `"crashed"` beside "done" passes there as a good end. The patch here puts the whole value in the key; the rest is #104's to decide.

An error without a known form, said as a message in a turn that ended well, can't be told from an answer. That limit is #104's too.

## The one write

`check` makes four reads: `node/info`, `experimental`, `aifeatures`, and the one turn of the chat. `propose` asks nobody and
freezes what will go out; the review draws that very object. `confirm` takes it once, reads all four again, and then sends one POST.
One is under way at a time. Leaving the app, forgetting or pairing anew ends everything open. After a lost reply the page says that it isn't known
whether it counted, and nothing is sent again.

## Wiring

**It is in the app**, as listed here, but `WithAside` is in `mobile/src/shell/ChatTools.tsx`, and `latest.ts` there gives it the lower access.
`mobile/src/shell/tools.check.ts` holds that together. Don't apply the patches: they are for older bases, and the key of the kept rows already has
the whole reason. The switch over Experimental is the sample desktop's own, so Laptop's is off until its switch in Settings is on.

`wiring.patch` fits c0d0e9a5. `wiring-with-siblings.patch` fits c0d0e9a5 with the folders of #72 cf2b4779, #89 8d948364,
#102 d6460089, #107 876281b0 and #104 b84d3d01, after `contract/turnOutcomes/wiring-with-siblings.patch`. Use one. `git apply` from the root.

1. `shared/sessions/fold.ts`: a `text` row gets `said?: Said`.
2. `shared/sessions/session.ts`, `draw()`: `said` from `saidIn(turn, own, row.text)`, where `own` is the **stored** events, never the live list, and only once the turn is over. With #107, only where `answer` is true as well.
3. `mobile/src/sessions/rows.tsx`: `<AskAside text={row.text} said={row.said} />` after the Markdown.
4. `mobile/src/shell/Chat.tsx`: `WithAside` makes the gate from the open chat's Snapshot. Its level is the lists' when that is lower.
5. `mobile/src/shell/App.tsx`: one `createChatAside({ link, blocksOf })` on the wrapped link, `aside.forget(id)` first in `fresh`, `WithAside` round `ChatBody`.
6. `mobile/package.json`: one more `tsc -p`. `check-production.mjs`: the marks `MockAside` and `Passages to ask about`. `dev/mock.tsx`: the sample chat and switches.
7. `shared/sessions/sessions.check.ts`: the allowed import, and one check of `said`.

No package, permission or native change.

## Never in a release

All of `contract/chatAside/`, reached from `mobile/src/dev/mock.tsx` alone. `check:production` has to find both marks in a development build and
neither in the Android or iOS release. It wasn't run here: it bundles, and that is #62's.

## On the emulator (Arda, sample desktops only)

1. Studio, "Passages to ask about". The row stands under the first and the last answer, and **not** under the ones that say done and failed, failed, or stopped.
2. First answer, first paragraph: tap "off", then "cent." Move the end one letter earlier: the full stop goes. "Writes that left this phone" in Settings still says None.
3. Look at what is sent. It shows Studio, the chat, the words, the text around them, the login and cost, and the kept copy. Confirm: one `chat/explain`. The reply's link and `<b>` are plain letters.
4. The list item with the family emoji: it is picked whole, and "− letter" never splits it. The Japanese item: one letter for each tap.
5. "The next explanation takes 15 seconds", then confirm: tap twice quickly (one write). Again, and press Home: on return the page is gone.
6. On the review, use the settings of a second desktop or the timed switch to lower Studio to Work: the page closes, or the yes is refused. No write.
7. "Lose the reply to the next explanation": "isn't known", no "Look again", one write.
8. "The first passage answer's turn says done and failed", then reopen the chat: its row is gone.
9. Laptop at Everything and with its Experimental features on, the same chat: the write says Laptop.
10. Android Back: review → words → parts → chat. TalkBack and a keyboard: the page's title is read first, all is reachable with the buttons alone, and no button's name holds words of the chat.
11. Text at 200 %, 320 dp wide, landscape, each theme. The recent apps list shows no words of the page (also on iPhone).

## Limits

- The desktop can't be told to stop a call. Closing the page only drops its answer.
- A change on the desktop between the last read and the write, some milliseconds, is caught by its own switches and access, not by the phone.
- The words are picked by part. A passage can't run over two paragraphs, table cells or list items.
- Not run here: React rendering, screen readers, the emulator, an iPhone, and a real desktop or model.
