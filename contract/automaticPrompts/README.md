# Prompts that Mystical sends by itself

`shared/automaticPrompts` says what a person reads of them on the phone. The dashboard's rule is `lib/sender.ts` and `Transcript.tsx` at cc07d702.

| Prompt | Dashboard | Phone |
| --- | --- | --- |
| A task's first (`mystical:butler`, "started task #n") | One line, the title. Opens to the whole prompt, as plain text | A shut card with the title. Opens to the brief as Markdown, with Original. The standing orders, the line about the machine or worktree and the limits are left out |
| Passed on by the Butler (a turn or a message in one) | One line, or your own bubble in a running turn | A shut card, all of the message behind it |
| A check-in (`mystical:butler-follow`) | Not drawn as a turn's prompt | Not drawn, nor as a message in a turn |
| Goes on after a restart or a limit (often with no sender) | A seam, or one line | One line. Known by the whole text only |
| Checks, waits, automations and the like | One line that opens | A shut card that opens |
| Yours | Your bubble | As before, whatever it quotes |

A brief can quote the orders, so the last block counts. With no block the brief's end isn't known: the card has only the title and says so.

## Nobody on record

Messages from before 2026-12-23, and copies of them, have no sender. `named` (unnamed.ts) reads them by the desktop's own rule (`bridge/prompt_visible.py` at 425b5740), with what the chat's row says. A copy of another machine's chat says in a list what it copies (`mirror.origin`, `butler_of`), and in its page only within `node`, the desktop's own notes as text. Of those the open chat keeps which machine it is, and nothing else.

| Message | Phone |
| --- | --- |
| Opens a chat whose row says it is a Butler's task | As the task's card |
| Opens any other chat and ends with the whole of the standing orders | The words before them, "not all of it is shown", from nobody |
| A whole check-in | Left out in a Butler's chat. Elsewhere a line that its words aren't shown |
| A device run's first line, a whole nudge | As one with its sender |
| The same with words of one's own behind it, or with a person's name | Whole |

A person can have pasted exactly the orders at the end of a chat's first message, or a whole check-in. Without a sender that can't be told from Mystical's, so those words are left out too.

## Search

In an open chat the turn's row decides, and for a turn that isn't read its sender: `Snapshot.senders` has turn ids and senders, never a prompt.

A desktop at 425b5740 (provisional) looks only through what a person may read. Both routes then answer `visible: 1`, and each hit names its `origin` and `region`. `SearchHit.source` has them only if all of it goes together: `visible` is the number 1, both words are known and fit each other, the kind and the `seq`. It settles a hit in a chat or a turn that isn't read, unless it goes against what is known here.

| `origin` | Phone |
| --- | --- |
| `person`, `paired` | Shown. "Asked" or "Added", and "You asked" only where the turn's own sender is known to be a person |
| `butler` | Shown, as Mystical's |
| `device` | No result, whatever else the answer says. 01f52317 still sent it, 425b5740 doesn't |
| `mystical`, `unknown`, or not all of it fits | As from an older desktop. A device run's report that came by an older machine can carry either name |
| `unknown`, and it begins as only Mystical writes (a check-in that names a task, a spin-off that stopped, a nudge) or is a check-in's end | No result, in any chat |
| `agent` | An answer: shared/turnOutcomes decides, since a hit doesn't say how its turn ended |

An older desktop's hit has no sender and no place in the prompt. There `sift` goes by the chat's own row and the 80 letters round the words. A copy's row doesn't say that it is a Butler's. So a hit that begins as only Mystical writes, or with what a moved chat brought along, is listed without its words in any chat, and the message settles it once it is opened. A person's own message that begins that way waits too.

`copies-cc07d702.json` and `copies-56632e26.json` have such chats, with a person's words beside a check-in's. Both desktops answer a search over all chats with one hit for each chat, its newest that they may name. Where cc07d702's is a check-in, a person's older words in that chat aren't in its answer: Find in that chat has them. 56632e26 is a historical sample: cf0b8565 took its place, and nothing here was checked against that one. It also sends `title_visible`, which this phone doesn't read: it gives no leave to show anything.

What the row and the letters can't settle:

- Words in the middle of a check-in, such as a task's brief, still list the Butler's chat, with the words held back.
- The desktop sends one hit for a chat, the newest. When that one is hidden, an older one that could be shown never comes.
- A person's paste of 80 or more of the orders' letters before the words, in a task's chat that isn't open, counts as the orders.

A chat without a name gets the first 60 letters of its first message. `safeTitle` holds such a name back beside a hit when it starts as Mystical's own text does. A name that a model made of a hidden message can't be told from another: that needs the desktop.

`python3 -B contract/butlerActivity/real_butler.py <a checkout at cc07d702>` compares the samples with that desktop, and `... <a checkout at 425b5740> --visible` compares `visible.json`. With `--copies` and a checkout at cc07d702 or 56632e26 it compares `copies-*.json`.
