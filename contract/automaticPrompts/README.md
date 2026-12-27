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

## Search

In an open chat the turn's row decides, and for a turn that isn't read its sender: `Snapshot.senders` has turn ids and senders, never a prompt.

A desktop at 01f52317 (provisional) looks only through what a person may read. Both routes then answer `visible: 1`, and each hit names its `origin` and `region`. `SearchHit.source` has them only if all of it goes together: `visible` is the number 1, both words are known and fit each other, the kind and the `seq`. It settles a hit in a chat or a turn that isn't read, unless it goes against what is known here.

| `origin` | Phone |
| --- | --- |
| `person`, `paired` | Shown. "Asked" or "Added", and "You asked" only where the turn's own sender is known to be a person |
| `butler` | Shown, as Mystical's |
| `device` | No result, whatever else the answer says |
| `mystical`, `unknown`, or not all of it fits | As from an older desktop. A device run's report that came by an older machine can carry either name |
| `agent` | An answer: shared/turnOutcomes decides, since a hit doesn't say how its turn ended |

An older desktop's hit has no sender and no place in the prompt. There `sift` goes by the chat's own row and the 80 letters round the words. What that can't settle:

- Words in the middle of a check-in, such as a task's brief, still list the Butler's chat, with the words held back.
- The desktop sends one hit for a chat, the newest. When that one is hidden, an older one that could be shown never comes.
- A person's paste of 80 or more of the orders' letters before the words, in a task's chat that isn't open, counts as the orders.

A chat without a name gets the first 60 letters of its first message. `safeTitle` holds such a name back beside a hit when it starts as Mystical's own text does. A name that a model made of a hidden message can't be told from another: that needs the desktop.

`python3 -B contract/butlerActivity/real_butler.py <a checkout at cc07d702>` compares the samples with that desktop, and `... <a checkout at 01f52317> --visible` compares `visible.json`.
