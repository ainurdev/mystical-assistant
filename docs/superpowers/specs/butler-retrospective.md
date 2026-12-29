# Butler Retrospective

## Current behavior · 2026-12-18

On a board with about 130 sessions, completed tasks took every place on the card.
The old request gave the Butler only the opening lines of 40 replies. It had no
way to see a later answer. The independent review below replaces that generation
flow and the old composition tool. The original interaction design is retained
below for reference.

**Start** takes a snapshot on the Butler’s machine. Real child questions and
permissions, due reminders and saved drafts are available immediately. Routine
task changes, completed work and guesses about what the user read get no slots.
Untouched questions from earlier cards go back through review. A user who still
has an old card open can dismiss it and start a fresh review.

**Scope** covers the Butler chat and the task sessions still linked to that board.
The default begins at the creation time of the last submitted, completed review.
The first review reads the whole history, including after an old-style recap.
The day scope covers the previous 24 hours. Everything open reads all available
history again. Previous answers, deferred items and live cards inform all scopes.

**Review** runs separately from the chat on the Butler’s provider and account.
Claude gets a tool-free call. Other providers use the Council’s read-only runner
with requests denied. Each reads an isolated directory and receives the journal
as data. Nothing runs automatically at boot. Long histories take several calls.

- Read the words of both sides in time order, including mid-turn messages, card
  outcomes and task notes. Exclude thinking, tool logs and prior review instructions.
  Split by encoded size and split oversized messages without losing the tail.
- Find human actions, promises, decisions, open questions, concrete improvements
  and evidence of resolution. Verify quotes against their message. Keep short
  replies and card outcomes for the next pass even when the first reader misses them.
- Check across chats for acknowledgements, answers, declined work and actual
  results. A promise to test leaves a result outstanding. A user assigning work
  to the agent creates no obligation for the user. If the evidence itself spans
  windows, bring the strongest unresolved questions into the next window so
  later replies can close them. A question left behind by a stopped job can
  supply evidence, but only a real pending card can send an answer to a job.
  A response with no valid sources shows an incomplete review and allows retry.
- Prefer zero to five questions. Limit generated questions to ten, including at
  most two opt-in improvements after the unresolved work. The overall card still
  holds at most 60 items. Only the bridge can bind a source or a live permission.

**Stop review** sends the review id to `POST butler/retro/stop` through the same
routes as Start, including the node port. Stop keeps the saved items. Dismiss
and early submission also cancel the worker. A stopped, failed or interrupted
review doesn't advance the next review's starting point. Only a worker that
still owns a building card can publish questions. The Butler receives a message
only on submission and can read the saved answers with `butler_retro_result`.

**Submit and Dismiss from a device that may be behind** (a phone) go to `butler/retro/send` and
`butler/retro/drop`, with the `butler`, `id` and `exact` that `GET butler/retro` gave. `exact` covers every
item and draft; without it on the view, this machine is older or the device may not. Whatever moved
since is refused before anything goes out, and the same submit sent again returns its first receipt
(`bridge/retro_replies.py`). Its pictures go as they were added, in copies made before the retro is
closed, or nothing goes (`bridge/retro_pictures.py`); `pictures` on the view says this machine does that. RETRY on the queued message sends
those same pictures again, or nothing, and says why. `butler/retro/submit` and `dismiss` still act on the open retro, for this
machine's own screens. Either way a card is answered only while it is the very one the item shows, and
through the node port only by a device that may answer that task.
A paired device's Retro that has to wait starts only in the folder, on the branch and with the access it was sent with, else it fails and says why
(`bridge/retro_hold.py`); `delivery` on the receipt and on the view says how far its message got:
`delivered` is that the agent's process was given it, not that the model read it.

Code lives in `bridge/retro.py` and `bridge/retro_review.py`. The two web clients
poll the same draft. Telegram keeps the existing ready notification. Tests in
`tests/test_retro.py` and `tests/test_retro_node.py` use scripted model replies.

## Original design and first implementation (historical)

## Why

A Butler that runs 100+ tasks talks a lot. What it finished, what failed while you were away, which
questions wait on you and which decisions only you can make scroll past in its chat, and its own memory
gets compacted, so asking it "what did I miss?" misses things too. A broader design that keeps the
Butler's for-you replies from getting lost (`.mystical/drafts/butler-for-you/`, directions A to E) is
still being discussed. The Retrospective is the stopgap until then. It must fit beside those directions:
it uses the same verbs (Done, Later, Reply), the same reason line, and the same decisions ledger.

Picked on 2026-12-17 from four variations (design board `butler-retro`): **C, one item at a time**,
then changed in three rounds:
- the step strip is grouped by section;
- a pick doesn't move on by itself;
- the reply box is always open;
- content is copied into the step;
- the Butler sets each step's answer type;
- the recommended preset comes first.

