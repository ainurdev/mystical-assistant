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

The desktop's hit has no sender and no place in the prompt. In an open chat the turn's row decides, and for a turn that isn't read its sender: `Snapshot.senders` has turn ids and senders, never a prompt. Elsewhere `sift` goes by the chat's own row and the 80 letters round the words. What that can't settle:

- Words in the middle of a check-in, such as a task's brief, still list the Butler's chat, with the words held back.
- The desktop sends one hit for a chat, the newest. When that one is hidden, an older one that could be shown never comes.
- A person's paste of 80 or more of the orders' letters before the words, in a task's chat that isn't open, counts as the orders.

All three need `bridge/chat_search.py` (`search`, `in_chat`; routes `chats-search`, `chat-search` in `bridge/multi_api.py`) to look through the shown part of a prompt before it picks the newest, and to send `sent_by`.

`python3 -B contract/butlerActivity/real_butler.py <a checkout at cc07d702>` compares the samples with that desktop.