UX record: `catch-up-retro-triage-card`.

## The flow

1. **Ask.** A **↺ Retro** button on the Butler board's header opens a confirmation:
   - the range, one of: since your last retro (the default; on the first retro, since the Butler
     started), the last 24 hours, or everything open;
   - one line of what the bridge already counts (tasks moved, cards open, replies since your last message);
   - Cancel, or **Build the retro**.

   Typing `/retro` in the composer opens the same confirmation.
2. **Build.** The bridge reads the facts from its DB (below) at once. If there are none, the card says
   "Nothing new since …" and no Butler turn runs. Otherwise:
   - the retro row is created as `building`, with one item per fact;
   - a `retro` event lands in the Butler chat, where the card renders;
   - one Butler turn is queued, at the user's priority, with the facts as JSON.

   The Butler answers with `butler_retro` (below). Its items replace or extend the fact items, and the
   retro becomes `ready`.

   While it builds, the card shows the fact items, which can already be answered, and a line saying the
   Butler is weighing them. If the Butler's turn ends without calling the tool, the retro goes `ready`
   with the facts alone, and a note says so.
3. **Answer, one item at a time** (the card below). Every change is saved on the bridge as it is made
   (`retro/item`), so the dashboard, the Mini App and Telegram edit the same draft.
4. **Submit** sends one message to the Butler as the user, as a normal turn, with:
   - grouped text it can read: decisions, answers, done, seen, later, replies, and what was left open;
   - the same content as JSON, which the bridge keeps on the retro row. The Butler reads it with
     `butler_retro_result`.

   Card answers (a child's question or permission) go **straight to the child's job** at submit, as
   `butler/respond` does. Decisions are written to the ledger (`retro_decisions`).
   **Dismiss** closes the card and keeps the draft. Untouched items come back in the next retro.
5. **Later.** Each item can come back tonight 20:00, tomorrow 09:00, Monday 09:00, or at the next retro.
   - A timed item that is due shows on the Butler board as a "Back from your retro" row, with the same
     verbs. Its count joins the board's badge.
   - Every later item that is due by the next retro opens that retro in a **Back from later** group, first.
   - The Butler is not woken by a reminder.

## The card (C, one at a time)

```
↺ RETRO  since 2 days ago · 37 of 104 moved                 [▮▮▯▯▯▯] 2/19 handled
┌Waiting on you 2┐┌Decisions 3─┐┌Questions 4──┐┌Missed 4 ✓all┐┌Done, unseen 5 ✓all┐   ← one tinted box per
│▬ ▬ ▭           ││▭ ▭ ▭        ││◯ ▭ ▭ ▭      ││▭ ▭ ▭ ▭      ││▭ ▭ ▭ ▭ ▭          │     section, open count,
└────────────────┘└─────────────┘└─────────────┘└─────────────┘└───────────────────┘     bar per item; tap = jump
OPEN QUESTIONS · 1 of 4                                                       7 / 19
#90 PARKED 5h ago                                         ● #90 · question card 13:20
212 duplicate customer accounts: which one wins?
Same email, two accounts. #90 parked the merge.
BUTLER  #90 stopped here; it is the oldest open question.
┌ ⧉ copied from #90 · question card 13:20                         open there ↗ ┐   ← embed: the source,
│ (markdown, images, tables, data views, exactly as the source drew them)     │     copied in full
└──────────────────────────────────────────────────────────────────────────────┘
PICK ONE, OR WRITE YOUR OWN                                                         ← answer type line
(•) Keep the one with most bookings   RECOMMENDED                              2    ← recommended first
( ) Keep the newest · Bookings move to it                                      1
( ) Ask each customer by email                                                 3
( ) None of these, my own answer below                                              ← dashed
┌ B I ` •                                                       ＋ image ┐         ← always open: note on a
│ Add a note to your answer (optional)…                                  │           pick, answer without one
└────────────────────────────────────────────────────────────────────────┘
[← Back] [◷ Later h]                                                      [Next →]  ← Skip until handled
Draft saves as you go                                        [Dismiss] [Submit 7 now]
```

- **Sections**, in this order:
  - Back from later;
  - Waiting on you;
  - Decisions;
  - Open questions;
  - You may have missed;
  - Done, you may not know.

  Colours follow the brand: `ask` for waiting, questions and back-from-later, `purple` for decisions,
  `info` for missed, `ok` for done. Empty sections are not drawn.
- **The strip** has one tinted box per section. Its width follows the item count, and each item gets
  one bar: filled when handled, grey when set for later, outlined when current. The box shows its open
  count, or ✓ when the section is clear. Missed and Done have **✓ all** on the dashboard. Tapping a box
  jumps to its first open item. On a phone the labels shorten to You, Decide, Ask, Missed, Done.
- **No auto-advance.** A pick selects, and the box below takes a note. **Skip →** becomes **Next →**
  once the item is handled. Keys:
  - `1`–`9` pick;
  - `e` done or got it;
  - `h` later;
  - `⏎` or `→` next, `←` back.
- **The reply box is always open**, with the composer's markdown, paste and drop-image support. With a
  pick it is the note; with "None of these" or no presets it is the answer; on an FYI item it is a reply.
- **Embeds.** An item may carry `embed`: a copy of the source, made by the bridge when the Butler names
  it, so the user never leaves the step:
  - a child's question or permission card: its questions and options, its tool input, and the command;
  - a turn's answer: the result markdown, with its images and tables, and the data views the turn placed.

  "open there ↗" is there to look, never needed to answer. The copy is frozen when the retro is built,
  so a source that changes later doesn't shift the item under the user.
- **Answer types**, set by the Butler per item:

  | type | shows | answered when |
  |---|---|---|
  | `choice` | presets (one pick) + None of these + box | a pick, or text with None of these |
  | `multi` | presets (any picks) + None of these + box | one pick or more, or text |
  | `text` | a larger box only | text |
  | `permission` | Allow once / Deny (the child's card) + box for Deny's reason | a pick |
  | `ack` | the content + ✓ Got it | Got it, or a reply |
  | `action` | presets (optional) + ✓ Done | Done or a pick |

  The recommended preset is always listed first, with its RECOMMENDED tag, as the question card does.
  The bridge reorders presets if the Butler didn't put it first.
- **Edge cases:**
  - one item in total: no strip and no counter, just the item and **Send to Butler**;
  - nothing new: "Nothing new since …" with **Look further back: everything open**;
  - the end screen counts the items answered, set for later and left open, with **Go to the first open
    one** and Submit.
- **Mini App:** the same card, full screen in the Butler sheet. Swipe left is Later (tomorrow 09:00;
  long-press picks a time) and swipe right is Next.
- **Telegram:** when a retro is ready, one ping: "↺ Retro ready · <butler> · 3 waiting on you,
  3 decisions, …", with an **Open in Mini App** button. Answering one item per message is phase 2
  (below).
- **Board:** while a retro is open, the ↺ Retro button carries its progress (`7/19`) and opens the
  card, scrolling the chat to it. Due later items show as rows in "Needs you".

## Where items come from

The bridge supplies the facts and the Butler supplies the judgment. A fact is never lost because the
Butler's context was compacted: every fact makes an item, even if the Butler leaves it out.

| Section | Facts (bridge, `retro.facts`) | Links to |
|---|---|---|
| Back from later | `retro_items` with `later_until <= now` or `later_until = 'next'`, from older retros | the item's own ref |
| Waiting on you | open cards in each task's `job.pending` (questions, permissions); tasks whose `live` is `needs` | the card (embedded) |
| Missed | tasks that went `failed`, or `parked` / `stalled` since `since`; Butler answers given for you (`butler_answer` notes) | the task's chat |
| Done, you may not know | tasks whose state went to `done` since `since` | the task's chat |
| Open questions, Decisions | the Butler finds them in its own turns since `since` (no table holds them) | the turn (`ref.turn`), checked to exist in this chat |

"Since" defaults to the last submitted retro's `created`. Unread replies count the Butler turns after
the user's last own message. `shortcut:` there is no per-message read mark, so that last message stands
for "read up to here". For-you marks (direction A), once they ship, become one more fact.

## Data

```sql
CREATE TABLE retros (            -- one per Retro press
  id TEXT PRIMARY KEY, butler TEXT NOT NULL, seq INTEGER NOT NULL,
  since REAL, scope TEXT NOT NULL,           -- 'since-last' | '24h' | 'open'
  state TEXT NOT NULL,                       -- building | ready | submitted | dismissed
  lede TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  turn TEXT, result TEXT,                    -- the Butler turn that built it; the submitted JSON
  created REAL NOT NULL, updated REAL NOT NULL);
CREATE TABLE retro_items (
  id TEXT PRIMARY KEY, retro TEXT NOT NULL, ord INTEGER NOT NULL,
  section TEXT NOT NULL, kind TEXT NOT NULL,  -- answer type: choice multi text permission ack action
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '',
  ref TEXT NOT NULL DEFAULT '{}',            -- {task, session, turn, request_id, job}
  presets TEXT NOT NULL DEFAULT '[]',        -- [{label, description, recommended}]
  embed TEXT,                                -- frozen copy: {from, md, views[], card}
  source TEXT NOT NULL,                      -- 'fact' | 'butler'
  state TEXT NOT NULL DEFAULT 'open',        -- open | answered | done | later
  picks TEXT NOT NULL DEFAULT '[]', none INTEGER NOT NULL DEFAULT 0,
  reply TEXT NOT NULL DEFAULT '', images TEXT NOT NULL DEFAULT '[]',
  later_until TEXT, decision TEXT,
  updated REAL NOT NULL);
CREATE TABLE retro_decisions (   -- the ledger (for-you direction C reads it too)
  id TEXT PRIMARY KEY, butler TEXT NOT NULL, retro TEXT, item TEXT,
  text TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '{}', at REAL NOT NULL);
```

## Butler tools

- `butler_retro`: `{retro, lede, items: [{fact?, section, kind, title, body, why, presets, recommended,
  ref: {task?, turn?, request_id?}, copy?: "card" | "turn" | "none"}]}`.
  - `fact` names a fact item to enrich. Without it, the item is new, and a new Decision or Question must
    carry `ref.turn`.
  - `copy` asks the bridge to freeze the source into `embed`.
  - The bridge checks every ref and refuses a bad one with a reason; the Butler fixes it and calls again.
- `butler_retro_result`: `{retro}` returns the submitted JSON. The submit message names the retro id.

Both are added to `BUTLER_TOOLS`. `NOTE` gets one line telling the Butler how to answer a retro request.

## Routes (through `multi_api`, forwarded for a Butler on another machine like the rest)

- `GET butler/retro?session=…`: the open retro (or the latest), its items and its counts.
- `POST butler/retro/start {scope}`: builds the facts, creates the retro, queues the Butler turn, and
  adds the `retro` event.
- `POST butler/retro/item {item, state?, picks?, none?, reply?, images?, later_until?, decision?}`:
  the draft save.
- `POST butler/retro/submit` and `POST butler/retro/dismiss`.

## Phase 2 (not in the first build)

- Telegram answers one item per message (inline buttons for presets, ✓, ◷ and Skip; replying to the
  message gives the text), like `tgask`.
- A Telegram ping when a timed "later" falls due.
- "When #N moves" as a later option.
- Copying a turn's images into the retro's own store, instead of linking to the chat's files.

## As built (2026-12-17)

Code: `bridge/retro.py` (module docstring has the rationale), `tests/test_retro.py`; dashboard
`components/RetroCard.tsx`, `components/retro.css`, `lib/retro.ts`; Mini App `components/RetroSheet.tsx`,
`components/retro.css`, `lib/retro.ts` (a copy: the two apps share no code; `lib/retro.check.ts` runs in both).
Where it differs from the flow above:

- **The card docks in the Butler board, not in the transcript.** It takes the board's body while it is open
  (the board's **Board** button goes back; the header's **Retro h/n** opens it again). A card in a turn
  scrolls away under the next reply; the board is where "needs you" already lives. In the Mini App it
  takes the Butler sheet's body, and the strip under the chat header shows `↺ h/n`. No `retro` event is written.
- The confirmation is the scope choice alone (no count line), and `/retro` in the composer isn't built.
- A due Later item shows as one line on the board ("◷ N you set aside are due"), not as rows with verbs;
  it comes back in the next retro under **Back from later**.
- The request to the Butler is sent as Mystical's (`sent_by mystical:retro`), so "your last message" for
  the unread count stays yours, and it waits for the Butler's running turn rather than folding into it.
- Unread replies are approximated by the Butler's turns after your last own message (no read marks).
- A child's card with several questions is answered as text (one note per question header).
- Telegram gets one "Retro ready" ping with a button into the Mini App when the Butler composes it.
- Themes: corners, type, line ink and pop shadows come from each family's tokens (`--f-rad*`, `--ui-font`,
  `--f-disp`, `--line`, `--f-pop-shadow`; `--prad` in the Mini App). PEBBLE and MIDDLE-EARTH drop capitals,
  PEBBLE's choices are pills, AURORA glows where you are, and daylight themes get their own tints.
- **A Butler on another machine** (2026-12-18): every retro route forwards to the machine that holds the
  Butler (butler._forward), so its facts, its turn, its drafts and its ledger are that machine's. A board
  sent without a `retro` key comes from a Mystical older than Retro: the hub adds `retro_off` ("arda runs
  an older Mystical without Retro…") and both apps show it instead of Start; a 404 on a forwarded retro
  route says the same. Retro reply images are marked `node:<id>:` (node_content) and that machine's node
  port serves them to the Butler's owner (`retro.upload_owner`). The routes are on node_peer's "run" list.
  Tests: tests/test_retro_node.py.
